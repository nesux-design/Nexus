import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { shouldEmitConnectorVisual, buildConnectorVisual } from "../features/connector-visuals.js";

test("builds rich visual cards and flow map with shared resources for infrastructure connectors", () => {
  const payload = {
    workers: [
      {
        id: "nexus-a1",
        name: "nexus-a1",
        etag: "abcdef123456",
        modified_on: "2026-12-30T10:00:00Z",
        domains: ["nexus-a1.example.dev"],
        triggers: [{ type: "cron", schedule: "0 * * * *" }],
        observability: { logs: { enabled: true }, traces: { enabled: false } },
        bindings: [
          { type: "kv_namespace", name: "NEXUS_KV", namespace_id: "shared-kv-01" },
          { type: "service", name: "AUTH_SVC", service: "nexus-auth" },
          { type: "secret_text", name: "API_TOKEN", value: "SHOULD_BE_REDACTED" }
        ]
      },
      {
        id: "nexus-mcp",
        name: "nexus-mcp",
        etag: "987654fedcba",
        domains: ["mcp.example.dev"],
        bindings: [
          { type: "kv_namespace", name: "NEXUS_KV", namespace_id: "shared-kv-01" }
        ]
      }
    ]
  };

  const res = buildConnectorVisual({
    connector: "cloudflare",
    connectorName: "Cloudflare",
    tool: "list_workers",
    data: payload,
    userMessage: "Cloudflare workers aur bindings dikhao"
  });

  assert.ok(res, "visual payload should be generated");
  assert.equal(res.cards.length, 2);
  assert.equal(res.cards[0].title, "nexus-a1");
  assert.ok(res.cards[0].sections.some((s) => s.id === "domains"));
  assert.ok(res.cards[0].sections.some((s) => s.id === "triggers"));
  assert.ok(res.cards[0].sections.some((s) => s.id === "bindings"));
  assert.ok(res.sharedSummary, "should detect shared KV across both workers");
  assert.ok(res.sharedSummary.items.includes("shared-kv-01"));
  assert.ok(res.flowNodes.length >= 3, "should generate flow map nodes");

  // Secret key must never leak into visual payload
  const serialized = JSON.stringify(res);
  assert.equal(serialized.includes("SHOULD_BE_REDACTED"), false);
  assert.equal(serialized.includes("API_TOKEN"), false);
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
