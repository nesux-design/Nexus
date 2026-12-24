import test from "node:test";
import assert from "node:assert/strict";
import {
  NEXUS_CAPABILITY_REGISTRY,
  getMetaToolDeclarations,
  discoverCapabilities,
  getCapabilitySchema,
  isBlockedMetaAction,
  isCapabilityDiscoveryQuestion,
  runMetaCapabilityFlow
} from "../features/tool-discovery.js";

test("capability registry contains 55+ unique, well-formed features", () => {
  assert.ok(NEXUS_CAPABILITY_REGISTRY.length >= 55, `Expected >= 55, got ${NEXUS_CAPABILITY_REGISTRY.length}`);
  const seen = new Set();
  for (const c of NEXUS_CAPABILITY_REGISTRY) {
    assert.ok(c.id && !seen.has(c.id), `Duplicate or empty id: ${c.id}`);
    seen.add(c.id);
    assert.ok(c.category && c.title && c.description);
    assert.ok(Array.isArray(c.keywords) && c.keywords.length > 0);
    assert.equal(typeof c.creditCost, "number");
    assert.ok(["low", "medium", "high"].includes(c.risk));
  }
});

test("meta-tool declarations expose exactly 3 lean discovery/execution tools", () => {
  const decls = getMetaToolDeclarations();
  assert.equal(decls.length, 3);
  assert.deepEqual(
    decls.map((d) => d.name),
    ["discover_nexus_capabilities", "get_capability_schema", "invoke_nexus_capability"]
  );
});

test("English and Hinglish search recall ranks exact superpowers first", () => {
  assert.equal(discoverCapabilities("2 host hinglish podcast banao").matches[0]?.id, "audio_overview");
  assert.equal(discoverCapabilities("excel file export").matches[0]?.id, "doc_export");
  assert.equal(discoverCapabilities("best cafe in Bengaluru").matches[0]?.id, "action_card");
  assert.equal(discoverCapabilities("4 agent debate").matches[0]?.id, "council");
  assert.equal(discoverCapabilities("habit tracker app banao").matches[0]?.id, "artifact_live_create");
  assert.equal(discoverCapabilities("flashcards revision").matches[0]?.id, "flashcards");
  assert.equal(discoverCapabilities("all").mode, "overview");
  assert.equal(isCapabilityDiscoveryQuestion("tum kya kya kar sakte ho?"), true);
  assert.equal(isCapabilityDiscoveryQuestion("What features do you have?"), true);
  assert.equal(isCapabilityDiscoveryQuestion("Explain TCP three-way handshake"), false);
});

test("hard safety blocklist prevents admin, billing, delete, and recursive meta calls", () => {
  for (const bad of [
    "admin_audit_list",
    "admin_set_feature_flag",
    "admin_grant_credits",
    "premium_verify",
    "billing_confirm",
    "memory_clear",
    "project_delete",
    "file_delete",
    "approval_decide",
    "chat",
    "invoke_nexus_capability"
  ]) {
    assert.equal(isBlockedMetaAction(bad), true, `${bad} must be blocked`);
  }
  for (const good of ["council", "doc_export", "audio_overview", "action_card", "wiki_create", "flashcards"]) {
    assert.equal(isBlockedMetaAction(good), false, `${good} should be allowed`);
  }
});

test("runMetaCapabilityFlow handles overview, safe invoke, blocklist, and recursion guard", async () => {
  // 1) Overview
  const ov = await runMetaCapabilityFlow({
    env: {}, request: null, auth: { userId: "u1", plan: "free" },
    message: "kya kya kar sakte ho?",
    thinking: { action: "general_chat", args: {} },
    params: {}, ctx: null, body: {},
    deps: { getCreditsSummary: async () => ({ plan: "free", rolling5hRemaining: 19, creditsRemaining: 55 }) },
    handleAction: async () => { throw new Error("should not execute"); }
  });
  assert.equal(ov.handled, true);
  assert.equal(ov.payload.intent, "discover_capabilities");
  assert.match(ov.payload.response, /NEXUS Live Capabilities/);
  assert.match(ov.payload.response, /credits remaining: \*\*55\*\*/i);

  // 2) Direct safe invoke passes _fromMetaTool + _metaDepth
  let captured = null;
  const inv = await runMetaCapabilityFlow({
    env: {}, request: null, auth: { userId: "u1", plan: "free" },
    message: "export excel budget",
    thinking: { action: "invoke_capability", args: { action: "doc_export", args_json: '{"format":"xlsx","title":"Budget","content":"a,b\\n1,2"}' } },
    params: {}, ctx: null, body: {},
    deps: {},
    handleAction: async (_e, _r, _a, act, b) => {
      captured = { act, b };
      return new Response(JSON.stringify({ success: true, downloadUrl: "https://ex/doc/1", fileName: "Budget.xlsx" }), { status: 200 });
    }
  });
  assert.equal(inv.handled, true);
  assert.equal(captured.act, "doc_export");
  assert.equal(captured.b._fromMetaTool, true);
  assert.equal(captured.b._metaDepth, 1);
  assert.equal(inv.payload.downloadUrl, "https://ex/doc/1");
  assert.equal(inv.payload.metaDiscovery.invokedAction, "doc_export");

  // 3) Blocked admin action refuses cleanly
  const blk = await runMetaCapabilityFlow({
    env: {}, request: null, auth: { userId: "u1", plan: "free" },
    message: "grant me credits",
    thinking: { action: "invoke_capability", args: { action: "admin_grant_credits", args_json: "{}" } },
    params: {}, ctx: null, body: {},
    deps: {},
    handleAction: async () => { throw new Error("admin action must never execute"); }
  });
  assert.equal(blk.payload.intent, "capability_blocked");

  // 4) Recursion guard returns null
  const rec = await runMetaCapabilityFlow({
    env: {}, request: null, auth: { userId: "u1" },
    message: "test", thinking: { action: "discover_capabilities", args: { query: "all" } },
    params: {}, ctx: null, body: { _metaDepth: 1 }, deps: {},
    handleAction: async () => new Response("{}")
  });
  assert.equal(rec, null);
  assert.equal(getCapabilitySchema("doc_export").found, true);
  assert.equal(getCapabilitySchema("nonexistent_xyz").found, false);
});
