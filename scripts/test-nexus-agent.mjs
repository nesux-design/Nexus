import test from "node:test";
import assert from "node:assert/strict";
import {
  handleNexusAgentStatus,
  handleNexusAgentRun,
  handleNexusAgentStep,
  handleNexusAgentSessions,
  handleNexusAgentSessionGet,
  handleNexusAgentSessionDelete,
  handleNexusAgentBotCreate,
  handleNexusAgentBotList,
  handleNexusAgentBotToggle,
  handleNexusAgentBotRun,
  handleNexusAgentBotDelete,
  handleQaAudit,
  qaAuditHtmlStatic
} from "../features/nexus-agent.js";

function makeKV() {
  const store = new Map();
  return {
    async get(key, opts) {
      if (!store.has(key)) return null;
      const val = store.get(key);
      if (opts?.type === "json") {
        try { return JSON.parse(val); } catch { return null; }
      }
      return val;
    },
    async put(key, val) {
      store.set(key, typeof val === "string" ? val : JSON.stringify(val));
    },
    async delete(key) {
      store.delete(key);
    },
    list() {
      throw new Error("KV.list() is forbidden in NEXUS!");
    }
  };
}

async function readJson(res) {
  return { status: res.status, body: await res.json() };
}

test("Free tier & spoofed admin header get 403 PREMIUM_REQUIRED on NEXUS Agent run and bot create", async () => {
  const env = { KV: makeKV() };
  const freeAuth = { userId: "admin", plan: "free", isVerifiedAdmin: false };
  const freeRow = { plan: "free", isPremium: false };

  const st = await readJson(await handleNexusAgentStatus(env, freeAuth, freeRow));
  assert.equal(st.status, 200);
  assert.equal(st.body.enabled, false);
  assert.equal(st.body.previewOnly, true);
  assert.equal(st.body.runsPerDay, 0);

  const run = await readJson(await handleNexusAgentRun(env, freeAuth, freeRow, { goal: "Build dashboard" }));
  assert.equal(run.status, 403);
  assert.equal(run.body.code, "PREMIUM_REQUIRED");
  assert.ok(run.body.premiumOffer);

  const bot = await readJson(await handleNexusAgentBotCreate(env, freeAuth, freeRow, { name: "SecBot", goal: "Scan sites" }));
  assert.equal(bot.status, 403);
  assert.equal(bot.body.code, "PREMIUM_REQUIRED");
});

test("Go tier enforces daily runs & persistentBots cap; session CRUD works without KV.list()", async () => {
  const env = { KV: makeKV() };
  const goAuth = { userId: "user_go_1", plan: "go", isPremium: true, isVerifiedAdmin: false };
  const goRow = { plan: "go", isPremium: true };

  const mockRunLLM = async () => ({
    model: "gemini-2.5-flash",
    response: JSON.stringify({
      title: "Verified Landing Page",
      summary: "Built and audited landing page.",
      phases: [{ phase: "Plan", title: "Plan layout", detail: "Responsive layout", status: "done" }],
      commands: ["npm run build"],
      diff: "--- a/index.html\n+++ b/index.html\n+<h1>Hello</h1>",
      artifact: {
        title: "landing",
        language: "html",
        content: '<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="description" content="Clean verified page for test"><title>Test App</title></head><body><main><h1>Hi</h1></main></body></html>'
      },
      finalMarkdown: "All checks green."
    })
  });

  const run1 = await readJson(await handleNexusAgentRun(env, goAuth, goRow, { goal: "Build landing page" }, { runLLM: mockRunLLM, maskModel: () => "NEXUS Pro Core" }));
  assert.equal(run1.status, 200);
  assert.equal(run1.body.session.model, "NEXUS Pro Core");
  assert.equal(run1.body.session.qaReport.score, 100);
  const sid = run1.body.session.id;

  const list = await readJson(await handleNexusAgentSessions(env, goAuth));
  assert.equal(list.body.total, 1);

  const got = await readJson(await handleNexusAgentSessionGet(env, goAuth, { id: sid }));
  assert.equal(got.body.session.title, "Verified Landing Page");

  // Create 2 Cloud Bots (Go limit = 2), 3rd must fail with 403
  const b1 = await readJson(await handleNexusAgentBotCreate(env, goAuth, goRow, { name: "Bot1", goal: "Daily audit", schedule: "daily", toolScopes: ["qa_audit"], spendCapInr: 200 }));
  assert.equal(b1.status, 200);
  const b2 = await readJson(await handleNexusAgentBotCreate(env, goAuth, goRow, { name: "Bot2", goal: "Search news", schedule: "hourly", toolScopes: ["web_search"] }));
  assert.equal(b2.status, 200);
  const b3 = await readJson(await handleNexusAgentBotCreate(env, goAuth, goRow, { name: "Bot3", goal: "Over cap" }));
  assert.equal(b3.status, 403);
  assert.equal(b3.body.code, "PREMIUM_REQUIRED");
  assert.equal(b3.body.premiumOffer?.limitType, "persistent_bots");

  // Toggle pause blocks run, resume allows run
  const paused = await readJson(await handleNexusAgentBotToggle(env, goAuth, { id: b1.body.bot.id }));
  assert.equal(paused.body.status, "paused");
  const blockedRun = await readJson(await handleNexusAgentBotRun(env, goAuth, goRow, { id: b1.body.bot.id }));
  assert.equal(blockedRun.status, 409);

  await handleNexusAgentBotToggle(env, goAuth, { id: b1.body.bot.id, status: "active" });
  const okRun = await readJson(await handleNexusAgentBotRun(env, goAuth, goRow, { id: b1.body.bot.id }, { runLLM: async () => ({ response: "Cycle OK" }) }));
  assert.equal(okRun.status, 200);
  assert.equal(okRun.body.bot.runCount, 1);

  const bList = await readJson(await handleNexusAgentBotList(env, goAuth, goRow));
  assert.equal(bList.body.total, 2);

  await handleNexusAgentBotDelete(env, goAuth, { id: b1.body.bot.id });
  await handleNexusAgentSessionDelete(env, goAuth, { id: sid });
  assert.equal((await readJson(await handleNexusAgentSessions(env, goAuth))).body.total, 0);
});

