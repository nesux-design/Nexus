import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCloudflareExecuteSnippet,
  buildMcpAnswerPrompt,
  buildMcpArgsViaLLM,
  callMcpTool,
  extractMcpToolArgs,
  hasMissingRequiredMcpArgs,
  matchMcpFromMessage
} from "../mcp-client.js";

const cfTools = [
  {
    connector: "cloudflare",
    name: "search",
    description: "Search the Cloudflare OpenAPI spec for endpoints and parameters.",
    inputSchema: { type: "object", properties: { code: { type: "string" } }, required: ["code"] }
  },
  {
    connector: "cloudflare",
    name: "execute",
    description: "Runs JavaScript against the Cloudflare API using cloudflare.request().",
    inputSchema: { type: "object", properties: { code: { type: "string" }, account_id: { type: "string" }, truncate: { type: "boolean" } }, required: ["code"] }
  },
  {
    connector: "cloudflare",
    name: "docs",
    description: "Search Cloudflare documentation.",
    inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] }
  }
];

test("matchMcpFromMessage routes Cloudflare list and whoami prompts to execute, not search", () => {
  for (const prompt of [
    "mere cloudflare workers list karo",
    "list my cloudflare d1 databases",
    "show my cloudflare r2 buckets",
    "mere cloudflare kv namespaces batao",
    "check my cloudflare dns records",
    "cloudflare whoami"
  ]) {
    const matched = matchMcpFromMessage(prompt, cfTools);
    assert.ok(matched, `expected match for: ${prompt}`);
    assert.equal(matched.connector, "cloudflare");
    assert.equal(matched.name, "execute", `expected execute for: ${prompt}, got ${matched.name}`);
    assert.ok(matched.inputSchema?.required?.includes("code"));
  }
});

test("matchMcpFromMessage keeps web search and explicit docs out of Cloudflare execute", () => {
  assert.equal(matchMcpFromMessage("Latest Cloudflare Workers news web search karke batao", cfTools), null);
  const docsMatch = matchMcpFromMessage("cloudflare docs search workers kv", cfTools);
  if (docsMatch) assert.notEqual(docsMatch.name, "execute");
});

