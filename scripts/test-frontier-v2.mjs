/**
 * Executable integration test suite for all 16 NEXUS Frontier v2 features.
 * Runs cleanly on Node 22 with zero external packages:
 *   node --test scripts/test-frontier-v2.mjs
 */

import test from "node:test";
import assert from "node:assert/strict";
import { deflateRawSync, deflateSync } from "node:zlib";

import {
  handleBotSave, handleBotHistory, handleBotRollback, handleBotChat, handleBotHandoff, resolveBotFromMessage,
  handleWikiCreate, handleWikiUpdate, handleWikiRollback, handleWikiShare, handleWikiPublicRoute,
  handleActionCard, handleCardReact, handleCardSavedList,
  handleTelegramBotConfig, processTelegramEvent, handleTelegramWebhook, runDueTelegramFollowUps,
  handleImageEditV2
} from "../features/grok-pack.js";

import {
  checkSensitiveMemory, handleMemorySettingsUpdate, handleMemoryUpdate, handleMemoryPin,
  handleMemoryPause, handleMemorySearch, handleMemoryClear, selectActiveMemories,
  executeDreamCycle, handleDreamReview, withMemoryWriteLock,
  saveSkillV2, handleSkillHistory, handleSkillDiff, handleSkillRollback, handleSkillExport, matchUserSkillV2,
  DOMAIN_AGENT_PACKS, handleAgentPackRun, handleAgentPackInstall
} from "../features/claude-memory-skills.js";

import {
  handleOutcomeRun, handleOutcomeRetry,
  handleDispatchCreate, handleDispatchTick, handleDispatchSteer, handleDispatchControl,
  handleLiveArtifactCreate, handleArtifactStateHttp, handleLiveArtifactShare, handleLiveArtifactUpdate
} from "../features/claude-agent-ops.js";

import {
  handleProjectInviteCreate, handleProjectInviteJoin, handleProjectMembersList,
  handleGroupThreadCreate, handleGroupThreadSend,
  handlePulseSettings, generatePulseCardsForUser, handlePulseFeedback,
  discoverAppsForInput, handleAppActionConfirm, classifyActionRisk,
  parseStructuredDocument, buildStructuredRagChunks, queryTableRows, handleRagParsePreview, handleRagQueryTable
} from "../features/chatgpt-collab-rag.js";

// ── Minimal in-memory KV + D1 mocks (asserts zero KV.list() usage!) ──
function makeMockKV() {
  const store = new Map();
  return {
    async get(key, opts) {
      const val = store.get(key);
      if (val === undefined) return null;
      return opts?.type === "json" ? JSON.parse(val) : val;
    },
    async put(key, value) { store.set(key, String(value)); },
    async delete(key) { store.delete(key); },
    list() { throw new Error("FORBIDDEN: KV.list() must never be called!"); },
    _dump: store
  };
}

function makeMockEnv(extra = {}) {
  return {
    KV: makeMockKV(),
    ENCRYPTION_KEY: "test-encryption-key-must-be-at-least-32-bytes-long!!",
    NEXUS_TELEGRAM_BRIDGE_SECRET: "tg-secret-xyz",
    ...extra
  };
}

/** Tiny ZIP builder for testing real XLSX & DOCX deflate-raw parsing end-to-end. */
function buildZipBase64(fileMap) {
  const td = new TextEncoder();
  const localParts = [];
  const cdParts = [];
  let offset = 0;

  const u16 = (v) => { const b = Buffer.alloc(2); b.writeUInt16LE(v, 0); return b; };
  const u32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32LE(v >>> 0, 0); return b; };

  for (const [name, content] of Object.entries(fileMap)) {
    const nameBytes = Buffer.from(td.encode(name));
    const raw = Buffer.from(typeof content === "string" ? td.encode(content) : content);
    const comp = deflateRawSync(raw);

    const lh = Buffer.concat([
      u32(0x04034b50), u16(20), u16(0), u16(8), u16(0), u16(0), u32(0),
      u32(comp.length), u32(raw.length), u16(nameBytes.length), u16(0), nameBytes, comp
    ]);
    const cd = Buffer.concat([
      u32(0x02014b50), u16(20), u16(20), u16(0), u16(8), u16(0), u16(0), u32(0),
      u32(comp.length), u32(raw.length), u16(nameBytes.length), u16(0), u16(0), u16(0), u16(0), u32(0),
      u32(offset), nameBytes
    ]);
    localParts.push(lh);
    cdParts.push(cd);
    offset += lh.length;
  }
  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.concat([
    u32(0x06054b50), u16(0), u16(0), u16(Object.keys(fileMap).length), u16(Object.keys(fileMap).length),
    u32(cdBuf.length), u32(offset), u16(0)
  ]);
  return Buffer.concat([...localParts, cdBuf, eocd]).toString("base64");
}

