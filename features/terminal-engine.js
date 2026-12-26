/**
 * NEXUS Hybrid Free Terminal Engine
 * - Deterministic command risk classifier (safe / dangerous / blocked)
 * - Isolated opaque-origin /terminal-runtime HTML (JS + lazy Pyodide CPython WASM)
 * - Worker action handlers for terminal_status, terminal_exec, terminal_files, terminal_plan
 *
 * Security invariants:
 * - /app CSP stays untouched; Pyodide/JS eval runs ONLY inside sandbox="allow-scripts" iframe at /terminal-runtime.
 * - Cloud runner URLs must be public HTTPS, redirect: "manual", constant-time Bearer token on runner side.
 * - Zero KV.list(), zero secret leakage in responses.
 */

const BLOCKED_PATTERNS = [
  { re: /:\(\)\s*\{\s*:\|\s*:\s*&\s*\}\s*;\s*:/, reason: "Fork bomb detected" },
  { re: /\bmkfs(\.[a-z0-9]+)?\b/i, reason: "Filesystem format command is blocked" },
  { re: /\bdd\b[\s\S]*\bof=\/dev\//i, reason: "Raw block-device write via dd is blocked" },
  { re: /\brm\s+(-[a-z]*r[a-z]*f|-[a-z]*f[a-z]*r|-rf|-fr)\s+(\/|\/\*|\.\.|\.\.\/\*|~\/\*?)\s*($|[;&|])/i, reason: "Destructive delete on root/home/parent directory is blocked" },
  { re: /\bchmod\s+(-[a-z]*R[a-z]*\s+)?777\s+\/(\s|$)/i, reason: "Recursive chmod 777 on root is blocked" },
  { re: />\s*\/etc\/(passwd|shadow|sudoers|hosts)\b/i, reason: "System file overwrite is blocked" },
  { re: />\s*\/dev\/(sd[a-z]|nvme|mmcblk)/i, reason: "Raw disk overwrite is blocked" }
];

const DANGEROUS_PATTERNS = [
  { re: /\brm\s+(-[a-z]*r[a-z]*|--recursive)\b/i, reason: "Recursive delete (rm -r)" },
  { re: /\bsudo\b|\bsu\s+-/i, reason: "Privilege escalation command (sudo/su)" },
  { re: /\b(shutdown|reboot|halt|poweroff|init\s+0|init\s+6)\b/i, reason: "System power control command" },
  { re: /\b(chmod|chown)\s+-R\b/i, reason: "Recursive permission/ownership change" },
  { re: /\bgit\s+push\b[\s\S]*(--force|\s-f\b|--force-with-lease)/i, reason: "Force git push can overwrite remote history" },
  { re: /\bgit\s+(reset\s+--hard|clean\s+-[a-z]*f[a-z]*d|clean\s+-[a-z]*d[a-z]*f|branch\s+-D)\b/i, reason: "Destructive git operation" },
  { re: /\b(wrangler\s+deploy|npm\s+publish|pnpm\s+publish|docker\s+push|terraform\s+apply|kubectl\s+delete)\b/i, reason: "Production deploy/publish/delete command" },
  { re: /\b(curl|wget)\b[\s\S]*\|\s*(sh|bash|zsh|python3?|node)\b/i, reason: "Piping remote script directly into shell/runtime" },
  { re: /\b(printenv|env\s*\|\s*grep|cat\s+~?\/?\.ssh\/|cat\s+.*(\.env|id_rsa|id_ed25519))/i, reason: "Reads environment secrets or private SSH keys" },
  { re: /\b(kill\s+-9|pkill|killall)\b/i, reason: "Force-terminates running processes" },
  { re: /\b(apt(-get)?\s+(remove|purge|autoremove)|npm\s+(uninstall|rm)\s+-g)\b/i, reason: "Removes system or global packages" },
  { re: /\bdrop\s+(table|database)\b|\btruncate\s+table\b/i, reason: "Destructive SQL operation" }
];

export function classifyTerminalCommand(command) {
  const cmd = String(command || "").trim();
  if (!cmd) return { risk: "safe", reason: "", category: "empty" };
  for (const rule of BLOCKED_PATTERNS) {
    if (rule.re.test(cmd)) return { risk: "blocked", reason: rule.reason, category: "system" };
  }
  for (const rule of DANGEROUS_PATTERNS) {
    if (rule.re.test(cmd)) return { risk: "dangerous", reason: rule.reason, category: "confirm" };
  }
  return { risk: "safe", reason: "", category: "standard" };
}

function isPublicHttpsUrl(u) {
  try {
    const parsed = new URL(String(u || "").trim());
    if (parsed.protocol !== "https:") return false;
    const h = parsed.hostname.toLowerCase();
    if (h === "localhost" || h === "127.0.0.1" || h === "::1" || h.endsWith(".local") || h.endsWith(".internal")) return false;
    if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(h)) return false;
    return true;
  } catch {
    return false;
  }
}

