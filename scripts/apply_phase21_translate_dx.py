#!/usr/bin/env python3
"""Phase 21 — translate DX: schemaVersion, formal, languages list, apiError."""
from pathlib import Path
import sys
w = Path("worker.ts").read_text(encoding="utf-8")
if "PHASE21_TRANSLATE_DX" in w:
    print("already"); sys.exit(0)
if "PLACEHOLDER" in w[:300]:
    print("BAD"); sys.exit(1)
start = w.find("async function handleTranslateAction(body) {")
end = w.find('__name(handleTranslateAction, "handleTranslateAction");', start)
if start < 0 or end < 0:
    print("MISS"); sys.exit(1)
new_fn = r'''async function handleTranslateAction(body) {
  // PHASE21_TRANSLATE_DX
  if (body && (body.list === true || body.action === "languages" || body.listLanguages)) {
    const languages = Object.keys(INDIAN_LANGUAGES || {}).map((code) => ({
      code,
      name: INDIAN_LANGUAGES[code].name,
      native: INDIAN_LANGUAGES[code].native,
      script: INDIAN_LANGUAGES[code].script
    }));
    return jsonResponse({ success: true, languages, total: languages.length, schemaVersion: 2 });
  }
  const text = body.text || body.message || body.content;
  const targetLang = body.targetLanguage || body.target || body.to || "en";
  const sourceLang = body.sourceLanguage || body.source || body.from || null;
  const formal = !!(body.formal || body.formality === "formal");
  if (!text) {
    return apiError("TEXT_REQUIRED", "Text required", 400);
  }
  let translated = await autoTranslate(text, targetLang, sourceLang);
  if (formal && translated && typeof autoTranslate === "function") {
    try {
      const tgt = (INDIAN_LANGUAGES[targetLang] && INDIAN_LANGUAGES[targetLang].name) || targetLang;
      const formalPrompt = "Rewrite this " + tgt + " text in a polite formal register. Return ONLY the rewritten text:\n\n" + translated;
      if (typeof quantumAIOrchestrator === "function") {
        const r = await quantumAIOrchestrator(formalPrompt, [{ role: "user", content: formalPrompt }], { webSearch: false, priority: "speed" });
        if (r && r.response && String(r.response).length > 2) translated = String(r.response).trim();
      }
    } catch (_) {}
  }
  const detected = sourceLang || (typeof detectLanguage === "function" ? detectLanguage(text) : "en");
  return jsonResponse({
    success: true,
    translation: translated,
    text: translated,
    targetLanguage: targetLang,
    sourceLanguage: detected,
    formal,
    schemaVersion: 2
  });
}
'''
w = w[:start] + new_fn + w[end:]
if 'case "languages":' not in w:
    w = w.replace(
        'case "translate":\n      return await handleTranslateAction(body);',
        'case "translate":\n    case "languages":\n      return await handleTranslateAction(body.action === "languages" ? { ...body, list: true } : body);',
        1
    )
    print("alias ok")
if "phase21_translate_dx" not in w:
    for m in ["phase20_agents_dx: true", "phase19_integrations_dx: true", "phase18_usage_dx: true"]:
        if m in w:
            w = w.replace(m, m + ",\n    phase21_translate_dx: true", 1)
            break
Path("worker.ts").write_text(w, encoding="utf-8")
print("DONE")
assert "PHASE21_TRANSLATE_DX" in Path("worker.ts").read_text()
