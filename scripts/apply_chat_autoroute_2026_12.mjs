import fs from "node:fs";

const path = "worker.ts";
let src = fs.readFileSync(path, "utf8");

function replaceExact(target, replacement, label) {
  if (!src.includes(target)) throw new Error(`Missing target for: ${label}`);
  const idx = src.indexOf(target);
  if (src.indexOf(target, idx + 1) !== -1) throw new Error(`Ambiguous target for: ${label}`);
  src = src.replace(target, replacement);
  console.log("OK:", label);
}

// 1. Auto-route natural-language flashcards, quiz, and vague-plan clarify cards directly inside action:"chat"
//    (keeping opt-out via body.autoClarify === false / body.autoRoute === false, and never hijacking normal Q&A).
replaceExact(
`  if (message && (body.clarify === true || body.mode === "clarify") && !body.clarifyAnswers) {
    return await handleClarifyAction(env2, auth, { ...body, message });
  }`,
`  if (message && (body.clarify === true || body.mode === "clarify") && !body.clarifyAnswers) {
    return await handleClarifyAction(env2, auth, { ...body, message });
  }
  if (message && !image && !body.clarifyAnswers && body.autoRoute !== false && streamMode === "normal") {
    const _arMsg = String(message).trim();
    const _arMetaQ = /\\b(what (is|are)|kya hota hai|kya hai|define|explain what|meaning of)\\b/i.test(_arMsg);
    if (!_arMetaQ && /\\b(flash\\s*cards?|flashcard\\s*deck|study\\s*cards?|flip\\s*cards?)\\b/i.test(_arMsg)) {
      const _fcCount = (_arMsg.match(/\\b(\\d{1,2})\\s*(?:flash\\s*cards?|cards?)\\b/i) || [])[1];
      return await handleFlashcardsAction(env2, auth, { ...body, topic: _arMsg, count: body.count || _fcCount || 6, asCanvas: body.asCanvas !== false });
    }
    if (!_arMetaQ && /\\b(quiz\\s*(banao|lo|do|create|make|generate|me|test|on|about|for)|make (?:me )?a quiz|create (?:me )?a quiz|generate (?:me )?a quiz|take a quiz|mcq\\s*(banao|do|test|quiz|questions?))\\b/i.test(_arMsg)) {
      const _qzCount = (_arMsg.match(/\\b(\\d{1,2})\\s*(?:questions?|mcqs?|sawaal)\\b/i) || [])[1];
      return await handleQuizAction(env2, auth, { ...body, topic: _arMsg, count: body.count || _qzCount || 5, asCanvas: body.asCanvas !== false });
    }
    if (body.autoClarify !== false && !body.projectId && !body.deepResearch && body.mode !== "deep_research" && body.mode !== "study" && _arMsg.length <= 75) {
      const _wantsBuildOrPlan = /\\b(mujhe|muze|i want to|i need to|help me|plan|create|build|make|banao|banana hai|banani hai|chahiye)\\b/i.test(_arMsg)
        && /\\b(website|app|portfolio|diet\\s*(?:chart|plan)|workout\\s*(?:plan|routine)|study\\s*plan|business\\s*plan|roadmap|trip\\s*plan|itinerary|resume|logo|budget)\\b/i.test(_arMsg);
      const _hasSpecs = /\\b(for|using|with|budget|days?|weeks?|months?|vegetarian|vegan|nextjs|next\\.js|react|flutter|kotlin|python|node|beginner|intermediate|advanced|\\d+\\s*(?:kg|k|lakh|rs|inr|usd))\\b|[₹$]/i.test(_arMsg);
      if (_wantsBuildOrPlan && !_hasSpecs) {
        return await handleClarifyAction(env2, auth, { ...body, message: _arMsg });
      }
    }
  }`,
  "1. Add natural-language auto-route for flashcards, quiz, and vague-plan clarify inside handleChatAction"
);

// 2. Include clean GFM `response` text in clarify, flashcards, and quiz responses for backward compatibility
replaceExact(
`      return jsonResponse({
        success: true,
        action: "clarify",
        clarify: {
          needed: parsed.needed !== false,
          title: String(parsed.title || "Quick questions to tailor my answer"),
          summary: String(parsed.summary || "Pick your preferences so I can give you the best result."),
          questions
        },
        presentation: { version: 1, kind: "clarify_cards", features: { hasClarifyCards: true } },`,
`      const _clarifyObj = {
        needed: parsed.needed !== false,
        title: String(parsed.title || "Quick questions to tailor my answer"),
        summary: String(parsed.summary || "Pick your preferences so I can give you the best result."),
        questions
      };
      const _clarifyMd = "**" + _clarifyObj.title + "**\\n" + _clarifyObj.summary + "\\n\\n" + questions.map((q, qi) => (qi + 1) + ". **" + q.question + "**\\n" + q.options.map((o) => "   - " + o.label).join("\\n")).join("\\n");
      return jsonResponse({
        success: true,
        action: "clarify",
        response: _clarifyMd,
        clarify: _clarifyObj,
        presentation: { version: 1, kind: "clarify_cards", features: { hasClarifyCards: true } },`,
  "2a. Add markdown response field to handleClarifyAction"
);

