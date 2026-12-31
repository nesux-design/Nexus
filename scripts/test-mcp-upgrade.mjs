import test from "node:test";
import assert from "node:assert/strict";
import {
  buildMcpHeaders,
  classifyMcpToolRisk,
  canAutoContinueMcpToolChain,
  MCP_GATEWAY_CONNECTORS,
  normalizeMcpResult,
  buildMcpAnswerPrompt,
  matchMcpFromMessage,
  listMcpTools,
  loadMcpToolsForUser,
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

test("every catalog MCP connector loads tools through its correctly scoped gateway route", async () => {
  const seen = [];
  const env = {
    NEXUS_INTERNAL_AUTH_SECRET: "test-secret",
    NEXUS_MCP_SERVER: {
      async fetch(url) {
        const path = new URL(url).pathname;
        seen.push(path);
        return Response.json({
          success: true,
          tools: [{ name: "list_resources", description: "List resources" }],
          protocolVersion: "2026-07-28"
        });
      }
    }
  };
  for (const connector of Object.keys(MCP_GATEWAY_CONNECTORS)) {
    const result = await listMcpTools(env, "test-user", connector);
    assert.equal(result.success, true, connector);
    assert.equal(result.tools[0].risk, "read", connector);
  }
  assert.deepEqual(
    seen,
    Object.keys(MCP_GATEWAY_CONNECTORS).map((id) => `/gateway/${encodeURIComponent(id)}/tools`)
  );
});

test("connected custom MCP tools are discovered for chat and retain their connector identity", async () => {
  const seen = [];
  const env = {
    NEXUS_INTERNAL_AUTH_SECRET: "test-secret",
    NEXUS_MCP_SERVER: {
      async fetch(url) {
        const path = new URL(url).pathname;
        seen.push(path);
        if (path === "/connectors") {
          return Response.json({ connectors: [{ id: "github", connected: true }] });
        }
        if (path === "/custom-mcp") {
          return Response.json({
            connectors: [{
              id: "firecrawl-123",
              name: "Firecrawl",
              url: "https://mcp.firecrawl.dev/mcp",
              authMode: "api_key",
              connected: true
            }]
          });
        }
        if (path === "/gateway/custom/firecrawl-123/tools") {
          return Response.json({
            tools: [{
              name: "firecrawl_scrape",
              description: "Crawl or scrape a website and extract its page content.",
              inputSchema: { type: "object", properties: { url: { type: "string" } }, required: ["url"] }
            }]
          });
        }
        if (path === "/gateway/github/tools") {
          return Response.json({ tools: [{ name: "search_repositories", description: "Search repositories" }] });
        }
        return new Response("Not found", { status: 404 });
      }
    }
  };

  const pack = await loadMcpToolsForUser(env, "u1", { limit: 2, message: "crawl this website" });
  assert.deepEqual(pack.connectors, ["custom/firecrawl-123", "github"]);
  const firecrawlTool = pack.tools.find((tool) => tool.connector === "custom/firecrawl-123");
  assert.equal(firecrawlTool?.connectorName, "Firecrawl");
  const firecrawlDecl = pack.decls.find((decl) => pack.nameMap[decl.name]?.connector === "custom/firecrawl-123");
  assert.deepEqual(pack.nameMap[firecrawlDecl?.name], {
    connector: "custom/firecrawl-123",
    tool: "firecrawl_scrape"
  });
  const matched = matchMcpFromMessage("Use Firecrawl to scrape this URL", pack.tools);
  assert.equal(matched?.connector, "custom/firecrawl-123");
  assert.equal(matched?.name, "firecrawl_scrape");
  assert.ok(seen.includes("/gateway/custom/firecrawl-123/tools"));
});

test("every built-in MCP connector has a bundled first-party logo", async () => {
  const fs = await import("node:fs");
  const source = fs.readFileSync(new URL("../web/src/components/ConnectorLogo.tsx", import.meta.url), "utf8");
  const logoBlock = source.match(/const REAL_LOGOS:[^{]+\{([\s\S]*?)\n\};/);
  assert.ok(logoBlock, "ConnectorLogo REAL_LOGOS map should exist");
  const logoKeys = new Set([...logoBlock[1].matchAll(/^\s{2}([A-Za-z][A-Za-z0-9]*):/gm)].map((match) => match[1]));
  for (const connector of Object.keys(MCP_GATEWAY_CONNECTORS)) {
    assert.ok(logoKeys.has(connector), `Missing bundled logo for ${connector}`);
  }
});
