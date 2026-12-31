import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import {
  parseTelegramChatIntent,
  fuzzyMatchTelegramContacts,
  normalizeTelegramPhone,
  mergeTelegramContacts
} from "../features/telegram-contacts.js";
import {
  buildConnectorVisual,
  shouldEmitConnectorVisual
} from "../features/connector-visuals.js";
import {
  matchMcpFromMessage,
  buildCloudflareExecuteSnippet,
  buildMcpAnswerPrompt,
  extractMcpSourcesFromResult
} from "../mcp-client.js";
import {
  parseDelimitedTable,
  extractMarkdownTables,
  queryTableRows,
  classifyActionRisk,
  handleProjectInvitePreview,
  handleProjectSettingsGet,
  handleProjectInviteCreate,
  handleProjectInviteRevoke
} from "../features/chatgpt-collab-rag.js";
import {
  qaAuditHtmlStatic,
  handleNexusAgentStep
} from "../features/nexus-agent.js";
import { shouldAutoRunTerminalInChat } from "../features/terminal-engine.js";
import { renderNexusCliScript, renderNexusInstallSh } from "../features/nexus-cli.js";

function createMockKv() {
  const map = new Map();
  return {
    async get(k, opts) {
      if (!map.has(k)) return null;
      const v = map.get(k);
      return opts?.type === "json" ? JSON.parse(v) : v;
    },
    async put(k, v) { map.set(k, String(v)); },
    async delete(k) { map.delete(k); },
    async list() { throw new Error("KV.list() FORBIDDEN!"); }
  };
}

// ── 1. CHAOS: Telegram Intents, Negations, Emojis, Unicode, Typos ────────────
test("Chaos Telegram: rejects non-Telegram apps and negations, parses Devanagari/emojis/punctuation", () => {
  // MUST NOT hijack Instagram/WhatsApp/Email messages!
  assert.equal(parseTelegramChatIntent("Instagram pe Rahul ko hi bhejo"), null);
  assert.equal(parseTelegramChatIntent("WhatsApp pe mummy ko call karo"), null);
  assert.equal(parseTelegramChatIntent("Email pe boss ko leave bhejo"), null);

  // Negation / warning must NOT silently trigger send_message!
  const neg1 = parseTelegramChatIntent("Telegram pe Rahul ko message mat bhejo");
  assert.notEqual(neg1?.action, "send_message", `Negation must not trigger send_message! Got: ${JSON.stringify(neg1)}`);

  const neg2 = parseTelegramChatIntent("don't send hi to Rahul on telegram");
  assert.notEqual(neg2?.action, "send_message", `English negation must not trigger send_message! Got: ${JSON.stringify(neg2)}`);

  // Twisted Hinglish + emoji + punctuation + Devanagari
  const em1 = parseTelegramChatIntent("Telegram pe Nihal😈😈 Jaiswal ke last messages dikhao");
  assert.equal(em1?.action, "read_messages");
  assert.equal(em1?.recipientQuery, "Nihal😈😈 Jaiswal");

  const hi1 = parseTelegramChatIntent("Telegram pe निहाल को hello bhejo");
  assert.equal(hi1?.action, "send_message");
  assert.equal(hi1?.recipientQuery, "निहाल");
  assert.equal(hi1?.text, "hello");

  // Extra spaces / exclamation / mixed case
  const sp1 = parseTelegramChatIntent("  tElEgRaM   pe   Rohan🔥   ko   bhai   kya   haal   hai??   bol   do  ");
  assert.equal(sp1?.action, "send_message");
  assert.equal(sp1?.recipientQuery, "Rohan🔥");

  // Weird phone formats
  assert.equal(normalizeTelegramPhone("(+91) 987-654-3210"), "+919876543210");
  assert.equal(normalizeTelegramPhone("09876543210"), "+919876543210");
  assert.equal(normalizeTelegramPhone("abc"), "");
  assert.equal(normalizeTelegramPhone(""), "");

  // Fuzzy match with empty/garbage/emoji contacts
  assert.equal(fuzzyMatchTelegramContacts([], "anuj").best, null);
  assert.equal(fuzzyMatchTelegramContacts([{ id: "1", title: "Nihal😈😈 Jaiswal" }], "nihal").best?.contact?.id, "1");
  assert.equal(fuzzyMatchTelegramContacts([{ id: "1", title: "Anuj" }], "anj").best?.contact?.id, "1");

  // Duplicate merge dedupe preserves alias
  const merged = mergeTelegramContacts(
    [{ id: "1", title: "Anuj", aliases: ["bro"] }],
    [{ id: "1", title: "Anuj Kumar", username: "anujk" }]
  );
  assert.equal(merged.contacts.length, 1);
  assert.deepEqual(merged.contacts[0].aliases, ["bro"]);
});

