import fs from "node:fs";

const path = "worker.ts";
let src = fs.readFileSync(path, "utf8");

function replaceExact(target, replacement, label) {
  if (!src.includes(target)) {
    throw new Error(`Missing target for: ${label}`);
  }
  const idx = src.indexOf(target);
  if (src.indexOf(target, idx + 1) !== -1) {
    throw new Error(`Ambiguous target (matched multiple times) for: ${label}`);
  }
  src = src.replace(target, replacement);
  console.log("OK:", label);
}

// 1. Parallelize PHASE3_DEEP_RESEARCH angle searches (with 7s per-angle timeout) + return researchPlan
replaceExact(
`      const angles = [
        qstr.trim() + " overview key facts " + getCurrentDate().year,
        qstr.trim() + " statistics data trends India global " + getCurrentDate().year,
        qstr.trim() + " challenges risks criticism limitations"
      ];
      let angleIdx = 0;
      for (const aq of angles) {
        angleIdx++;
        try {
          if (angleIdx === 1 && webSources.length >= 3) continue;
          const sr = await performWebSearch(aq);
          if (sr && sr.content && sr.content.length > 60) {
            enrichedContext = "\\n\\n**DEEP RESEARCH angle " + angleIdx + ":**\\n" + sr.content.substring(0, 3500) + "\\n" + enrichedContext;
            if (sr.sources && sr.sources.length) {
              webSources = normalizeWebSources((webSources || []).concat(sr.sources));
            }
            didRunWebSearch = true;
            agentSteps.push({ title: "Research angle " + angleIdx, detail: "sources +" + ((sr.sources && sr.sources.length) || 0), status: "done" });
          }
        } catch (ae) {
          agentSteps.push({ title: "Research angle " + angleIdx, detail: "soft fail", status: "blocked" });
        }
      }`,
`      const yr = getCurrentDate().year;
      const allAngles = [
        { idx: 1, label: "overview & key facts", query: qstr.trim() + " overview key facts " + yr },
        { idx: 2, label: "benchmarks & latest data", query: qstr.trim() + " statistics benchmarks trends " + yr },
        { idx: 3, label: "tradeoffs & risks", query: qstr.trim() + " challenges risks limitations tradeoffs" }
      ];
      const activeAngles = webSources.length >= 2 ? allAngles.slice(1) : allAngles;
      const angleResults = await Promise.allSettled(
        activeAngles.map((a) => Promise.race([
          performWebSearch(a.query),
          new Promise((_, rej) => setTimeout(() => rej(new Error("angle_timeout")), 7000))
        ]))
      );
      for (let i = 0; i < activeAngles.length; i++) {
        const a = activeAngles[i];
        const settled = angleResults[i];
        if (settled.status === "fulfilled" && settled.value && settled.value.content && settled.value.content.length > 60) {
          const sr = settled.value;
          enrichedContext = "\\n\\n**DEEP RESEARCH (" + a.label + "):**\\n" + sr.content.substring(0, 2800) + "\\n" + enrichedContext;
          if (sr.sources && sr.sources.length) {
            webSources = normalizeWebSources((webSources || []).concat(sr.sources));
          }
          didRunWebSearch = true;
          agentSteps.push({ title: "Research: " + a.label, detail: "sources +" + ((sr.sources && sr.sources.length) || 0), status: "done" });
        } else {
          agentSteps.push({ title: "Research: " + a.label, detail: "skipped/timeout", status: "blocked" });
        }
      }
      var _researchPlan = {
        mode: explicitDeep ? "explicit" : "auto",
        angles: allAngles.map((a) => ({ label: a.label, query: a.query })),
        sourceCount: (webSources || []).length
      };`,
  "1. Parallelize deep_research angle searches with 7s timeout & researchPlan"
);

// 2. Apply Claude Response Style + Adaptive Effort in quantumResponse systemPrompt
replaceExact(
`    systemPrompt = getMasterPrompt() + "\\n\\n**Response Language:** " + (INDIAN_LANGUAGES[responseLanguage]?.name || responseLanguage) + "\\n**Today:** " + liveDate + "\\n**Complexity:** " + (reasoning.plan?.complexity || "medium") + "\\n**Approach:** " + (reasoning.plan?.approach || "direct");`,
`    const _styleInstruction = getResponseStylePrompt(config.style || "normal");
    const _effortInstruction = getEffortPrompt(config.effort || "medium");
    systemPrompt = getMasterPrompt() + "\\n\\n**Response Language:** " + (INDIAN_LANGUAGES[responseLanguage]?.name || responseLanguage) + "\\n**Today:** " + liveDate + "\\n**Complexity:** " + (reasoning.plan?.complexity || "medium") + "\\n**Approach:** " + (reasoning.plan?.approach || "direct") + (_styleInstruction ? "\\n\\n" + _styleInstruction : "") + (_effortInstruction ? "\\n\\n" + _effortInstruction : "");`,
  "2. Inject response style & effort prompts into quantumResponse"
);