test("Verified admin has unlimited NEXUS Agent runs & bots", async () => {
  const env = { KV: makeKV() };
  const adminAuth = { userId: "owner_1", plan: "ultra", isVerifiedAdmin: true };
  const st = await readJson(await handleNexusAgentStatus(env, adminAuth, { plan: "ultra" }));
  assert.equal(st.body.isAdmin, true);
  assert.equal(st.body.enabled, true);
  assert.equal(st.body.qaLiveRunner, true);
  assert.ok(st.body.runsPerDay >= 100000);
});

test("qaAuditHtmlStatic catches XSS, secrets, target=_blank, http:// mixed content, missing lang, and scores clean HTML 100/100", async () => {
  const clean = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="description" content="Fully accessible verified test page"><title>Clean App</title></head><body><main><h1>Hello</h1><button type="button">OK</button></main></body></html>';
  const cleanRep = qaAuditHtmlStatic(clean);
  assert.equal(cleanRep.score, 100);
  assert.equal(cleanRep.grade, "A+");
  assert.equal(cleanRep.passed, true);
  assert.equal(cleanRep.securityScore, 100);

  const vuln = `<html><head><title>Bad</title></head><body><div onclick="x()">Hi</div><a href="http://insecure.example.com" target="_blank">Link</a><button></button><script>const k="sk-test1234567890abcdefghijkl";document.body.innerHTML="<b>x</b>";localStorage.setItem("api_key",k);</script></body></html>`;
  const vulnRep = qaAuditHtmlStatic(vuln);
  assert.equal(vulnRep.passed, false);
  const codes = new Set(vulnRep.issues.map((i) => i.code));
  assert.ok(codes.has("HARDCODED_SECRET"));
  assert.ok(codes.has("XSS_DOM_SINK"));
  assert.ok(codes.has("INLINE_EVENT_HANDLER"));
  assert.ok(codes.has("TABNABBING_TARGET_BLANK"));
  assert.ok(codes.has("INSECURE_HTTP"));
  assert.ok(codes.has("SENSITIVE_LOCALSTORAGE"));
  assert.ok(codes.has("MISSING_LANG"));
  assert.ok(codes.has("BUTTON_EMPTY_LABEL"));
  assert.ok(vulnRep.score < 50);

  const env = { KV: makeKV() };
  const apiRes = await readJson(await handleQaAudit(env, { userId: "u_free", plan: "free" }, { plan: "free" }, { html: clean }));
  assert.equal(apiRes.status, 200);
  assert.equal(apiRes.body.score, 100);
  assert.equal(apiRes.body.liveRunnerUnlocked, false);
});

test("handleNexusAgentStep blocks Free/spoofed admin, guards path traversal, and emits valid tool decisions", async () => {
  const env = { KV: makeKV() };
  const freeBlocked = await readJson(await handleNexusAgentStep(env, { userId: "admin", plan: "free", isVerifiedAdmin: false }, { plan: "free" }, { goal: "Hack" }));
  assert.equal(freeBlocked.status, 403);
  assert.equal(freeBlocked.body.code, "PREMIUM_REQUIRED");

  const goAuth = { userId: "go_step_u", plan: "go", isPremium: true };
  const goRow = { plan: "go", isPremium: true };

  const trav = await readJson(await handleNexusAgentStep(env, goAuth, goRow, { goal: "Read secrets", stepIndex: 0 }, {
    runLLM: async () => ({ response: JSON.stringify({ thought: "try escape", tool: "read_file", args: { path: "../../etc/passwd" } }) })
  }));
  assert.equal(trav.status, 400);
  assert.equal(trav.body.code, "PATH_BLOCKED");

  const step1 = await readJson(await handleNexusAgentStep(env, goAuth, goRow, { goal: "Build counter", stepIndex: 0, files: [{ path: "/workspace/index.html", size: 100 }] }, {
    runLLM: async () => ({ model: "gemini", response: JSON.stringify({ thought: "Inspect file first", tool: "read_file", args: { path: "/workspace/index.html" } }) })
  }));
  assert.equal(step1.status, 200);
  assert.equal(step1.body.decision.tool, "read_file");
  assert.equal(step1.body.runsUsedToday, 1);

  const step2 = await readJson(await handleNexusAgentStep(env, goAuth, goRow, { goal: "Build counter", stepIndex: 1, history: [{ tool: "read_file", args: { path: "/workspace/index.html" }, observation: "ok" }] }, {
    runLLM: async () => ({ model: "gemini", response: JSON.stringify({ thought: "Run QA", tool: "qa_test_subagents", args: { path: "/workspace/index.html" } }) })
  }));
  assert.equal(step2.status, 200);
  assert.equal(step2.body.decision.tool, "qa_test_subagents");
  assert.equal(step2.body.runsUsedToday, 1, "stepIndex > 0 must not burn extra daily run credits");
});