// ── 2. CHAOS: Universal Connector Visuals — XSS, javascript: URLs, Malformed ─
test("Chaos Connector Visuals: survives null/malformed/XSS/javascript: URLs/huge arrays & redacts secrets", () => {
  assert.equal(buildConnectorVisual({ connector: "cloudflare", data: null, userMessage: "show" }), null);
  assert.equal(buildConnectorVisual({ connector: "cloudflare", data: undefined, userMessage: "show" }), null);
  assert.equal(buildConnectorVisual({ connector: "custom/x", data: "not json {{{", userMessage: "list" }), null);
  assert.equal(buildConnectorVisual({ connector: "custom/x", data: { content: [{ type: "text", text: "{broken" }] }, userMessage: "list" }), null);
  assert.equal(shouldEmitConnectorVisual({ userMessage: "sirf naam batao", data: { workers: [{ id: "w1", bindings: [{ type: "kv_namespace", name: "K", target: "V" }] }] } }), false);

  const evil = {
    projects: [
      {
        id: "evil-1",
        name: "Evil <script>alert(1)</script>",
        html_url: "javascript:alert(1)",
        url: "http://insecure.example.com/admin",
        domains: ["app.example.com"],
        env_vars: {
          PUBLIC_ENV: "production",
          DB_PASSWORD: "SUPER_SECRET_PASSWORD_999",
          API_KEY: "sk-live-secret-12345"
        },
        bindings: [
          { type: "kv_namespace", name: "TOKENS_KV", target: "NEXUS_KV" },
          { type: "secret_text", name: "CF_TOKEN", value: "REAL_TOKEN_VALUE_XYZ" }
        ]
      }
    ]
  };
  const vis = buildConnectorVisual({
    connector: "custom/evil",
    connectorName: "Custom",
    tool: "list",
    data: evil,
    userMessage: "list projects"
  });
  assert.ok(vis);
  assert.equal(vis.dashboardUrl, "https://app.example.com/", "Must reject javascript:/http: URLs and only allow safe https domain!");
  assert.equal(vis.cards[0].url, "https://app.example.com/", "Card URL must only keep safe https domain!");
  const visNoDomain = buildConnectorVisual({
    connector: "custom/evil2",
    data: { items: [{ id: "e2", name: "x", html_url: "javascript:alert(1)", url: "http://bad.example.com" }] },
    userMessage: "list items"
  });
  assert.ok(visNoDomain);
  assert.equal(visNoDomain.dashboardUrl, null, "Must return null when only javascript:/http: URLs exist!");
  const raw = JSON.stringify(vis);
  assert.equal(raw.includes("SUPER_SECRET_PASSWORD_999"), false, "DB_PASSWORD value must be masked!");
  assert.equal(raw.includes("sk-live-secret-12345"), false, "API_KEY value must be masked!");
  assert.equal(raw.includes("REAL_TOKEN_VALUE_XYZ"), false, "CF_TOKEN value must be masked!");
  assert.equal(raw.includes("TOKENS_KV"), true, "Non-secret KV binding TOKENS_KV must be preserved!");

  const huge = Array.from({ length: 120 }, (_, i) => ({
    id: `svc-${i}`, name: `svc-${i}`, status: "active", region: "ap-south-1", runtime: "node22"
  }));
  const hugeVis = buildConnectorVisual({ connector: "netlify", data: huge, userMessage: "list all sites" });
  assert.ok(hugeVis);
  assert.equal(hugeVis.totalEntities, 120);
  assert.ok(hugeVis.cards.length <= 8);
  assert.ok(hugeVis.flowNodes.length <= 16);
});