export function resolveRunnerEndpoints(env) {
  const raw = String(env?.SANDBOX_RUNNER_URL || env?.FFMPEG_RUNNER_URL || "").trim();
  if (!raw || !isPublicHttpsUrl(raw)) {
    return { configured: false, baseUrl: null, host: null, terminalUrl: null, filesUrl: null };
  }
  try {
    const u = new URL(raw);
    const cleanPath = u.pathname.replace(/\/(execute|run|terminal|files)\/?$/i, "").replace(/\/+$/, "");
    const baseUrl = u.origin + cleanPath;
    return {
      configured: true,
      baseUrl,
      host: u.host,
      terminalUrl: baseUrl + "/terminal",
      filesUrl: baseUrl + "/files"
    };
  } catch {
    return { configured: false, baseUrl: null, host: null, terminalUrl: null, filesUrl: null };
  }
}

function jsonRes(body, status = 200, corsHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders }
  });
}

export function handleTerminalStatus(env, corsHeaders = {}) {
  const ep = resolveRunnerEndpoints(env);
  return jsonRes({
    success: true,
    mode: "hybrid",
    browserRuntime: {
      available: true,
      shell: "posix-lite + virtual-fs (IndexedDB)",
      python: "Pyodide CPython 3.12 WASM (lazy-loaded on first run)",
      javascript: "Sandboxed JS engine (opaque iframe)",
      cost: "free"
    },
    cloudRuntime: {
      configured: ep.configured,
      host: ep.host,
      hasToken: Boolean(env?.SANDBOX_RUNNER_TOKEN),
      recommendedFreeHosts: [
        { name: "Modal Starter", freeTier: "$30/mo renewable compute credits", file: "sandbox-runner/modal_app.py" },
        { name: "Oracle Cloud Always Free", freeTier: "2 AMD micro + 2 OCPU/12GB ARM VM", file: "sandbox-runner/Dockerfile" },
        { name: "Android Termux / PC", freeTier: "Unlimited local via cloudflared tunnel", file: "sandbox-runner/termux-start.sh" }
      ]
    },
    safetyModel: "auto_safe_confirm_dangerous",
    schemaVersion: 2
  }, 200, corsHeaders);
}