// ── Tests ──────────────────────────────────────────────────────────────────

test("#2 Custom Multi-Bot Personas + Handoff + History Rollback", async () => {
  const env = makeMockEnv();
  const auth = { userId: "u1" };
  const deps = { runLLM: async (p) => ({ response: `OK:${p.slice(0, 60)}`, model: "mock" }) };

  const c1 = await (await handleBotSave(env, auth, { name: "Coder", handle: "coder", role: "Backend Engineer", instructions: "Write clean TS.\nAdd tests.", handoffKeywords: ["bug", "api"] })).json();
  assert.equal(c1.success, true);
  assert.equal(c1.bot.version, 1);

  const u1 = await (await handleBotSave(env, auth, { botId: "coder", instructions: "Write clean TS.\nUse strict mode.\nAdd tests." }, true)).json();
  assert.equal(u1.bot.version, 2);
  assert.match(u1.diff.summary, /\+1 \/ -0/);

  const hist = await (await handleBotHistory(env, auth, { botId: "coder" })).json();
  assert.equal(hist.history.length, 2);

  const rb = await (await handleBotRollback(env, auth, { botId: "coder", version: 1 })).json();
  assert.equal(rb.bot.version, 3);
  assert.equal(rb.bot.instructions, "Write clean TS.\nAdd tests.");

  await handleBotSave(env, auth, { name: "Researcher", handle: "research", role: "Web Researcher", instructions: "Cite sources.", handoffKeywords: ["research", "market"] });
  const mention = await resolveBotFromMessage(env, "u1", "@coder fix this api bug");
  assert.equal(mention.bot.handle, "coder");
  assert.equal(mention.strippedMessage, "fix this api bug");

  const ho = await (await handleBotHandoff(env, auth, { from: "coder", task: "Do market research on edge DBs" }, deps)).json();
  assert.equal(ho.toBot.handle, "research");
  const chat = await (await handleBotChat(env, auth, { botId: "coder", message: "Review code" }, deps)).json();
  assert.equal(chat.success, true);
});

test("#3 Living Wiki Create, Update Diff, Rollback & Share CSP", async () => {
  const env = makeMockEnv();
  const auth = { userId: "u1" };
  let calls = 0;
  const deps = {
    search: async () => ({ content: "Cloudflare D1 is serverless SQLite.", sources: [{ title: "CF D1", url: "https://developers.cloudflare.com/d1/" }] }),
    runLLM: async () => {
      calls++;
      return {
        response: JSON.stringify({
          title: "Cloudflare D1",
          subtitle: "Edge SQLite Database",
          summary: calls === 1 ? "Initial summary." : "Updated summary with read replicas.",
          keyFacts: [{ label: "Engine", value: "SQLite" }],
          sections: [{ heading: "Overview", content: calls === 1 ? "Serverless SQLite [1]." : "Serverless SQLite with global read replicas [1]." }]
        }),
        model: "mock"
      };
    }
  };
  const cr = await (await handleWikiCreate(env, auth, { topic: "Cloudflare D1", autoRefresh: true }, deps)).json();
  assert.equal(cr.wiki.version, 1);
  const up = await (await handleWikiUpdate(env, auth, { wikiId: cr.wiki.id, notes: "Added read replicas" }, deps)).json();
  assert.equal(up.wiki.version, 2);
  assert.ok(up.diff.additions > 0);
  const sh = await (await handleWikiShare(env, auth, { wikiId: cr.wiki.id }, "https://nexus.test")).json();
  const pub = await handleWikiPublicRoute(env, sh.shareToken);
  assert.equal(pub.status, 200);
  assert.match(pub.headers.get("Content-Security-Policy"), /default-src 'none'/);
  const html = await pub.text();
  assert.match(html, /read replicas/);
  const rb = await (await handleWikiRollback(env, auth, { wikiId: cr.wiki.id, version: 1 })).json();
  assert.equal(rb.wiki.version, 3);
  assert.match(rb.response, /Initial summary/);
});

