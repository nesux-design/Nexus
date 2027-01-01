import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { MCP_GATEWAY_CONNECTORS } from "../mcp-gateway-connectors.js";
import {
  ensureMcpToolsForMessage,
  matchMcpFromMessage,
  extractMcpToolArgs,
  getMcpOAuthStart
} from "../mcp-client.js";

const ALL_CONNECTORS = Object.values(MCP_GATEWAY_CONNECTORS);

const PROVIDER_PHRASES = {
  cloudflare: "Cloudflare",
  cloudflareDocs: "Cloudflare Docs",
  vercel: "Vercel",
  netlify: "Netlify",
  atlassian: "Atlassian Jira",
  microsoft: "Microsoft",
  googleDeveloperKnowledge: "Google Developer Knowledge",
  googleDrive: "Google Drive",
  googleCalendar: "Google Calendar",
  gmail: "Gmail",
  github: "GitHub",
  notion: "Notion",
  linear: "Linear",
  asana: "Asana",
  figma: "Figma",
  canva: "Canva",
  monday: "monday.com",
  hubspot: "HubSpot",
  intercom: "Intercom",
  stripe: "Stripe",
  slack: "Slack",
  dropbox: "Dropbox",
  zapier: "Zapier",
  airtable: "Airtable",
  supabase: "Supabase",
  sentry: "Sentry",
  youcom: "You.com",
  tinyfish: "TinyFish",
  tinyfishApi: "TinyFish API",
  perplexity: "Perplexity",
  firecrawl: "Firecrawl",
  twentyFirst: "21st.dev",
  higgsfield: "Higgsfield",
  context7: "Context7",
  deepwiki: "DeepWiki",
  exa: "Exa",
  huggingface: "Hugging Face",
  twitter: "Twitter",
  zoom: "Zoom",
  salesforce: "Salesforce",
  telegram: "Telegram",
  discord: "Discord",
  reddit: "Reddit",
  mailchimp: "Mailchimp",
  spotify: "Spotify",
  twitch: "Twitch",
  wolfram: "Wolfram"
};

function makeMockGatewayEnv(calledPaths) {
  return {
    NEXUS_INTERNAL_AUTH_SECRET: "test-secret-47",
    NEXUS_MCP_SERVER: {
      async fetch(url) {
        const u = new URL(url);
        calledPaths.push(u.pathname);
        if (u.pathname === "/custom-mcp") {
          return new Response(JSON.stringify({ connectors: [] }), {
            status: 200,
            headers: { "content-type": "application/json" }
          });
        }
        const m = u.pathname.match(/^\/gateway\/([^/]+)\/tools$/);
        if (m) {
          const id = decodeURIComponent(m[1]);
          return new Response(JSON.stringify({
            tools: [
              {
                name: `${id}_search_items`,
                description: `Search and list live items on ${id}`,
                inputSchema: { type: "object", properties: { query: { type: "string" } } }
              }
            ]
          }), {
            status: 200,
            headers: { "content-type": "application/json" }
          });
        }
        return new Response(JSON.stringify({ error: "not_found" }), {
          status: 404,
          headers: { "content-type": "application/json" }
        });
      }
    }
  };
}

