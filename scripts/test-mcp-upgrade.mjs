import test from "node:test";
import assert from "node:assert/strict";
import {
  buildMcpHeaders,
  classifyMcpToolRisk,
  canAutoContinueMcpToolChain,
  normalizeMcpResult,
  buildMcpAnswerPrompt,
  listMcpTools,
  callMcpTool,
  listMcpResources,
  listMcpPrompts,
  getMcpServerHealth,
} from "../mcp-client.js";

test("mcp-client emits MCP 2026-07-28 SEP-2243 headers", () => {
  const h = buildMcpHeaders("tools/call", { name: "delete_zone" });
  assert.equal(h["MCP-Protocol-Version"], "2026-07-28");
  assert.equal(h["Mcp-Method"], "tools/call");
  assert.equal(h["Mcp-Name"], "delete_zone");

  const r = buildMcpHeaders("resources/read", { uri: "https://example.com/a" });
  assert.equal(r["Mcp-Method"], "resources/read");
  assert.equal(r["Mcp-Name"], "https://example.com/a");
});

test("mcp-client classifies risk annotations & heuristics accurately", () => {
  assert.equal(classifyMcpToolRisk({ name: "op", annotations: { destructiveHint: true } }), "destructive");
  assert.equal(classifyMcpToolRisk({ name: "op", annotations: { readOnlyHint: true } }), "read");
  assert.equal(classifyMcpToolRisk({ name: "remove_repo" }), "destructive");
  assert.equal(classifyMcpToolRisk({ name: "list_sites" }), "read");
  assert.equal(classifyMcpToolRisk({ name: "create_ticket" }), "write");
});

test("mcp follow-up chaining is bounded, non-repeating, and read-only", () => {
  const seenCalls = new Set(["cloudflare:list_zones:{}"]);
  const result = { success: true };
  const base = {
    result,
    seenCalls,
    completedSteps: 1,
    maxSteps: 3
  };
  assert.equal(canAutoContinueMcpToolChain({
    ...base,
    tool: { connector: "cloudflare", name: "list_dns_records", risk: "read" },
    callKey: "cloudflare:list_dns_records:{}"
  }), true);
  assert.equal(canAutoContinueMcpToolChain({
    ...base,
    tool: { connector: "github", name: "create_issue", risk: "write" },
    callKey: "github:create_issue:{}"
  }), false);
  assert.equal(canAutoContinueMcpToolChain({
    ...base,
    tool: { connector: "github", name: "delete_issue", risk: "destructive" },
    callKey: "github:delete_issue:{}"
  }), false);
  assert.equal(canAutoContinueMcpToolChain({
    ...base,
    tool: { connector: "cloudflare", name: "list_zones", risk: "read" },
    callKey: "cloudflare:list_zones:{}"
  }), false);
  assert.equal(canAutoContinueMcpToolChain({
    ...base,
    tool: { connector: "cloudflare", name: "list_dns_records", risk: "read" },
    callKey: "cloudflare:list_dns_records:{}",
    completedSteps: 3
  }), false);
  assert.equal(canAutoContinueMcpToolChain({
    ...base,
    tool: { connector: "cloudflare", name: "list_dns_records", risk: "read" },
    callKey: "cloudflare:list_dns_records:{}",
    result: { success: true, oauth_required: true }
  }), false);
  assert.equal(canAutoContinueMcpToolChain({
    ...base,
    tool: { connector: "cloudflare", name: "list_dns_records", risk: "read" },
    callKey: "cloudflare:list_dns_records:{}",
    result: { success: false }
  }), false);
});

test("mcp-client normalizes rich results and avoids raw JSON dumps in prompt", () => {
  const norm = normalizeMcpResult({
    isError: false,
    content: [
      { type: "text", text: "Found 2 workers" },
      { type: "resource_link", uri: "https://dash.cloudflare.com", name: "Dashboard" },
    ],
    structuredContent: { total: 2 },
  });
  assert.equal(norm.isError, false);
  assert.equal(norm.resourceLinks.length, 1);
  assert.match(norm.text, /Found 2 workers/);
  const prompt = buildMcpAnswerPrompt("list workers", "cloudflare", "execute", { normalized: norm });
  assert.match(prompt, /Found 2 workers/);
  assert.match(prompt, /"total": 2/);
});

test("mcp-client routes list/call/resources/prompts/health through /gateway endpoints", async () => {
  const seen = [];
  const fakeEnv = {
    NEXUS_INTERNAL_AUTH_SECRET: "test-secret-0123456789",
    NEXUS_MCP_SERVER: {
      async fetch(url, init) {
        const path = new URL(url).pathname;
        seen.push({ path, method: init.method });
        if (path === "/gateway/netlify/tools") {
          return Response.json({ tools: [{ name: "list_sites", description: "List sites" }], protocolVersion: "2026-07-28", transport: "stateless-2026", latencyMs: 12 });
        }
        if (path === "/gateway/netlify/call") {
          return Response.json({ result: { content: [{ type: "text", text: "Site ok" }] }, normalized: { isError: false, text: "Site ok", images: [], resourceLinks: [], resources: [], structuredContent: null }, protocolVersion: "2026-07-28", latencyMs: 15 });
        }
        if (path === "/gateway/custom/abc/resources") {
          return Response.json({ resources: [{ uri: "file:///a", name: "A" }], protocolVersion: "2026-07-28" });
        }
        if (path === "/gateway/netlify/prompts") {
          return Response.json({ prompts: [{ name: "summarize" }], protocolVersion: "2026-07-28" });
        }
        if (path === "/gateway/netlify/health") {
          return Response.json({ healthy: true, protocolVersion: "2026-07-28", latencyMs: 9, transport: "stateless-2026" });
        }
        return new Response("Not found", { status: 404 });
      }
    }
  };
  const tools = await listMcpTools(fakeEnv, "u1", "netlify");
  assert.equal(tools.success, true);
  assert.equal(tools.tools[0].risk, "read");
  assert.equal(tools.protocolVersion, "2026-07-28");

  const call = await callMcpTool(fakeEnv, "u1", "netlify", "list_sites", {});
  assert.equal(call.success, true);
  assert.equal(call.normalized.text, "Site ok");

  const res = await listMcpResources(fakeEnv, "u1", "abc", { isCustom: true });
  assert.equal(res.success, true);
  assert.equal(res.resources[0].uri, "file:///a");

  const pr = await listMcpPrompts(fakeEnv, "u1", "netlify");
  assert.equal(pr.success, true);
  assert.equal(pr.prompts[0].name, "summarize");

  const health = await getMcpServerHealth(fakeEnv, "u1", "netlify");
  assert.equal(health.healthy, true);
  assert.equal(health.latencyMs, 9);

  assert.deepEqual(seen.map((s) => s.path), [
    "/gateway/netlify/tools",
    "/gateway/netlify/call",
    "/gateway/custom/abc/resources",
    "/gateway/netlify/prompts",
    "/gateway/netlify/health",
  ]);
});