export async function handleTerminalExec(env, auth, body, corsHeaders = {}) {
  const userId = String(auth?.userId || "").trim();
  if (!userId || userId === "anonymous") {
    return jsonRes({ success: false, code: "USER_REQUIRED", error: "Valid user required" }, 401, corsHeaders);
  }
  const command = String(body?.command || "").trim();
  if (!command) {
    return jsonRes({ success: false, code: "COMMAND_REQUIRED", error: "command is required" }, 400, corsHeaders);
  }
  if (command.length > 20000) {
    return jsonRes({ success: false, code: "COMMAND_TOO_LARGE", error: "command max 20000 chars" }, 400, corsHeaders);
  }
  const cls = classifyTerminalCommand(command);
  if (cls.risk === "blocked") {
    return jsonRes({
      success: false,
      code: "TERMINAL_COMMAND_BLOCKED",
      risk: cls.risk,
      reason: cls.reason,
      command,
      error: "Blocked for safety: " + cls.reason
    }, 403, corsHeaders);
  }
  if (cls.risk === "dangerous" && body?.approveDangerous !== true) {
    return jsonRes({
      success: false,
      needsApproval: true,
      risk: cls.risk,
      reason: cls.reason,
      command,
      code: "APPROVAL_REQUIRED",
      error: "Confirmation required before running: " + cls.reason
    }, 200, corsHeaders);
  }
  const ep = resolveRunnerEndpoints(env);
  if (!ep.configured) {
    return jsonRes({
      success: false,
      cloudConfigured: false,
      fallback: "browser",
      code: "CLOUD_RUNNER_NOT_CONFIGURED",
      risk: cls.risk,
      error: "Cloud Linux runner is not configured. Use the built-in free Browser Terminal or deploy sandbox-runner/ and set SANDBOX_RUNNER_URL."
    }, 503, corsHeaders);
  }
  try {
    const headers = { "Content-Type": "application/json" };
    if (env?.SANDBOX_RUNNER_TOKEN) headers.Authorization = "Bearer " + env.SANDBOX_RUNNER_TOKEN;
    const timeoutMs = Math.min(Math.max(Number(body?.timeoutMs) || 30000, 1000), 120000);
    const res = await fetch(ep.terminalUrl, {
      method: "POST",
      redirect: "manual",
      headers,
      body: JSON.stringify({
        command,
        cwd: String(body?.cwd || "/workspace"),
        sessionId: String(body?.sessionId || "default").slice(0, 64),
        userId: userId.slice(0, 64),
        timeoutMs,
        approveDangerous: body?.approveDangerous === true
      }),
      signal: AbortSignal.timeout(timeoutMs + 5000)
    });
    if (res.status >= 300 && res.status < 400) {
      return jsonRes({ success: false, code: "RUNNER_REDIRECT_BLOCKED", error: "Runner redirects are not followed" }, 502, corsHeaders);
    }
    const text = await res.text();
    let payload = null;
    try { payload = text ? JSON.parse(text) : null; } catch { payload = { stdout: text }; }
    if (!res.ok) {
      return jsonRes({
        success: false,
        cloudConfigured: true,
        runtime: "cloud",
        status: res.status,
        error: payload?.error || `Cloud runner HTTP ${res.status}`,
        stderr: String(payload?.stderr || "").slice(0, 20000),
        stdout: String(payload?.stdout || "").slice(0, 80000),
        exitCode: payload?.exitCode ?? null
      }, res.status === 403 ? 403 : 502, corsHeaders);
    }
    return jsonRes({
      success: payload?.exitCode === 0 && payload?.success !== false,
      cloudConfigured: true,
      runtime: "cloud",
      risk: cls.risk,
      command,
      cwd: payload?.cwd || body?.cwd || "/workspace",
      stdout: String(payload?.stdout || "").slice(0, 80000),
      stderr: String(payload?.stderr || "").slice(0, 20000),
      exitCode: payload?.exitCode ?? 0,
      durationMs: payload?.durationMs ?? null,
      schemaVersion: 2
    }, 200, corsHeaders);
  } catch (e) {
    return jsonRes({
      success: false,
      cloudConfigured: true,
      runtime: "cloud",
      code: "RUNNER_FAILED",
      error: e?.message || String(e)
    }, 502, corsHeaders);
  }
}

export async function handleTerminalFiles(env, auth, body, corsHeaders = {}) {
  const userId = String(auth?.userId || "").trim();
  if (!userId || userId === "anonymous") {
    return jsonRes({ success: false, code: "USER_REQUIRED", error: "Valid user required" }, 401, corsHeaders);
  }
  const ep = resolveRunnerEndpoints(env);
  if (!ep.configured) {
    return jsonRes({
      success: false,
      cloudConfigured: false,
      code: "CLOUD_RUNNER_NOT_CONFIGURED",
      error: "Cloud runner not configured. Browser files live in local IndexedDB."
    }, 503, corsHeaders);
  }
  try {
    const headers = { "Content-Type": "application/json" };
    if (env?.SANDBOX_RUNNER_TOKEN) headers.Authorization = "Bearer " + env.SANDBOX_RUNNER_TOKEN;
    const res = await fetch(ep.filesUrl, {
      method: "POST",
      redirect: "manual",
      headers,
      body: JSON.stringify({
        op: String(body?.op || "list"),
        path: String(body?.path || "/workspace"),
        content: body?.content != null ? String(body.content) : undefined,
        sessionId: String(body?.sessionId || "default").slice(0, 64),
        userId: userId.slice(0, 64)
      }),
      signal: AbortSignal.timeout(15000)
    });
    if (res.status >= 300 && res.status < 400) {
      return jsonRes({ success: false, code: "RUNNER_REDIRECT_BLOCKED", error: "Runner redirects are not followed" }, 502, corsHeaders);
    }
    const payload = await res.json().catch(() => ({}));
    return jsonRes({ ...payload, runtime: "cloud", schemaVersion: 2 }, res.ok ? 200 : 502, corsHeaders);
  } catch (e) {
    return jsonRes({ success: false, code: "RUNNER_FAILED", error: e?.message || String(e) }, 502, corsHeaders);
  }
}

