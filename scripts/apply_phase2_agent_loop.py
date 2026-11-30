#!/usr/bin/env python3
"""Phase 2 agent loop slice — thinking_steps + soft multi-search. No model/MCP/base break."""
from pathlib import Path
import sys

wpath = Path("worker.ts")
w = wpath.read_text(encoding="utf-8")
if "PLACEHOLDER" in w[:300]:
    print("BAD"); sys.exit(1)
if "PHASE2_AGENT_LOOP_V1" in w:
    print("already"); sys.exit(0)

changes = 0

old_search_tail = '''  let finalPrompt;
  if (isAgentChat && agentPrompt) {
    finalPrompt = agentPrompt + "\\n\\n**Context:** " + enrichedContext + "\\n\\n**Query:** " + query + "\\n\\n**Respond in " + (INDIAN_LANGUAGES[responseLanguage]?.name || responseLanguage) + ".** No NEXUS intro.";
  } else {
    finalPrompt = getMasterPrompt() + "\\n\\n**Language: " + (INDIAN_LANGUAGES[responseLanguage]?.name || responseLanguage) + "**\\n**Today: " + TODAY + "**\\n**Complexity: " + (reasoning.plan?.complexity || "medium") + "**\\n**Approach: " + (reasoning.plan?.approach || "direct") + "**\\n\\n" + enrichedContext + "\\n\\n**Query:** " + query;'''

new_search_tail = '''  // PHASE2_AGENT_LOOP_V1 — structured steps + soft fail + second pass for complex research
  const agentSteps = [];
  agentSteps.push({
    title: "Plan",
    detail: (reasoning.plan && (reasoning.plan.plan || reasoning.plan.approach)) || "direct",
    status: "done",
    complexity: (reasoning.plan && reasoning.plan.complexity) || "medium"
  });
  if (reasoning.plan && reasoning.plan.needsSearch) {
    if (didRunWebSearch) {
      agentSteps.push({ title: "Web search", detail: "Live sources attached (" + (webSources.length || 0) + ")", status: "done" });
    } else {
      agentSteps.push({ title: "Web search", detail: "Skipped or empty — answering from model knowledge with caution", status: "blocked" });
      enrichedContext = "\\n\\n(Note: live web search did not return usable results. Be explicit about uncertainty; do not invent live numbers.)\\n" + enrichedContext;
    }
  }
  try {
    if (reasoning.plan && reasoning.plan.needsSearch && reasoning.plan.complexity === "complex" && didRunWebSearch) {
      const thin = !webSources.length || (webSources.length < 2);
      if (thin) {
        const q2 = String(query || "").trim() + " key facts statistics sources " + getCurrentDate().full;
        const search2 = await performWebSearch(q2);
        if (search2 && search2.content && search2.content.length > 80) {
          enrichedContext = "\\n\\n**LIVE SEARCH (pass 2):**\\n" + search2.content + "\\n" + enrichedContext;
          if (search2.sources && search2.sources.length) {
            webSources = normalizeWebSources((webSources || []).concat(search2.sources));
          }
          agentSteps.push({ title: "Deepen search", detail: "Second pass for complex query", status: "done" });
        }
      }
    }
  } catch (e2) {
    console.error("PHASE2 second search", e2 && e2.message);
    agentSteps.push({ title: "Deepen search", detail: "failed soft", status: "blocked" });
  }

  let finalPrompt;
  if (isAgentChat && agentPrompt) {
    finalPrompt = agentPrompt + "\\n\\n**Context:** " + enrichedContext + "\\n\\n**Query:** " + query + "\\n\\n**Respond in " + (INDIAN_LANGUAGES[responseLanguage]?.name || responseLanguage) + ".** No NEXUS intro.";
  } else {
    finalPrompt = getMasterPrompt() + "\\n\\n**Language: " + (INDIAN_LANGUAGES[responseLanguage]?.name || responseLanguage) + "**\\n**Today: " + TODAY + "**\\n**Complexity: " + (reasoning.plan?.complexity || "medium") + "**\\n**Approach: " + (reasoning.plan?.approach || "direct") + "**\\n\\n" + enrichedContext + "\\n\\n**Query:** " + query;'''

if old_search_tail in w:
    w = w.replace(old_search_tail, new_search_tail, 1)
    changes += 1
    print("1 agent steps + second search")
else:
    print("MISS 1")

old_ret = '''  return {
    response,
    presentation,
    ...config.responseFormat === "json" ? { json: jsonParsed, jsonValid } : {},
    model: aiResult.model,
    intent: reasoning.plan?.approach || "general_chat",
    confidence: reasoning.reasoning?.confidence || 0.7,
    latency,
    isPremium,
    searchPerformed: didRunWebSearch,
    sources: normalizedSources,
    thinking,
    artifact,
    relatedQuestions,
    language: responseLanguage
  };
}
__name(quantumResponse, "quantumResponse");'''

new_ret = '''  try {
    agentSteps.push({
      title: "Synthesize",
      detail: "Model " + ((aiResult && aiResult.model) || "unknown") + (didRunWebSearch ? " + sources" : ""),
      status: (aiResult && aiResult.success !== false) ? "done" : "blocked"
    });
  } catch (_) {}
  return {
    response,
    presentation,
    ...config.responseFormat === "json" ? { json: jsonParsed, jsonValid } : {},
    model: aiResult.model,
    intent: reasoning.plan?.approach || "general_chat",
    confidence: reasoning.reasoning?.confidence || 0.7,
    latency,
    isPremium,
    searchPerformed: didRunWebSearch,
    sources: normalizedSources,
    thinking,
    thinking_steps: agentSteps,
    artifact,
    relatedQuestions,
    language: responseLanguage
  };
}
__name(quantumResponse, "quantumResponse");'''

if old_ret in w:
    w = w.replace(old_ret, new_ret, 1)
    changes += 1
    print("2 return thinking_steps")
else:
    print("MISS 2")

old_env = '''    thinking: response.thinking,
    intent: thinking.action,
    model: response.model,
    latency: Date.now() - startTime,
    isPremium: auth.isPremium,
    plan: auth.plan || "free",
    role: isAdmin(auth.userId) ? "admin" : (auth.isPremium ? "premium" : "free"),
    usageToday: (await getUsageSnapshot2026(env2, auth.userId)).usage,
    streamingAvailable: true,
    schemaVersion: 2,'''

new_env = '''    thinking: response.thinking,
    // PHASE2_AGENT_LOOP_V1 — prefer agent steps from quantumResponse
    thinking_steps: (response.thinking_steps && response.thinking_steps.length) ? response.thinking_steps : (thinking.thinking_steps || []),
    intent: thinking.action,
    model: response.model,
    latency: Date.now() - startTime,
    isPremium: auth.isPremium,
    plan: auth.plan || "free",
    role: isAdmin(auth.userId) ? "admin" : (auth.isPremium ? "premium" : "free"),
    usageToday: (await getUsageSnapshot2026(env2, auth.userId)).usage,
    streamingAvailable: true,
    schemaVersion: 2,'''

if old_env in w:
    w = w.replace(old_env, new_env, 1)
    changes += 1
    print("3 envelope thinking_steps")
else:
    print("MISS 3")

wpath.write_text(w, encoding="utf-8")
print("DONE", changes)
if changes < 2:
    sys.exit(1)
