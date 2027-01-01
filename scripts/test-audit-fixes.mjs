import assert from "node:assert/strict";
import fs from "node:fs";
import { MCP_GATEWAY_CONNECTORS, getMcpConnector } from "../mcp-gateway-connectors.js";
import { matchMcpFromMessage, loadMcpToolsForUser } from "../mcp-client.js";
import { saveSkillV2, tryInstallSkillFromChat, parseSkillMarkdown, NEXUS_SKILL_CATALOG } from "../features/claude-memory-skills.js";

function makeMockKV() {
  const store = new Map();
  return {
    async get(k, opts) {
      const v = store.get(k);
      if (v === undefined) return null;
      return opts?.type === "json" ? JSON.parse(v) : v;
    },
    async put(k, v) { store.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
    async delete(k) { store.delete(k); }
  };
}

let passed = 0;
async function run(name, fn) {
  await fn();
  passed++;
  console.log(`  PASS: ${name}`);
}

await run("MCP_GATEWAY_CONNECTORS includes all newly added remote MCPs", async () => {
  for (const id of ["perplexity", "firecrawl", "twentyFirst", "higgsfield", "context7", "deepwiki", "exa", "huggingface", "cloudflareDocs"]) {
    const c = getMcpConnector(id);
    assert.ok(c, `Missing ${id} in MCP_GATEWAY_CONNECTORS`);
    assert.match(c.mcpUrl, /^https:\/\//);
  }
});

await run("matchMcpFromMessage matches custom MCP by connectorName and new built-in MCPs", async () => {
  const customHit = matchMcpFromMessage("search react hooks using my docs server", [
    { connector: "custom/my-docs-1234", connectorName: "My Docs Server", name: "search_docs", description: "Search documentation" }
  ]);
  assert.ok(customHit, "Expected custom MCP match");
  assert.equal(customHit.connector, "custom/my-docs-1234");
  assert.equal(customHit.name, "search_docs");

  const pplxHit = matchMcpFromMessage("use perplexity to research cloudflare workers", [
    { connector: "perplexity", name: "perplexity_research", description: "Run deep research on Perplexity" }
  ]);
  assert.ok(pplxHit, "Expected Perplexity MCP match");
  assert.equal(pplxHit.connector, "perplexity");
});

await run("loadMcpToolsForUser includes open/unknown custom MCPs", async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.endsWith("/connectors")) return Response.json({ connectors: [] });
    if (u.endsWith("/custom-mcp")) {
      return Response.json({
        connectors: [{ id: "open-books-1", name: "Books MCP", url: "https://books.example/mcp", authMode: "unknown", connected: false }]
      });
    }
    if (u.includes("/gateway/custom/open-books-1/tools")) {
      return Response.json({ tools: [{ name: "find_book", description: "Find books by title" }] });
    }
    return Response.json({});
  };
  try {
    const pack = await loadMcpToolsForUser({ NEXUS_INTERNAL_AUTH_SECRET: "test-secret" }, "user-1", { limit: 6, message: "find books" });
    assert.equal(pack.tools.length, 1);
    assert.equal(pack.tools[0].connector, "custom/open-books-1");
    assert.equal(pack.tools[0].name, "find_book");
  } finally {
    globalThis.fetch = origFetch;
  }
});

await run("tryInstallSkillFromChat installs library skill via /install-skill and Hinglish", async () => {
  const env = { KV: makeMockKV() };
  const auth = { userId: "user-skill-1" };

  const r1 = await tryInstallSkillFromChat(env, auth, "/install-skill code-review");
  assert.equal(r1?.handled, true);
  assert.equal(r1?.success, true);
  assert.equal(r1?.skill?.slashCommand, "code-review");

  const r2 = await tryInstallSkillFromChat(env, auth, "debugging skill install karo");
  assert.equal(r2?.handled, true);
  assert.equal(r2?.success, true);
  assert.equal(r2?.skill?.slashCommand, "debugging");

  const r3 = await tryInstallSkillFromChat(env, auth, "install this skill:\n---\nname: Fast Reviewer\ndescription: Quick review\nslashCommand: fast-rev\n---\nAlways check edge cases first.");
  assert.equal(r3?.handled, true);
  assert.equal(r3?.success, true);
  assert.equal(r3?.skill?.name, "Fast Reviewer");
  assert.equal(r3?.skill?.slashCommand, "fast-rev");

  const normalChat = await tryInstallSkillFromChat(env, auth, "what is the capital of France?");
  assert.equal(normalChat, null);
});

await run("saveSkillV2 retains more than 40 skills (supports 100-skill library & ZIP imports)", async () => {
  const env = { KV: makeMockKV() };
  const auth = { userId: "user-bulk" };
  for (let i = 1; i <= 55; i++) {
    const res = await saveSkillV2(env, auth, { name: `Skill ${i}`, instructions: `Follow rule ${i}` });
    const d = await res.json();
    assert.equal(d.success, true);
  }
  const idx = await env.KV.get("skills:user-bulk", { type: "json" });
  assert.equal(idx.length, 55);
});

await run("Brand hygiene: zero competitor leaks in skill library UI & shadcn setup hint", async () => {
  assert.equal(NEXUS_SKILL_CATALOG.length, 100);
  const autoView = fs.readFileSync(new URL("../web/src/views/AutomateView.tsx", import.meta.url), "utf8");
  assert.ok(!/Claude-style/i.test(autoView), "AutomateView.tsx still contains competitor brand string");
  const connectView = fs.readFileSync(new URL("../web/src/views/ConnectView.tsx", import.meta.url), "utf8");
  assert.ok(!/GitHub Copilot:/i.test(connectView), "ConnectView.tsx still contains GitHub Copilot hint");
});

console.log(`\nALL ${passed} AUDIT REGRESSION TESTS PASSED!`);