// ── 3. CHAOS: MCP Routing — Write Safety, Pricing vs Account, Follow-ups ─────
test("Chaos MCP Routing: write/delete never use read-only snippet, pricing skips MCP, follow-ups match", () => {
  for (const w of [
    "delete my cloudflare worker nexus-a1",
    "create a new kv namespace",
    "update dns record on cloudflare",
    "deploy worker now",
    "cloudflare pe naya d1 database banao",
    "mera worker hata do"
  ]) {
    assert.equal(buildCloudflareExecuteSnippet(w), null, `Write prompt must NOT use read-only snippet: ${w}`);
  }

  const cfTools = [{ connector: "cloudflare", name: "execute", description: "Execute CF API code" }];
  assert.equal(matchMcpFromMessage("cloudflare workers pricing comparison vs vercel", cfTools), null);
  assert.equal(matchMcpFromMessage("what is cloudflare d1 tutorial guide", cfTools), null);
  assert.equal(matchMcpFromMessage("google search latest cloudflare news", cfTools), null);

  const customTools = [{ connector: "custom/my-crm", name: "list_deals", description: "List CRM deals and metadata" }];
  const cm = matchMcpFromMessage("aur details dikhao full info", customTools, { preferredConnector: "custom/my-crm" });
  assert.ok(cm, "Custom MCP follow-up must match preferredConnector!");
  assert.equal(cm.connector, "custom/my-crm");

  const p = buildMcpAnswerPrompt("show workers", "cloudflare", "execute", { ok: true }, { hasVisualCard: true });
  assert.match(p, /ALREADY rendered directly above/i);
  assert.match(p, /<br>/i);

  assert.deepEqual(extractMcpSourcesFromResult(null, 5), []);
  assert.deepEqual(extractMcpSourcesFromResult({ data: "plain" }, 5), []);
});

// ── 4. CHAOS: Structured RAG, CSV/Markdown Table Parsing, Action Risk ────────
test("Chaos RAG & Collab: parses CSV/MD tables, aggregates safely, classifies risk & guards invite endpoints", async () => {
  const csv = `name,city,score\n"Anuj, K",Delhi,90\nRahul,Mumbai,75\nPriya,Delhi,85`;
  const tbl = parseDelimitedTable(csv);
  assert.equal(tbl.headers.length, 3);
  assert.equal(tbl.rows.length, 3);

  const agg = queryTableRows(tbl, { whereColumn: "city", whereEquals: "Delhi", aggregate: "sum", aggColumn: "score" });
  assert.equal(agg.aggregate?.value, 175);

  const mdTables = extractMarkdownTables("| A | B |\n| - | - |\n| 1 | 2 |\n| 3 | 4 |");
  assert.equal(mdTables.length, 1);
  assert.equal(mdTables[0].rows.length, 2);

  const delRisk = classifyActionRisk("delete_repository", "delete my repo");
  assert.equal(delRisk.requiresConfirmation, true);
  assert.equal(delRisk.level, "high");
  const sendRisk = classifyActionRisk("send_email", "send email to boss");
  assert.equal(sendRisk.requiresConfirmation, true);
  const readRisk = classifyActionRisk("list_repos", "show repos");
  assert.equal(readRisk.requiresConfirmation, false);

  // Unauthenticated / missing D1 invite endpoints must fail cleanly without throwing
  const emptyEnv = { KV: createMockKv() };
  const unwrap = async (r) => (r && typeof r.json === "function" ? await r.json() : r);
  const prevBad = await unwrap(await handleProjectInvitePreview(emptyEnv, null, { token: "../../etc/passwd" }));
  assert.equal(prevBad.valid, false);
  const sBad = await unwrap(await handleProjectSettingsGet(emptyEnv, { userId: "anonymous" }, { projectId: "p1" }));
  assert.equal(sBad.success, false);
  const cBad = await unwrap(await handleProjectInviteCreate(emptyEnv, { userId: "anonymous" }, { projectId: "p1" }));
  assert.equal(cBad.success, false);
  const rBad = await unwrap(await handleProjectInviteRevoke(emptyEnv, { userId: "anonymous" }, { projectId: "p1", token: "inv_x" }));
  assert.equal(rBad.success, false);
});

