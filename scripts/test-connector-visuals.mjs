import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { shouldEmitConnectorVisual, buildConnectorVisual } from "../features/connector-visuals.js";
import { buildMcpAnswerPrompt, buildCloudflareExecuteSnippet, matchMcpFromMessage } from "../mcp-client.js";

test("builds rich per-entity visual cards, reverse caller trigger, and masks secret values", () => {
  const payload = [
    {
      account: "Main Account",
      workers: [
        {
          id: "nexus-a1",
          name: "nexus-a1",
          deployment_sha: "daf62ea29999",
          deployed_on: "2026-12-27T10:00:00Z",
          domains: ["nexus-a1.example.dev", "custom.example.dev"],
          triggers: [{ type: "Cron", schedule: "*/1 * * * *" }],
          observability: { logs: { enabled: true }, traces: { enabled: false } },
          env_vars: { ENVIRONMENT: "production" },
          secrets: ["MY_SUPER_SECRET"],
          bindings: [
            { type: "service", name: "NEXUS_MCP_SERVER", target: "nexus-mcp-server" },
            { type: "ai", name: "AI", target: "Workers AI" },
            { type: "d1", name: "DB", target: "nexus_users" },
            { type: "kv_namespace", name: "NEXUS_KV", target: "NEXUS_KV" },
            { type: "secret_text", name: "API_TOKEN", value: "SHOULD_BE_REDACTED" }
          ]
        },
        {
          id: "nexus-mcp-server",
          name: "nexus-mcp-server",
          deployment_sha: "1c0fb4461111",
          deployed_on: "2026-12-27T09:00:00Z",
          domains: ["nexus-mcp-server.example.dev"],
          observability: { logs: { enabled: false }, traces: { enabled: false } },
          bindings: [
            { type: "durable_object_namespace", name: "OAUTH_CODES", target: "nexus-mcp-server_OAuthCodeStore" },
            { type: "kv_namespace", name: "TOKENS_KV", target: "NEXUS_KV" }
          ]
        }
      ]
    }
  ];

  const res = buildConnectorVisual({
    connector: "cloudflare",
    connectorName: "Cloudflare",
    tool: "execute",
    data: payload,
    userMessage: "sare bindings variables wagaira ke sath do"
  });

  assert.ok(res, "visual payload should be generated from multi-account array");
  assert.equal(res.cards.length, 2);
  assert.equal(res.cards[0].title, "nexus-a1");
  assert.match(res.cards[0].subtitle, /Deployed daf62ea2/);
  assert.ok(res.cards[0].sections.some((s) => s.id === "domains"));
  assert.ok(res.cards[0].sections.some((s) => s.id === "triggers"));
  assert.ok(res.cards[0].sections.some((s) => s.id === "bindings"));

  // Reverse cross-worker caller inference on nexus-mcp-server
  const mcpTriggers = res.cards[1].sections.find((s) => s.id === "triggers");
  assert.ok(mcpTriggers, "target worker should auto-receive reverse trigger");
  assert.ok(mcpTriggers.rows.some((r) => r.key === "Worker" && r.value === "nexus-a1"));

  assert.ok(res.sharedSummary, "should detect shared KV across both workers");
  assert.ok(res.sharedSummary.items.includes("NEXUS_KV"));
  assert.ok(res.flowNodes.length >= 3, "should generate flow map nodes");

  // Secret value must NEVER leak; secret names show Encrypted
  const serialized = JSON.stringify(res);
  assert.equal(serialized.includes("SHOULD_BE_REDACTED"), false);
  assert.equal(serialized.includes("Encrypted"), true);
});