// 3. Return researchPlan, style, effort inside quantumResponse output
replaceExact(
`    artifact,
    relatedQuestions,
    language: responseLanguage
  };`,
`    artifact,
    relatedQuestions,
    language: responseLanguage,
    ...(typeof _researchPlan !== "undefined" ? { researchPlan: _researchPlan } : {}),
    ...(config.style ? { style: config.style } : {}),
    ...(config.effort ? { effort: config.effort } : {})
  };`,
  "3. Include researchPlan/style/effort in quantumResponse return"
);

// 4. Apply style/effort/project context in streaming ultimateChatHandler + honor temporary/incognito
replaceExact(
`      let streamSystem = getMasterPrompt() + "\\n\\n**Response Language:** " + (INDIAN_LANGUAGES[detectedLanguage]?.name || "English") + "\\n**Today:** " + liveDate;
      if (options.deepResearch) {
        streamSystem += "\\n\\n**DEEP RESEARCH OUTPUT FORMAT (required):** Start with a 3–5 sentence executive summary, then clear \`##\` sections with \`-\` bullets and tables, inline \`[1]\`/\`[2]\` citations, and end with \`## Sources\` listing clickable \`[Title](url)\` links.";
      }`,
`      const _sStyle = getResponseStylePrompt(options.style || "normal");
      const _sEffort = getEffortPrompt(options.effort || "medium");
      let streamSystem = getMasterPrompt() + "\\n\\n**Response Language:** " + (INDIAN_LANGUAGES[detectedLanguage]?.name || "English") + "\\n**Today:** " + liveDate + (_sStyle ? "\\n\\n" + _sStyle : "") + (_sEffort ? "\\n\\n" + _sEffort : "");
      if (options.deepResearch) {
        streamSystem += "\\n\\n**DEEP RESEARCH OUTPUT FORMAT (required):** Start with a 3–5 sentence executive summary, then clear \`##\` sections with \`-\` bullets and tables, inline \`[1]\`/\`[2]\` citations, and end with \`## Sources\` listing clickable \`[Title](url)\` links.";
      }`,
  "4a. Inject style & effort into streaming system prompt"
);

replaceExact(
`      if (fullResponse && userId !== "anonymous") {
        await addMessage(env2, ip, userId, sessionId, message, fullResponse, false);
        await saveToVectorDB(env2, userId, message, {
          response: fullResponse.substring(0, 500),
          type: "chat",
          intent: decision.intent
        });
      }`,
`      if (fullResponse && userId !== "anonymous" && !options.temporary) {
        await addMessage(env2, ip, userId, sessionId, message, fullResponse, false);
        await saveToVectorDB(env2, userId, message, {
          response: fullResponse.substring(0, 500),
          type: "chat",
          intent: decision.intent
        });
      }`,
  "4b. Respect temporary/incognito mode in streaming persistence"
);

// 5. Wire new flagship actions into handleAction switch
replaceExact(
`    case "file_delete":
      return await handleFileDelete(env2, auth, body);`,
`    case "file_delete":
      return await handleFileDelete(env2, auth, body);
    case "clarify":
      return await handleClarifyAction(env2, auth, body);
    case "flashcards":
      return await handleFlashcardsAction(env2, auth, body);
    case "quiz":
      return await handleQuizAction(env2, auth, body);
    case "styles_list":
      return jsonResponse({ success: true, styles: RESPONSE_STYLES_CATALOG, efforts: ["low", "medium", "high"], schemaVersion: 2 });
    case "canvas_templates":
      return jsonResponse({
        success: true,
        templates: [
          { id: "flashcards", name: "Interactive Flashcards", description: "Flip-card deck with shuffle, hints, and progress counter", action: "flashcards", param: "asCanvas: true" },
          { id: "quiz", name: "Interactive Quiz", description: "Self-grading multiple choice quiz with explanations", action: "quiz", param: "asCanvas: true" },
          { id: "html", name: "Custom HTML/CSS/JS", description: "Sandboxed live web preview", action: "canvas", param: "html, css, js" }
        ],
        schemaVersion: 2
      });
    case "project_create":
      return await handleProjectCreate(env2, auth, body);
    case "project_list":
      return await handleProjectList(env2, auth);
    case "project_get":
      return await handleProjectGet(env2, auth, body);
    case "project_delete":
      return await handleProjectDelete(env2, auth, body);
    case "project_add_doc":
      return await handleProjectAddDoc(env2, auth, body);`,
  "5a. Register flagship actions in handleAction switch"
);

replaceExact(
`          "mcp_custom_tools_call"
        ]`,
`          "mcp_custom_tools_call",
          "clarify",
          "flashcards",
          "quiz",
          "styles_list",
          "canvas_templates",
          "project_create",
          "project_list",
          "project_get",
          "project_delete",
          "project_add_doc"
        ]`,
  "5b. Add flagship actions to supported action list"
);