replaceExact(
`  return jsonResponse({
    success: true,
    action: "clarify",
    clarify: {
      needed: true,
      title: "Quick details",
      summary: "Select options so I can tailor the answer for you.",
      questions: [
        { id: "level", question: "What level do you want?", multiSelect: false, options: [{ id: "beginner", label: "Beginner", value: "Beginner friendly explanation" }, { id: "intermediate", label: "Intermediate", value: "Balanced practical depth" }, { id: "advanced", label: "Advanced", value: "Deep expert level" }] },
        { id: "format", question: "Preferred format?", multiSelect: false, options: [{ id: "steps", label: "Step-by-step", value: "Step-by-step guide" }, { id: "table", label: "Comparison table", value: "Compact markdown table" }, { id: "short", label: "Short summary", value: "Concise bullet summary" }] }
      ]
    },
    presentation: { version: 1, kind: "clarify_cards", features: { hasClarifyCards: true } },`,
`  return jsonResponse({
    success: true,
    action: "clarify",
    response: "**Quick details**\\nSelect options so I can tailor the answer for you.\\n\\n1. **What level do you want?**\\n   - Beginner\\n   - Intermediate\\n   - Advanced\\n2. **Preferred format?**\\n   - Step-by-step\\n   - Comparison table\\n   - Short summary",
    clarify: {
      needed: true,
      title: "Quick details",
      summary: "Select options so I can tailor the answer for you.",
      questions: [
        { id: "level", question: "What level do you want?", multiSelect: false, options: [{ id: "beginner", label: "Beginner", value: "Beginner friendly explanation" }, { id: "intermediate", label: "Intermediate", value: "Balanced practical depth" }, { id: "advanced", label: "Advanced", value: "Deep expert level" }] },
        { id: "format", question: "Preferred format?", multiSelect: false, options: [{ id: "steps", label: "Step-by-step", value: "Step-by-step guide" }, { id: "table", label: "Comparison table", value: "Compact markdown table" }, { id: "short", label: "Short summary", value: "Concise bullet summary" }] }
      ]
    },
    presentation: { version: 1, kind: "clarify_cards", features: { hasClarifyCards: true } },`,
  "2b. Add markdown response field to fallback clarify response"
);

replaceExact(
`    return jsonResponse({
      success: true,
      action: "flashcards",
      ...deck,
      ...(canvas ? { canvas } : {}),
      presentation: { version: 1, kind: "flashcards", features: { hasFlashcards: true, hasCanvas: !!canvas } },`,
`    const _fcMd = "## " + deck.title + (canvas ? "\\n[Open interactive flip-cards](" + canvas.url + ")" : "") + "\\n\\n" + cards.map((c, i) => "**" + (i + 1) + ". " + c.front + "**\\n- " + c.back + (c.hint ? " *(Hint: " + c.hint + ")*" : "")).join("\\n\\n");
    return jsonResponse({
      success: true,
      action: "flashcards",
      response: _fcMd,
      ...deck,
      ...(canvas ? { canvas } : {}),
      presentation: { version: 1, kind: "flashcards", features: { hasFlashcards: true, hasCanvas: !!canvas } },`,
  "2c. Add markdown response field to handleFlashcardsAction"
);

replaceExact(
`    return jsonResponse({
      success: true,
      action: "quiz",
      ...quiz,
      ...(canvas ? { canvas } : {}),
      presentation: { version: 1, kind: "quiz", features: { hasQuiz: true, hasCanvas: !!canvas } },`,
`    const _qzMd = "## " + quiz.title + (canvas ? "\\n[Open interactive quiz](" + canvas.url + ")" : "") + "\\n\\n" + questions.map((q, i) => "**Q" + (i + 1) + ". " + q.question + "**\\n" + q.options.map((o, oi) => "- " + String.fromCharCode(65 + oi) + ") " + o).join("\\n")).join("\\n\\n");
    return jsonResponse({
      success: true,
      action: "quiz",
      response: _qzMd,
      ...quiz,
      ...(canvas ? { canvas } : {}),
      presentation: { version: 1, kind: "quiz", features: { hasQuiz: true, hasCanvas: !!canvas } },`,
  "2d. Add markdown response field to handleQuizAction"
);

fs.writeFileSync(path, src, "utf8");
console.log("Chat auto-routing applied cleanly to", path);