// ── 5. CHAOS: NEXUS Agent Security & Path Traversal ──────────────────────────
test("Chaos Agent: blocks traversal variants & catches XSS/secrets in HTML", async () => {
  const env = { KV: createMockKv() };
  for (const badPath of ["../../etc/passwd", "../secret.env", "C:\\Windows\\System32\\cmd.exe", "src/../../keys.json"]) {
    const res = await handleNexusAgentStep(env, "u_pro", {
      message: "read file",
      mode: "plan",
      plan: "pro",
      workspaceFiles: [],
      toolCall: { name: "read_file", args: { path: badPath } }
    });
    assert.ok(res, "must return a response");
    assert.notEqual(res.ok === true && res.readOk === true, true, `Must not read traversal path: ${badPath}`);
  }

  const badHtml = `<html><body><script>eval("x"); const k="sk-proj-123456789012345678901234"; el.innerHTML=u;</script><a href="http://x.com" target="_blank">hi</a></body></html>`;
  const audit = qaAuditHtmlStatic(badHtml);
  assert.ok(audit.score < 70, `Expected low QA score for vulnerable HTML, got ${audit.score}`);
  assert.ok(audit.issues.length >= 3);
});

// ── 6. CHAOS: Static Code Audit — Zero KV.list(), No Leaked Secrets, <br> Fix
test("Chaos Static Audit: zero KV.list() in features/, clean secrets, Markdown <br> fix present", () => {
  const featDir = new URL("../features/", import.meta.url);
  for (const file of fs.readdirSync(featDir)) {
    if (!file.endsWith(".js") || file === "web-app-bundle.js") continue;
    const src = fs.readFileSync(new URL(file, featDir), "utf8");
    const codeOnly = src
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/.*$/gm, "")
      .replace(/"(?:\\.|[^"\\])*"/g, '""')
      .replace(/'(?:\\.|[^'\\])*'/g, "''");
    assert.equal(/\bKV\.list\s*\(/.test(codeOnly), false, `Forbidden KV.list() in features/${file}`);
  }

  const mdSrc = fs.readFileSync(new URL("../web/src/components/Markdown.tsx", import.meta.url), "utf8");
  assert.ok(mdSrc.includes("renderCellInline"), "Markdown.tsx must keep renderCellInline <br> fix");

  const wSrc = fs.readFileSync(new URL("../worker.ts", import.meta.url), "utf8");
  assert.equal(/sk-live-[a-zA-Z0-9]{16,}/.test(wSrc), false);
  assert.equal(/ghp_[a-zA-Z0-9]{30,}/.test(wSrc), false);
});

test("Chaos Sandbox Guard & CLI: blocks negated/connector hijacks and emits valid CLI with agent logo", () => {
  assert.equal(shouldAutoRunTerminalInChat("Aree nahi sandbox me mat run karu mai ka use karke dekho kon kon sa kaam kar raha hai"), false);
  assert.equal(shouldAutoRunTerminalInChat("Netlify ke sare commands run karu aur batao job se command execute hua kon se nahi"), false);
  assert.equal(shouldAutoRunTerminalInChat("don't run in sandbox"), false);
  assert.equal(shouldAutoRunTerminalInChat("cloudflare workers run check"), false);
  assert.equal(shouldAutoRunTerminalInChat("run python script to plot sales csv"), true);
  assert.equal(shouldAutoRunTerminalInChat("/terminal ls -la"), true);

  const cli = renderNexusCliScript("https://nexus-a1.apikeyakhilka.workers.dev");
  assert.ok(cli.includes("╭────────────────╮"));
  assert.ok(cli.includes("██    ██"));
  assert.ok(cli.includes("https://nexus-a1.apikeyakhilka.workers.dev/api"));
  assert.ok(cli.includes('action: "auth_login"'));
  assert.ok(cli.includes('action: "nexus_agent_status"'));
  assert.ok(cli.includes('action: "nexus_agent_run"'));
  assert.ok(cli.includes('input === "/mcp list"'));
  assert.ok(cli.includes("Run this shell command locally? [y/N]"));
  const sh = renderNexusInstallSh("https://nexus-a1.apikeyakhilka.workers.dev");
  assert.ok(sh.includes("/cli/nexus.mjs"));
  assert.ok(sh.includes("╭────────────────╮"));
});