// 6. Wire temporary, style, effort, clarify, clarifyAnswers, and projectId into handleChatAction
replaceExact(
`  // PHASE4_MEMORY_SHIP — extract fact text, not whole utterance
  if (message && /\\b(remember|yaad\\s*rakh|yaad rakhna)/i.test(message) && auth.userId && auth.userId !== "anonymous") {`,
`  // Flagship flags: temporary/incognito, response style, effort, clarify cards, project workspace
  const isTemporaryChat = body.temporary === true || body.incognito === true;
  const responseStyle = normalizeResponseStyle(request.headers.get("X-Response-Style") || body.style || (body.mode === "study" ? "study" : "normal"));
  const responseEffort = ["low", "medium", "high"].includes(String(body.effort || "").toLowerCase()) ? String(body.effort).toLowerCase() : (body.deepResearch === true || body.mode === "deep_research" ? "high" : "medium");
  if (body.clarifyAnswers && typeof body.clarifyAnswers === "object" && message) {
    const _ansPairs = Object.entries(body.clarifyAnswers).map(([k, v]) => "- " + k + ": " + (Array.isArray(v) ? v.join(", ") : String(v))).join("\\n");
    if (_ansPairs) message = String(message) + "\\n\\n**User preferences from clarifying cards:**\\n" + _ansPairs;
  }
  if (message && (body.clarify === true || body.mode === "clarify") && !body.clarifyAnswers) {
    return await handleClarifyAction(env2, auth, { ...body, message });
  }
  let _projectContext = "";
  let _projectStyle = null;
  if (body.projectId && auth.userId && auth.userId !== "anonymous") {
    try {
      const _proj = await env2.KV.get("project:" + auth.userId + ":" + String(body.projectId), { type: "json" });
      if (_proj) {
        if (_proj.defaultStyle) _projectStyle = normalizeResponseStyle(_proj.defaultStyle);
        const _docs = (Array.isArray(_proj.docs) ? _proj.docs : []).slice(-10).map((d) => "### " + String(d.title || "Doc") + "\\n" + String(d.content || "").slice(0, 2000)).join("\\n\\n");
        _projectContext = "**PROJECT WORKSPACE: " + String(_proj.name || "") + "**\\n" + (_proj.instructions ? "Instructions: " + String(_proj.instructions).slice(0, 2000) + "\\n" : "") + (_docs ? "\\nKnowledge docs:\\n" + _docs : "");
      }
    } catch (_) {}
  }
  const effectiveStyle = responseStyle !== "normal" ? responseStyle : (_projectStyle || "normal");
  // PHASE4_MEMORY_SHIP — extract fact text, not whole utterance (skip in temporary/incognito chat)
  if (!isTemporaryChat && message && /\\b(remember|yaad\\s*rakh|yaad rakhna)/i.test(message) && auth.userId && auth.userId !== "anonymous") {`,
  "6a. Parse temporary, style, effort, clarifyAnswers, clarify mode, and projectId"
);

replaceExact(
`  if (streamMode === "typing" || streamMode === "burst" || streamMode === "word" || streamMode === "quantum" || streamMode === "sse" || streamMode === "v2") {
    // STREAM_CONTEXT_V1 — same memory/thread enrichment as non-stream chat
    let context = await buildContext(env2, ip, auth.userId, sessionId, message);
    try {
      if (auth.userId && auth.userId !== "anonymous") {`,
`  if (streamMode === "typing" || streamMode === "burst" || streamMode === "word" || streamMode === "quantum" || streamMode === "sse" || streamMode === "v2") {
    // STREAM_CONTEXT_V1 — same memory/thread enrichment as non-stream chat (skipped when temporary/incognito)
    let context = isTemporaryChat ? "" : await buildContext(env2, ip, auth.userId, sessionId, message);
    if (_projectContext) context = _projectContext + (context ? "\\n\\n" + context : "");
    try {
      if (!isTemporaryChat && auth.userId && auth.userId !== "anonymous") {`,
  "6b. Apply temporary & project context in streaming path"
);

replaceExact(
`    const { stream, processPromise } = await ultimateChatHandler(env2, message, context, auth.userId, sessionId, ip, streamMode, { memoryAlreadyInjected: true, deepResearch: body.deepResearch === true || body.mode === "deep_research" });`,
`    const { stream, processPromise } = await ultimateChatHandler(env2, message, context, auth.userId, sessionId, ip, streamMode, { memoryAlreadyInjected: true, deepResearch: body.deepResearch === true || body.mode === "deep_research", style: effectiveStyle, effort: responseEffort, temporary: isTemporaryChat });`,
  "6c. Pass style/effort/temporary options into ultimateChatHandler"
);

replaceExact(
`  // THREAD_MODEL_V1_DEPLOY2
  let sessionContext = await buildContext(env2, ip, auth.userId, sessionId, message);
  let conversationId = body.conversationId || null;
  let conversationMessages = [];
  let conversationTitle = body.title || null;
  // PHASE_B_DAY32 — assign thread id up front so response envelope never drops it on KV/supabase lag
  if (!conversationId && auth.userId && auth.userId !== "anonymous") {
    conversationId = crypto.randomUUID();
    conversationTitle = conversationTitle || String(message || "").substring(0, 80) || "New Chat";
  }
  try {
    if (auth.userId && auth.userId !== "anonymous") {`,
`  // THREAD_MODEL_V1_DEPLOY2 (temporary/incognito skips history & memory)
  let sessionContext = isTemporaryChat ? "" : await buildContext(env2, ip, auth.userId, sessionId, message);
  if (_projectContext) sessionContext = _projectContext + (sessionContext ? "\\n\\n" + sessionContext : "");
  let conversationId = isTemporaryChat ? null : (body.conversationId || null);
  let conversationMessages = [];
  let conversationTitle = isTemporaryChat ? null : (body.title || null);
  // PHASE_B_DAY32 — assign thread id up front so response envelope never drops it on KV/supabase lag
  if (!isTemporaryChat && !conversationId && auth.userId && auth.userId !== "anonymous") {
    conversationId = crypto.randomUUID();
    conversationTitle = conversationTitle || String(message || "").substring(0, 80) || "New Chat";
  }
  try {
    if (!isTemporaryChat && auth.userId && auth.userId !== "anonymous") {`,
  "6d. Skip thread loading in temporary/incognito mode and inject project context"
);

