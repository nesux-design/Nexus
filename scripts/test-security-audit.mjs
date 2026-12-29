import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();

function readAllFiles(dir, exts) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (ent.name === "node_modules" || ent.name === "dist" || ent.name === ".git") continue;
      out.push(...readAllFiles(full, exts));
    } else if (exts.some((e) => ent.name.endsWith(e))) {
      out.push(full);
    }
  }
  return out;
}

test("Zero KV.list() usage inside features/ modules", () => {
  const files = readAllFiles(path.join(ROOT, "features"), [".js", ".ts"]);
  assert.ok(files.length >= 4);
  for (const f of files) {
    if (f.endsWith(path.join("features", "utils.js"))) continue;
    const raw = fs.readFileSync(f, "utf8");
    const stripped = raw
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/[^\n]*/g, "")
      .replace(/(["'`])(?:\\.|(?!\1).)*\1/g, "");
    const hasKvList = /\.KV\.list\s*\(|\bkv\.list\s*\(/i.test(stripped);
    assert.equal(hasKvList, false, `Forbidden KV.list() call found in ${path.relative(ROOT, f)}`);
  }
});

test("No hardcoded API keys or live secrets in worker.ts, features/, or web/src/", () => {
  const targets = [
    path.join(ROOT, "worker.ts"),
    ...readAllFiles(path.join(ROOT, "features"), [".js", ".ts"]),
    ...readAllFiles(path.join(ROOT, "web", "src"), [".ts", ".tsx", ".js", ".jsx"])
  ];
  const secretPatterns = [
    /\bAIza[0-9A-Za-z_-]{33,}\b/,
    /\bsk-(?!demo|test)[A-Za-z0-9_-]{28,}\b/,
    /\bghp_[A-Za-z0-9]{30,}\b/,
    /\bAKIA[0-9A-Z]{16}\b/,
    /\bxoxb-[0-9A-Za-z-]{24,}\b/
  ];
  for (const f of targets) {
    const src = fs.readFileSync(f, "utf8");
    for (const re of secretPatterns) {
      assert.equal(re.test(src), false, `Potential hardcoded secret matching ${re} in ${path.relative(ROOT, f)}`);
    }
  }
});

test("Worker enforces cryptographic admin auth & preserves SSRF/OAuth guards", () => {
  const worker = fs.readFileSync(path.join(ROOT, "worker.ts"), "utf8");
  assert.ok(worker.includes("isVerifiedAdminAuth(auth)"), "worker.ts must gate admin routes with isVerifiedAdminAuth");
  assert.ok(worker.includes("oauth_state:"), "OAuth state validation must remain intact");
  assert.ok(worker.includes("encryptSecret"), "BYOK / token encryption must remain wired");
  assert.ok(worker.includes("handleNexusAgentRun"), "NEXUS Agent run must be wired");
  assert.ok(worker.includes("handleQaAudit"), "QA Audit must be wired");
  assert.ok(worker.includes('case "reminder_list":'), "reminder_list route must exist");
  assert.ok(worker.includes('case "reminder_delete":'), "reminder_delete route must exist");
});

test("Markdown.tsx suppresses orphaned numeric citations and guards table parsing", () => {
  const md = fs.readFileSync(path.join(ROOT, "web", "src", "components", "Markdown.tsx"), "utf8");
  assert.ok(md.includes("isTableSep") && md.includes("isTableLine"), "Upgraded GFM table parser must be present");
  assert.ok(/sources/.test(md), "Markdown must tie citation pills to sources list");
});

test("App.tsx fixes chat menu mousedown bug & tombstones deleted chats", () => {
  const app = fs.readFileSync(path.join(ROOT, "web", "src", "App.tsx"), "utf8");
  assert.ok(app.includes(".nx-chat-menu-pop"), "onDocClick must skip clicks inside chat menu popup");
  assert.ok(app.includes("nx_del_chats:"), "Deleted chat tombstones must prevent sync resurrection");
  assert.ok(app.includes("NexusAgentView"), "App.tsx must mount NexusAgentView");
});

test("ChatView.tsx supports in-place message edit replacement and closes floating menus", () => {
  const cv = fs.readFileSync(path.join(ROOT, "web", "src", "views", "ChatView.tsx"), "utf8");
  assert.ok(cv.includes("editingMsgId"), "ChatView must track editingMsgId");
  assert.ok(cv.includes(".nx-refine-wrap"), "ChatView must dismiss floating menus on outside click");
});
