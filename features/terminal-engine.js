/**
 * NEXUS Integrated Terminal & Code Execution Engine
 * - Deterministic command risk classifier (safe / dangerous / blocked)
 * - Isolated opaque-origin /terminal-runtime HTML (JS + Pyodide CPython 3.12 WASM + auto-imports + matplotlib PNG capture)
 * - Full package catalog for Local Sandbox (WASM) and Cloud Linux container (sandbox-runner/)
 * - Worker action handlers: terminal_status, terminal_exec, terminal_files, terminal_plan
 *
 * Security invariants:
 * - /app CSP stays untouched; JS eval & Pyodide WASM run ONLY inside sandbox="allow-scripts" iframe at /terminal-runtime.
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

export const SANDBOX_PACKAGE_CATALOG = {
  localSandbox: {
    shell: ["ls", "cd", "pwd", "cat", "echo", "printf", "touch", "mkdir", "rm", "cp", "mv", "tee", "head", "tail", "wc", "grep", "find", "sort", "uniq", "cut", "tr", "sed", "awk", "jq", "diff", "stat", "tree", "base64", "sha256sum", "date", "env", "export", "which", "uname"],
    pythonStdlib: ["csv", "json", "math", "statistics", "re", "sqlite3", "datetime", "collections", "itertools", "pathlib", "hashlib", "urllib.parse"],
    pythonAutoPackages: ["numpy", "pandas", "matplotlib", "scipy", "sympy", "scikit-learn", "pillow", "beautifulsoup4", "lxml", "networkx", "pytz", "micropip"],
    javascript: ["ES2022 async/await", "fs (virtual /workspace)", "path", "crypto/JSON/Array"]
  },
  cloudLinux: {
    systemCli: ["bash", "git", "curl", "wget", "jq", "ripgrep (rg)", "fd", "tree", "zip", "unzip", "sqlite3", "ffmpeg", "imagemagick", "gcc", "g++", "make"],
    nodeDev: ["node 22", "npm", "pnpm", "typescript (tsc)", "tsx", "esbuild"],
    pythonDataAndDocs: ["numpy", "pandas", "scipy", "matplotlib", "seaborn", "scikit-learn", "sympy", "pillow", "opencv-python-headless", "pypdf", "python-docx", "openpyxl", "python-pptx", "reportlab", "beautifulsoup4", "lxml", "requests", "httpx", "pytest"]
  }
};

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

/** Detect when a Chat prompt wants real terminal / shell / Python / Node execution (never hijacks web search or MCP). */
export function shouldAutoRunTerminalInChat(message) {
  const m = String(message || "").trim();
  if (!m || m.length > 4000) return false;
  if (/^\/terminal(\s|$)/i.test(m)) return true;
  const ml = m.toLowerCase();
  // Never hijack negated requests ("sandbox me mat run karo", "don't run in sandbox")
  if (/\b(mat\s+run|nahi\s+run|nhi\s+run|na\s+run|don'?t\s+run|do\s+not\s+run|not\s+(?:in\s+)?sandbox|no\s+sandbox|bina\s+sandbox|sandbox\s+me(?:in)?\s+mat|sandbox\s+mat|mat\s+chala|nahi\s+chala)\b/.test(ml)) {
    return false;
  }
  if (/\b(web\s*search|google\s*search|online\s*search|latest\s+news|news\s+about|cbse|ncert|icse)\b/.test(ml)) return false;
  // Never hijack ANY connected app / MCP query into Browser Shell sandbox (unless /terminal was explicit)
  if (/\b(cloudflare|github|netlify|vercel|supabase|linear|notion|slack|discord|stripe|sentry|asana|canva|figma|hubspot|zoom|telegram|airtable|dropbox|atlassian|jira|confluence|gmail|google\s*drive|google\s*calendar|mcp|connector|connectors)\b/.test(ml)) {
    return false;
  }
  const hasExplicitTerminal = /\b(terminal|bash|shell|command\s*line|cli)\b/.test(ml) && /\b(run|execute|chala|chalao|open|use|test|check|list|ls|cat|grep|jq|mkdir|echo|python3?|node|pip|script|file|access|hai|kya|do\s+you\s+have)\b/.test(ml);
  const hasRunScript = /\b(run|execute|chala|chalao|test)\b/.test(ml) && /\b(python3?|node(?:\.js)?|script|ls|pwd|cat|grep|jq|awk|sed|find|csv|pandas|numpy|matplotlib|chart|plot|sqlite)\b/.test(ml);
  const hasCodeAction = /\b(pip\s+install|ls\s+-[la]+|mkdir\s+-p|cat\s+>|jq\s+['".]|python3?\s+-c|node\s+-e)\b/.test(ml);
  const hasDataPlot = /\b(plot|chart|graph)\b/.test(ml) && /\b(python|matplotlib|csv|pandas|numpy|data|sales|histogram|bar\s+chart|line\s+chart)\b/.test(ml);
  return hasExplicitTerminal || hasRunScript || hasCodeAction || hasDataPlot;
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
    mode: ep.configured ? "cloud+local" : "local",
    localSandbox: {
      available: true,
      shell: "POSIX-lite + persistent IndexedDB /workspace",
      python: "CPython 3.12 (Pyodide WASM with auto-import packages + matplotlib PNG)",
      javascript: "Sandboxed JS engine with virtual fs & path"
    },
    cloudRuntime: {
      configured: ep.configured,
      host: ep.host,
      hasToken: Boolean(env?.SANDBOX_RUNNER_TOKEN),
      setupFiles: [
        { name: "Modal Starter", detail: "Persistent Volume, Python/Node/ffmpeg/git", file: "sandbox-runner/modal_app.py" },
        { name: "Docker / Oracle VM", detail: "Full Ubuntu Linux container", file: "sandbox-runner/Dockerfile" },
        { name: "Local Termux / PC", detail: "Self-hosted via Cloudflare Tunnel", file: "sandbox-runner/termux-start.sh" }
      ]
    },
    packageCatalog: SANDBOX_PACKAGE_CATALOG,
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
      error: "Cloud Linux runner is not connected. Execute in Local Sandbox or deploy sandbox-runner/ and set SANDBOX_RUNNER_URL."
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

export async function handleTerminalCancel(env, auth, body, corsHeaders = {}) {
  const userId = String(auth?.userId || "").trim();
  if (!userId || userId === "anonymous") {
    return jsonRes({ success: false, code: "USER_REQUIRED", error: "Valid user required" }, 401, corsHeaders);
  }
  const ep = resolveRunnerEndpoints(env);
  if (!ep.configured) {
    return jsonRes({ success: false, code: "CLOUD_RUNNER_NOT_CONFIGURED", error: "Cloud Linux runner is not connected." }, 503, corsHeaders);
  }
  try {
    const headers = { "Content-Type": "application/json" };
    if (env?.SANDBOX_RUNNER_TOKEN) headers.Authorization = "Bearer " + env.SANDBOX_RUNNER_TOKEN;
    const res = await fetch(ep.baseUrl + "/terminal/cancel", {
      method: "POST",
      redirect: "manual",
      headers,
      body: JSON.stringify({
        sessionId: String(body?.sessionId || "default").slice(0, 64),
        userId: userId.slice(0, 64)
      }),
      signal: AbortSignal.timeout(10000)
    });
    const payload = await res.json().catch(() => ({}));
    if (res.status >= 300 && res.status < 400) {
      return jsonRes({ success: false, code: "RUNNER_REDIRECT_BLOCKED", error: "Runner redirects are not followed" }, 502, corsHeaders);
    }
    return jsonRes(payload?.success ? payload : { success: false, error: payload?.error || `Cancel failed with HTTP ${res.status}` }, res.ok ? 200 : 502, corsHeaders);
  } catch (e) {
    return jsonRes({ success: false, code: "RUNNER_FAILED", error: e?.message || String(e) }, 502, corsHeaders);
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
      error: "Cloud runner not connected. Local Sandbox files live in IndexedDB."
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

export async function handleTerminalPreviewStart(env, auth, body, corsHeaders = {}) {
  const userId = String(auth?.userId || "").trim();
  if (!userId || userId === "anonymous") {
    return jsonRes({ success: false, code: "USER_REQUIRED", error: "Valid user required" }, 401, corsHeaders);
  }
  const ep = resolveRunnerEndpoints(env);
  if (!ep.configured) {
    return jsonRes({ success: false, code: "CLOUD_RUNNER_NOT_CONFIGURED", error: "Cloud runner not connected" }, 503, corsHeaders);
  }
  const sessionId = String(body?.sessionId || "default").slice(0, 64);
  const requestedPath = String(body?.path || "").trim();
  if (requestedPath.length > 512) {
    return jsonRes({ success: false, code: "PREVIEW_PATH_TOO_LARGE", error: "Preview path is too long" }, 400, corsHeaders);
  }
  try {
    const headers = { "Content-Type": "application/json" };
    if (env?.SANDBOX_RUNNER_TOKEN) headers.Authorization = "Bearer " + env.SANDBOX_RUNNER_TOKEN;
    const res = await fetch(ep.baseUrl + "/preview/start", {
      method: "POST",
      redirect: "manual",
      headers,
      body: JSON.stringify({ userId: userId.slice(0, 64), sessionId, path: requestedPath }),
      signal: AbortSignal.timeout(15000)
    });
    if (res.status >= 300 && res.status < 400) {
      return jsonRes({ success: false, code: "RUNNER_REDIRECT_BLOCKED", error: "Runner redirects are not followed" }, 502, corsHeaders);
    }
    const payload = await res.json().catch(() => ({}));
    if (!res.ok || payload?.success === false) {
      return jsonRes({ success: false, code: "PREVIEW_UNAVAILABLE", error: String(payload?.error || `Preview runner HTTP ${res.status}`).slice(0, 500) }, res.status === 404 ? 404 : 502, corsHeaders);
    }
    const previewToken = String(payload?.previewToken || "");
    const entry = String(payload?.entry || "");
    if (!/^[A-Za-z0-9_-]{40,60}$/.test(previewToken) || !entry || entry.split("/").some((part) => !part || part === "." || part === "..")) {
      return jsonRes({ success: false, code: "PREVIEW_RESPONSE_INVALID", error: "Runner returned an invalid preview link" }, 502, corsHeaders);
    }
    const encodedEntry = entry.split("/").map(encodeURIComponent).join("/");
    return jsonRes({
      success: true,
      runtime: "cloud",
      previewUrl: `${ep.baseUrl}/preview/${previewToken}/${encodedEntry}`,
      entry,
      expiresAt: Number(payload?.expiresAt) || null,
      schemaVersion: 1
    }, 200, corsHeaders);
  } catch (e) {
    return jsonRes({ success: false, code: "RUNNER_FAILED", error: e?.message || String(e) }, 502, corsHeaders);
  }
}

function parseJsonObject(raw) {
  const s = String(raw || "")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2018\u2019]/g, "'")
    .trim();
  if (!s) return null;
  const tryParse = (str) => {
    try { return JSON.parse(str); } catch {}
    try { return JSON.parse(str.replace(/,\s*([}\]])/g, "$1")); } catch {}
    return null;
  };
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const cand = (fenced ? fenced[1] : s).trim();
  const direct = tryParse(cand);
  if (direct && typeof direct === "object") return direct;
  let start = -1, depth = 0, inStr = false, esc = false;
  for (let i = 0; i < cand.length; i++) {
    const ch = cand[i];
    if (esc) { esc = false; continue; }
    if (ch === "\\") { esc = true; continue; }
    if (ch === '"') { inStr = !inStr; continue; }
    if (inStr) continue;
    if (ch === "{") {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === "}" && depth > 0) {
      depth--;
      if (depth === 0 && start >= 0) {
        const obj = tryParse(cand.slice(start, i + 1));
        if (obj && typeof obj === "object") return obj;
        start = -1;
      }
    }
  }
  return null;
}

export async function handleTerminalPlan(body, runLLM, corsHeaders = {}) {
  const goal = String(body?.goal || body?.message || "").trim();
  if (!goal) {
    return jsonRes({ success: false, code: "GOAL_REQUIRED", error: "goal is required" }, 400, corsHeaders);
  }
  const runtime = body?.runtime === "cloud" ? "cloud" : "browser";
  const availableRuntimes = Array.isArray(body?.availableRuntimes)
    ? body.availableRuntimes.filter((r) => r === "browser" || r === "cloud").slice(0, 2)
    : [runtime];
  const cwd = String(body?.cwd || "/workspace");
  const fileList = Array.isArray(body?.fileList) ? body.fileList.slice(0, 60) : [];
  const history = Array.isArray(body?.history) ? body.history.slice(-10) : [];
  const autoPackages = body?.autoPackages !== false;

  // The terminal trace is useful for inspection, but the chat answer must also
  // explain what the actual commands did. Build that answer only from captured
  // execution results, never from the proposed plan.
  if (body?.summarize === true) {
    if (!history.length) {
      return jsonRes({ success: true, done: true, message: "No commands were run.", schemaVersion: 2 }, 200, corsHeaders);
    }
    const evidence = history.map((h, i) => ({
      step: i + 1,
      command: String(h?.command || "").slice(0, 300),
      exitCode: h?.exitCode !== null && h?.exitCode !== undefined && Number.isFinite(Number(h.exitCode)) ? Number(h.exitCode) : null,
      stdout: String(h?.stdout || "").slice(0, 2200),
      stderr: String(h?.stderr || "").slice(0, 1000)
    }));
    const executionNote = String(body?.executionNote || "").slice(0, 1000);
    const prompt = `Summarize this terminal task for the user in their language. Use only the execution evidence below. State what succeeded, what failed (including non-zero exit codes), and the most useful output. Do not claim a test, file change, or deployment happened unless the evidence shows it. Include the execution note when it describes a blocked or unfinished step. Be concise and do not repeat the full transcript.\n\nTask: ${goal.slice(0, 1200)}\nRuntime: ${runtime}\nExecution note: ${executionNote || "none"}\nExecution evidence (JSON):\n${JSON.stringify(evidence)}`;
    try {
      const out = await runLLM(prompt);
      const summary = String(typeof out === "string" ? out : (out?.result || out?.text || "")).trim();
      if (summary) return jsonRes({ success: true, done: true, message: summary.slice(0, 6000), schemaVersion: 2 }, 200, corsHeaders);
    } catch (e) {
      console.error("terminal result summary", e?.message || e);
    }
    const last = evidence[evidence.length - 1];
    const output = String(last.stdout || last.stderr || "").trim().slice(0, 700);
    const failed = evidence.filter((h) => h.exitCode !== 0);
    return jsonRes({
      success: true,
      done: true,
      message: `${evidence.length} command${evidence.length === 1 ? "" : "s"} ran in ${runtime === "cloud" ? "Cloud Linux" : "Local Sandbox"}. ${failed.length ? `${failed.length} command${failed.length === 1 ? "" : "s"} failed; the last exit code was ${last.exitCode}.` : "All commands exited successfully."}${output ? `\n\nLast output:\n\n\`${output.replace(/`/g, "'")}\`` : ""}`,
      schemaVersion: 2
    }, 200, corsHeaders);
  }

  const envDesc = runtime === "cloud"
    ? "Ubuntu Linux container (bash, python3, pip, node 22, npm, pnpm, tsx, tsc, esbuild, git, curl, wget, jq, rg, fd, tree, sqlite3, ffmpeg, imagemagick, gcc/g++, make; Python: numpy, pandas, scipy, matplotlib, seaborn, scikit-learn, sympy, pillow, opencv, pypdf, python-docx, openpyxl, python-pptx, reportlab, bs4, lxml, requests, httpx, pytest). Keep commands non-interactive."
    : `Integrated Local Sandbox at /workspace (persistent IndexedDB). Commands: ls, cd, pwd, cat (with heredocs cat > file << 'EOF' ... EOF), echo, printf, touch, mkdir -p, rm, cp, mv, tee, head, tail, wc, grep, find, sort, uniq, cut, tr, sed, awk, jq, diff, stat, tree, base64, sha256sum, date, env, export, node (JS with fs/path), python3 (real CPython 3.12 Pyodide WASM${autoPackages ? " with auto-loaded numpy/pandas/matplotlib/scipy/sympy/scikit-learn/pillow/bs4/lxml/sqlite3" : ""}), pip install <pure-py-pkg>. Matplotlib charts are automatically captured as inline PNGs when plotted or saved to /workspace/*.png. Native Linux binaries (apt, git, ffmpeg, gcc) require Cloud Linux.`;

  const histText = history.length
    ? history.map((h, i) => `Step ${i + 1}:\n$ ${h.command}\nexit=${h.exitCode}\nstdout: ${String(h.stdout || "").slice(0, 1500)}\nstderr: ${String(h.stderr || "").slice(0, 700)}`).join("\n\n")
    : "(No commands executed yet)";

  const prompt = `You are NEXUS Terminal Agent — an adaptive autonomous engineering runtime.

Runtime: ${runtime === "cloud" ? "Cloud Linux Container" : "Local Sandbox"}
Environment: ${envDesc}
Available runtimes: ${availableRuntimes.join(", ")}
Current cwd: ${cwd}
Workspace files: ${fileList.length ? fileList.join(", ") : "(empty)"}

User request: "${goal.slice(0, 1800)}"

Execution history so far:
${histText}

Rules:
- Emit ONE concrete shell command per turn to perform, verify, or debug the task.
- Choose "runtime" for the command: use "cloud" for native Linux tools, repositories, package managers, builds, media processing, GCC, or Docker; use "browser" for quick POSIX-lite, Python data analysis, JavaScript, file edits, and offline tasks.
- Re-evaluate runtime after actual output. Never repeat a command that already failed unchanged.
- When a command fails, diagnose stderr/exit code, choose a corrective command, and verify success instead of stopping.
- Prefer non-interactive commands and verification commands (test, build, inspect, diff, status).
- Keep commands scoped to /workspace and never weaken safety controls.
- Use heredocs (\`cat > script.py << 'EOF'\\n...\\nEOF\`) when creating multi-line scripts or files.
- If a command exits non-zero, read stderr carefully and fix it in the next command.
- Only when real tool output confirms the task is complete (or honestly impossible in this runtime), set "done": true, "command": null, and write a crisp, well-structured Markdown answer in "message" matching the user's exact language (English, Hindi, or Hinglish).
- Never invent output that hasn't been executed, and NEVER say you lack terminal access.
- Return ONLY a valid JSON object (no markdown fences):
{"done":false,"runtime":"browser|cloud","thought":"brief step rationale","command":"exact shell command or null","nextAction":"inspect|execute|verify|fix","message":"final Markdown answer if done, else short progress note"}`;

  let parsed = null;
  let rawText = "";
  try {
    const out = await runLLM(prompt);
    rawText = String(typeof out === "string" ? out : (out?.result || out?.text || "")).trim();
    parsed = parseJsonObject(rawText);
  } catch (e) {
    return jsonRes({ success: false, error: e?.message || "Planner failed" }, 502, corsHeaders);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || typeof parsed.done !== "boolean") {
    return jsonRes({
      success: false,
      code: "TERMINAL_PLAN_INVALID",
      error: "Terminal planner returned an invalid plan. No command was executed.",
      schemaVersion: 2
    }, 502, corsHeaders);
  }
  const done = parsed.done;
  const command = done ? null : String(parsed.command || "").trim();
  if (!done && !command) {
    return jsonRes({
      success: false,
      code: "TERMINAL_PLAN_INVALID",
      error: "Terminal planner did not provide a command or a completion state. No command was executed.",
      schemaVersion: 2
    }, 502, corsHeaders);
  }
  if (command && command.length > 20000) {
    return jsonRes({
      success: false,
      code: "TERMINAL_PLAN_INVALID",
      error: "Terminal planner command exceeds the 20000 character limit. No command was executed.",
      schemaVersion: 2
    }, 502, corsHeaders);
  }
  const cls = command ? classifyTerminalCommand(command) : { risk: "safe", reason: "" };
  const recommendedRuntime = parsed.runtime === "cloud" && availableRuntimes.includes("cloud")
    ? "cloud"
    : parsed.runtime === "browser" && availableRuntimes.includes("browser")
      ? "browser"
      : runtime;
  return jsonRes({
    success: true,
    done,
    runtime: recommendedRuntime,
    thought: String(parsed.thought || "").slice(0, 300),
    command,
    nextAction: ["inspect", "execute", "verify", "fix"].includes(parsed.nextAction) ? parsed.nextAction : (done ? "verify" : "execute"),
    risk: cls.risk,
    riskReason: cls.reason,
    needsApproval: cls.risk === "dangerous",
    blocked: cls.risk === "blocked",
    message: String(parsed.message || "").slice(0, 6000),
    schemaVersion: 2
  }, 200, corsHeaders);
}

/**
 * Isolated opaque-origin HTML served at GET /terminal-runtime.
 * CSP: sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' https://cdn.jsdelivr.net; connect-src https://cdn.jsdelivr.net https://pypi.org https://files.pythonhosted.org; worker-src blob:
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
      throw new Error("Local Sandbox JS supports built-in 'fs' and 'path' only (missing: " + mod + "). Connect Cloud Linux for full npm packages.");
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
      fsOps: fsOps,
      images: []
    });
  }

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement("script");
      s.src = src;
      s.crossOrigin = "anonymous";
      s.onload = resolve;
      s.onerror = function () { reject(new Error("Failed to load Python runtime from CDN. Check connectivity or switch to Cloud Linux.")); };
      document.head.appendChild(s);
    });
  }

  async function ensurePyodide(id) {
    if (!pyodidePromise) {
      pyodidePromise = (async function () {
        post({ type: "nx_rt_progress", id: id, text: "Initializing Python 3.12 runtime…" });
        await loadScript(PYODIDE_URL);
        var py = await globalThis.loadPyodide({ indexURL: PYODIDE_INDEX });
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

  function walkFs(FS, root, textMap, pngList) {
    var entries;
    try { entries = FS.readdir(root); } catch (e) { return; }
    for (var i = 0; i < entries.length; i++) {
      var name = entries[i];
      if (name === "." || name === "..") continue;
      var full = (root === "/" ? "" : root) + "/" + name;
      var st;
      try { st = FS.stat(full); } catch (e) { continue; }
      if (FS.isDir(st.mode)) {
        walkFs(FS, full, textMap, pngList);
      } else if (/\\.(png|jpg|jpeg|webp)$/i.test(name)) {
        try {
          var bytes = FS.readFile(full);
          if (bytes && bytes.length <= 3 * 1024 * 1024) {
            var bin = "";
            for (var j = 0; j < bytes.length; j++) bin += String.fromCharCode(bytes[j]);
            var mime = /\\.jpg|\\.jpeg$/i.test(name) ? "image/jpeg" : /\\.webp$/i.test(name) ? "image/webp" : "image/png";
            pngList.push({ name: name, path: full, dataUrl: "data:" + mime + ";base64," + btoa(bin) });
          }
        } catch (e) {}
      } else {
        try { textMap[full] = FS.readFile(full, { encoding: "utf8" }); } catch (e) {}
      }
    }
  }

  async function runPy(msg) {
    var stdout = "";
    var stderr = "";
    var exitCode = 0;
    var fsOps = [];
    var images = [];
    try {
      var py = await ensurePyodide(msg.id);
      if (msg.pipPackage) {
        post({ type: "nx_rt_progress", id: msg.id, text: "Installing " + msg.pipPackage + "…" });
        await py.loadPackage("micropip");
        var micropip = py.pyimport("micropip");
        await micropip.install(msg.pipPackage);
        post({ type: "nx_rt_result", id: msg.id, stdout: "Successfully installed " + msg.pipPackage + "\\n", stderr: "", exitCode: 0, fsOps: [], images: [] });
        return;
      }
      var codeStr = String(msg.code || "");
      if (msg.autoPackages !== false) {
        try {
          post({ type: "nx_rt_progress", id: msg.id, text: "Checking Python packages…" });
          await py.loadPackagesFromImports(codeStr);
        } catch (pkgErr) {}
      }
      var FS = py.FS;
      ensureDir(FS, "/workspace");
      ensureDir(FS, "/home/user");
      var before = Object.assign({}, msg.files || {});
      Object.keys(before).forEach(function (fp) {
        if (/\\.(png|jpg|jpeg|webp)$/i.test(fp)) return;
        var dir = fp.slice(0, fp.lastIndexOf("/")) || "/";
        ensureDir(FS, dir);
        try { FS.writeFile(fp, before[fp], { encoding: "utf8" }); } catch (e) {}
      });
      var cwd = msg.cwd || "/workspace";
      ensureDir(FS, cwd);
      py.globals.set("__nx_code__", codeStr);
      py.globals.set("__nx_cwd__", cwd);
      py.globals.set("__nx_args__", py.toPy(msg.args || []));
      py.globals.set("__nx_stdin__", String(msg.stdin || ""));
      var resJson = await py.runPythonAsync(
        "import io, os, sys, json, traceback, base64\\n" +
        "os.environ['MPLBACKEND'] = 'Agg'\\n" +
        "os.chdir(__nx_cwd__)\\n" +
        "sys.argv = ['python3'] + list(__nx_args__)\\n" +
        "_in = io.StringIO(__nx_stdin__)\\n" +
        "_out = io.StringIO()\\n" +
        "_err = io.StringIO()\\n" +
        "_old_in, _old_out, _old_err = sys.stdin, sys.stdout, sys.stderr\\n" +
        "sys.stdin, sys.stdout, sys.stderr = _in, _out, _err\\n" +
        "_ec = 0\\n" +
        "_figs = []\\n" +
        "try:\\n" +
        "    exec(compile(__nx_code__, '<nexus-terminal>', 'exec'), {'__name__': '__main__'})\\n" +
        "    if 'matplotlib.pyplot' in sys.modules:\\n" +
        "        _plt = sys.modules['matplotlib.pyplot']\\n" +
        "        for _idx, _fn in enumerate(_plt.get_fignums()):\\n" +
        "            _buf = io.BytesIO()\\n" +
        "            _plt.figure(_fn).savefig(_buf, format='png', bbox_inches='tight', dpi=150)\\n" +
        "            _figs.append({'name': f'chart_{_idx+1}.png', 'dataUrl': 'data:image/png;base64,' + base64.b64encode(_buf.getvalue()).decode('ascii')})\\n" +
        "        _plt.close('all')\\n" +
        "except SystemExit as _se:\\n" +
        "    _ec = int(_se.code) if isinstance(_se.code, int) else (0 if _se.code is None else 1)\\n" +
        "except Exception:\\n" +
        "    traceback.print_exc(file=_err)\\n" +
        "    _ec = 1\\n" +
        "finally:\\n" +
        "    sys.stdin, sys.stdout, sys.stderr = _old_in, _old_out, _old_err\\n" +
        "json.dumps({'stdout': _out.getvalue(), 'stderr': _err.getvalue(), 'exitCode': _ec, 'figs': _figs})"
      );
      var parsed = JSON.parse(resJson);
      stdout = parsed.stdout || "";
      stderr = parsed.stderr || "";
      exitCode = parsed.exitCode || 0;
      if (Array.isArray(parsed.figs)) {
        parsed.figs.forEach(function (fg) { images.push(fg); });
      }

      var after = {};
      var diskPngs = [];
      walkFs(FS, "/workspace", after, diskPngs);
      diskPngs.forEach(function (dp) {
        if (!images.some(function (im) { return im.name === dp.name; })) images.push(dp);
      });
      Object.keys(after).forEach(function (fp) {
        if (before[fp] !== after[fp]) fsOps.push({ op: "write", path: fp, content: after[fp] });
      });
      Object.keys(before).forEach(function (fp) {
        if (fp.indexOf("/workspace/") === 0 && !/\\.(png|jpg|jpeg|webp)$/i.test(fp) && !Object.prototype.hasOwnProperty.call(after, fp)) {
          fsOps.push({ op: "delete", path: fp });
        }
      });
    } catch (e) {
      stderr = (e && e.message) ? e.message : String(e);
      exitCode = 1;
    }
    post({ type: "nx_rt_result", id: msg.id, stdout: stdout, stderr: stderr, exitCode: exitCode, fsOps: fsOps, images: images });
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