test("#4 Rich Structured Action Cards & Reactions", async () => {
  const env = makeMockEnv();
  const auth = { userId: "u1" };
  const deps = {
    search: async () => ({ content: "Sony WH-1000XM5 ₹29990", sources: [] }),
    runLLM: async () => ({
      response: JSON.stringify({
        type: "shopping", title: "Best Headphones", currency: "INR",
        items: [{ name: "Sony WH-1000XM5", price: "₹29,990", rating: 4.7, store: "Amazon India", pros: ["ANC"], cons: ["Price"], pairsWellWith: ["Case"], url: "javascript:alert(1)" }]
      })
    })
  };
  const r = await (await handleActionCard(env, auth, { type: "shopping", query: "headphones", budget: 30000 }, deps)).json();
  assert.equal(r.card.type, "shopping");
  assert.match(r.card.items[0].url, /^https:\/\/www\.amazon\.in/); // sanitized dangerous javascript: URL!
  const react = await (await handleCardReact(env, auth, { cardId: r.card.id, reaction: "🔥", card: r.card })).json();
  assert.equal(react.total, 1);
  const saved = await (await handleCardSavedList(env, auth)).json();
  assert.equal(saved.cards[0].reaction, "🔥");
});

test("#5 Smart Telegram Group @Bot Mode (Quiet, Step-Back, Edit, Follow-Up, Webhook Auth)", async () => {
  const env = makeMockEnv();
  const auth = { userId: "u1" };
  const deps = { runLLM: async () => ({ response: "On it!", model: "mock" }) };
  await handleTelegramBotConfig(env, auth, { botHandle: "nexusbot", quietInGroups: true, autoStepBack: true, followUpMinutes: 30 });

  const ignored = await processTelegramEvent(env, "u1", { message: { chat: { id: "-100", type: "group" }, message_id: 1, from: { username: "dev1" }, text: "random chatter" } }, deps);
  assert.equal(ignored.replied, false);
  assert.equal(ignored.reason, "quiet_in_group_not_tagged");

  const stepped = await processTelegramEvent(env, "u1", { message: { chat: { id: "-100", type: "group" }, message_id: 2, from: { username: "dev1" }, text: "@nexusbot what port?", threadHasHumanReply: true } }, deps);
  assert.equal(stepped.replied, false);
  assert.equal(stepped.reason, "teammate_already_answered");

  const replied = await processTelegramEvent(env, "u1", { message: { chat: { id: "-101", type: "group" }, message_id: 3, from: { username: "dev1" }, text: "@nexusbot remind me about deploy?" } }, deps);
  assert.equal(replied.replied, true);
  assert.equal(replied.followUpScheduled, true);

  const edited = await processTelegramEvent(env, "u1", { edited_message: { chat: { id: "-101", type: "group" }, message_id: 3, from: { username: "dev1" }, text: "@nexusbot updated deploy question?" } }, deps);
  assert.equal(edited.isEdited, true);

  // Webhook fail-closed check
  const badReq = new Request("https://nexus.test/telegram/events", { method: "POST", headers: { "X-Telegram-Bot-Api-Secret-Token": "wrong" }, body: "{}" });
  assert.equal((await handleTelegramWebhook(badReq, env, deps)).status, 401);

  // Backdate follow-up and test cron runner
  const fq = await env.KV.get("tg_followups:index", { type: "json" });
  fq[0].dueAt = Date.now() - 1000;
  await env.KV.put("tg_followups:index", JSON.stringify(fq));
  const cron = await runDueTelegramFollowUps(env);
  assert.equal(cron.triggered, 1);
  assert.match(await env.KV.get("pending_notification:u1"), /Telegram follow-up/);
});

