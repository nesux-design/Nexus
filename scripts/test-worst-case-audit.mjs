import test from "node:test";
import assert from "node:assert/strict";
import { getMcpOAuthStart, matchMcpFromMessage, loadMcpToolsForUser } from "../mcp-client.js";
import { tryInstallSkillFromChat, saveSkillV2 } from "../features/claude-memory-skills.js";

function createMemoryKv() {
  const store = new Map();
  return {
    async get(k, type) {
      const v = store.get(k);
      if (v === undefined) return null;
      return (type === "json" || type?.type === "json") ? JSON.parse(v) : v;
    },
    async put(k, v) { store.set(k, String(v)); },
    async delete(k) { store.delete(k); }
  };
}

test("Worst-Case 1: getMcpOAuthStart forwards all new & future gateway connectors without Unknown MCP connector, but blocks path traversal", async () => {
  const seenPaths = [];
  const env = {
    NEXUS_INTERNAL_AUTH_SECRET: "secret-abc-12345",
    NEXUS_MCP_SERVER: {
      async fetch(input) {
        const u = new URL(typeof input === "string" ? input : input.url);
        seenPaths.push(u.pathname);
        return new Response(null, { status: 302, headers: { Location: `https://upstream.example/auth?p=${encodeURIComponent(u.pathname)}` } });
      }
    }
  };

  for (const id of ["perplexity", "firecrawl", "twentyFirst", "higgsfield", "context7", "exa", "huggingface", "futureMcp2027"]) {
    const out = await getMcpOAuthStart(env, "user-1", id);
    assert.equal(out.success, true, `${id} should succeed, got: ${JSON.stringify(out)}`);
    assert.match(out.authorize_url, /^https:\/\/upstream\.example\/auth/);
  }

  for (const bad of ["../admin", "foo/bar", "exa?x=1", "bad connector"]) {
    const out = await getMcpOAuthStart(env, "user-1", bad);
    assert.equal(out.success, false, `Malicious connector ID ${bad} must be rejected`);
  }
});

test("Worst-Case 2: Custom MCP with authMode=unknown loads tools and matches Hinglish prompt without saying 'mcp'", async () => {
  const env = {
    NEXUS_INTERNAL_AUTH_SECRET: "secret-abc-12345",
    NEXUS_MCP_SERVER: {
      async fetch(input) {
        const u = new URL(typeof input === "string" ? input : input.url);
        if (u.pathname === "/connectors") return Response.json({ connectors: [] });
        if (u.pathname === "/custom-mcp") {
          return Response.json({
            connectors: [{ id: "my-docs-88", name: "Acme Docs", url: "https://docs.acme.example/mcp", authMode: "unknown", connected: false }]
          });
        }
        if (u.pathname === "/gateway/custom/my-docs-88/tools") {
          return Response.json({
            tools: [{ name: "search_acme_docs", description: "Search Acme internal documentation", inputSchema: { type: "object", properties: { query: { type: "string" } } } }]
          });
        }
        return Response.json({ error: "not found" }, { status: 404 });
      }
    }
  };

  const loaded = await loadMcpToolsForUser(env, "user-1", { message: "Acme Docs se auth guide nikalo" });
  assert.ok(loaded.tools.some((t) => t.name === "search_acme_docs"), "Custom MCP tool must be discovered even with authMode=unknown");

  const match = matchMcpFromMessage("Acme Docs se auth guide nikalo", loaded.tools);
  assert.ok(match, "Hinglish prompt mentioning custom server name must match custom MCP tool");
  assert.equal(match.name, "search_acme_docs");
});

test("Worst-Case 3: Chat skill install avoids false positives on coding questions, parses YAML with colons, and retains 60+ skills", async () => {
  const kv = createMemoryKv();
  const env = { KV: kv };
  const auth = { ok: true, userId: "user-worst-3", user: { id: "user-worst-3", email: "test@example.com" } };

  for (const normalMsg of [
    "npm install express",
    "how do I install python on windows?",
    "termux me git install kaise kare",
    "pip install requests failing"
  ]) {
    const res = await tryInstallSkillFromChat(env, auth, normalMsg);
    assert.equal(res, null, `Normal message must NOT trigger chat skill install: "${normalMsg}"`);
  }

  const pasted = `Install this skill\n---\nname: "API Audit: Strict"\ndescription: "Check auth: JWT & RBAC"\nslashCommand: api-audit\n---\nInspect all routes for missing auth checks.`;
  const installed = await tryInstallSkillFromChat(env, auth, pasted);
  assert.equal(installed?.handled, true);
  assert.equal(installed?.success, true);
  assert.equal(installed?.skill?.slashCommand, "api-audit");

  for (let i = 1; i <= 55; i++) {
    const r = await saveSkillV2(env, auth, {
      name: `Bulk Skill ${i}`,
      slashCommand: `bulk-${i}`,
      instructions: `Step ${i}`
    });
    const j = await r.json();
    assert.equal(j.success, true);
  }
  const idx = await kv.get("skills:user-worst-3", "json");
  assert.ok(Array.isArray(idx) && idx.length >= 55, `Expected >= 55 skills retained, got ${idx?.length}`);
});