test("buildCloudflareExecuteSnippet produces safe read-only cloudflare.request() snippets", () => {
  const cases = [
    ["mere cloudflare workers list karo", "/workers/scripts"],
    ["list my d1 databases", "/d1/database"],
    ["show kv namespaces", "/storage/kv/namespaces"],
    ["list r2 buckets", "/r2/buckets"],
    ["list pages projects", "/pages/projects"],
    ["list vectorize indexes", "/vectorize/v2/indexes"],
    ["list zones", 'path: "/zones"'],
    ["list dns records", "/dns_records"],
    ["cloudflare whoami", "/accounts"]
  ];
  for (const [msg, expectedPath] of cases) {
    const code = buildCloudflareExecuteSnippet(msg);
    assert.ok(code && code.startsWith("async () =>"), `missing snippet for: ${msg}`);
    assert.ok(code.includes(expectedPath), `expected ${expectedPath} in snippet for ${msg}`);
    assert.ok(code.includes("cloudflare.request("));
    assert.doesNotMatch(code, /\{(?:API_TOKEN|ACCOUNT_ID)\}|<(?:API_TOKEN|ACCOUNT_ID)>|Bearer\s|fetch\s*\(/i);
    assert.doesNotMatch(code, /method:\s*["'](POST|PUT|PATCH|DELETE)["']/i);
  }
});

test("buildCloudflareExecuteSnippet returns null for mutation prompts", () => {
  assert.equal(buildCloudflareExecuteSnippet("delete my cloudflare worker test-app"), null);
  assert.equal(buildCloudflareExecuteSnippet("create a dns record for example.com"), null);
  assert.equal(buildCloudflareExecuteSnippet("mere cloudflare worker update karo"), null);
});

test("extractMcpToolArgs populates Cloudflare Code Mode code and truncate for read requests", () => {
  const execSchema = cfTools[1].inputSchema;
  const args = extractMcpToolArgs("mere cloudflare workers list karo", "cloudflare", "execute", execSchema);
  assert.equal(args.truncate, true);
  assert.ok(typeof args.code === "string" && args.code.includes("/workers/scripts"));
  assert.equal(hasMissingRequiredMcpArgs(args, execSchema), false);

  const mutArgs = extractMcpToolArgs("delete my cloudflare worker demo", "cloudflare", "execute", execSchema);
  assert.deepEqual(mutArgs, {});
  assert.equal(hasMissingRequiredMcpArgs(mutArgs, execSchema), true);
});

test("hasMissingRequiredMcpArgs detects missing and populated required properties", () => {
  const schema = { required: ["code"] };
  assert.equal(hasMissingRequiredMcpArgs({}, schema), true);
  assert.equal(hasMissingRequiredMcpArgs({ code: "" }, schema), true);
  assert.equal(hasMissingRequiredMcpArgs({ code: "async () => 1" }, schema), false);
  assert.equal(hasMissingRequiredMcpArgs({}, { properties: {} }), false);
});

test("buildMcpArgsViaLLM parses fenced JSON and blocks unsafe placeholders or unknown tools", async () => {
  const good = await buildMcpArgsViaLLM(
    "list workers",
    "cloudflare",
    cfTools,
    async () => "```json\n{\"tool\":\"execute\",\"arguments\":{\"code\":\"async () => cloudflare.request({ method: 'GET', path: '/accounts' })\"}}\n```",
    cfTools[1]
  );
  assert.equal(good?.connector, "cloudflare");
  assert.equal(good?.tool, "execute");
  assert.ok(good?.arguments?.code?.includes("cloudflare.request"));

  const unsafe = await buildMcpArgsViaLLM(
    "list workers",
    "cloudflare",
    cfTools,
    async () => JSON.stringify({
      tool: "execute",
      arguments: { code: "async () => fetch('https://api.cloudflare.com/client/v4/accounts/{ACCOUNT_ID}/workers/scripts', { headers: { Authorization: 'Bearer {API_TOKEN}' } })" }
    }),
    cfTools[1]
  );
  assert.equal(unsafe, null);

  const unknownTool = await buildMcpArgsViaLLM(
    "list workers",
    "cloudflare",
    cfTools,
    async () => JSON.stringify({ tool: "made_up_tool", arguments: {} }),
    cfTools[1]
  );
  assert.equal(unknownTool, null);
});

test("buildMcpAnswerPrompt forbids asking OAuth-connected users for API tokens or account IDs", () => {
  const prompt = buildMcpAnswerPrompt("mere cloudflare workers list karo", "cloudflare", "execute", { error: "missing code" });
  assert.match(prompt, /NEVER ask the user for an API token/i);
  assert.match(prompt, /\{ACCOUNT_ID\}/i);
});

test("callMcpTool surfaces MCP result.isError as success: false", async () => {
  const env = {
    NEXUS_INTERNAL_AUTH_SECRET: "test-secret",
    NEXUS_MCP_SERVER: {
      async fetch() {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: "1",
            result: {
              isError: true,
              content: [{ type: "text", text: "Invalid input: code is required" }]
            }
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
    }
  };
  const res = await callMcpTool(env, "u1", "cloudflare", "execute", {});
  assert.equal(res.success, false);
  assert.match(res.error, /code is required/i);
  assert.equal(res.oauth_required, false);
});

test("matchMcpFromMessage routes GitHub repos query to search_repositories instead of get_me", () => {
  const ghTools = [
    { connector: "github", name: "get_me", description: "Get details of the authenticated GitHub user and public repositories count." },
    { connector: "github", name: "search_repositories", description: "Find GitHub repositories by name, owner, or query." }
  ];
  const matched = matchMcpFromMessage("List my GitHub repos using github mcp", ghTools);
  assert.ok(matched);
  assert.equal(matched.connector, "github");
  assert.equal(matched.name, "search_repositories");
  assert.deepEqual(
    extractMcpToolArgs("List my GitHub repos using github mcp", "github", "search_repositories", { required: ["query"], properties: { query: { type: "string" } } }),
    { query: "user:@me" }
  );
});
