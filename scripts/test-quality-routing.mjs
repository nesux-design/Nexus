import test from "node:test";
import assert from "node:assert/strict";
import { matchMcpFromMessage, extractMcpSourcesFromResult } from "../mcp-client.js";
import { handleSmartCalc } from "../features/apex-upgrades.js";

const mockTools = [
  { connector: "googleDeveloperKnowledge", name: "search_documents", description: "Search Google developer documentation for Android, Firebase, Cloud APIs" },
  { connector: "cloudflare", name: "whoami", description: "Return connected Cloudflare account identity" },
  { connector: "cloudflare", name: "search_docs", description: "Search Cloudflare Workers, KV, D1, R2 documentation" },
  { connector: "github", name: "list_repos", description: "List authenticated user repositories on GitHub" }
];

test("matchMcpFromMessage NEVER hijacks general web search or textbook queries", () => {
  assert.equal(matchMcpFromMessage("CBSE board ka Hindi book ka chapter 5 ka summary web search karke do", mockTools), null);
  assert.equal(matchMcpFromMessage("Aree web search karke khojo na", mockTools), null);
  assert.equal(matchMcpFromMessage("Class 9th ka latest ganga book ka chapter 5 ka summary do", mockTools), null);
  assert.equal(matchMcpFromMessage("latest AI news today", mockTools), null);
  assert.equal(matchMcpFromMessage("Jaipur weather right now", mockTools), null);
  assert.equal(matchMcpFromMessage("google search cricket score today", mockTools), null);
});

test("matchMcpFromMessage still routes real connector & developer docs queries", () => {
  const cfWho = matchMcpFromMessage("cloudflare whoami", mockTools);
  assert.equal(cfWho?.connector, "cloudflare");
  assert.equal(cfWho?.name, "whoami");

  const ghRepos = matchMcpFromMessage("list my github repos", mockTools);
  assert.equal(ghRepos?.connector, "github");
  assert.equal(ghRepos?.name, "list_repos");

  const cfDocs = matchMcpFromMessage("search cloudflare workers kv docs", mockTools);
  assert.equal(cfDocs?.connector, "cloudflare");
  assert.equal(cfDocs?.name, "search_docs");
});

test("extractMcpSourcesFromResult strips escaped backslashes and drops RSS feed URLs", () => {
  const sources = extractMcpSourcesFromResult({
    content: [{
      text: "Check https://weather.com\\\\\\ and https://accuweather.com\\\\\\ and https://www.bing.com/news/search?q=ganga&amp;format=RSS and https://docs.claude.com/en/docs/web-search"
    }]
  }, 10);
  const urls = sources.map((s) => s.url);
  assert.ok(urls.includes("https://weather.com/"), `expected clean weather.com in ${JSON.stringify(urls)}`);
  assert.ok(urls.includes("https://accuweather.com/"), `expected clean accuweather.com in ${JSON.stringify(urls)}`);
  assert.ok(urls.includes("https://docs.claude.com/en/docs/web-search"));
  assert.ok(urls.every((u) => !u.includes("\\") && !u.includes("format=RSS") && !u.includes("&amp;")), `dirty URL leaked: ${JSON.stringify(urls)}`);
});

test("handleSmartCalc formats EMI cleanly in INR with table and LaTeX", async () => {
  const res = await handleSmartCalc({}, { userId: "test" }, { mode: "emi", principal: 1000000, rate: 8.5, years: 10 });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.success, true);
  assert.match(data.response, /₹12,399\/month/);
  assert.match(data.response, /₹10,00,000/);
  assert.match(data.response, /\$\$\\text\{EMI\}/);
  assert.doesNotMatch(data.response, /principalInr|annualRatePercent/);
});
