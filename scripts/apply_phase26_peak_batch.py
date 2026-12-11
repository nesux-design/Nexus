#!/usr/bin/env python3
"""Phase 26 peak batch: canvas DX, deep_research force, related-Q regex fix, self_test expand."""
from pathlib import Path
import sys
w = Path("worker.ts").read_text(encoding="utf-8")
if "PHASE26_PEAK_BATCH" in w:
    print("already"); sys.exit(0)
if "PLACEHOLDER" in w[:300]:
    print("BAD"); sys.exit(1)

start = w.find("async function handleCanvasAction(env2, body) {")
end = w.find('__name(handleCanvasAction, "handleCanvasAction");', start)
if start < 0 or end < 0:
    print("MISS canvas"); sys.exit(1)
new_canvas = r'''async function handleCanvasAction(env2, body) {
  // PHASE26_PEAK_BATCH canvas
  const html = body.html || body.code || "";
  const css = body.css || "";
  const js = body.js || body.javascript || "";
  const title = body.title || "NEXUS Canvas";
  if (!String(html).trim() && !String(css).trim() && !String(js).trim()) {
    return apiError("CANVAS_REQUIRED", "Provide html, css, or js", 400);
  }
  const fullCode = (html || "") + "\n<style>" + (css || "") + "</style>\n<script>" + (js || "") + "<\/script>";
  const result = await generateCanvasArtifact(env2, fullCode, "html");
  return jsonResponse({
    success: true,
    canvasId: result && result.canvasId,
    url: result && result.url,
    title,
    preview: result && result.preview,
    schemaVersion: 2
  });
}
'''
w = w[:start] + new_canvas + w[end:]
print("canvas ok")

old_dr = '''    case "deep_research": {
      if (body && body.message && !/deep research/i.test(String(body.message))) {
        body = { ...body, message: "deep research: " + body.message };
      }
      // fallthrough to chat
    }'''
new_dr = '''    case "deep_research": {
      // PHASE26_PEAK_BATCH — force deep research mode + related questions
      if (body && body.message && !/deep research/i.test(String(body.message))) {
        body = { ...body, message: "deep research: " + body.message };
      }
      body = { ...(body || {}), deepResearch: true, includeRelatedQuestions: true, mode: "deep_research" };
      // fallthrough to chat
    }'''
if old_dr in w:
    w = w.replace(old_dr, new_dr, 1)
    print("deep_research ok")
else:
    print("deep_research skip")

import re
w2, n = re.subn(
    r'const forceRelated = /[^;]+;/',
    'const forceRelated = /\\b(deep research|research report|comprehensive analysis)\\b/i.test(trimmedQuery);',
    w,
    count=1
)
if n:
    w = w2
    print("forceRelated fixed", n)
else:
    for cand in [
        "const forceRelated = /\x08(deep research|research report|comprehensive analysis)\x08/i.test(trimmedQuery);",
        "const forceRelated = /(deep research|research report|comprehensive analysis)/i.test(trimmedQuery);",
    ]:
        if cand in w:
            w = w.replace(cand, "const forceRelated = /\\b(deep research|research report|comprehensive analysis)\\b/i.test(trimmedQuery);", 1)
            print("forceRelated fixed literal")
            break
    else:
        print("forceRelated no match")

if "PHASE26_RELATED" not in w:
    needle = "if (config.includeRelatedQuestions === true || forceRelated || (config.includeRelatedQuestions !== false && trimmedQuery.length > 30 && !isSmallTalk))"
    if needle in w:
        w = w.replace(
            needle,
            "if (config.includeRelatedQuestions === true || forceRelated || config.deepResearch === true || (config.includeRelatedQuestions !== false && trimmedQuery.length > 30 && !isSmallTalk)) /* PHASE26_RELATED */",
            1
        )
        print("related gate ok")

marker = "  let billing = null;\n  try {\n    billing = typeof getBillingMethods === \"function\" ? getBillingMethods(env2) : null;"
extra = r'''  // PHASE26_PEAK_BATCH self_test probes
  try {
    push("translate_fn", typeof autoTranslate === "function", "autoTranslate");
  } catch (eT) { push("translate_fn", false, eT && eT.message); }
  try {
    push("qr_fn", typeof generateQRCodeQuantum === "function", "qr");
  } catch (eQ) { push("qr_fn", false, eQ && eQ.message); }
  try {
    push("agents_catalog", typeof AI_AGENTS === "object" && Object.keys(AI_AGENTS || {}).length >= 5, String(Object.keys(AI_AGENTS || {}).length));
  } catch (eA) { push("agents_catalog", false, eA && eA.message); }
  try {
    push("premium_tiers", typeof PREMIUM_TIERS_2026 === "object" && !!PREMIUM_TIERS_2026.free, "tiers");
  } catch (eP) { push("premium_tiers", false, eP && eP.message); }
  try {
    push("related_q_fn", typeof generateRelatedQuestions === "function", "related");
  } catch (eR) { push("related_q_fn", false, eR && eR.message); }
  try {
    push("canvas_fn", typeof generateCanvasArtifact === "function", "canvas");
  } catch (eC) { push("canvas_fn", false, eC && eC.message); }
  try {
    const snap = await getUsageSnapshot2026(env2, auth.userId);
    push("usage_snapshot", !!(snap && snap.usage), snap && snap.date);
  } catch (eU) { push("usage_snapshot", false, eU && eU.message); }

'''
if marker in w and "PHASE26_PEAK_BATCH self_test" not in w:
    w = w.replace(marker, extra + marker, 1)
    print("self_test probes ok")
else:
    print("self_test skip")

if "phase26_peak_batch" not in w:
    for m in ["phase25_message_edit: true", "phase24_profile_dx: true", "phase23_reminder_dx: true"]:
        if m in w:
            w = w.replace(m, m + ",\n    phase26_peak_batch: true", 1)
            break

old_q = 'const response = await quantumResponse(env2, message, sessionContext, {}, { isPremium: auth.isPremium, userId: auth.userId, targetLanguage, responseFormat: body.response_format, jsonSchema: body.jsonSchema, showThinking: body.showThinking === true, modelPreference: modelPreference === "auto" ? undefined : modelPreference });'
new_q = 'const response = await quantumResponse(env2, message, sessionContext, {}, { isPremium: auth.isPremium, userId: auth.userId, targetLanguage, responseFormat: body.response_format, jsonSchema: body.jsonSchema, showThinking: body.showThinking === true, modelPreference: modelPreference === "auto" ? undefined : modelPreference, deepResearch: body.deepResearch === true || body.mode === "deep_research", includeRelatedQuestions: body.includeRelatedQuestions === true || body.deepResearch === true || body.mode === "deep_research" });'
if old_q in w:
    w = w.replace(old_q, new_q, 1)
    print("chat opts ok")

Path("worker.ts").write_text(w, encoding="utf-8")
print("DONE")
assert "PHASE26_PEAK_BATCH" in Path("worker.ts").read_text()