test("#6 Multi-Ref Image Editing v2 (Vision Synth + Workers AI Fallback)", async () => {
  const env = makeMockEnv({
    AI: {
      async run(model) {
        assert.match(model, /flux|stable-diffusion/);
        return { image: Buffer.from("fake-png-bytes").toString("base64") };
      }
    }
  });
  const saved = [];
  const deps = {
    getNextKey: () => null, // force Workers AI fallback path
    analyzeImage: async () => "red sports car in studio",
    saveImageToKV: async (_e, id) => saved.push(id),
    generateId: () => "img-test-1",
    workerUrl: "https://nexus.test"
  };
  const r = await (await handleImageEditV2(env, { userId: "u1" }, {
    mode: "merge",
    instruction: "Combine car and mountain sunset",
    referenceImages: ["data:image/png;base64," + "A".repeat(80), "data:image/png;base64," + "B".repeat(80)]
  }, deps)).json();
  assert.equal(r.success, true);
  assert.equal(r.referenceCount, 2);
  assert.equal(r.usedNativeMultiRef, false);
  assert.ok(r.fallbackNote);
  assert.equal(saved[0], "img-test-1");
});

test("#9 Memory Control Center + Sensitive-Topic Guard", async () => {
  const env = makeMockEnv();
  const auth = { userId: "u1" };
  assert.equal(checkSensitiveMemory("my password is supersecret").blocked, true);
  assert.equal(checkSensitiveMemory("sk-1234567890abcdefghijklmnop").hardBlock, true);
  assert.equal(checkSensitiveMemory("I was diagnosed with diabetes").blocked, true);
  assert.equal(checkSensitiveMemory("I was diagnosed with diabetes", { allowSensitive: true }).blocked, false);
  assert.equal(checkSensitiveMemory("my password is 123", { allowSensitive: true }).hardBlock, true); // ALWAYS blocked!

  await env.KV.put("explicit_memory:u1", JSON.stringify([
    { id: "m1", fact: "Prefers concise Hinglish replies", category: "preference", pinned: false, paused: false },
    { id: "m2", fact: "Deploys Nexus on Cloudflare Workers", category: "project", pinned: false, paused: false }
  ]));
  await handleMemoryPin(env, auth, { memoryId: "m2", pinned: true });
  await handleMemoryPause(env, auth, { memoryId: "m1", paused: true });
  const active = selectActiveMemories(await env.KV.get("explicit_memory:u1", { type: "json" }), await handleMemorySettingsUpdate(env, auth, { dreamingMode: "review" }).then((r) => r.json()).then((d) => d.settings));
  assert.equal(active.length, 1);
  assert.equal(active[0].id, "m2");

  const sr = await (await handleMemorySearch(env, auth, { query: "Cloudflare" })).json();
  assert.equal(sr.total, 1);
  const clr = await (await handleMemoryClear(env, auth, { confirm: true, keepPinned: true })).json();
  assert.equal(clr.removed, 1);
  assert.equal(clr.remaining, 1);
});

test("memory mutations serialize per account so simultaneous pin/pause changes survive", async () => {
  const env = makeMockEnv();
  const auth = { userId: "memory-race-user" };
  await env.KV.put("explicit_memory:memory-race-user", JSON.stringify([
    { id: "pin-me", fact: "Use a careful memory write queue", pinned: false, paused: false },
    { id: "pause-me", fact: "Keep terminal logs available", pinned: false, paused: false }
  ]));
  await Promise.all([
    handleMemoryPin(env, auth, { memoryId: "pin-me", pinned: true }),
    handleMemoryPause(env, auth, { memoryId: "pause-me", paused: true })
  ]);
  const memories = await env.KV.get("explicit_memory:memory-race-user", { type: "json" });
  assert.equal(memories.find((m) => m.id === "pin-me").pinned, true);
  assert.equal(memories.find((m) => m.id === "pause-me").paused, true);
  const order = [];
  await Promise.all([
    withMemoryWriteLock(auth.userId, async () => { order.push("first-start"); await new Promise((resolve) => setTimeout(resolve, 5)); order.push("first-end"); }),
    withMemoryWriteLock(auth.userId, async () => { order.push("second"); })
  ]);
  assert.deepEqual(order, ["first-start", "first-end", "second"]);
});

