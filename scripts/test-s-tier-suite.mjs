import assert from "node:assert/strict";
import { test } from "node:test";
import {
  checkEntitlement,
  SPEED_MULTIPLIERS,
  listCanonicalPlans
} from "../features/premium-admin-security.js";
import {
  verifyHtmlAppStatic,
  handleByokSave,
  handleByokStatus,
  handleByokDelete,
  handleQuotaSpendCap,
  handleBankedResetUse,
  handleSessionUsageCost,
  handleCrossProjectContext
} from "../features/s-tier-suite.js";

function makeMemKv() {
  const store = new Map();
  return {
    store,
    async get(k, opts) {
      if (!store.has(k)) return null;
      const v = store.get(k);
      if (opts && opts.type === "json") {
        try { return JSON.parse(v); } catch { return null; }
      }
      return v;
    },
    async put(k, v) { store.set(k, String(v)); },
    async delete(k) { store.delete(k); }
  };
}

test("checkEntitlement enforces Free/Go/Pro/Ultra locks and never allows spoofed admin", () => {
  const freeAuth = { userId: "admin", plan: "free", isVerifiedAdmin: false };
  assert.equal(checkEntitlement(freeAuth, { plan: "free" }, "fast_speed").allowed, false);
  assert.equal(checkEntitlement(freeAuth, { plan: "free" }, "fast_speed").code, "PREMIUM_REQUIRED");
  assert.equal(checkEntitlement(freeAuth, { plan: "free" }, "orchestrator").allowed, false);
  assert.equal(checkEntitlement(freeAuth, { plan: "free" }, "byok").allowed, false);
  assert.equal(checkEntitlement(freeAuth, { plan: "free" }, "banked_reset").allowed, false);
  assert.equal(checkEntitlement(freeAuth, { plan: "free" }, "cross_project_memory").allowed, false);

  const goAuth = { userId: "u1", plan: "go", isVerifiedAdmin: false };
  assert.equal(checkEntitlement(goAuth, { plan: "go" }, "fast_speed").allowed, true);
  assert.equal(checkEntitlement(goAuth, { plan: "go" }, "orchestrator").allowed, true);
  assert.equal(checkEntitlement(goAuth, { plan: "go" }, "byok").allowed, true);
  assert.equal(checkEntitlement(goAuth, { plan: "go" }, "ultrafast_speed").allowed, false);
  assert.equal(checkEntitlement(goAuth, { plan: "go" }, "cross_project_memory").allowed, false);

  const proAuth = { userId: "u2", plan: "pro", isVerifiedAdmin: false };
  assert.equal(checkEntitlement(proAuth, { plan: "pro" }, "ultrafast_speed").allowed, true);
  assert.equal(checkEntitlement(proAuth, { plan: "pro" }, "thinking_xhigh").allowed, true);
  assert.equal(checkEntitlement(proAuth, { plan: "pro" }, "cross_project_memory").allowed, true);

  const realAdmin = { userId: "owner", plan: "free", isVerifiedAdmin: true };
  assert.equal(checkEntitlement(realAdmin, { plan: "free" }, "ultrafast_speed").unlimited, true);
  assert.equal(checkEntitlement(realAdmin, { plan: "free" }, "cross_project_memory").unlimited, true);

  assert.equal(SPEED_MULTIPLIERS.fast, 2);
  assert.equal(SPEED_MULTIPLIERS.ultrafast, 4);
  assert.equal(listCanonicalPlans().length, 4);
});

