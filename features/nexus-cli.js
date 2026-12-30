/**
 * NEXUS Agent Terminal CLI Generator
 * - Zero-dependency Node.js CLI served live from /cli/nexus.mjs
 * - One-line installers served from /cli/install.sh (Termux/Linux/macOS) & /cli/install.ps1 (Windows)
 * - Displays the exact NEXUS Agent computer block-art logo inside terminal.
 */

export const NEXUS_CLI_ASCII_LOGO = [
  "    ╭────────────────╮",
  "    │    ██    ██    │",
  "    │    ██    ██    │",
  "    ╰────────────────╯",
  "  ━━━━━━━━━━━━━━━━━━━━━━"
].join("\n");

export function renderNexusCliScript(origin = "https://nexus-a1.apikeyakhilka.workers.dev") {
  const cleanOrigin = String(origin || "https://nexus-a1.apikeyakhilka.workers.dev").replace(/\/+$/, "");
  return `#!/usr/bin/env node
/**
 * NEXUS Agent CLI — Autonomous Terminal Coding Studio
 * Runs on Node.js 18+ across Android Termux, Linux, macOS, and Windows.
 */
import readline from "node:readline";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execSync } from "node:child_process";

const DEFAULT_API = ${JSON.stringify(cleanOrigin + "/api")};
const CONFIG_PATH = path.join(os.homedir(), ".nexus-cli.json");
const C = {
  reset: "\\x1b[0m",
  bold: "\\x1b[1m",
  dim: "\\x1b[2m",
  accent: "\\x1b[38;2;217;119;87m",
  cyan: "\\x1b[36m",
  green: "\\x1b[32m",
  yellow: "\\x1b[33m",
  red: "\\x1b[31m"
};

const LOGO = [
  "    ╭────────────────╮",
  "    │    ██    ██    │",
  "    │    ██    ██    │",
  "    ╰────────────────╯",
  "  ━━━━━━━━━━━━━━━━━━━━━━"
].join("\\n");

function loadConfig() {
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      return { endpoint: DEFAULT_API, mode: "agent", ...JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8")) };
    }
  } catch {}
  return { endpoint: DEFAULT_API, mode: "agent", userId: "", token: "" };
}

function saveConfig(cfg) {
  try { fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2), { mode: 0o600 }); } catch {}
}

function listFiles(dir = process.cwd()) {
  try {
    return fs.readdirSync(dir)
      .filter((f) => f !== "node_modules" && f !== ".git")
      .slice(0, 40);
  } catch {
    return [];
  }
}

function printBanner(cfg) {
  console.log("");
  console.log(C.accent + C.bold + LOGO + C.reset);
  console.log("  " + C.bold + "NEXUS Agent CLI" + C.reset + C.dim + " v1.0.0  ·  " + cfg.mode.toUpperCase() + " mode" + C.reset);
  console.log("  " + C.dim + "cwd: " + process.cwd() + C.reset);
  console.log("  " + C.dim + "Type /help for commands, /login to link your account, /exit to quit." + C.reset);
  console.log("");
}

async function askNexus(cfg, sessionId, message, modeOverride) {
  const mode = modeOverride || cfg.mode || "ask";
  const prefixMap = {
    plan: "[PLAN MODE — Crisp architecture & step-by-step checklist first.]\\n\\n",
    agent: "[AGENT MODE — Give concrete runnable commands, minimal diffs, and verification steps.]\\n\\n",
    review: "[CODE REVIEW MODE — Audit Correctness, Security, Performance, and Maintainability.]\\n\\n"
  };
  const payload = {
    action: "chat",
    sessionId,
    message: (prefixMap[mode] || "") + message,
    mode: "chat",
    workspaceFiles: listFiles()
  };
  const headers = { "Content-Type": "application/json" };
  if (cfg.userId) headers["X-User-ID"] = cfg.userId;
  if (cfg.token) headers["Authorization"] = "Bearer " + cfg.token;
  const res = await fetch(cfg.endpoint || DEFAULT_API, {
    method: "POST",
    headers,
    body: JSON.stringify(payload)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || ("HTTP " + res.status));
  }
  return data.response || data.consensus || JSON.stringify(data, null, 2);
}

async function main() {
  const cfg = loadConfig();
  const sessionId = "cli_" + Date.now().toString(36);
  const args = process.argv.slice(2);

  if (args[0] === "--version" || args[0] === "-v") {
    console.log("nexus-agent-cli 1.0.0");
    return;
  }
  if (args[0] === "--logo") {
    console.log(LOGO);
    return;
  }
  if (args[0] === "-p" && args.slice(1).length) {
    const q = args.slice(1).join(" ");
    console.log(await askNexus(cfg, sessionId, q));
    return;
  }
  if (args.length && !args[0].startsWith("-")) {
    const q = args.join(" ");
    console.log(await askNexus(cfg, sessionId, q));
    return;
  }

  printBanner(cfg);
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: C.accent + "nexus> " + C.reset });
  rl.prompt();

  rl.on("line", async (line) => {
    const input = line.trim();
    if (!input) { rl.prompt(); return; }
    if (input === "/exit" || input === "/quit") { rl.close(); return; }
    if (input === "/clear") { console.clear(); printBanner(cfg); rl.prompt(); return; }
    if (input === "/help") {
      console.log(C.bold + "\\nCommands:" + C.reset);
      console.log("  /ask <msg>       Quick Q&A");
      console.log("  /plan <msg>      Architecture & checklist before coding");
      console.log("  /agent <msg>     Autonomous coding & command mode");
      console.log("  /review <msg>    Security & quality review");
      console.log("  /mode <m>        Set default mode (ask|plan|agent|review)");
      console.log("  /ls [dir]        List local files");
      console.log("  /read <file>     Preview local file");
      console.log("  /run <cmd>       Execute local shell command");
      console.log("  /login           Configure NEXUS endpoint, User ID & token");
      console.log("  /clear           Clear screen & reprint logo");
      console.log("  /exit            Quit CLI\\n");
      rl.prompt();
      return;
    }
    if (input === "/ls" || input.startsWith("/ls ")) {
      const target = input.slice(3).trim() || process.cwd();
      console.log(listFiles(target).join("  ") || "(empty)");
      rl.prompt();
      return;
    }
    if (input.startsWith("/read ")) {
      const fp = path.resolve(process.cwd(), input.slice(6).trim());
      try {
        console.log(C.dim + "--- " + fp + " ---" + C.reset);
        console.log(fs.readFileSync(fp, "utf8").slice(0, 8000));
      } catch (e) { console.log(C.red + "Read error: " + e.message + C.reset); }
      rl.prompt();
      return;
    }
    if (input.startsWith("/run ")) {
      const cmd = input.slice(5).trim();
      try {
        const out = execSync(cmd, { encoding: "utf8", stdio: "pipe", timeout: 30000 });
        if (out) process.stdout.write(out);
      } catch (e) {
        if (e.stdout) process.stdout.write(String(e.stdout));
        if (e.stderr) process.stderr.write(C.red + String(e.stderr) + C.reset);
      }
      rl.prompt();
      return;
    }
    if (input.startsWith("/mode ")) {
      const m = input.slice(6).trim().toLowerCase();
      if (["ask", "plan", "agent", "review"].includes(m)) {
        cfg.mode = m;
        saveConfig(cfg);
        console.log(C.green + "Mode set to " + m.toUpperCase() + C.reset);
      } else {
        console.log(C.yellow + "Use: ask | plan | agent | review" + C.reset);
      }
      rl.prompt();
      return;
    }
    if (input === "/login") {
      rl.question("User ID / email: ", (u) => {
        cfg.userId = u.trim();
        rl.question("Auth token (optional, press Enter to skip): ", (t) => {
          cfg.token = t.trim();
          saveConfig(cfg);
          console.log(C.green + "Saved to " + CONFIG_PATH + C.reset);
          rl.prompt();
        });
      });
      return;
    }

    let modeOverride = null;
    let promptText = input;
    for (const m of ["ask", "plan", "agent", "review"]) {
      if (input.startsWith("/" + m + " ")) {
        modeOverride = m;
        promptText = input.slice(m.length + 2).trim();
        break;
      }
    }

    process.stdout.write(C.dim + "Thinking…" + C.reset + "\\r");
    try {
      const reply = await askNexus(cfg, sessionId, promptText, modeOverride);
      process.stdout.write(" ".repeat(20) + "\\r");
      console.log("\\n" + reply + "\\n");
    } catch (e) {
      console.log("\\n" + C.red + "Error: " + (e.message || e) + C.reset + "\\n");
    }
    rl.prompt();
  });

  rl.on("close", () => {
    console.log(C.dim + "\\nGoodbye from NEXUS Agent." + C.reset);
    process.exit(0);
  });
}

main().catch((e) => {
  console.error(C.red + (e?.message || e) + C.reset);
  process.exit(1);
});
`;
}