test("All 47 MCP providers: ensureMcpToolsForMessage + matchMcpFromMessage route accurately in Hinglish & English", async () => {
  assert.ok(ALL_CONNECTORS.length >= 47, `Expected >=47 connectors, got ${ALL_CONNECTORS.length}`);

  for (const conn of ALL_CONNECTORS) {
    const phrase = PROVIDER_PHRASES[conn.id];
    assert.ok(phrase, `Missing test phrase for provider ${conn.id}`);

    const called = [];
    const env = makeMockGatewayEnv(called);

    // 1. Hinglish capability / action prompt
    const hinglishPrompt = `${phrase} mcp se mera data dikhao`;
    const loaded = await ensureMcpToolsForMessage(env, "user-47", hinglishPrompt, []);
    const loadedIds = [...new Set(loaded.map((t) => t.connector))];
    assert.ok(
      loadedIds.includes(conn.id),
      `[${conn.id}] ensureMcpToolsForMessage failed for "${hinglishPrompt}"; loaded=${JSON.stringify(loadedIds)}`
    );

    // 2. Match tool in multi-provider pool (including cloudflare + cloudflareDocs together!)
    const pool = [
      ...loaded,
      { connector: "cloudflare", name: "execute", description: "Execute Cloudflare Workers API code" },
      { connector: "cloudflareDocs", name: "search_cloudflare_documentation", description: "Search Cloudflare Docs" }
    ];
    const matched = matchMcpFromMessage(`Use ${phrase} to search docs and list items`, pool);
    assert.ok(
      matched && matched.connector === conn.id,
      `[${conn.id}] matchMcpFromMessage wrong match for "${phrase}": got ${JSON.stringify(matched)}`
    );
  }
});

test("Collision matrix: Cloudflare Docs NEVER routes to Cloudflare OAuth, and Cloudflare Workers NEVER routes to Cloudflare Docs", async () => {
  // Verify worker.ts _mcpPatterns ordering and regexes directly
  const workerSrc = fs.readFileSync(path.resolve("worker.ts"), "utf8");
  const patStart = workerSrc.indexOf("const _mcpPatterns = [");
  const patEnd = workerSrc.indexOf("];", patStart);
  assert.ok(patStart > 0 && patEnd > patStart, "worker.ts _mcpPatterns block not found");

  const block = workerSrc.slice(patStart, patEnd + 2);
  assert.ok(
    block.indexOf('"cloudflareDocs"') < block.indexOf('"cloudflare"'),
    "worker.ts must match cloudflareDocs BEFORE cloudflare"
  );

  // Simulate exact screenshot prompt: "Tum kya kya kar sakte ho Cloudflare Docs mcp se?"
  const called = [];
  const env = makeMockGatewayEnv(called);
  const msg = "Tum kya kya kar sakte ho Cloudflare Docs mcp se?";
  const tools = await ensureMcpToolsForMessage(env, "user-cf", msg, []);
  const ids = [...new Set(tools.map((t) => t.connector))];
  assert.deepEqual(ids, ["cloudflareDocs"], `Screenshot prompt must ONLY load cloudflareDocs, got ${JSON.stringify(ids)}`);

  // Simulate matching with both cloudflare and cloudflareDocs in pool
  const bothPool = [
    { connector: "cloudflare", name: "execute", description: "Execute Cloudflare API" },
    { connector: "cloudflareDocs", name: "search_cloudflare_documentation", description: "Search Cloudflare documentation" }
  ];
  const m1 = matchMcpFromMessage("Cloudflare Docs se Workers KV docs search karo", bothPool);
  assert.equal(m1?.connector, "cloudflareDocs");

  const m2 = matchMcpFromMessage("Mere Cloudflare workers list karo", bothPool);
  assert.equal(m2?.connector, "cloudflare");
  assert.equal(m2?.name, "execute");
});