function parseJsonObject(raw) {
  const s = String(raw || "").trim();
  if (!s) return null;
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const cand = (fenced ? fenced[1] : s).trim();
  try { return JSON.parse(cand); } catch {}
  const i = cand.indexOf("{");
  const j = cand.lastIndexOf("}");
  if (i >= 0 && j > i) {
    try { return JSON.parse(cand.slice(i, j + 1)); } catch {}
  }
  return null;
}

export async function handleTerminalPlan(body, runLLM, corsHeaders = {}) {
  const goal = String(body?.goal || body?.message || "").trim();
  if (!goal) {
    return jsonRes({ success: false, code: "GOAL_REQUIRED", error: "goal is required" }, 400, corsHeaders);
  }
  const runtime = body?.runtime === "cloud" ? "cloud" : "browser";
  const cwd = String(body?.cwd || "/workspace");
  const fileList = Array.isArray(body?.fileList) ? body.fileList.slice(0, 60) : [];
  const history = Array.isArray(body?.history) ? body.history.slice(-8) : [];

  const envDesc = runtime === "cloud"
    ? "Real Ubuntu Linux bash container (bash, python3, pip, node, npm, git, curl, jq, ffmpeg). Keep commands concise, non-interactive (add -y where appropriate), and inside the workspace."
    : "Built-in Browser POSIX-lite shell with persistent IndexedDB filesystem at /workspace. Supported commands: ls, cd, pwd, cat (including heredoc cat > file << 'EOF' ... EOF), echo, printf, touch, mkdir -p, rm, cp, mv, tee, head, tail, wc, grep, find, sort, uniq, cut, tr, sed, awk, jq, diff, stat, tree, base64, sha256sum, date, env, export, node (real JS with fs.readFileSync/writeFileSync/readdirSync), python3 (real Pyodide CPython 3.12 WASM sharing /workspace!). No apt-get, docker, ffmpeg, or raw TCP sockets in browser mode — use pure Python/Node/shell only.";

  const histText = history.length
    ? history.map((h, i) => `Step ${i + 1}:\n$ ${h.command}\nexit=${h.exitCode}\nstdout: ${String(h.stdout || "").slice(0, 1200)}\nstderr: ${String(h.stderr || "").slice(0, 600)}`).join("\n\n")
    : "(No commands executed yet)";

  const prompt = `You are NEXUS Terminal Agent. Accomplish the user's goal by running shell commands one step at a time.

Runtime: ${runtime}
Environment: ${envDesc}
Current cwd: ${cwd}
Workspace files: ${fileList.length ? fileList.join(", ") : "(empty)"}

User goal: "${goal.slice(0, 1500)}"

Execution history so far:
${histText}

Rules:
- Emit ONE concrete command per turn to advance or verify the goal.
- Prefer heredocs (\`cat > file.py << 'EOF'\\n...\\nEOF\`) when writing multi-line files.
- After inspecting real stdout/stderr, if the goal is completely satisfied, set "done": true, "command": null, and give a crisp summary in "message" (in the same language as the user — English/Hindi/Hinglish).
- Never invent output that hasn't been executed.
- Return ONLY a valid JSON object:
{"done":false,"thought":"brief reason for this step","command":"exact shell command or null","message":"final summary if done, else short progress note"}`;

  let parsed = null;
  try {
    const out = await runLLM(prompt);
    parsed = parseJsonObject(typeof out === "string" ? out : (out?.result || out?.text || ""));
  } catch (e) {
    return jsonRes({ success: false, error: e?.message || "Planner failed" }, 502, corsHeaders);
  }
  if (!parsed || typeof parsed !== "object") {
    return jsonRes({ success: false, error: "Could not parse terminal plan JSON" }, 502, corsHeaders);
  }
  const done = Boolean(parsed.done) || !parsed.command;
  const command = done ? null : String(parsed.command || "").trim();
  const cls = command ? classifyTerminalCommand(command) : { risk: "safe", reason: "" };
  return jsonRes({
    success: true,
    done,
    thought: String(parsed.thought || "").slice(0, 300),
    command,
    risk: cls.risk,
    riskReason: cls.reason,
    needsApproval: cls.risk === "dangerous",
    blocked: cls.risk === "blocked",
    message: String(parsed.message || "").slice(0, 4000),
    schemaVersion: 2
  }, 200, corsHeaders);
}