export function renderNexusInstallSh(origin = "https://nexus-a1.apikeyakhilka.workers.dev") {
  const cleanOrigin = String(origin || "https://nexus-a1.apikeyakhilka.workers.dev").replace(/\/+$/, "");
  return `#!/usr/bin/env sh
set -eu

if [ -n "\${PREFIX:-}" ] && [ -d "\${PREFIX}/bin" ]; then
  BIN_DIR="\${PREFIX}/bin"
else
  BIN_DIR="\${HOME}/.local/bin"
  mkdir -p "\${BIN_DIR}"
fi

TARGET="\${BIN_DIR}/nexus"
echo "Downloading NEXUS Agent CLI to \${TARGET}..."
curl -fsSL "${cleanOrigin}/cli/nexus.mjs" -o "\${TARGET}"
chmod +x "\${TARGET}"

cat << 'EOF'

    ╭────────────────╮
    │    ██    ██    │
    │    ██    ██    │
    ╰────────────────╯
  ━━━━━━━━━━━━━━━━━━━━━━
  NEXUS Agent CLI installed!

EOF

echo "Run: nexus"
if ! command -v node >/dev/null 2>&1; then
  echo "Note: Node.js 18+ is required (Termux: pkg install nodejs | macOS: brew install node)."
fi
if [ "\${BIN_DIR}" = "\${HOME}/.local/bin" ]; then
  echo "Ensure \${HOME}/.local/bin is in your PATH."
fi
`;
}

export function renderNexusInstallPs1(origin = "https://nexus-a1.apikeyakhilka.workers.dev") {
  const cleanOrigin = String(origin || "https://nexus-a1.apikeyakhilka.workers.dev").replace(/\/+$/, "");
  return `$ErrorActionPreference = "Stop"
$dir = Join-Path $HOME ".nexus\\bin"
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$script = Join-Path $dir "nexus.mjs"
Invoke-WebRequest -Uri "${cleanOrigin}/cli/nexus.mjs" -OutFile $script
$cmd = Join-Path $dir "nexus.cmd"
"@echo off\`r\`nnode \`"$script\`" %*" | Set-Content -Path $cmd -Encoding ASCII
Write-Host ""
Write-Host "    ╭────────────────╮"
Write-Host "    │    ██    ██    │"
Write-Host "    │    ██    ██    │"
Write-Host "    ╰────────────────╯"
Write-Host "  ━━━━━━━━━━━━━━━━━━━━━━"
Write-Host "  NEXUS Agent CLI installed to $dir"
Write-Host "  Add $dir to PATH, then run: nexus"
`;
}