test("#7 Dreaming Background Memory Engine (Dedup, Guard & Review Mode)", async () => {
  const env = makeMockEnv();
  const auth = { userId: "u1" };
  await env.KV.put("explicit_memory:u1", JSON.stringify([
    { id: "p1", fact: "Uses TypeScript for Cloudflare Workers", pinned: true },
    { id: "d1", fact: "Prefers short Hinglish replies", pinned: false },
    { id: "d2", fact: "Prefers short Hinglish replies", pinned: false }
  ]));
  await env.KV.put("history_idx:u1", JSON.stringify([{ user: "Give me short bullets", assistant: "Sure!" }]));
  const deps = {
    runLLM: async () => ({
      response: JSON.stringify({
        newMemories: [
          { fact: "Prefers bulleted answers for engineering tasks", category: "preference", confidence: 0.9 },
          { fact: "My api_key is sk-abcdefghijklmnopqrstuvwxyz", category: "fact", confidence: 0.9 } // MUST be blocked!
        ],
        patterns: ["Always asks for diffs"],
        optimizations: ["Auto-enable concise developer style"]
      })
    })
  };
  const autoRun = await executeDreamCycle(env, "u1", deps, { force: true, mode: "auto" });
  assert.equal(autoRun.report.addedCount, 1);
  assert.equal(autoRun.report.blockedCount, 1);
  assert.equal(autoRun.report.mergedCount, 1);

  const reviewRun = await executeDreamCycle(env, "u1", deps, { force: true, mode: "review" });
  assert.equal(reviewRun.report.pendingCount, 0); // already learned in autoRun!
  await env.KV.put("dream_pending:u1", JSON.stringify([{ id: "cand1", fact: "Tracks exams weekly", category: "goal" }]));
  const app = await (await handleDreamReview(env, auth, { candidateId: "cand1", decision: "approve" })).json();
  assert.equal(app.remainingPending, 0);
});

test("#10 Skills 2.0 + #13 Domain Agent Packs", async () => {
  const env = makeMockEnv();
  const auth = { userId: "u1" };
  assert.equal(DOMAIN_AGENT_PACKS.length, 8);
  await saveSkillV2(env, auth, { name: "PR Audit", slashCommand: "audit", instructions: "Check bugs.", triggers: ["audit pr"], steps: ["Read diff", "Flag risks"] });
  await saveSkillV2(env, auth, { id: "pr-audit", name: "PR Audit", instructions: "Check bugs.\nCheck SQL injection." });
  const diff = await (await handleSkillDiff(env, auth, { skillId: "pr-audit", fromVersion: 1, toVersion: 2 })).json();
  assert.equal(diff.diff.additions, 1);
  const rb = await (await handleSkillRollback(env, auth, { skillId: "pr-audit", version: 1 })).json();
  assert.equal(rb.skill.version, 3);
  const m = await matchUserSkillV2(env, "u1", "/audit check this handler");
  assert.equal(m.skill.id, "pr-audit");
  assert.match(m.prompt, /1\. Read diff/);
  const exp = await (await handleSkillExport(env, auth, { skillId: "pr-audit" })).json();
  assert.equal(exp.bundle.format, "nexus-skill-v2");
  const hist = await (await handleSkillHistory(env, auth, { skillId: "pr-audit" })).json();
  assert.equal(hist.history.length, 3);

  const runPack = await (await handleAgentPackRun(env, auth, { packId: "finance_analyst", subAgent: "unit_economics", message: "Calc LTV/CAC" }, { runLLM: async (p) => ({ response: p }) })).json();
  assert.match(runPack.response, /Unit Economics Analyst/);
  const inst = await (await handleAgentPackInstall(env, auth, { packId: "coding_architect", as: "skill" }, handleBotSave)).json();
  assert.equal(inst.skill.id, "pack-coding-architect");
});

test("#8 Outcomes Rubric Loop (Fail -> Refine -> Pass)", async () => {
  const env = makeMockEnv();
  const auth = { userId: "u1" };
  let gradeCalls = 0;
  const deps = {
    runLLM: async (prompt) => {
      if (prompt.includes("strict independent rubric grader")) {
        gradeCalls++;
        return {
          response: JSON.stringify(gradeCalls === 1
            ? { overallScore: 55, pass: false, gaps: ["Missing rollback plan"], refineInstruction: "Add rollback steps" }
            : { overallScore: 92, pass: true, gaps: [], refineInstruction: "" })
        };
      }
      return { response: gradeCalls === 0 ? "Draft v1" : "Draft v2 with rollback plan" };
    }
  };
  const r = await (await handleOutcomeRun(env, auth, { goal: "Write migration plan", criteria: ["Includes rollback"], maxAttempts: 3, passScore: 80, requireApproval: true }, { ...deps, saveApproval: async (e, u, a) => e.KV.put(`apr:${a.id}`, JSON.stringify(a)) })).json();
  assert.equal(r.outcome.status, "awaiting_approval");
  assert.equal(r.outcome.iterations.length, 2);
  assert.equal(r.outcome.bestScore, 92);
  assert.ok(r.approval);

  const retry = await (await handleOutcomeRetry(env, auth, { outcomeId: r.outcome.id }, deps)).json();
  assert.equal(retry.outcome.iterations.length, 3);
});