/**
 * Isolated opaque-origin HTML served at GET /terminal-runtime.
 * CSP: sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' https://cdn.jsdelivr.net; connect-src https://cdn.jsdelivr.net;
 * Zero access to /app cookies, localStorage, or NEXUS API tokens.
 */
export function renderTerminalRuntimeHtml() {
  return `<!doctype html>
<html>
<head><meta charset="utf-8"><title>NEXUS Terminal Runtime</title></head>
<body>
<script>
(function () {
  var PYODIDE_URL = "https://cdn.jsdelivr.net/pyodide/v0.27.5/full/pyodide.js";
  var PYODIDE_INDEX = "https://cdn.jsdelivr.net/pyodide/v0.27.5/full/";
  var pyodidePromise = null;

  function post(msg) {
    try { parent.postMessage(msg, "*"); } catch (e) {}
  }

  function normPath(p, cwd) {
    var s = String(p || "").trim();
    if (!s) return cwd || "/workspace";
    if (s.charAt(0) !== "/") s = (cwd || "/workspace").replace(/\\/+$/, "") + "/" + s;
    var parts = s.split("/");
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      var seg = parts[i];
      if (!seg || seg === ".") continue;
      if (seg === "..") out.pop();
      else out.push(seg);
    }
    return "/" + out.join("/");
  }

  function formatVal(v) {
    if (typeof v === "string") return v;
    if (v === undefined) return "undefined";
    if (v === null) return "null";
    if (v instanceof Error) return v.stack || v.message || String(v);
    try { return JSON.stringify(v, null, 2); } catch (e) { return String(v); }
  }

  async function runJs(msg) {
    var files = Object.assign({}, msg.files || {});
    var cwd = msg.cwd || "/workspace";
    var fsOps = [];
    var out = [];
    var err = [];
    var exitCode = 0;

    var fakeFs = {
      readFileSync: function (p) {
        var np = normPath(p, cwd);
        if (!Object.prototype.hasOwnProperty.call(files, np)) throw new Error("ENOENT: no such file: " + np);
        return files[np];
      },
      writeFileSync: function (p, content) {
        var np = normPath(p, cwd);
        var val = String(content);
        files[np] = val;
        fsOps.push({ op: "write", path: np, content: val });
      },
      appendFileSync: function (p, content) {
        var np = normPath(p, cwd);
        var val = (files[np] || "") + String(content);
        files[np] = val;
        fsOps.push({ op: "write", path: np, content: val });
      },
      existsSync: function (p) {
        var np = normPath(p, cwd);
        if (Object.prototype.hasOwnProperty.call(files, np)) return true;
        var pref = np === "/" ? "/" : np + "/";
        return Object.keys(files).some(function (k) { return k.indexOf(pref) === 0; });
      },
      unlinkSync: function (p) {
        var np = normPath(p, cwd);
        delete files[np];
        fsOps.push({ op: "delete", path: np });
      },
      mkdirSync: function (p) {
        var np = normPath(p, cwd);
        fsOps.push({ op: "mkdir", path: np });
      },
      readdirSync: function (p) {
        var np = normPath(p || cwd, cwd);
        var pref = np === "/" ? "/" : np + "/";
        var names = {};
        Object.keys(files).forEach(function (k) {
          if (k.indexOf(pref) === 0) {
            var rest = k.slice(pref.length).split("/")[0];
            if (rest) names[rest] = true;
          }
        });
        return Object.keys(names).sort();
      }
    };

    var fakeConsole = {
      log: function () { out.push(Array.prototype.slice.call(arguments).map(formatVal).join(" ")); },
      info: function () { out.push(Array.prototype.slice.call(arguments).map(formatVal).join(" ")); },
      warn: function () { err.push(Array.prototype.slice.call(arguments).map(formatVal).join(" ")); },
      error: function () { err.push(Array.prototype.slice.call(arguments).map(formatVal).join(" ")); }
    };

    var fakeProcess = {
      argv: ["node", msg.filename || "script.js"].concat(msg.args || []),
      cwd: function () { return cwd; },
      env: Object.assign({}, msg.env || {})
    };

    var fakeRequire = function (mod) {
      if (mod === "fs" || mod === "node:fs") return fakeFs;
      if (mod === "path" || mod === "node:path") {
        return {
          join: function () { return normPath(Array.prototype.slice.call(arguments).join("/"), "/"); },
          resolve: function () {
            var cur = cwd;
            for (var i = 0; i < arguments.length; i++) cur = normPath(arguments[i], cur);
            return cur;
          },
          basename: function (p) { return String(p).split("/").filter(Boolean).pop() || ""; },
          dirname: function (p) {
            var segs = normPath(p, cwd).split("/");
            segs.pop();
            return segs.join("/") || "/";
          }
        };
      }
      throw new Error("Browser JS runtime supports built-in 'fs' and 'path' only (missing: " + mod + "). Switch to Cloud Linux for full npm packages.");
    };

    try {
      var AsyncFn = Object.getPrototypeOf(async function () {}).constructor;
      var fn = new AsyncFn("console", "fs", "require", "process", String(msg.code || ""));
      var ret = await fn(fakeConsole, fakeFs, fakeRequire, fakeProcess);
      if (ret !== undefined && !out.length && msg.printReturn) out.push(formatVal(ret));
    } catch (e) {
      err.push(formatVal(e));
      exitCode = 1;
    }

    post({
      type: "nx_rt_result",
      id: msg.id,
      stdout: out.join("\\n") + (out.length ? "\\n" : ""),
      stderr: err.join("\\n") + (err.length ? "\\n" : ""),
      exitCode: exitCode,
      fsOps: fsOps
    });
  }

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement("script");
      s.src = src;
      s.crossOrigin = "anonymous";
      s.onload = resolve;
      s.onerror = function () { reject(new Error("Failed to load Pyodide from CDN. Check internet connection or switch to Cloud Linux.")); };
      document.head.appendChild(s);
    });
  }

  async function ensurePyodide(id) {
    if (!pyodidePromise) {
      pyodidePromise = (async function () {
        post({ type: "nx_rt_progress", id: id, text: "Loading Python 3.12 WebAssembly runtime (first run only)..." });
        await loadScript(PYODIDE_URL);
        var py = await globalThis.loadPyodide({ indexURL: PYODIDE_INDEX });
        post({ type: "nx_rt_progress", id: id, text: "Python 3.12 ready." });
        return py;
      })().catch(function (e) {
        pyodidePromise = null;
        throw e;
      });
    }
    return pyodidePromise;
  }

  function ensureDir(FS, dir) {
    var parts = dir.split("/").filter(Boolean);
    var cur = "";
    for (var i = 0; i < parts.length; i++) {
      cur += "/" + parts[i];
      try { FS.mkdir(cur); } catch (e) {}
    }
  }

  function walkFs(FS, root, map) {
    var entries;
    try { entries = FS.readdir(root); } catch (e) { return; }
    for (var i = 0; i < entries.length; i++) {
      var name = entries[i];
      if (name === "." || name === "..") continue;
      var full = (root === "/" ? "" : root) + "/" + name;
      var st;
      try { st = FS.stat(full); } catch (e) { continue; }
      if (FS.isDir(st.mode)) {
        walkFs(FS, full, map);
      } else {
        try { map[full] = FS.readFile(full, { encoding: "utf8" }); } catch (e) {}
      }
    }
  }

  async function runPy(msg) {
    var stdout = "";
    var stderr = "";
    var exitCode = 0;
    var fsOps = [];
    try {
      var py = await ensurePyodide(msg.id);
      if (msg.pipPackage) {
        post({ type: "nx_rt_progress", id: msg.id, text: "Installing " + msg.pipPackage + " via micropip..." });
        await py.loadPackage("micropip");
        var micropip = py.pyimport("micropip");
        await micropip.install(msg.pipPackage);
        post({ type: "nx_rt_result", id: msg.id, stdout: "Successfully installed " + msg.pipPackage + "\\n", stderr: "", exitCode: 0, fsOps: [] });
        return;
      }
      var FS = py.FS;
      ensureDir(FS, "/workspace");
      ensureDir(FS, "/home/user");
      var before = Object.assign({}, msg.files || {});
      Object.keys(before).forEach(function (fp) {
        var dir = fp.slice(0, fp.lastIndexOf("/")) || "/";
        ensureDir(FS, dir);
        try { FS.writeFile(fp, before[fp], { encoding: "utf8" }); } catch (e) {}
      });
      var cwd = msg.cwd || "/workspace";
      ensureDir(FS, cwd);
      py.globals.set("__nx_code__", String(msg.code || ""));
      py.globals.set("__nx_cwd__", cwd);
      py.globals.set("__nx_args__", py.toPy(msg.args || []));
      py.globals.set("__nx_stdin__", String(msg.stdin || ""));
      var resJson = await py.runPythonAsync(
        "import io, os, sys, json, traceback\\n" +
        "os.chdir(__nx_cwd__)\\n" +
        "sys.argv = ['python3'] + list(__nx_args__)\\n" +
        "_in = io.StringIO(__nx_stdin__)\\n" +
        "_out = io.StringIO()\\n" +
        "_err = io.StringIO()\\n" +
        "_old_in, _old_out, _old_err = sys.stdin, sys.stdout, sys.stderr\\n" +
        "sys.stdin, sys.stdout, sys.stderr = _in, _out, _err\\n" +
        "_ec = 0\\n" +
        "try:\\n" +
        "    exec(compile(__nx_code__, '<nexus-terminal>', 'exec'), {'__name__': '__main__'})\\n" +
        "except SystemExit as _se:\\n" +
        "    _ec = int(_se.code) if isinstance(_se.code, int) else (0 if _se.code is None else 1)\\n" +
        "except Exception:\\n" +
        "    traceback.print_exc(file=_err)\\n" +
        "    _ec = 1\\n" +
        "finally:\\n" +
        "    sys.stdin, sys.stdout, sys.stderr = _old_in, _old_out, _old_err\\n" +
        "json.dumps({'stdout': _out.getvalue(), 'stderr': _err.getvalue(), 'exitCode': _ec})"
      );
      var parsed = JSON.parse(resJson);
      stdout = parsed.stdout || "";
      stderr = parsed.stderr || "";
      exitCode = parsed.exitCode || 0;

      var after = {};
      walkFs(FS, "/workspace", after);
      Object.keys(after).forEach(function (fp) {
        if (before[fp] !== after[fp]) fsOps.push({ op: "write", path: fp, content: after[fp] });
      });
      Object.keys(before).forEach(function (fp) {
        if (fp.indexOf("/workspace/") === 0 && !Object.prototype.hasOwnProperty.call(after, fp)) {
          fsOps.push({ op: "delete", path: fp });
        }
      });
    } catch (e) {
      stderr = (e && e.message) ? e.message : String(e);
      exitCode = 1;
    }
    post({ type: "nx_rt_result", id: msg.id, stdout: stdout, stderr: stderr, exitCode: exitCode, fsOps: fsOps });
  }

  window.addEventListener("message", function (ev) {
    var msg = ev.data;
    if (!msg || typeof msg !== "object") return;
    if (msg.type === "nx_rt_ping") { post({ type: "nx_rt_ready" }); return; }
    if (msg.type === "nx_rt_run_js") { void runJs(msg); return; }
    if (msg.type === "nx_rt_run_py") { void runPy(msg); return; }
  });
  post({ type: "nx_rt_ready" });
})();
</script>
</body>
</html>`;
}
