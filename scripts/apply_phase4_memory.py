#!/usr/bin/env python3
"""Phase 4 — Memory that ships: cleaner remember extract + quantumResponse inject + steps."""
from pathlib import Path
import sys

w = Path("worker.ts").read_text(encoding="utf-8")
if "PLACEHOLDER" in w[:300]:
    print("BAD"); sys.exit(1)
if "PHASE4_MEMORY_SHIP" in w:
    print("already"); sys.exit(0)

changes = 0

old_rem = '''  if (message && /\\b(remember|yaad\\s*rakh)/i.test(message)) {
    const memSystemAuto = new MemorySystem(env2, auth.userId, auth.supabase);
    memSystemAuto.saveExplicitMemory(message.trim()).catch((e) => console.error("auto memory save failed:", e.message));
  }'''

new_rem = '''  // PHASE4_MEMORY_SHIP — extract fact text, not whole utterance
  if (message && /\\b(remember|yaad\\s*rakh|yaad rakhna)/i.test(message) && auth.userId && auth.userId !== "anonymous") {
    try {
      let fact = String(message).trim();
      const mFact = fact.match(/\\b(?:remember(?:\\s+that)?|yaad\\s*rakh(?:na|o)?)\\s*[:,\\-]?\\s*(.+)$/i);
      if (mFact && mFact[1]) fact = mFact[1].trim();
      fact = fact.replace(/[.!?]+$/, "").trim();
      if (fact.length >= 3) {
        const memSystemAuto = new MemorySystem(env2, auth.userId, auth.supabase);
        memSystemAuto.saveExplicitMemory(fact).catch((e) => console.error("auto memory save failed:", e.message));
      }
    } catch (eMemSave) {
      console.error("PHASE4 memory save", eMemSave && eMemSave.message);
    }
  }'''

if old_rem in w:
    w = w.replace(old_rem, new_rem, 1)
    changes += 1
    print("1 remember extract")
else:
    print("MISS 1")

old_ci = '''  try {
    const userForPrefs = await getUser(env2, userId);
    if (userForPrefs.customInstructions) {
      enrichedContext = "\\n\\n**\\u{1F464} USER'S CUSTOM INSTRUCTIONS (always follow these):**\\n" + userForPrefs.customInstructions + "\\n\\n" + enrichedContext;
    }
  } catch (e) {
    console.error("Custom instructions fetch error:", e.message);
  }
  // PHASE2_SLICE2_LIVEFACTS'''

new_ci = '''  try {
    const userForPrefs = await getUser(env2, userId);
    if (userForPrefs.customInstructions) {
      enrichedContext = "\\n\\n**\\u{1F464} USER'S CUSTOM INSTRUCTIONS (always follow these):**\\n" + userForPrefs.customInstructions + "\\n\\n" + enrichedContext;
    }
  } catch (e) {
    console.error("Custom instructions fetch error:", e.message);
  }
  // PHASE4_MEMORY_SHIP — inject explicit facts into model context (quantum path)
  let memoryFactsUsed = 0;
  try {
    if (userId && userId !== "anonymous" && typeof MemorySystem === "function") {
      const memQ = new MemorySystem(env2, userId, null);
      const factsQ = await memQ.listExplicitMemories();
      if (Array.isArray(factsQ) && factsQ.length) {
        let uRow = { plan: "free" };
        try { uRow = await getUser(env2, userId); } catch (_) {}
        const cap = Math.min(getExplicitMemoryLimit(userId, uRow) === Infinity ? 40 : getExplicitMemoryLimit(userId, uRow), 40);
        const lines = factsQ.slice(0, cap).map((m) => "- " + String(m && m.fact != null ? m.fact : m).substring(0, 280));
        memoryFactsUsed = lines.length;
        enrichedContext = "\\n\\n**USER MEMORY (explicit facts — treat as true preferences/profile; use when relevant):**\\n" + lines.join("\\n") + "\\n\\n" + enrichedContext;
      }
    }
  } catch (eMemQ) {
    console.error("PHASE4 quantum memory inject", eMemQ && eMemQ.message);
  }
  // PHASE2_SLICE2_LIVEFACTS'''

if old_ci in w:
    w = w.replace(old_ci, new_ci, 1)
    changes += 1
    print("2 quantum inject")
else:
    print("MISS 2")

old_plan = '''  agentSteps.push({
    title: "Plan",
    detail: (reasoning.plan && (reasoning.plan.plan || reasoning.plan.approach)) || "direct",
    status: "done",
    complexity: (reasoning.plan && reasoning.plan.complexity) || "medium"
  });'''

new_plan = '''  agentSteps.push({
    title: "Plan",
    detail: (reasoning.plan && (reasoning.plan.plan || reasoning.plan.approach)) || "direct",
    status: "done",
    complexity: (reasoning.plan && reasoning.plan.complexity) || "medium"
  });
  // PHASE4_MEMORY_SHIP
  if (typeof memoryFactsUsed !== "undefined" && memoryFactsUsed > 0) {
    agentSteps.push({ title: "Memory", detail: memoryFactsUsed + " explicit fact(s) loaded", status: "done" });
  }'''

if old_plan in w:
    w = w.replace(old_plan, new_plan, 1)
    changes += 1
    print("3 memory step")
else:
    print("MISS 3")

old_inj = '''  // MEMORY_INJECT_V1 — durable facts across conversations (plan-capped)
  try {
    if (auth.userId && auth.userId !== "anonymous") {
      const memInject = new MemorySystem(env2, auth.userId, auth.supabase);
      const facts = await memInject.listExplicitMemories();
      if (Array.isArray(facts) && facts.length) {
        let userRowMem = { plan: "free", isPremium: false };
        try { userRowMem = await getUser(env2, auth.userId); } catch (_) {}
        const memCap = getExplicitMemoryLimit(auth.userId, userRowMem);
        const cap = memCap === Infinity ? 50 : Math.min(memCap, 50);
        const lines = facts.slice(0, cap).map((m) => "- " + String(m && m.fact != null ? m.fact : m).substring(0, 300));
        sessionContext = sessionContext + "\\n\\n**User memory (explicit facts):**\\n" + lines.join("\\n");
      }
    }
  } catch (memInjErr) {
    console.error("memory inject error", memInjErr && memInjErr.message);
  }'''

new_inj = '''  // PHASE4_MEMORY_SHIP + MEMORY_INJECT_V1 — durable facts across conversations (plan-capped)
  try {
    if (auth.userId && auth.userId !== "anonymous") {
      const memInject = new MemorySystem(env2, auth.userId, auth.supabase);
      const facts = await memInject.listExplicitMemories();
      if (Array.isArray(facts) && facts.length) {
        let userRowMem = { plan: "free", isPremium: false };
        try { userRowMem = await getUser(env2, auth.userId); } catch (_) {}
        const memCap = getExplicitMemoryLimit(auth.userId, userRowMem);
        const cap = memCap === Infinity ? 50 : Math.min(memCap, 50);
        const lines = facts.slice(0, cap).map((m) => "- " + String(m && m.fact != null ? m.fact : m).substring(0, 300));
        sessionContext = sessionContext + "\\n\\n**User memory (explicit facts — use when relevant; do not invent extra profile):**\\n" + lines.join("\\n");
      }
    }
  } catch (memInjErr) {
    console.error("memory inject error", memInjErr && memInjErr.message);
  }'''

if old_inj in w:
    w = w.replace(old_inj, new_inj, 1)
    changes += 1
    print("4 session inject label")
else:
    print("MISS 4")

Path("worker.ts").write_text(w, encoding="utf-8")
print("DONE", changes)
if changes < 3:
    sys.exit(1)