replaceExact(
`  const response = await quantumResponse(env2, message, sessionContext, {}, { isPremium: auth.isPremium, userId: auth.userId, targetLanguage, responseFormat: body.response_format, jsonSchema: body.jsonSchema, showThinking: body.showThinking === true, modelPreference: modelPreference === "auto" ? undefined : modelPreference, deepResearch: body.deepResearch === true || body.mode === "deep_research", includeRelatedQuestions: body.includeRelatedQuestions === true || body.deepResearch === true || body.mode === "deep_research", memoryAlreadyInjected: true });
  await addMessage(env2, ip, auth.userId, sessionId, message, response.response);
  try {
    if (auth.userId && auth.userId !== "anonymous" && message) {`,
`  const response = await quantumResponse(env2, message, sessionContext, {}, { isPremium: auth.isPremium, userId: auth.userId, targetLanguage, responseFormat: body.response_format, jsonSchema: body.jsonSchema, showThinking: body.showThinking === true || responseEffort === "high", modelPreference: modelPreference === "auto" ? undefined : modelPreference, deepResearch: body.deepResearch === true || body.mode === "deep_research", includeRelatedQuestions: body.includeRelatedQuestions === true || body.deepResearch === true || body.mode === "deep_research", memoryAlreadyInjected: true, style: effectiveStyle, effort: responseEffort });
  if (!isTemporaryChat) await addMessage(env2, ip, auth.userId, sessionId, message, response.response);
  try {
    if (!isTemporaryChat && auth.userId && auth.userId !== "anonymous" && message) {`,
  "6e. Pass style/effort to quantumResponse & skip addMessage/thread save when temporary"
);

replaceExact(
`  await saveToVectorDB(env2, auth.userId, message, { response: response.response?.substring(0, 500), type: "chat", intent: thinking.action });`,
`  if (!isTemporaryChat) await saveToVectorDB(env2, auth.userId, message, { response: response.response?.substring(0, 500), type: "chat", intent: thinking.action });`,
  "6f. Skip VectorDB write in temporary/incognito chat"
);

replaceExact(
`    model: response.model,
    latency: Date.now() - startTime,
    isPremium: auth.isPremium,
    plan: auth.plan || "free",`,
`    model: response.model,
    style: effectiveStyle,
    effort: responseEffort,
    temporary: isTemporaryChat,
    ...(body.projectId ? { projectId: String(body.projectId) } : {}),
    ...(response.researchPlan ? { researchPlan: response.researchPlan } : {}),
    latency: Date.now() - startTime,
    isPremium: auth.isPremium,
    plan: auth.plan || "free",`,
  "6g. Expose style, effort, temporary, projectId, researchPlan in chat response"
);