test("#11 Dispatch Multi-Day Checkpoints, Steer & Approval Gate", async () => {
  const env = makeMockEnv();
  const auth = { userId: "u1" };
  const deps = {
    runLLM: async (p) => ({ response: `Done step | hasSteer=${p.includes("Focus on India")}` }),
    saveApproval: async (e, u, a) => e.KV.put(`apr:${a.id}`, JSON.stringify(a))
  };
  const cr = await (await handleDispatchCreate(env, auth, {
    title: "Launch Mission",
    goal: "Prepare launch",
    steps: [
      { title: "Research", instruction: "Analyze market", type: "ai" },
      { title: "Send Email", instruction: "Notify beta users", type: "ai", requireApproval: true }
    ]
  }, deps)).json();
  await handleDispatchSteer(env, auth, { dispatchId: cr.session.id, instruction: "Focus on India" });
  const t1 = await (await handleDispatchTick(env, auth, { dispatchId: cr.session.id }, deps)).json();
  assert.equal(t1.progressed, true);
  assert.match(t1.checkpoint.output, /hasSteer=true/);

  const t2 = await (await handleDispatchTick(env, auth, { dispatchId: cr.session.id }, deps)).json();
  assert.equal(t2.status, "awaiting_approval");

  const t3 = await (await handleDispatchTick(env, auth, { dispatchId: cr.session.id, approveCurrentStep: true }, deps)).json();
  assert.equal(t3.status, "completed");
  assert.equal(t3.summary.progressPct, 100);

  const p = await (await handleDispatchControl(env, auth, { dispatchId: cr.session.id }, "paused")).json();
  assert.equal(p.code, "ALREADY_COMPLETED");
});

test("#12 Live Stateful Artifacts (HMAC Tokens, Read-Only Enforcement, Optimistic Concurrency)", async () => {
  const env = makeMockEnv();
  const auth = { userId: "u1" };
  const cr = await (await handleLiveArtifactCreate(env, auth, { template: "habit_tracker", title: "Daily Habits", initialState: { habits: [] } }, "https://nexus.test")).json();
  assert.equal(cr.artifact.template, "habit_tracker");
  const id = cr.artifact.id;
  const readTok = cr.artifact.shareReadToken;

  // Read-only token can GET but NOT PUT
  const rGet = await handleArtifactStateHttp(new Request(`https://nexus.test/artifact-state/${id}?token=${encodeURIComponent(readTok)}`), env, id);
  assert.equal(rGet.status, 200);
  const rBadWrite = await handleArtifactStateHttp(new Request(`https://nexus.test/artifact-state/${id}`, {
    method: "PUT", headers: { "X-Artifact-Token": readTok }, body: JSON.stringify({ state: { hacked: true } })
  }), env, id);
  assert.equal(rBadWrite.status, 403);

  // Tampered token rejected
  const rTamper = await handleArtifactStateHttp(new Request(`https://nexus.test/artifact-state/${id}?token=rw.9999999999.bad`), env, id);
  assert.equal(rTamper.status, 401);

  // Valid rw share token updates with optimistic concurrency check
  const rwShare = await (await handleLiveArtifactShare(env, auth, { artifactId: id, scope: "rw" }, "https://nexus.test")).json();
  const rOk = await handleArtifactStateHttp(new Request(`https://nexus.test/artifact-state/${id}`, {
    method: "PUT", headers: { "X-Artifact-Token": rwShare.token }, body: JSON.stringify({ state: { habits: [{ name: "Code", days: [] }] }, ifVersion: 1 })
  }), env, id);
  assert.equal(rOk.status, 200);
  assert.equal((await rOk.json()).version, 2);

  const rConflict = await handleArtifactStateHttp(new Request(`https://nexus.test/artifact-state/${id}`, {
    method: "PUT", headers: { "X-Artifact-Token": rwShare.token }, body: JSON.stringify({ state: { stale: true }, ifVersion: 1 })
  }), env, id);
  assert.equal(rConflict.status, 409);

  const upd = await (await handleLiveArtifactUpdate(env, auth, { artifactId: id, patch: { note: "synced" } })).json();
  assert.equal(upd.version, 3);
});

