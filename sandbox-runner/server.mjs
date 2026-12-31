/**
 * NEXUS Self-Hosted Terminal & Sandbox Runner (Zero npm dependencies, Node 22+)
 *
 * Works identically on:
 * - Oracle Cloud Always Free ARM VM (Docker or bare Node)
 * - Hugging Face Docker Space (free CPU basic)
 * - Render / Koyeb / Fly.io / VPS
 * - Android Termux / PC + Cloudflare Tunnel (`cloudflared tunnel`)
 *
 * Endpoints:
 *   GET  /health   — liveness & installed runtimes
 *   POST /execute  — (also POST /) runs { language, code, stdin, filename, timeoutMs } (compatible with NEXUS sandbox_execute)
 *   POST /terminal — runs persistent bash command per userId+sessionId workspace
 *   POST /files    — list | read | write | delete files safely inside workspace
 *   POST /preview/start — creates a short-lived, read-only URL for a workspace HTML build
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";

const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || "0.0.0.0";
const TOKEN = String(process.env.SANDBOX_RUNNER_TOKEN || "").trim();
const ALLOW_UNAUTH = process.env.ALLOW_UNAUTHENTICATED_LOCAL === "1";
const DATA_ROOT = path.resolve(process.env.SANDBOX_DATA_DIR || path.join(process.cwd(), "sandbox-data"));
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_OUT_CHARS = 80000;
const MAX_ERR_CHARS = 24000;

fs.mkdirSync(DATA_ROOT, { recursive: true });

const sessionCwds = new Map();
const activeProcesses = new Map();
const previewSessions = new Map();
const PREVIEW_TTL_MS = 30 * 60 * 1000;
const PREVIEW_MAX_SESSIONS = 256;

const BLOCKED_PATTERNS = [
  { re: /:\(\)\s*\{\s*:\|\s*:\s*&\s*\}\s*;\s*:/, reason: "Fork bomb detected" },
  { re: /\bmkfs(\.[a-z0-9]+)?\b/i, reason: "Filesystem format command is blocked" },
  { re: /\bdd\b[\s\S]*\bof=\/dev\//i, reason: "Raw block-device write via dd is blocked" },
  { re: /\brm\s+(-[a-z]*r[a-z]*f|-[a-z]*f[a-z]*r|-rf|-fr)\s+(\/|\/\*|\.\.|\.\.\/\*|~\/\*?)\s*($|[;&|])/i, reason: "Destructive delete on root/home/parent is blocked" },
  { re: /\bchmod\s+(-[a-z]*R[a-z]*\s+)?777\s+\/(\s|$)/i, reason: "Recursive chmod 777 on root is blocked" },
  { re: />\s*\/etc\/(passwd|shadow|sudoers|hosts)\b/i, reason: "System file overwrite is blocked" },
  { re: />\s*\/dev\/(sd[a-z]|nvme|mmcblk)/i, reason: "Raw disk overwrite is blocked" }
];

const DANGEROUS_PATTERNS = [
  { re: /\brm\s+(-[a-z]*r[a-z]*|--recursive)\b/i, reason: "Recursive delete (rm -r)" },
  { re: /\bsudo\b|\bsu\s+-/i, reason: "Privilege escalation (sudo/su)" },
  { re: /\b(shutdown|reboot|halt|poweroff|init\s+0|init\s+6)\b/i, reason: "Power control command" },
  { re: /\b(chmod|chown)\s+-R\b/i, reason: "Recursive permission/ownership change" },
  { re: /\bgit\s+push\b[\s\S]*(--force|\s-f\b|--force-with-lease)/i, reason: "Force git push" },
  { re: /\bgit\s+(reset\s+--hard|clean\s+-[a-z]*f[a-z]*d|clean\s+-[a-z]*d[a-z]*f|branch\s+-D)\b/i, reason: "Destructive git op" },
  { re: /\b(wrangler\s+deploy|npm\s+publish|pnpm\s+publish|docker\s+push|terraform\s+apply|kubectl\s+delete)\b/i, reason: "Production deploy/publish/delete" },
  { re: /\b(curl|wget)\b[\s\S]*\|\s*(sh|bash|zsh|python3?|node)\b/i, reason: "Remote pipe-to-shell" },
  { re: /\b(printenv|env\s*\|\s*grep|cat\s+~?\/?\.ssh\/|cat\s+.*(\.env|id_rsa|id_ed25519))/i, reason: "Reads env secrets or SSH keys" },
  { re: /\b(kill\s+-9|pkill|killall)\b/i, reason: "Force-terminates processes" }
];

function classifyCommand(cmd) {
  const s = String(cmd || "").trim();
  for (const r of BLOCKED_PATTERNS) if (r.re.test(s)) return { risk: "blocked", reason: r.reason };
  for (const r of DANGEROUS_PATTERNS) if (r.re.test(s)) return { risk: "dangerous", reason: r.reason };
  return { risk: "safe", reason: "" };
}

function safeId(raw, fallback = "default") {
  const clean = String(raw || "").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 64);
  return clean || fallback;
}

function getWorkspace(userId, sessionId) {
  const dir = path.join(DATA_ROOT, safeId(userId, "user"), safeId(sessionId, "default"), "workspace");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function resolveInside(workspace, userPath) {
  let rel = String(userPath || ".").trim();
  if (rel === "/workspace" || rel === "/workspace/") return workspace;
  if (rel.startsWith("/workspace/")) rel = rel.slice("/workspace/".length);
  if (rel.startsWith("/")) {
    throw new Error("Path must stay inside /workspace");
  }
  const resolved = path.resolve(workspace, rel);
  const wsWithSep = workspace.endsWith(path.sep) ? workspace : workspace + path.sep;
  if (resolved !== workspace && !resolved.startsWith(wsWithSep)) {
    throw new Error("Path traversal blocked");
  }
  return resolved;
}

function toVirtualPath(workspace, absPath) {
  const rel = path.relative(workspace, absPath).split(path.sep).join("/");
  return rel ? `/workspace/${rel}` : "/workspace";
}

function checkAuth(req) {
  if (!TOKEN) return ALLOW_UNAUTH;
  const auth = String(req.headers.authorization || "");
  if (!auth.startsWith("Bearer ")) return false;
  const got = Buffer.from(auth.slice(7).trim(), "utf8");
  const exp = Buffer.from(TOKEN, "utf8");
  if (got.length !== exp.length) return false;
  return crypto.timingSafeEqual(got, exp);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error("Payload too large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error("Invalid JSON"));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, status, data) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(data));
}

function previewMimeType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return ({
    ".html": "text/html; charset=utf-8", ".htm": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8", ".map": "application/json; charset=utf-8", ".txt": "text/plain; charset=utf-8",
    ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".ico": "image/x-icon",
    ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf", ".otf": "font/otf", ".wasm": "application/wasm"
  })[ext] || "application/octet-stream";
}

function servePreview(req, res, match) {
  const token = match[1];
  const preview = previewSessions.get(token);
  if (!preview || preview.expiresAt <= Date.now()) {
    previewSessions.delete(token);
    return sendJson(res, 404, { error: "Preview expired or unavailable" });
  }
  let relativePath;
  try { relativePath = decodeURIComponent(String(match[2] || "").replace(/^\/+/, "")); }
  catch { return sendJson(res, 400, { error: "Invalid preview path" }); }
  const requested = relativePath || preview.entry;
  const root = preview.root;
  let target = path.resolve(root, requested);
  const insideRoot = (candidate) => candidate === root || candidate.startsWith(root + path.sep);
  if (!insideRoot(target)) return sendJson(res, 404, { error: "Preview path unavailable" });
  try {
    if (fs.statSync(target).isDirectory()) target = path.join(target, "index.html");
    const realTarget = fs.realpathSync(target);
    if (!insideRoot(realTarget) || !fs.statSync(realTarget).isFile()) return sendJson(res, 404, { error: "Preview file unavailable" });
    const stat = fs.statSync(realTarget);
    res.writeHead(200, {
      "Content-Type": previewMimeType(realTarget),
      "Content-Length": stat.size,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer"
    });
    if (req.method === "HEAD") return res.end();
    const stream = fs.createReadStream(realTarget);
    stream.on("error", () => { if (!res.headersSent) sendJson(res, 404, { error: "Preview file unavailable" }); else res.destroy(); });
    stream.pipe(res);
  } catch {
    return sendJson(res, 404, { error: "Preview file unavailable" });
  }
}

function runProcess(cmd, args, { cwd, stdin = "", timeoutMs = 30000, processKey = null }) {
  return new Promise((resolve) => {
    const started = Date.now();
    // Pass minimal clean environment — NEVER leak SANDBOX_RUNNER_TOKEN into user/AI processes!
    const cleanEnv = {
      PATH: process.env.PATH || "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
      HOME: cwd,
      TMPDIR: process.env.TMPDIR || "/tmp",
      TERM: "xterm-256color",
      LANG: "C.UTF-8",
      LC_ALL: "C.UTF-8",
      PYTHONDONTWRITEBYTECODE: "1",
      PYTHONUNBUFFERED: "1"
    };
    const child = spawn(cmd, args, { cwd, env: cleanEnv, stdio: ["pipe", "pipe", "pipe"], detached: true });
    if (processKey) activeProcesses.set(processKey, child);
    let stdout = "";
    let stderr = "";
    let killed = false;
    const timer = setTimeout(() => {
      killed = true;
      try { child.kill("SIGKILL"); } catch {}
    }, timeoutMs);

    child.stdout.on("data", (d) => {
      if (stdout.length < MAX_OUT_CHARS) stdout += d.toString("utf8").slice(0, MAX_OUT_CHARS - stdout.length);
    });
    child.stderr.on("data", (d) => {
      if (stderr.length < MAX_ERR_CHARS) stderr += d.toString("utf8").slice(0, MAX_ERR_CHARS - stderr.length);
    });
    if (stdin) {
      try { child.stdin.write(stdin); } catch {}
    }
    try { child.stdin.end(); } catch {}

    child.on("close", (code) => {
      clearTimeout(timer);
      if (processKey && activeProcesses.get(processKey) === child) activeProcesses.delete(processKey);
      resolve({
        stdout,
        stderr: killed ? `${stderr}\n[Process killed after ${timeoutMs}ms timeout]` : stderr,
        exitCode: killed ? 124 : (code ?? 0),
        durationMs: Date.now() - started
      });
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      if (processKey && activeProcesses.get(processKey) === child) activeProcesses.delete(processKey);
      resolve({ stdout, stderr: err.message, exitCode: 127, durationMs: Date.now() - started });
    });
  });
}

function listFilesRecursive(workspace, dir, depth = 0, out = []) {
  if (depth > 4 || out.length >= 250) return out;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const ent of entries) {
    if (ent.name === "node_modules" || ent.name === ".git") continue;
    const abs = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      out.push({ path: toVirtualPath(workspace, abs), type: "dir", size: 0 });
      listFilesRecursive(workspace, abs, depth + 1, out);
    } else {
      let size = 0;
      try { size = fs.statSync(abs).size; } catch {}
      out.push({ path: toVirtualPath(workspace, abs), type: "file", size });
    }
  }
  return out;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  const pathname = url.pathname;

  if (pathname === "/health" && req.method === "GET") {
    return sendJson(res, 200, {
      ok: true,
      service: "nexus-sandbox-runner",
      authEnabled: Boolean(TOKEN),
      node: process.version,
      uptimeSec: Math.round(process.uptime())
    });
  }

  const previewMatch = pathname.match(/^\/preview\/([A-Za-z0-9_-]{40,60})(\/.*)?$/);
  if (previewMatch && (req.method === "GET" || req.method === "HEAD")) {
    return servePreview(req, res, previewMatch);
  }

  if (!checkAuth(req)) {
    return sendJson(res, 401, { success: false, error: "Unauthorized — set Authorization: Bearer <SANDBOX_RUNNER_TOKEN>" });
  }

  if (req.method !== "POST") {
    return sendJson(res, 404, { success: false, error: "Not found" });
  }

  let body;
  try { body = await readJson(req); } catch (e) { return sendJson(res, 400, { success: false, error: e.message }); }

  const userId = body.userId || "default";
  const sessionId = body.sessionId || "default";
  const ws = getWorkspace(userId, sessionId);
  const sessKey = `${safeId(userId)}:${safeId(sessionId)}`;

  if (pathname === "/terminal/cancel") {
    const child = activeProcesses.get(sessKey);
    if (!child) return sendJson(res, 200, { success: true, cancelled: false, message: "No active terminal process." });
    try {
      process.kill(-child.pid, "SIGKILL");
      activeProcesses.delete(sessKey);
      return sendJson(res, 200, { success: true, cancelled: true, message: "Active terminal process cancelled." });
    } catch (error) {
      try { child.kill("SIGKILL"); } catch {}
      activeProcesses.delete(sessKey);
      return sendJson(res, 200, { success: true, cancelled: true, message: "Active terminal process cancelled." });
    }
  }

  if (pathname === "/preview/start") {
    let entryFile = null;
    const requestedPath = String(body.path || "").trim();
    try {
      if (requestedPath) {
        const requested = resolveInside(ws, requestedPath);
        entryFile = fs.statSync(requested).isDirectory() ? path.join(requested, "index.html") : requested;
      } else {
        const candidates = ["dist/index.html", "out/index.html", "build/index.html", "index.html"];
        entryFile = candidates.map((candidate) => path.join(ws, candidate)).find((candidate) => fs.existsSync(candidate)) || null;
      }
      if (!entryFile || !/\.html?$/i.test(entryFile) || !fs.statSync(entryFile).isFile()) {
        return sendJson(res, 404, { success: false, error: "No HTML preview entry found in this workspace" });
      }
      const root = fs.realpathSync(path.dirname(entryFile));
      const realEntry = fs.realpathSync(entryFile);
      if (realEntry !== root && !realEntry.startsWith(root + path.sep)) {
        return sendJson(res, 400, { success: false, error: "Preview entry escaped the workspace" });
      }
      const now = Date.now();
      for (const [key, value] of previewSessions) if (value.expiresAt <= now) previewSessions.delete(key);
      if (previewSessions.size >= PREVIEW_MAX_SESSIONS) {
        return sendJson(res, 503, { success: false, error: "Preview capacity is full; wait for an old preview to expire" });
      }
      const previewToken = crypto.randomBytes(32).toString("base64url");
      const entry = path.relative(root, realEntry).split(path.sep).join("/");
      const expiresAt = now + PREVIEW_TTL_MS;
      previewSessions.set(previewToken, { root, entry, expiresAt, userId: safeId(userId), sessionId: safeId(sessionId) });
      const previewPath = `/preview/${previewToken}/${entry.split("/").map(encodeURIComponent).join("/")}`;
      return sendJson(res, 200, { success: true, previewToken, previewPath, entry, expiresAt });
    } catch (error) {
      return sendJson(res, 400, { success: false, error: error?.message || "Invalid preview entry" });
    }
  }

  if (pathname === "/terminal") {
    const command = String(body.command || "").trim();
    if (!command) return sendJson(res, 400, { success: false, error: "command is required" });
    const cls = classifyCommand(command);
    if (cls.risk === "blocked") {
      return sendJson(res, 403, { success: false, risk: "blocked", error: `Blocked: ${cls.reason}`, exitCode: 126 });
    }
    if (cls.risk === "dangerous" && body.approveDangerous !== true) {
      return sendJson(res, 403, { success: false, needsApproval: true, risk: "dangerous", error: `Approval required: ${cls.reason}` });
    }
    let cwd = sessionCwds.get(sessKey) || ws;
    if (body.cwd) {
      try { cwd = resolveInside(ws, body.cwd); } catch { cwd = ws; }
    }
    if (!fs.existsSync(cwd)) cwd = ws;

    const timeoutMs = Math.min(Math.max(Number(body.timeoutMs) || 30000, 1000), 120000);
    const marker = `__NX_CWD_${crypto.randomBytes(6).toString("hex")}__`;
    const wrapped = `${command}\n__nx_ec=$?\nprintf "\\n${marker}:%s\\n" "$(pwd)"\nexit $__nx_ec`;
    const r = await runProcess("bash", ["-c", wrapped], { cwd, timeoutMs, processKey: sessKey });
    let stdout = r.stdout;
    const re = new RegExp(`\\n${marker}:([^\\n]+)\\n?$`);
    const m = stdout.match(re);
    let nextCwd = cwd;
    if (m) {
      stdout = stdout.slice(0, m.index);
      try {
        const candidate = path.resolve(m[1].trim());
        const wsWithSep = ws.endsWith(path.sep) ? ws : ws + path.sep;
        if (candidate === ws || candidate.startsWith(wsWithSep)) nextCwd = candidate;
      } catch {}
    }
    sessionCwds.set(sessKey, nextCwd);
    return sendJson(res, 200, {
      success: r.exitCode === 0,
      stdout,
      stderr: r.stderr,
      exitCode: r.exitCode,
      cwd: toVirtualPath(ws, nextCwd),
      durationMs: r.durationMs,
      risk: cls.risk
    });
  }

  if (pathname === "/files") {
    const op = String(body.op || "list");
    try {
      if (op === "list") {
        return sendJson(res, 200, { success: true, cwd: "/workspace", files: listFilesRecursive(ws, ws) });
      }
      const target = resolveInside(ws, body.path || "");
      if (op === "read") {
        if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
          return sendJson(res, 404, { success: false, error: "File not found" });
        }
        const stat = fs.statSync(target);
        if (stat.size > 512 * 1024) return sendJson(res, 400, { success: false, error: "File exceeds 512KB preview limit" });
        return sendJson(res, 200, { success: true, path: toVirtualPath(ws, target), content: fs.readFileSync(target, "utf8"), size: stat.size });
      }
      if (op === "write") {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, String(body.content ?? ""), "utf8");
        return sendJson(res, 200, { success: true, path: toVirtualPath(ws, target) });
      }
      if (op === "delete") {
        if (target === ws) return sendJson(res, 400, { success: false, error: "Cannot delete workspace root" });
        fs.rmSync(target, { recursive: true, force: true });
        return sendJson(res, 200, { success: true, deleted: toVirtualPath(ws, target) });
      }
      return sendJson(res, 400, { success: false, error: "Unsupported op" });
    } catch (e) {
      return sendJson(res, 400, { success: false, error: e.message });
    }
  }

  if (pathname === "/" || pathname === "/execute") {
    const lang = String(body.language || "python").toLowerCase();
    const code = String(body.code || "");
    if (!code.trim()) return sendJson(res, 400, { success: false, error: "code is required" });
    const timeoutMs = Math.min(Math.max(Number(body.timeoutMs) || 25000, 1000), 120000);
    const runDir = fs.mkdtempSync(path.join(ws, ".run-"));
    try {
      let cmd = "python3";
      let args = [];
      let ext = "py";
      if (lang === "python" || lang === "py" || lang === "python3") {
        ext = "py";
        const fp = path.join(runDir, body.filename ? path.basename(body.filename) : `main.${ext}`);
        fs.writeFileSync(fp, code, "utf8");
        cmd = "python3"; args = [fp];
      } else if (lang === "javascript" || lang === "js" || lang === "node") {
        ext = "mjs";
        const fp = path.join(runDir, body.filename ? path.basename(body.filename) : `main.${ext}`);
        fs.writeFileSync(fp, code, "utf8");
        cmd = "node"; args = [fp];
      } else if (lang === "bash" || lang === "sh" || lang === "shell") {
        const cls = classifyCommand(code);
        if (cls.risk === "blocked") return sendJson(res, 403, { success: false, error: `Blocked: ${cls.reason}`, exitCode: 126 });
        ext = "sh";
        const fp = path.join(runDir, "main.sh");
        fs.writeFileSync(fp, code, "utf8");
        cmd = "bash"; args = [fp];
      } else {
        return sendJson(res, 400, { success: false, error: `Unsupported language: ${lang}` });
      }
      const r = await runProcess(cmd, args, { cwd: runDir, stdin: String(body.stdin || ""), timeoutMs });
      let artifact_base64 = null;
      let artifact_mime = null;
      const outFiles = fs.readdirSync(runDir).filter((f) => /\.(mp4|png|jpg|jpeg|webp|pdf|wav|mp3)$/i.test(f));
      if (outFiles.length) {
        const first = path.join(runDir, outFiles[0]);
        const stat = fs.statSync(first);
        if (stat.size <= 10 * 1024 * 1024) {
          artifact_base64 = fs.readFileSync(first).toString("base64");
          const extL = path.extname(first).toLowerCase();
          artifact_mime = extL === ".mp4" ? "video/mp4" : extL === ".png" ? "image/png" : extL === ".pdf" ? "application/pdf" : extL === ".wav" ? "audio/wav" : extL === ".mp3" ? "audio/mpeg" : "image/jpeg";
        }
      }
      return sendJson(res, 200, {
        success: r.exitCode === 0,
        stdout: r.stdout,
        stderr: r.stderr,
        exitCode: r.exitCode,
        durationMs: r.durationMs,
        artifact_base64,
        artifact_mime
      });
    } finally {
      try { fs.rmSync(runDir, { recursive: true, force: true }); } catch {}
    }
  }

  return sendJson(res, 404, { success: false, error: "Not found" });
});

if (!TOKEN && !ALLOW_UNAUTH) {
  console.warn("[nexus-sandbox-runner] WARNING: SANDBOX_RUNNER_TOKEN is unset; all protected endpoints will return 401 until configured (or set ALLOW_UNAUTHENTICATED_LOCAL=1 for local tests).");
}

server.listen(PORT, HOST, () => {
  console.log(`[nexus-sandbox-runner] Listening on http://${HOST}:${PORT} (data: ${DATA_ROOT})`);
});
