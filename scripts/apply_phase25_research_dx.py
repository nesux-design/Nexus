#!/usr/bin/env python3
"""Phase 25 — related questions robust parse + deep_research action alias."""
from pathlib import Path
import sys
w = Path("worker.ts").read_text(encoding="utf-8")
if "PHASE25_RESEARCH_DX" in w:
    print("already"); sys.exit(0)
if "PLACEHOLDER" in w[:300]:
    print("BAD"); sys.exit(1)
start = w.find("async function generateRelatedQuestions(env2, query, responseText) {")
end = w.find('__name(generateRelatedQuestions, "generateRelatedQuestions");', start)
if start < 0 or end < 0:
    print("MISS rq"); sys.exit(1)
new_rq = r'''async function generateRelatedQuestions(env2, query, responseText) {
  // PHASE25_RESEARCH_DX — robust parse + heuristic fallback
  try {
    const cleanQ = String(query || "").replace(/^\s*(deep research|research report)\s*[:\-]\s*/i, "").trim();
    const prompt = "Based on this Q&A, suggest exactly 4 short natural follow-up questions.\nQuestion: \"" + cleanQ + "\"\nAnswer summary: \"" + String(responseText).substring(0, 500) + "\"\n\nRespond ONLY with a JSON array of 4 strings.";
    const result = await quantumAIOrchestrator(prompt, [{ role: "user", content: prompt }], {
      webSearch: false,
      priority: "speed",
      taskType: "general",
      env2
    });
    let parsed = tryParseJSON(result && result.response);
    if (!Array.isArray(parsed) && result && result.response) {
      const m = String(result.response).match(/\[[\s\S]*?\]/);
      if (m) parsed = tryParseJSON(m[0]);
    }
    if (Array.isArray(parsed) && parsed.length) {
      return parsed.slice(0, 4).map((q) => String(q).replace(/^[\d\.\)\-\s]+/, "").trim()).filter((q) => q.length > 5);
    }
  } catch (e) {
    console.error("generateRelatedQuestions error:", e && e.message);
  }
  const base = String(query || "").replace(/^\s*(deep research|research report)\s*[:\-]\s*/i, "").trim();
  if (!base) return [];
  return [
    "What are the latest statistics on " + base.substring(0, 60) + "?",
    "What are the main challenges related to this?",
    "How does this compare globally vs India?",
    "What practical next steps should someone take?"
  ];
}
'''
w = w[:start] + new_rq + w[end:]
old_rq_gate = '''  if (config.includeRelatedQuestions === true || (config.includeRelatedQuestions !== false && trimmedQuery.length > 30 && !isSmallTalk)) {
    try { relatedQuestions = await generateRelatedQuestions(env2, query, response); } catch (e) { console.error("Related question generation failed:", e?.message || e); }
  }'''
new_rq_gate = '''  // PHASE25_RESEARCH_DX
  const forceRelated = /\b(deep research|research report|comprehensive analysis)\b/i.test(trimmedQuery);
  if (config.includeRelatedQuestions === true || forceRelated || (config.includeRelatedQuestions !== false && trimmedQuery.length > 30 && !isSmallTalk)) {
    try { relatedQuestions = await generateRelatedQuestions(env2, query, response); } catch (e) { console.error("Related question generation failed:", e?.message || e); }
  }'''
if old_rq_gate in w:
    w = w.replace(old_rq_gate, new_rq_gate, 1)
    print("gate ok")
if 'case "deep_research":' not in w:
    w = w.replace(
        'case "chat":',
        'case "deep_research": {\n      if (body && body.message && !/deep research/i.test(String(body.message))) {\n        body = { ...body, message: "deep research: " + body.message };\n      }\n      // fallthrough to chat\n    }\n    case "chat":',
        1
    )
    print("action ok")
if "phase25_research_dx" not in w:
    for m in ["phase24_profile_dx: true", "phase23_reminder_dx: true", "phase22_qr_shop: true"]:
        if m in w:
            w = w.replace(m, m + ",\n    phase25_research_dx: true", 1)
            break
Path("worker.ts").write_text(w, encoding="utf-8")
print("DONE")
assert "PHASE25_RESEARCH_DX" in Path("worker.ts").read_text()