test("#14 Shared Projects & Multi-User Group Chats (KV fallback + attribution)", async () => {
  const env = makeMockEnv();
  await env.KV.put("project:owner1:p-alpha", JSON.stringify({ id: "p-alpha", name: "Alpha Launch", instructions: "Be crisp", docs: [{ title: "Spec", content: "Launch Q1" }] }));
  const inv = await (await handleProjectInviteCreate(env, { userId: "owner1" }, { projectId: "p-alpha", role: "editor" })).json();
  const joined = await (await handleProjectInviteJoin(env, { userId: "teammate2" }, { token: inv.invite.token })).json();
  assert.equal(joined.role, "editor");
  const mems = await (await handleProjectMembersList(env, { userId: "teammate2" }, { projectId: "p-alpha" })).json();
  assert.equal(mems.members.length, 2);

  const th = await (await handleGroupThreadCreate(env, { userId: "owner1" }, { projectId: "p-alpha", title: "Launch Sync" })).json();
  let seenPrompt = "";
  const send = await (await handleGroupThreadSend(env, { userId: "teammate2" }, { projectId: "p-alpha", threadId: th.thread.id, senderName: "Riya", message: "When do we ship?" }, {
    runLLM: async (p) => { seenPrompt = p; return { response: "We ship Q1!", model: "mock" }; }
  })).json();
  assert.equal(send.response, "We ship Q1!");
  assert.match(seenPrompt, /Riya: When do we ship/);
  assert.match(seenPrompt, /Launch Q1/);
});

test("#15 Proactive Pulse v2 + Feedback Mute/Boost", async () => {
  const env = makeMockEnv();
  const auth = { userId: "u1" };
  await handlePulseSettings(env, auth, { enabled: true, maxCards: 2, muteTopics: ["crypto"] });
  const deps = {
    search: async (q) => ({ content: `Fresh news about ${q}`, sources: [{ title: "Src", url: "https://example.com" }] }),
    runLLM: async (p) => ({
      response: p.includes("pick ")
        ? JSON.stringify([{ topic: "crypto", whyForYou: "muted" }, { topic: "cloudflare workers", whyForYou: "stack" }])
        : JSON.stringify({ headline: "Workers Update", summary: "New feature shipped.", category: "tech", actionSuggestion: "Read changelog" })
    })
  };
  const out = await generatePulseCardsForUser(env, "u1", deps, { force: true });
  assert.equal(out.cards.length, 1); // crypto muted!
  assert.equal(out.cards[0].topic, "cloudflare workers");
  await handlePulseFeedback(env, auth, { cardId: out.cards[0].id, feedback: "dismiss" });
  const cfg = await env.KV.get("pulse_cfg:u1", { type: "json" });
  assert.ok(cfg.muteTopics.includes("cloudflare workers"));
});

test("#16 Inline @App Discovery + Risk Confirmation", async () => {
  const env = makeMockEnv();
  assert.equal(classifyActionRisk("delete_repo").level, "high");
  assert.equal(classifyActionRisk("list_repos").level, "low");
  const disc = await discoverAppsForInput({
    env, userId: "u1", query: "@github delete old repo and check @notion",
    pluginRegistry: { github: { tools: [{ name: "list_repos" }] }, notion: { tools: [{ name: "list_pages" }] } },
    mcpConnectors: {},
    listIntegrations: async () => [{ app_name: "github" }],
    listCustomMcps: async () => ({ connectors: [] })
  });
  assert.equal(disc.connected.length, 1);
  assert.equal(disc.connected[0].id, "github");
  assert.equal(disc.unconnected.length, 1);
  assert.equal(disc.unconnected[0].id, "notion");
  assert.equal(disc.confirmation.riskLevel, "high");

  let savedApr = null;
  const conf = await (await handleAppActionConfirm(env, { userId: "u1" }, { app: "github", tool: "delete_repo", params: { repo: "old" } }, { saveApproval: async (_e, _u, a) => { savedApr = a; } })).json();
  assert.equal(conf.risk.requiresConfirmation, true);
  assert.equal(savedApr.riskLevel, "high");
});