test("buildMcpAnswerPrompt honors hasVisualCard and forbids <br> and ASCII trees; deep Cloudflare snippet fetches settings", () => {
  const promptWithCard = buildMcpAnswerPrompt(
    "Are yaar bas itana hi info mat do sare bindings variables wagaira ke sath do",
    "cloudflare",
    "execute",
    { workers: [{ name: "nexus-a1" }] },
    { hasVisualCard: true }
  );
  assert.match(promptWithCard, /ALREADY rendered directly above/i);
  assert.match(promptWithCard, /<br>/i);

  const deepSnippet = buildCloudflareExecuteSnippet("sare bindings variables wagaira ke sath do");
  assert.ok(deepSnippet && deepSnippet.includes("/settings") && deepSnippet.includes("/schedules") && deepSnippet.includes("/subdomain"));

  const followMatch = matchMcpFromMessage(
    "Are yaar bas itana hi info mat do sare bindings variables wagaira ke sath do",
    [{ connector: "cloudflare", name: "execute", description: "Run Cloudflare API code" }],
    { preferredConnector: "cloudflare" }
  );
  assert.ok(followMatch, "follow-up with preferredConnector must route back to live MCP tool");
  assert.equal(followMatch.connector, "cloudflare");
  assert.equal(followMatch.name, "execute");
});

test("works generically for ANY custom MCP connector returning JSON text inside content[]", () => {
  const customToolResp = {
    content: [
      {
        type: "text",
        text: JSON.stringify({
          projects: [
            {
              id: "proj_1",
              title: "Billing Service",
              status: "healthy",
              html_url: "https://custom.example.com/projects/proj_1",
              owner: "platform",
              region: "ap-south-1",
              runtime: "node22"
            },
            {
              id: "proj_2",
              title: "Search Indexer",
              status: "active",
              owner: "data",
              region: "us-east-1",
              runtime: "rust"
            }
          ]
        })
      }
    ]
  };

  const res = buildConnectorVisual({
    connector: "custom/my-internal-mcp",
    connectorName: "My Internal MCP",
    tool: "list_projects",
    data: customToolResp,
    userMessage: "list all projects overview"
  });

  assert.ok(res, "custom MCP response should render visual cards");
  assert.equal(res.connectorName, "My Internal MCP");
  assert.equal(res.cards.length, 2);
  assert.equal(res.dashboardUrl, "https://custom.example.com/projects/proj_1");
  assert.ok(res.cards[0].sections.some((s) => s.id === "details"));
});

test("suppresses visual cards when user asks for plain text or data is trivial", () => {
  const simple = { ok: true };
  assert.equal(
    shouldEmitConnectorVisual({ userMessage: "check status", data: simple, tool: "ping" }),
    false
  );

  const rich = {
    items: [
      { id: "1", name: "alpha", status: "active", bindings: [{ type: "kv", name: "STORE", value: "kv1" }] }
    ]
  };
  assert.equal(
    shouldEmitConnectorVisual({ userMessage: "give me only text no card", data: rich, tool: "list" }),
    false
  );

  // Single simple object without visual intent should NOT auto-popup a card
  const single = { name: "hello", count: 3 };
  assert.equal(
    shouldEmitConnectorVisual({ userMessage: "thanks", data: single, tool: "count_items" }),
    false
  );
});

test("connector-visuals.js uses zero KV.list() and zero competitor brand names", () => {
  const src = fs.readFileSync(new URL("../features/connector-visuals.js", import.meta.url), "utf8");
  const codeOnly = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  assert.equal(/\.list\s*\(/.test(codeOnly), false, "Must never call KV.list()");
  assert.equal(/\b(chatgpt|openai|claude|anthropic|grok|xai|gemini|codex|antigravity)\b/i.test(src), false, "No competitor names allowed");
});

test("chatgpt-collab-rag.js exposes new group invite/settings handlers with zero KV.list()", () => {
  const src = fs.readFileSync(new URL("../features/chatgpt-collab-rag.js", import.meta.url), "utf8");
  const codeOnly = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  assert.equal(/\.list\s*\(/.test(codeOnly), false, "Must never call KV.list()");
  for (const fn of [
    "handleProjectInviteList",
    "handleProjectInviteRevoke",
    "handleProjectInvitePreview",
    "handleProjectSettingsGet",
    "handleProjectSettingsUpdate"
  ]) {
    assert.ok(src.includes(fn), `Missing ${fn}`);
  }
});