test("Real brand logo audit: ALL 47 MCP providers have bundled real data:image logos and ZERO external <image href>", () => {
  const logoSrc = fs.readFileSync(path.resolve("web/src/components/ConnectorLogo.tsx"), "utf8");
  assert.equal(
    /<image\s+href=["']https?:\/\//i.test(logoSrc),
    false,
    "ConnectorLogo.tsx must NOT contain external <image href=https://...> inside SVG data URIs (blocked by browsers)"
  );

  for (const conn of ALL_CONNECTORS) {
    const keyRe = new RegExp(`^\\s*${conn.id}:\\s*\\{\\s*bg:\\s*"[^"]+",\\s*src:\\s*"data:image\\/(svg\\+xml|png);base64,`, "m");
    assert.ok(
      keyRe.test(logoSrc),
      `Missing bundled base64 real logo in REAL_LOGOS for MCP provider: ${conn.id}`
    );
  }
});

test("Open-auth connectors & OAuth start: zero client_id/secret blockers for all 9 new connectors", async () => {
  assert.equal(MCP_GATEWAY_CONNECTORS.cloudflareDocs.auth, "open");
  assert.equal(MCP_GATEWAY_CONNECTORS.deepwiki.auth, "open");

  const fakeEnv = {
    NEXUS_INTERNAL_AUTH_SECRET: "test-secret",
    NEXUS_MCP_SERVER: {
      async fetch(url) {
        const u = new URL(url);
        return new Response(null, {
          status: 302,
          headers: { location: `https://auth.example.com/authorize?from=${encodeURIComponent(u.pathname)}` }
        });
      }
    }
  };
  for (const id of ["perplexity", "firecrawl", "twentyFirst", "higgsfield", "context7", "exa", "huggingface"]) {
    const res = await getMcpOAuthStart(fakeEnv, "user-1", id);
    assert.equal(res.success, true, `OAuth start should succeed for ${id}`);
    assert.match(decodeURIComponent(res.authorize_url), new RegExp(`/oauth/${id}/start`));
  }

  // extractMcpToolArgs sanity check on Hinglish query
  const args = extractMcpToolArgs("Perplexity se latest Cloudflare Workers updates batao", "perplexity", "perplexity_ask", {
    type: "object",
    properties: { query: { type: "string" } },
    required: ["query"]
  });
  assert.ok(args.query && args.query.toLowerCase().includes("workers"), `Expected extracted query, got ${JSON.stringify(args)}`);
});

import { hasMissingRequiredMcpArgs, buildMcpArgsViaLLM, loadMcpToolsForUser } from "../mcp-client.js";

test("AI-first keyword-free MCP + empty-array guard (fixes web_fetch_exa urls:[])", async () => {
  // 1. Empty array on required field must be treated as missing!
  const fetchSchema = {
    type: "object",
    properties: { urls: { type: "array", items: { type: "string" } } },
    required: ["urls"]
  };
  assert.equal(hasMissingRequiredMcpArgs({ urls: [] }, fetchSchema), true);
  assert.equal(hasMissingRequiredMcpArgs({ urls: ["https://example.com"] }, fetchSchema), false);

  // 2. buildMcpArgsViaLLM supports clean needsInput return instead of firing invalid empty RPC
  const planned = await buildMcpArgsViaLLM(
    "Aree yaar exa mcp ka use karke web_fetch_exa run karo",
    "exa",
    [{ connector: "exa", name: "web_fetch_exa", description: "Fetch URLs", inputSchema: fetchSchema }],
    async () => JSON.stringify({ needsInput: "Kaunsa URL fetch karna hai? Link bhejo!" }),
    { name: "web_fetch_exa", inputSchema: fetchSchema }
  );
  assert.equal(planned?.needsInput, "Kaunsa URL fetch karna hai? Link bhejo!");

  // 3. worker.ts must NOT gate resolveToolIntent on hardcoded keywords
  const wt = fs.readFileSync(path.resolve("worker.ts"), "utf8");
  assert.ok(
    wt.includes("if (!forcedMcp && mcpTools.length && typeof resolveToolIntent === \"function\")"),
    "worker.ts must pass full connected mcpTools catalog to resolveToolIntent without keyword gates"
  );

  // 4. EXTRA_SVG_LOGOS must have zero duplicate placeholder SVGs for real-logo connectors
  const cl = fs.readFileSync(path.resolve("web/src/components/ConnectorLogo.tsx"), "utf8");
  const extraBlock = cl.slice(cl.indexOf("const EXTRA_SVG_LOGOS"), cl.indexOf("const ALIAS_MAP"));
  for (const k of ["exa", "deepwiki", "context7", "huggingface", "firecrawl", "perplexity"]) {
    assert.equal(
      new RegExp(`^\\s*${k}:`, "m").test(extraBlock),
      false,
      `EXTRA_SVG_LOGOS must not contain duplicate placeholder SVG for ${k}`
    );
  }
});