test("#17 Table-Aware RAG v2 (CSV Quotes, Markdown, XLSX deflate-raw, DOCX deflate-raw, PDF FlateDecode, Table Query)", async () => {
  // CSV RFC-4180
  const csv = 'Item,City,Amount\n"Widget, Pro","Mumbai",1500\n"Cable",Delhi,500\n"Dock",Mumbai,3000';
  const csvParsed = await parseStructuredDocument({ content: csv, filename: "sales.csv" });
  assert.equal(csvParsed.format, "csv");
  assert.equal(csvParsed.tables[0].rows[0][0], "Widget, Pro");
  const q = queryTableRows(csvParsed.tables[0], { whereColumn: "City", whereEquals: "Mumbai", aggregate: "sum", aggColumn: "Amount", sortBy: "Amount", sortDir: "desc" });
  assert.equal(q.totalMatched, 2);
  assert.equal(q.aggregate.value, 4500);
  assert.equal(q.rows[0].Item, "Dock");

  // Real XLSX (ZIP + deflate-raw)
  const xlsxB64 = buildZipBase64({
    "xl/workbook.xml": `<workbook><sheets><sheet name="Revenue" sheetId="1"/></sheets></workbook>`,
    "xl/sharedStrings.xml": `<sst><si><t>Product</t></si><si><t>Q4</t></si><si><t>Nexus Pro</t></si></sst>`,
    "xl/worksheets/sheet1.xml": `<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>99000</v></c></row></sheetData></worksheet>`
  });
  const xlsxParsed = await parseStructuredDocument({ base64: xlsxB64, filename: "rev.xlsx" });
  assert.equal(xlsxParsed.tables[0].name, "Revenue");
  assert.deepEqual(xlsxParsed.tables[0].headers, ["Product", "Q4"]);
  assert.deepEqual(xlsxParsed.tables[0].rows[0], ["Nexus Pro", "99000"]);
  const chunks = buildStructuredRagChunks("rev.xlsx", xlsxParsed);
  assert.match(chunks[0].citation, /sheet:Revenue\|rows:2-2/);

  // Real DOCX (ZIP + deflate-raw)
  const docxB64 = buildZipBase64({
    "word/document.xml": `<w:document><w:body><w:p><w:r><w:t>Executive Brief</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Metric</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Value</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:p><w:r><w:t>MRR</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>50000</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>`
  });
  const docxParsed = await parseStructuredDocument({ base64: docxB64, filename: "brief.docx" });
  assert.equal(docxParsed.tables.length, 1);
  assert.equal(docxParsed.tables[0].rows[0][1], "50000");

  // Real PDF FlateDecode text stream
  const pdfStream = deflateSync(Buffer.from("BT /F1 12 Tf (Hello Nexus PDF Page) Tj ET", "latin1"));
  const pdfBuf = Buffer.concat([
    Buffer.from("%PDF-1.4\n1 0 obj << /Filter /FlateDecode /Length " + pdfStream.length + " >>\nstream\n", "latin1"),
    pdfStream,
    Buffer.from("\nendstream\nendobj\n%%EOF", "latin1")
  ]);
  const pdfParsed = await parseStructuredDocument({ base64: pdfBuf.toString("base64"), filename: "doc.pdf" });
  assert.match(pdfParsed.pages[0].text, /Hello Nexus PDF Page/);

  // API handlers
  const prev = await (await handleRagParsePreview({ content: csv, filename: "sales.csv" })).json();
  assert.equal(prev.tableCount, 1);
  const env = makeMockEnv();
  await env.KV.put("rag_doc:u1:sales-1", JSON.stringify({ id: "sales-1", title: "sales.csv", tables: csvParsed.tables }));
  const qr = await (await handleRagQueryTable(env, { userId: "u1" }, { docId: "sales-1", aggregate: "sum", aggColumn: "Amount" })).json();
  assert.equal(qr.aggregate.value, 5000);
});