test("verifyHtmlAppStatic catches syntax, unbalanced tags, and a11y/security issues", () => {
  const clean = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>NEXUS App</title></head><body><img src="https://example.com/a.png" alt="Logo"><a href="https://example.com">Docs</a><script>const ok = 1 + 2;</script></body></html>`;
  const r1 = verifyHtmlAppStatic(clean);
  assert.equal(r1.passed, true);
  assert.equal(r1.score, 100);
  assert.equal(r1.errorCount, 0);

  const bad = `<html><body><img src=""><a href="javascript:alert(1)">Bad</a><script>function broken( {</script></body></html>`;
  const r2 = verifyHtmlAppStatic(bad);
  assert.equal(r2.passed, false);
  assert.ok(r2.score < 60);
  const codes = new Set(r2.issues.map((i) => i.code));
  assert.ok(codes.has("MISSING_TITLE"));
  assert.ok(codes.has("MISSING_VIEWPORT"));
  assert.ok(codes.has("EMPTY_IMG_SRC"));
  assert.ok(codes.has("JS_URI_LINK"));
  assert.ok(codes.has("JS_SYNTAX_ERROR"));
});

test("BYOK, Spend Cap, Banked Reset, Session Cost, and Cross-Project handlers enforce gating and never leak keys", async () => {
  const env = { KV: makeMemKv() };
  const cryptoDeps = { encryptSecret: async (_e, v) => "enc:" + Buffer.from(v).toString("base64") };

  const freeAuth = { userId: "u_free", plan: "free", isVerifiedAdmin: false };
  assert.equal((await handleByokSave(env, freeAuth, { plan: "free" }, { provider: "gemini", apiKey: "AIzaSyFakeKey1234567890" }, cryptoDeps)).status, 403);
  assert.equal((await handleBankedResetUse(env, freeAuth, { plan: "free" })).status, 403);
  assert.equal((await handleCrossProjectContext(env, freeAuth, { plan: "free" }, {})).status, 403);

  const goAuth = { userId: "u_go", plan: "go", isVerifiedAdmin: false };
  const saveRes = await handleByokSave(env, goAuth, { plan: "go" }, { provider: "gemini", apiKey: "AIzaSyFakeSecretKey9999" }, cryptoDeps);
  assert.equal(saveRes.status, 200);
  const saveJson = await saveRes.json();
  assert.equal(saveJson.masked, "AIza…9999");
  assert.ok(!JSON.stringify(saveJson).includes("FakeSecretKey"));

  const statusJson = await (await handleByokStatus(env, goAuth, { plan: "go" })).json();
  assert.equal(statusJson.providers.length, 1);
  assert.equal(statusJson.providers[0].masked, "AIza…9999");
  assert.equal((await handleByokDelete(env, goAuth, { provider: "gemini" })).status, 200);

  assert.equal((await handleQuotaSpendCap(env, goAuth, { plan: "go" }, { capInr: 2500 })).status, 400);
  const capOk = await (await handleQuotaSpendCap(env, goAuth, { plan: "go" }, { capInr: 500 })).json();
  assert.equal(capOk.capInr, 500);

  await env.KV.put("roll5h:u_go:messages", JSON.stringify({ 100: 20 }));
  const reset1 = await handleBankedResetUse(env, goAuth, { plan: "go" });
  assert.equal(reset1.status, 200);
  assert.equal(await env.KV.get("roll5h:u_go:messages"), null);
  assert.equal((await handleBankedResetUse(env, goAuth, { plan: "go" })).status, 403);

  const cost = await (await handleSessionUsageCost(env, goAuth, { plan: "go" }, {
    speedMode: "fast",
    messages: [{ role: "user", content: "hello world" }, { role: "assistant", content: "hi there friend!" }]
  })).json();
  assert.equal(cost.turns, 1);
  assert.equal(cost.speedMultiplier, 2);
  assert.ok(cost.totalTokens > 0);

  const proAuth = { userId: "u_pro", plan: "pro", isVerifiedAdmin: false };
  await env.KV.put("projects:user:u_pro", JSON.stringify([{ id: "p1" }]));
  await env.KV.put("project:u_pro:p1", JSON.stringify({ name: "Nexus Android", instructions: "Kotlin Compose", docs: [{ title: "Arch.md" }] }));
  const cross = await (await handleCrossProjectContext(env, proAuth, { plan: "pro" }, { query: "android" })).json();
  assert.equal(cross.total, 1);
  assert.equal(cross.projects[0].name, "Nexus Android");
});