// 7. Append flagship feature helpers right before `export {`
replaceExact(
`export {
  worker_default as default, `,
`// ── Flagship ChatGPT/Claude Parity Pack (2026-12) ─────────────────────────
const RESPONSE_STYLES_CATALOG = [
  { id: "normal", name: "Normal", description: "Balanced, clear GitHub Flavored Markdown answer." },
  { id: "concise", name: "Concise", description: "Ultra-short, direct answer with tight bullets and zero filler." },
  { id: "explanatory", name: "Explanatory", description: "Patient teacher tone with analogies and step-by-step breakdown." },
  { id: "formal", name: "Formal", description: "Polished executive/business tone suitable for reports and emails." },
  { id: "developer", name: "Developer", description: "Senior engineer mode: code-first, edge cases, complexity, concise notes." },
  { id: "study", name: "Study Mode (Socratic)", description: "Guided tutoring: breaks concepts down and asks active-recall questions instead of just giving the final answer." }
];

function normalizeResponseStyle(raw) {
  const s = String(raw || "normal").trim().toLowerCase();
  return RESPONSE_STYLES_CATALOG.some((x) => x.id === s) ? s : "normal";
}

function getResponseStylePrompt(style) {
  switch (normalizeResponseStyle(style)) {
    case "concise":
      return "**STYLE: CONCISE** — Give the direct answer in 1–2 crisp lines or at most 4 short bullets. Cut all filler, intros, and disclaimers.";
    case "explanatory":
      return "**STYLE: EXPLANATORY** — Teach like a world-class mentor. Use a simple real-world analogy, step-by-step breakdown, and one quick recap at the end.";
    case "formal":
      return "**STYLE: FORMAL** — Use polished, precise, executive-ready language. Clear headings, structured points, neutral objective tone, no slang or emojis.";
    case "developer":
      return "**STYLE: DEVELOPER** — Code-first senior engineer response. Include clean runnable code, edge cases, time/space complexity when relevant, and concise trade-offs.";
    case "study":
      return "**STYLE: STUDY MODE (SOCRATIC TUTOR)** — Act as a supportive tutor. Do NOT dump the entire final answer all at once unless explicitly asked. Explain the first key idea simply with an example, check understanding with 1–2 short guiding questions, and invite the user to try the next step.";
    default:
      return "";
  }
}

function getEffortPrompt(effort) {
  const e = String(effort || "medium").toLowerCase();
  if (e === "low") return "**EFFORT: LOW** — Respond quickly and directly without exhaustive elaboration.";
  if (e === "high") return "**EFFORT: HIGH** — Think deeply before answering. Double-check edge cases, numbers, trade-offs, and structure thoroughly.";
  return "";
}

function escapeHtmlCanvas(s) {
  return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function parseJsonObjectFromText(text) {
  const direct = tryParseJSON(text);
  if (direct && typeof direct === "object") return direct;
  const s = String(text || "").replace(/^\`\`\`(?:json)?\s*/i, "").replace(/\s*\`\`\`$/i, "").trim();
  const obj = tryParseJSON(s);
  if (obj && typeof obj === "object") return obj;
  const m = s.match(/\\{[\\s\\S]*\\}/);
  if (m) {
    const inner = tryParseJSON(m[0]);
    if (inner && typeof inner === "object") return inner;
  }
  return null;
}

function buildFlashcardsCanvasHtml(deck) {
  const dataJson = JSON.stringify(deck.cards || []).replace(/</g, "\\\\u003c");
  return '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + escapeHtmlCanvas(deck.title) + '</title>' +
    '<style>*{box-sizing:border-box}body{margin:0;min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;background:#0b1120;color:#e2e8f0;font-family:system-ui,-apple-system,sans-serif;padding:20px}' +
    '.wrap{width:100%;max-width:520px}.meta{display:flex;justify-content:space-between;font-size:13px;color:#94a3b8;margin-bottom:12px}' +
    '.card{background:linear-gradient(145deg,#1e293b,#0f172a);border:1px solid #334155;border-radius:18px;min-height:220px;padding:28px;display:flex;flex-direction:column;justify-content:center;align-items:center;text-align:center;cursor:pointer;box-shadow:0 20px 50px rgba(0,0,0,.4);transition:transform .15s}' +
    '.card:active{transform:scale(.98)}.badge{font-size:11px;text-transform:uppercase;letter-spacing:.08em;color:#818cf8;margin-bottom:12px}.text{font-size:20px;line-height:1.45}.hint{font-size:13px;color:#94a3b8;margin-top:14px}' +
    '.row{display:flex;gap:10px;margin-top:16px;justify-content:center}button{background:#1e293b;color:#e2e8f0;border:1px solid #334155;border-radius:10px;padding:10px 18px;cursor:pointer;font-size:14px}button.pri{background:#6366f1;border-color:#6366f1}</style></head>' +
    '<body><div class="wrap"><div class="meta"><span>' + escapeHtmlCanvas(deck.title) + '</span><span id="cnt"></span></div>' +
    '<div class="card" id="card"><div class="badge" id="side"></div><div class="text" id="txt"></div><div class="hint" id="hint"></div></div>' +
    '<div class="row"><button id="prev">← Prev</button><button class="pri" id="flip">Flip</button><button id="next">Next →</button><button id="shuf">Shuffle</button></div></div>' +
    '<script>let cards=' + dataJson + ',i=0,back=false;const $=id=>document.getElementById(id);function draw(){if(!cards.length)return;const c=cards[i];$("cnt").textContent=(i+1)+" / "+cards.length;$("side").textContent=back?"ANSWER":("QUESTION"+(c.tag?" · "+c.tag:""));$("txt").textContent=back?c.back:c.front;$("hint").textContent=back?"Tap to see question":(c.hint?"Hint: "+c.hint:"Tap to flip");}' +
    '$("card").onclick=$("flip").onclick=()=>{back=!back;draw()};$("prev").onclick=()=>{i=(i-1+cards.length)%cards.length;back=false;draw()};$("next").onclick=()=>{i=(i+1)%cards.length;back=false;draw()};$("shuf").onclick=()=>{cards.sort(()=>Math.random()-.5);i=0;back=false;draw()};draw();</script></body></html>';
}

function buildQuizCanvasHtml(quiz) {
  const dataJson = JSON.stringify(quiz.questions || []).replace(/</g, "\\\\u003c");
  return '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + escapeHtmlCanvas(quiz.title) + '</title>' +
    '<style>*{box-sizing:border-box}body{margin:0;min-height:100vh;background:#0b1120;color:#e2e8f0;font-family:system-ui,-apple-system,sans-serif;padding:24px;display:flex;justify-content:center}' +
    '.wrap{width:100%;max-width:600px}.q{background:#111827;border:1px solid #334155;border-radius:16px;padding:20px;margin-bottom:14px}.opt{display:block;width:100%;text-align:left;margin-top:8px;padding:11px 14px;border-radius:10px;border:1px solid #334155;background:#1e293b;color:#e2e8f0;cursor:pointer;font-size:14px}' +
    '.opt.ok{border-color:#22c55e;background:#14532d}.opt.bad{border-color:#ef4444;background:#7f1d1d}.exp{margin-top:10px;font-size:13px;color:#cbd5e1;display:none}#score{font-weight:700;color:#818cf8;margin-bottom:12px}</style></head>' +
    '<body><div class="wrap"><h2>' + escapeHtmlCanvas(quiz.title) + '</h2><div id="score">Answer all questions below</div><div id="root"></div></div>' +
    '<script>const qs=' + dataJson + ';let done=0,ok=0;const root=document.getElementById("root");qs.forEach((q,qi)=>{const d=document.createElement("div");d.className="q";d.innerHTML="<div><b>Q"+(qi+1)+".</b> "+q.question.replace(/</g,"&lt;")+"</div>";const exp=document.createElement("div");exp.className="exp";exp.textContent=q.explanation||"";let answered=false;q.options.forEach((o,oi)=>{const b=document.createElement("button");b.className="opt";b.textContent=o;b.onclick=()=>{if(answered)return;answered=true;done++;if(oi===q.answerIndex){b.classList.add("ok");ok++;}else{b.classList.add("bad");d.querySelectorAll(".opt")[q.answerIndex]?.classList.add("ok");}exp.style.display="block";document.getElementById("score").textContent="Score: "+ok+" / "+qs.length+" (answered "+done+")";};d.appendChild(b);});d.appendChild(exp);root.appendChild(d);});</script></body></html>';
}

async function handleClarifyAction(env2, auth, body) {
  const message = String(body.message || body.prompt || body.query || "").trim();
  if (!message) return apiError("MESSAGE_REQUIRED", "message is required", 400);
  const maxQ = Math.min(Math.max(Number(body.maxQuestions) || 3, 2), 4);
  const prompt = [
    "You design tappable clarifying question cards (like ChatGPT/Claude interactive cards) to quickly understand what the user wants.",
    "User request: " + JSON.stringify(message),
    "Reply in the exact same language as the user (English, Hindi, or Hinglish).",
    "Return ONLY valid JSON with this exact shape (no markdown fences):",
    '{"needed":true,"title":"short title","summary":"1-line note","questions":[{"id":"snake_case","question":"short crisp question","multiSelect":false,"options":[{"id":"opt1","label":"Short chip label (2-4 words)","value":"Full option meaning"}]}]}',
    "Rules: Generate " + maxQ + " high-signal questions, each with 3-4 concrete mutually-useful options."
  ].join("\\n");
  try {
    const aiOut = await quantumAIOrchestrator(prompt, [{ role: "user", content: prompt }], { webSearch: false, priority: "speed", taskType: "general", env2 });
    const parsed = parseJsonObjectFromText(aiOut && aiOut.response);
    if (parsed && Array.isArray(parsed.questions) && parsed.questions.length) {
      const questions = parsed.questions.slice(0, maxQ).map((q, qi) => ({
        id: String(q.id || ("q_" + (qi + 1))),
        question: String(q.question || "Please clarify"),
        multiSelect: !!q.multiSelect,
        options: (Array.isArray(q.options) ? q.options : []).slice(0, 5).map((o, oi) => ({
          id: String((o && o.id) || ("opt_" + (oi + 1))),
          label: String((o && (o.label || o.value)) || o),
          value: String((o && (o.value || o.label)) || o)
        }))
      }));
      return jsonResponse({
        success: true,
        action: "clarify",
        clarify: {
          needed: parsed.needed !== false,
          title: String(parsed.title || "Quick questions to tailor my answer"),
          summary: String(parsed.summary || "Pick your preferences so I can give you the best result."),
          questions
        },
        presentation: { version: 1, kind: "clarify_cards", features: { hasClarifyCards: true } },
        model: (aiOut && aiOut.model) || "auto",
        schemaVersion: 2
      });
    }
  } catch (e) {
    console.error("clarify error:", e && e.message);
  }
  return jsonResponse({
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
    presentation: { version: 1, kind: "clarify_cards", features: { hasClarifyCards: true } },
    schemaVersion: 2
  });
}

async function handleFlashcardsAction(env2, auth, body) {
  const topic = String(body.topic || body.message || body.content || "").trim();
  if (!topic) return apiError("TOPIC_REQUIRED", "topic or message is required", 400);
  const count = Math.min(Math.max(Number(body.count) || 6, 3), 20);
  const difficulty = String(body.difficulty || "medium").toLowerCase();
  const prompt = [
    "Create a crisp study flashcard deck.",
    "Topic/notes: " + JSON.stringify(topic),
    "Count: " + count + ", Difficulty: " + difficulty,
    "Reply in the exact same language as the topic (English, Hindi, or Hinglish).",
    "Return ONLY valid JSON (no markdown fences):",
    '{"title":"Deck title","topic":"Topic","difficulty":"' + difficulty + '","cards":[{"id":"c1","front":"Concise question or term","back":"Accurate clear answer","hint":"Optional short hint","tag":"Category"}]}'
  ].join("\\n");
  try {
    const aiOut = await quantumAIOrchestrator(prompt, [{ role: "user", content: prompt }], { webSearch: false, priority: "quality", taskType: "general", env2 });
    const parsed = parseJsonObjectFromText(aiOut && aiOut.response);
    const rawCards = parsed && Array.isArray(parsed.cards) ? parsed.cards : [];
    if (!rawCards.length) return apiError("FLASHCARDS_FAILED", "Could not generate flashcards", 502);
    const cards = rawCards.slice(0, count).map((c, i) => ({
      id: String(c.id || ("c" + (i + 1))),
      front: String(c.front || c.question || ""),
      back: String(c.back || c.answer || ""),
      hint: c.hint ? String(c.hint) : null,
      tag: c.tag ? String(c.tag) : null
    })).filter((c) => c.front && c.back);
    const deck = {
      title: String((parsed && parsed.title) || (topic.slice(0, 60) + " Flashcards")),
      topic,
      difficulty,
      cards,
      total: cards.length
    };
    let canvas = null;
    if (body.asCanvas === true && typeof generateCanvasArtifact === "function") {
      try {
        const html = buildFlashcardsCanvasHtml(deck);
        const cv = await generateCanvasArtifact(env2, html, "html");
        if (cv && cv.canvasId) canvas = { canvasId: cv.canvasId, url: "https://nexus-a1.apikeyakhilka.workers.dev/canvas/" + cv.canvasId };
      } catch (_) {}
    }
    return jsonResponse({
      success: true,
      action: "flashcards",
      ...deck,
      ...(canvas ? { canvas } : {}),
      presentation: { version: 1, kind: "flashcards", features: { hasFlashcards: true, hasCanvas: !!canvas } },
      model: (aiOut && aiOut.model) || "auto",
      schemaVersion: 2
    });
  } catch (e) {
    return apiError("FLASHCARDS_FAILED", e && e.message ? e.message : "failed", 502);
  }
}

async function handleQuizAction(env2, auth, body) {
  if (Array.isArray(body.questions) && Array.isArray(body.answers)) {
    let score = 0;
    const results = body.questions.map((q, i) => {
      const picked = Number(body.answers[i]);
      const correct = Number(q.answerIndex);
      const isCorrect = picked === correct;
      if (isCorrect) score++;
      return { id: q.id || ("q" + (i + 1)), picked, correct, isCorrect, explanation: q.explanation || "" };
    });
    return jsonResponse({
      success: true,
      action: "quiz_grade",
      score,
      total: body.questions.length,
      accuracy: body.questions.length ? Math.round((score / body.questions.length) * 100) : 0,
      results,
      schemaVersion: 2
    });
  }
  const topic = String(body.topic || body.message || body.content || "").trim();
  if (!topic) return apiError("TOPIC_REQUIRED", "topic or message is required", 400);
  const count = Math.min(Math.max(Number(body.count) || 5, 2), 15);
  const difficulty = String(body.difficulty || "medium").toLowerCase();
  const prompt = [
    "Create a multiple-choice quiz for active recall.",
    "Topic/notes: " + JSON.stringify(topic),
    "Count: " + count + ", Difficulty: " + difficulty,
    "Reply in the exact same language as the topic (English, Hindi, or Hinglish).",
    "Return ONLY valid JSON (no markdown fences):",
    '{"title":"Quiz title","questions":[{"id":"q1","question":"Clear question","options":["A","B","C","D"],"answerIndex":0,"explanation":"Short clear explanation"}]}'
  ].join("\\n");
  try {
    const aiOut = await quantumAIOrchestrator(prompt, [{ role: "user", content: prompt }], { webSearch: false, priority: "quality", taskType: "general", env2 });
    const parsed = parseJsonObjectFromText(aiOut && aiOut.response);
    const rawQ = parsed && Array.isArray(parsed.questions) ? parsed.questions : [];
    if (!rawQ.length) return apiError("QUIZ_FAILED", "Could not generate quiz", 502);
    const questions = rawQ.slice(0, count).map((q, i) => {
      const options = (Array.isArray(q.options) ? q.options : []).slice(0, 4).map(String);
      const ans = Math.min(Math.max(Number(q.answerIndex) || 0, 0), Math.max(0, options.length - 1));
      return { id: String(q.id || ("q" + (i + 1))), question: String(q.question || ""), options, answerIndex: ans, explanation: String(q.explanation || "") };
    }).filter((q) => q.question && q.options.length >= 2);
    const quiz = {
      title: String((parsed && parsed.title) || (topic.slice(0, 60) + " Quiz")),
      topic,
      difficulty,
      questions,
      total: questions.length
    };
    let canvas = null;
    if (body.asCanvas === true && typeof generateCanvasArtifact === "function") {
      try {
        const html = buildQuizCanvasHtml(quiz);
        const cv = await generateCanvasArtifact(env2, html, "html");
        if (cv && cv.canvasId) canvas = { canvasId: cv.canvasId, url: "https://nexus-a1.apikeyakhilka.workers.dev/canvas/" + cv.canvasId };
      } catch (_) {}
    }
    return jsonResponse({
      success: true,
      action: "quiz",
      ...quiz,
      ...(canvas ? { canvas } : {}),
      presentation: { version: 1, kind: "quiz", features: { hasQuiz: true, hasCanvas: !!canvas } },
      model: (aiOut && aiOut.model) || "auto",
      schemaVersion: 2
    });
  } catch (e) {
    return apiError("QUIZ_FAILED", e && e.message ? e.message : "failed", 502);
  }
}

async function handleProjectCreate(env2, auth, body) {
  if (!devUserOk(auth)) return apiError("USER_REQUIRED", "Valid X-User-ID required", 401);
  const name = String(body.name || "").trim().slice(0, 80);
  if (!name) return apiError("NAME_REQUIRED", "Project name is required", 400);
  const id = devSlug(name) + "-" + Math.random().toString(36).slice(2, 7);
  const project = {
    id,
    name,
    description: String(body.description || "").slice(0, 400),
    instructions: String(body.instructions || "").slice(0, 4000),
    defaultStyle: normalizeResponseStyle(body.defaultStyle || body.style || "normal"),
    docs: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  await env2.KV.put("project:" + auth.userId + ":" + id, JSON.stringify(project));
  const idx = (await env2.KV.get("projects:user:" + auth.userId, { type: "json" })) || [];
  const next = [{ id, name, description: project.description, defaultStyle: project.defaultStyle, docCount: 0, updatedAt: project.updatedAt }].concat((Array.isArray(idx) ? idx : []).filter((p) => p && p.id !== id)).slice(0, 50);
  await env2.KV.put("projects:user:" + auth.userId, JSON.stringify(next));
  return jsonResponse({ success: true, project, schemaVersion: 2 });
}

async function handleProjectList(env2, auth) {
  if (!devUserOk(auth)) return apiError("USER_REQUIRED", "Valid X-User-ID required", 401);
  const projects = (await env2.KV.get("projects:user:" + auth.userId, { type: "json" })) || [];
  return jsonResponse({ success: true, projects: Array.isArray(projects) ? projects : [], total: Array.isArray(projects) ? projects.length : 0, schemaVersion: 2 });
}

async function handleProjectGet(env2, auth, body) {
  if (!devUserOk(auth)) return apiError("USER_REQUIRED", "Valid X-User-ID required", 401);
  const id = String(body.id || body.projectId || "");
  if (!id) return apiError("PROJECT_ID_REQUIRED", "projectId is required", 400);
  const project = await env2.KV.get("project:" + auth.userId + ":" + id, { type: "json" });
  if (!project) return apiError("PROJECT_NOT_FOUND", "No project with that id", 404);
  return jsonResponse({ success: true, project, schemaVersion: 2 });
}

async function handleProjectAddDoc(env2, auth, body) {
  if (!devUserOk(auth)) return apiError("USER_REQUIRED", "Valid X-User-ID required", 401);
  const id = String(body.id || body.projectId || "");
  const content = String(body.content || "").trim().slice(0, 20000);
  if (!id || !content) return apiError("PROJECT_DOC_REQUIRED", "projectId and content are required", 400);
  const key = "project:" + auth.userId + ":" + id;
  const project = await env2.KV.get(key, { type: "json" });
  if (!project) return apiError("PROJECT_NOT_FOUND", "No project with that id", 404);
  const doc = { id: crypto.randomUUID(), title: String(body.title || "Reference Note").slice(0, 120), content, addedAt: new Date().toISOString() };
  project.docs = (Array.isArray(project.docs) ? project.docs : []).concat([doc]).slice(-20);
  project.updatedAt = new Date().toISOString();
  await env2.KV.put(key, JSON.stringify(project));
  const idx = (await env2.KV.get("projects:user:" + auth.userId, { type: "json" })) || [];
  const next = (Array.isArray(idx) ? idx : []).map((p) => (p && p.id === id) ? { ...p, docCount: project.docs.length, updatedAt: project.updatedAt } : p);
  await env2.KV.put("projects:user:" + auth.userId, JSON.stringify(next));
  return jsonResponse({ success: true, projectId: id, doc: { id: doc.id, title: doc.title, bytes: content.length }, docCount: project.docs.length, schemaVersion: 2 });
}

async function handleProjectDelete(env2, auth, body) {
  if (!devUserOk(auth)) return apiError("USER_REQUIRED", "Valid X-User-ID required", 401);
  const id = String(body.id || body.projectId || "");
  if (!id) return apiError("PROJECT_ID_REQUIRED", "projectId is required", 400);
  await env2.KV.delete("project:" + auth.userId + ":" + id);
  const idx = (await env2.KV.get("projects:user:" + auth.userId, { type: "json" })) || [];
  const next = (Array.isArray(idx) ? idx : []).filter((p) => p && p.id !== id);
  await env2.KV.put("projects:user:" + auth.userId, JSON.stringify(next));
  return jsonResponse({ success: true, deleted: id, schemaVersion: 2 });
}

export {
  worker_default as default, `,
  "7. Add flagship ChatGPT/Claude parity helpers (clarify, flashcards, quiz, styles, projects, canvas apps)"
);

fs.writeFileSync(path, src, "utf8");
console.log("All flagship features applied cleanly to", path);
