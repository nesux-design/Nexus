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

// 1. Honor Auto Cost/Quality Router priority/taskType inside quantumResponse
replaceExact(
`    let resolvedTask = "general";
    if (reasoning.plan?.approach === "code") resolvedTask = "code";
    else if (reasoning.plan?.approach === "creative") resolvedTask = "creative";
    const resolvedPriority = isPremium || reasoning.plan?.complexity === "complex" ? "quality" : (reasoning.plan?.complexity === "simple" ? "balanced" : "quality");
    aiResult = await quantumAIOrchestrator(finalPrompt, messages, {
      webSearch: forceSearch,
      priority: resolvedPriority,
      taskType: resolvedTask,
      env2,
      userId,
      modelPreference: config.modelPreference
    });`,
`    let resolvedTask = config.taskType || "general";
    if (reasoning.plan?.approach === "code") resolvedTask = "code";
    else if (reasoning.plan?.approach === "creative") resolvedTask = "creative";
    const resolvedPriority = config.priority || (isPremium || reasoning.plan?.complexity === "complex" ? "quality" : (reasoning.plan?.complexity === "simple" ? "balanced" : "quality"));
    aiResult = await quantumAIOrchestrator(finalPrompt, messages, {
      webSearch: forceSearch,
      priority: resolvedPriority,
      taskType: resolvedTask,
      env2,
      userId,
      modelPreference: config.modelPreference
    });`,
  "1. Allow Auto Cost/Quality Router priority/taskType in quantumResponse"
);

// 2. #8 SSE Auto-Route + Live Tool Events inside ultimateChatHandler
replaceExact(
`  const processPromise = async function() {
    let fullResponse = "";
    try {
      const decision = await quantumSemanticDecision(message, context, null);
      ultra.thinking("Reviewing your request and preparing a response.");`,
`  const processPromise = async function() {
    let fullResponse = "";
    try {
      // #8 SSE Auto-Route: emit structured clarify/flashcards/quiz card events on streaming chat
      if (options.autoRoute !== false && message) {
        const _sRoute = detectChatAutoRoute(message, options);
        if (_sRoute) {
          ultra.thinking("Preparing interactive " + _sRoute.kind + " cards...");
          let _cardRes = null;
          const _sAuth = { userId: userId || "anonymous", isPremium: false, plan: "free" };
          if (_sRoute.kind === "flashcards") {
            _cardRes = await handleFlashcardsAction(env2, _sAuth, { topic: _sRoute.topic, count: _sRoute.count, asCanvas: options.asCanvas !== false });
          } else if (_sRoute.kind === "quiz") {
            _cardRes = await handleQuizAction(env2, _sAuth, { topic: _sRoute.topic, count: _sRoute.count, asCanvas: options.asCanvas !== false });
          } else if (_sRoute.kind === "clarify") {
            _cardRes = await handleClarifyAction(env2, _sAuth, { message: _sRoute.topic });
          }
          if (_cardRes && _cardRes.ok) {
            const _payload = await _cardRes.json();
            if (_payload && _payload.success) {
              const _md = String(_payload.response || "");
              ultra.send({ type: "card", kind: _sRoute.kind, payload: _payload });
              if (_md) ultra.chunk(_md);
              ultra.done(_md, {
                intent: _sRoute.kind,
                autoRouted: true,
                cardKind: _sRoute.kind,
                presentation: _payload.presentation || null,
                ...( _payload.clarify ? { clarify: _payload.clarify } : {} ),
                ...( _payload.cards ? { cards: _payload.cards, total: _payload.total } : {} ),
                ...( _payload.questions ? { questions: _payload.questions, total: _payload.total } : {} ),
                ...( _payload.canvas ? { canvas: _payload.canvas } : {})
              });
              return _md;
            }
          }
        }
      }
      const _sseRouteInfo = pickAutoModelRoute(message, options.effort || "medium", "general", options.deepResearch === true);
      ultra.send({ type: "auto_route", tier: _sseRouteInfo.tier, priority: _sseRouteInfo.priority, taskType: _sseRouteInfo.taskType });
      const decision = await quantumSemanticDecision(message, context, null);
      ultra.thinking("Reviewing your request and preparing a response.");`,
  "2. Add SSE Auto-Route structured card events + auto_route badge in ultimateChatHandler"
);

// 3. Register all new actions in handleAction switch & supported list
replaceExact(
`    case "project_add_doc":
      return await handleProjectAddDoc(env2, auth, body);`,
`    case "project_add_doc":
      return await handleProjectAddDoc(env2, auth, body);
    // #2 True Document/PDF RAG
    case "rag_index":
      return await handleRagIndex(env2, auth, body);
    case "rag_search":
      return await handleRagSearch(env2, auth, body);
    case "rag_list":
      return await handleRagList(env2, auth);
    case "rag_delete":
      return await handleRagDelete(env2, auth, body);
    // #3 Spaced-Repetition SM-2 Flashcard Decks
    case "deck_save":
      return await handleDeckSave(env2, auth, body);
    case "deck_list":
      return await handleDeckList(env2, auth);
    case "deck_get":
      return await handleDeckGet(env2, auth, body);
    case "deck_due":
      return await handleDeckDue(env2, auth, body);
    case "deck_review":
      return await handleDeckReview(env2, auth, body);
    case "deck_delete":
      return await handleDeckDelete(env2, auth, body);
    // #4 Autonomous Scheduled Briefings (Cron)
    case "briefing_create":
      return await handleBriefingCreate(env2, auth, body);
    case "briefing_list":
      return await handleBriefingList(env2, auth);
    case "briefing_get":
      return await handleBriefingGet(env2, auth, body);
    case "briefing_run":
      return await handleBriefingRunAction(env2, auth, body);
    case "briefing_delete":
      return await handleBriefingDelete(env2, auth, body);
    case "briefing_inbox":
      return await handleBriefingInbox(env2, auth);
    // #6 Inline Code Diff / Patch Mode
    case "code_edit":
      return await handleCodeEditAction(env2, auth, body);
    // #7 Voice Note -> Summary + Action Items + Flashcards
    case "voice_notes":
      return await handleVoiceNotesAction(env2, auth, body);`,
  "3a. Register Power Pack actions in handleAction switch"
);

replaceExact(
`          "project_add_doc"
        ]`,
`          "project_add_doc",
          "rag_index",
          "rag_search",
          "rag_list",
          "rag_delete",
          "deck_save",
          "deck_list",
          "deck_get",
          "deck_due",
          "deck_review",
          "deck_delete",
          "briefing_create",
          "briefing_list",
          "briefing_get",
          "briefing_run",
          "briefing_delete",
          "briefing_inbox",
          "code_edit",
          "voice_notes"
        ]`,
  "3b. Add Power Pack actions to supported actions list"
);

// 4. Pass autoRoute/autoClarify/asCanvas/effort options into streaming ultimateChatHandler
replaceExact(
`    const { stream, processPromise } = await ultimateChatHandler(env2, message, context, auth.userId, sessionId, ip, streamMode, { memoryAlreadyInjected: true, deepResearch: body.deepResearch === true || body.mode === "deep_research", style: effectiveStyle, effort: responseEffort, temporary: isTemporaryChat });`,
`    const { stream, processPromise } = await ultimateChatHandler(env2, message, context, auth.userId, sessionId, ip, streamMode, { memoryAlreadyInjected: true, deepResearch: body.deepResearch === true || body.mode === "deep_research", style: effectiveStyle, effort: responseEffort, temporary: isTemporaryChat, autoRoute: body.autoRoute !== false, autoClarify: body.autoClarify !== false, asCanvas: body.asCanvas !== false, hasProject: !!body.projectId, hasClarifyAnswers: !!body.clarifyAnswers });`,
  "4. Pass autoRoute/autoClarify/asCanvas into streaming ultimateChatHandler"
);

// 5. Fix temporary chat memory-inject leak + inject RAG snippets when requested on chat
replaceExact(
`  // PHASE4_MEMORY_SHIP + MEMORY_INJECT_V1 — durable facts across conversations (plan-capped)
  try {
    if (auth.userId && auth.userId !== "anonymous") {`,
`  // RAG auto-inject when body.rag === true or body.useRag === true
  let _ragSources = [];
  if ((body.rag === true || body.useRag === true) && message && auth.userId && auth.userId !== "anonymous" && !isTemporaryChat) {
    try {
      const _ragHits = await queryRagForUser(env2, auth.userId, message, Math.min(Number(body.ragTopK) || 4, 8), Array.isArray(body.ragDocIds) ? body.ragDocIds : null);
      if (_ragHits.length) {
        _ragSources = _ragHits;
        const _ragBlock = _ragHits.map((h) => h.citation + " (" + h.title + "):\\n" + h.text).join("\\n\\n");
        sessionContext = (sessionContext ? sessionContext + "\\n\\n" : "") + "**RAG DOCUMENT SOURCES (cite inline as [doc:title#chunk]):**\\n" + _ragBlock;
      }
    } catch (ragErr) {
      console.error("RAG inject error:", ragErr && ragErr.message);
    }
  }
  // PHASE4_MEMORY_SHIP + MEMORY_INJECT_V1 — durable facts across conversations (plan-capped, skipped in temporary/incognito)
  let _hasInjectedMemories = false;
  try {
    if (!isTemporaryChat && auth.userId && auth.userId !== "anonymous") {`,
  "5a. Add RAG auto-inject and guard memory injection for temporary chat"
);

replaceExact(
`        sessionContext = sessionContext + "\\n\\n**User memory (explicit facts — use when relevant; do not invent extra profile):**\\n" + lines.join("\\n");`,
`        _hasInjectedMemories = true;
        sessionContext = sessionContext + "\\n\\n**User memory (explicit facts — use when relevant; do not invent extra profile):**\\n" + lines.join("\\n");`,
  "5b. Track whether explicit user memories were injected"
);

// 6. Wire #5 Smart Response Cache + Auto Cost/Quality Router around quantumResponse in handleChatAction
replaceExact(
`  const allowedModelPreferences = ["auto", "gemini", "groq", "mimo", "cerebras", "sambanova"];
  const modelPreference = allowedModelPreferences.includes(body.model) ? body.model : "auto";
  const response = await quantumResponse(env2, message, sessionContext, {}, { isPremium: auth.isPremium, userId: auth.userId, targetLanguage, responseFormat: body.response_format, jsonSchema: body.jsonSchema, showThinking: body.showThinking === true || responseEffort === "high", modelPreference: modelPreference === "auto" ? undefined : modelPreference, deepResearch: body.deepResearch === true || body.mode === "deep_research", includeRelatedQuestions: body.includeRelatedQuestions === true || body.deepResearch === true || body.mode === "deep_research", memoryAlreadyInjected: true, style: effectiveStyle, effort: responseEffort });`,
`  const allowedModelPreferences = ["auto", "gemini", "groq", "mimo", "cerebras", "sambanova"];
  const modelPreference = allowedModelPreferences.includes(body.model) ? body.model : "auto";
  const _autoRoute = pickAutoModelRoute(message, responseEffort, "general", body.deepResearch === true || body.mode === "deep_research");
  const _isLiveQuery = /\\b(news|latest|today|aaj|breaking|headline|weather|temperature|mausam|score|match|price|stock|current time|kitna baja|right now|2026)\\b/i.test(String(message || ""));
  const _cacheEligible = !isTemporaryChat && !body.projectId && !_ragSources.length && !image && !body.conversationId && !conversationMessages.length && !_hasInjectedMemories && !sessionContext.trim() && !_isLiveQuery && !body.noCache && !body.deepResearch && body.mode !== "deep_research" && !body.response_format && !body.clarifyAnswers && modelPreference === "auto" && String(message || "").length >= 3 && String(message || "").length <= 500;
  let _cacheKey = null;
  let response = null;
  let _fromCache = false;
  if (_cacheEligible) {
    try {
      _cacheKey = await buildResponseCacheKey(message, effectiveStyle, responseEffort, targetLanguage);
      const _hit = await env2.KV.get(_cacheKey, { type: "json" });
      if (_hit && _hit.response) {
        response = { ..._hit, latency: Date.now() - startTime };
        _fromCache = true;
      }
    } catch (_) {}
  }
  if (!response) {
    response = await quantumResponse(env2, message, sessionContext, {}, {
      isPremium: auth.isPremium,
      userId: auth.userId,
      targetLanguage,
      responseFormat: body.response_format,
      jsonSchema: body.jsonSchema,
      showThinking: body.showThinking === true || responseEffort === "high",
      modelPreference: modelPreference === "auto" ? undefined : modelPreference,
      priority: modelPreference === "auto" ? _autoRoute.priority : undefined,
      taskType: modelPreference === "auto" ? _autoRoute.taskType : undefined,
      deepResearch: body.deepResearch === true || body.mode === "deep_research",
      includeRelatedQuestions: body.includeRelatedQuestions === true || body.deepResearch === true || body.mode === "deep_research",
      memoryAlreadyInjected: true,
      style: effectiveStyle,
      effort: responseEffort
    });
    if (_cacheEligible && _cacheKey && response && response.response && !response.searchPerformed && response.response.length >= 2 && response.response.length <= 16000) {
      try {
        await env2.KV.put(_cacheKey, JSON.stringify({
          response: response.response,
          presentation: response.presentation || null,
          model: response.model,
          intent: response.intent,
          confidence: response.confidence,
          artifact: response.artifact || null,
          relatedQuestions: response.relatedQuestions || [],
          language: response.language || targetLanguage,
          sources: [],
          searchPerformed: false
        }), { expirationTtl: 21600 });
      } catch (_) {}
    }
  }`,
  "6a. Wire Smart Response Cache + Auto Cost/Quality Router around quantumResponse"
);

replaceExact(
`    temporary: isTemporaryChat,
    ...(body.projectId ? { projectId: String(body.projectId) } : {}),
    ...(response.researchPlan ? { researchPlan: response.researchPlan } : {}),`,
`    temporary: isTemporaryChat,
    cached: _fromCache,
    autoRoute: _autoRoute,
    ...(_ragSources.length ? { ragSources: _ragSources } : {}),
    ...(body.projectId ? { projectId: String(body.projectId) } : {}),
    ...(response.researchPlan ? { researchPlan: response.researchPlan } : {}),`,
  "6b. Include cached, autoRoute, ragSources in chat response"
);

// 7. Wire runDueBriefings(env2) into scheduled() cron handler
replaceExact(
`    // PHASE8_AGENTS
    if (typeof checkAgentJobs === "function") {
      await checkAgentJobs(env2);
    }
    await sendDailyStats2026(env2);`,
`    // PHASE8_AGENTS
    if (typeof checkAgentJobs === "function") {
      await checkAgentJobs(env2);
    }
    if (typeof runDueBriefings === "function") {
      await runDueBriefings(env2);
    }
    await sendDailyStats2026(env2);`,
  "7. Wire runDueBriefings into Cloudflare scheduled cron handler"
);

// 8. Optional saveDeck: true support inside handleFlashcardsAction
replaceExact(
`    const _fcMd = "## " + deck.title + (canvas ? "\\n[Open interactive flip-cards](" + canvas.url + ")" : "") + "\\n\\n" + cards.map((c, i) => "**" + (i + 1) + ". " + c.front + "**\\n- " + c.back + (c.hint ? " *(Hint: " + c.hint + ")*" : "")).join("\\n\\n");
    return jsonResponse({
      success: true,
      action: "flashcards",
      response: _fcMd,
      ...deck,
      ...(canvas ? { canvas } : {}),`,
`    let savedDeckId = null;
    if (body.saveDeck === true && devUserOk(auth)) {
      try {
        const saved = await saveSm2DeckRecord(env2, auth.userId, deck);
        if (saved && saved.id) savedDeckId = saved.id;
      } catch (_) {}
    }
    const _fcMd = "## " + deck.title + (canvas ? "\\n[Open interactive flip-cards](" + canvas.url + ")" : "") + "\\n\\n" + cards.map((c, i) => "**" + (i + 1) + ". " + c.front + "**\\n- " + c.back + (c.hint ? " *(Hint: " + c.hint + ")*" : "")).join("\\n\\n");
    return jsonResponse({
      success: true,
      action: "flashcards",
      response: _fcMd,
      ...deck,
      ...(savedDeckId ? { deckId: savedDeckId, savedToSpacedRepetition: true } : {}),
      ...(canvas ? { canvas } : {}),`,
  "8. Support saveDeck:true in handleFlashcardsAction"
);

// 9. Append modular Power Pack helpers before `export {`
replaceExact(
`export {
  worker_default as default, `,
`// ── NEXUS Power Pack 2026-12 (RAG, SM-2, Briefings, Cache+Router, Code Diff, Voice Notes, SSE Auto-Route) ──

function detectChatAutoRoute(message, opts) {
  const o = opts || {};
  const m = String(message || "").trim();
  if (!m) return null;
  const meta = /\\b(what (is|are)|kya hota hai|kya hai|define|explain what|meaning of)\\b/i.test(m);
  if (!meta && /\\b(flash\\s*cards?|flashcard\\s*deck|study\\s*cards?|flip\\s*cards?)\\b/i.test(m)) {
    const c = (m.match(/\\b(\\d{1,2})\\s*(?:flash\\s*cards?|cards?)\\b/i) || [])[1];
    return { kind: "flashcards", topic: m, count: o.count || c || 6 };
  }
  if (!meta && /\\b(quiz\\s*(banao|lo|do|create|make|generate|me|test|on|about|for)|make (?:me )?a quiz|create (?:me )?a quiz|generate (?:me )?a quiz|take a quiz|mcq\\s*(banao|do|test|quiz|questions?))\\b/i.test(m)) {
    const c = (m.match(/\\b(\\d{1,2})\\s*(?:questions?|mcqs?|sawaal)\\b/i) || [])[1];
    return { kind: "quiz", topic: m, count: o.count || c || 5 };
  }
  if (o.autoClarify !== false && !o.hasProject && !o.hasClarifyAnswers && !o.deepResearch && o.style !== "study" && m.length <= 75) {
    const wants = /\\b(mujhe|muze|i want to|i need to|help me|plan|create|build|make|banao|banana hai|banani hai|chahiye)\\b/i.test(m)
      && /\\b(website|app|portfolio|diet\\s*(?:chart|plan)|workout\\s*(?:plan|routine)|study\\s*plan|business\\s*plan|roadmap|trip\\s*plan|itinerary|resume|logo|budget)\\b/i.test(m);
    const hasSpecs = /\\b(for|using|with|budget|days?|weeks?|months?|vegetarian|vegan|nextjs|next\\.js|react|flutter|kotlin|python|node|beginner|intermediate|advanced|\\d+\\s*(?:kg|k|lakh|rs|inr|usd))\\b|[₹$]/i.test(m);
    if (wants && !hasSpecs) return { kind: "clarify", topic: m };
  }
  return null;
}

function pickAutoModelRoute(message, effort, taskHint, deepResearch) {
  const m = String(message || "").trim();
  const eff = String(effort || "medium").toLowerCase();
  const isCode = /\\b(code|debug|bug|error|stack\\s*trace|function|class|refactor|sql|regex|api|typescript|javascript|python|kotlin|rust|golang|docker|kubernetes|git)\\b|\`\`\`/i.test(m);
  const isMathOrDeep = deepResearch || eff === "high" || /\\b(prove|derive|calculate|algorithm|complexity|architecture|system design|analyze|compare|in-depth|step by step)\\b/i.test(m);
  const isCreative = /\\b(story|poem|shayari|lyrics|script|dialogue|novel|caption|tagline)\\b/i.test(m);
  if (isCode) return { tier: "quality", priority: "quality", taskType: "code" };
  if (isMathOrDeep) return { tier: "quality", priority: "quality", taskType: taskHint || "general" };
  if (isCreative) return { tier: "creative", priority: "balanced", taskType: "creative" };
  if (m.length <= 90 && eff !== "high") return { tier: "fast", priority: "speed", taskType: "general" };
  return { tier: "balanced", priority: "balanced", taskType: taskHint || "general" };
}

async function buildResponseCacheKey(message, style, effort, targetLanguage) {
  const norm = ["v1", String(style || "normal"), String(effort || "medium"), String(targetLanguage || "en"), String(message || "").trim().toLowerCase().replace(/\\s+/g, " ")].join("|");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(norm));
  const hex = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
  return "resp_cache:" + hex;
}

// ── #2 Document / PDF RAG (Vectorize + KV lexical backup) ──
function chunkDocumentText(text, chunkSize = 900, overlap = 120, maxChunks = 20) {
  const clean = String(text || "").replace(/\\r\\n/g, "\\n").trim();
  if (!clean) return [];
  const chunks = [];
  let start = 0;
  while (start < clean.length && chunks.length < maxChunks) {
    let end = Math.min(start + chunkSize, clean.length);
    if (end < clean.length) {
      const bp = clean.lastIndexOf("\\n", end);
      const sp = clean.lastIndexOf(" ", end);
      if (bp > start + chunkSize * 0.5) end = bp;
      else if (sp > start + chunkSize * 0.6) end = sp;
    }
    const piece = clean.slice(start, end).trim();
    if (piece) chunks.push(piece);
    if (end >= clean.length) break;
    start = Math.max(start + 1, end - overlap);
  }
  return chunks;
}

function lexicalRagScore(query, text) {
  const qTokens = String(query || "").toLowerCase().split(/[^a-z0-9\\u0900-\\u097f]+/).filter((w) => w.length >= 2);
  if (!qTokens.length) return 0;
  const hay = String(text || "").toLowerCase();
  let hits = 0;
  for (const tok of new Set(qTokens)) {
    if (hay.includes(tok)) hits++;
  }
  return hits / Math.sqrt(new Set(qTokens).size);
}

async function handleRagIndex(env2, auth, body) {
  if (!devUserOk(auth)) return apiError("USER_REQUIRED", "Valid X-User-ID required", 401);
  let title = String(body.title || "Untitled Document").trim().slice(0, 120);
  let content = String(body.content || body.text || "").trim();
  if (!content && body.fileId) {
    const f = await env2.KV.get("file:" + auth.userId + ":" + String(body.fileId), { type: "json" });
    if (f) {
      if (!body.title && f.name) title = String(f.name).slice(0, 120);
      content = String(f.text || f.content || "").trim();
    }
  }
  if (!content) return apiError("CONTENT_REQUIRED", "content or text (or text fileId) is required", 400);
  if (content.length > 60000) content = content.slice(0, 60000);
  const docId = String(body.docId || (devSlug(title) + "-" + Math.random().toString(36).slice(2, 7)));
  const rawChunks = chunkDocumentText(content, 900, 120, 20);
  if (!rawChunks.length) return apiError("CONTENT_EMPTY", "No indexable chunks", 400);

  const vectorIds = [];
  const storedChunks = [];
  let embeddedCount = 0;
  for (let i = 0; i < rawChunks.length; i++) {
    const chunkText = rawChunks[i];
    const vid = "rag:" + auth.userId + ":" + docId + ":" + i;
    storedChunks.push({ index: i, vectorId: vid, text: chunkText });
    if (env2.VECTOR && embeddedCount < 12) {
      try {
        const emb = await generateEmbedding(env2, chunkText);
        if (emb) {
          const vals = Array.isArray(emb) ? emb : Object.values(emb);
          await env2.VECTOR.upsert([{
            id: vid,
            values: vals,
            metadata: {
              userId: auth.userId,
              kind: "rag_doc",
              docId,
              title,
              chunkIndex: i,
              text: chunkText.slice(0, 800),
              timestamp: Date.now()
            }
          }]);
          vectorIds.push(vid);
          embeddedCount++;
        }
      } catch (e) {
        console.error("RAG embed chunk error:", e && e.message);
      }
    }
  }

  const docRecord = { id: docId, title, bytes: content.length, chunkCount: storedChunks.length, embeddedCount, vectorIds, chunks: storedChunks, updatedAt: new Date().toISOString() };
  await env2.KV.put("rag_doc:" + auth.userId + ":" + docId, JSON.stringify(docRecord));
  const idxKey = "rag:user:" + auth.userId;
  const idx = (await env2.KV.get(idxKey, { type: "json" })) || [];
  const next = [{ id: docId, title, bytes: content.length, chunkCount: storedChunks.length, embeddedCount, updatedAt: docRecord.updatedAt }].concat((Array.isArray(idx) ? idx : []).filter((d) => d && d.id !== docId)).slice(0, 50);
  await env2.KV.put(idxKey, JSON.stringify(next));
  return jsonResponse({ success: true, doc: { id: docId, title, chunkCount: storedChunks.length, embeddedCount, backend: embeddedCount > 0 ? "vectorize+kv" : "kv_lexical" }, schemaVersion: 2 });
}

async function queryRagForUser(env2, userId, query, topK = 4, docIds = null) {
  const allowSet = Array.isArray(docIds) && docIds.length ? new Set(docIds.map(String)) : null;
  const results = [];
  const seen = new Set();

  if (env2.VECTOR && query) {
    try {
      const emb = await generateEmbedding(env2, query);
      if (emb) {
        const vals = Array.isArray(emb) ? emb : Object.values(emb);
        const qRes = await env2.VECTOR.query(vals, { topK: 20, returnMetadata: "all" });
        for (const m of (qRes && qRes.matches) || []) {
          const md = m && m.metadata;
          if (!md || md.userId !== userId || md.kind !== "rag_doc") continue;
          if (allowSet && !allowSet.has(String(md.docId))) continue;
          const k = String(md.docId) + "#" + String(md.chunkIndex);
          if (seen.has(k)) continue;
          seen.add(k);
          results.push({
            docId: String(md.docId),
            title: String(md.title || "Doc"),
            chunkIndex: Number(md.chunkIndex || 0),
            score: Number((m.score || 0).toFixed(4)),
            source: "vectorize",
            citation: "[doc:" + String(md.title || md.docId) + "#" + Number(md.chunkIndex || 0) + "]",
            text: String(md.text || "")
          });
        }
      }
    } catch (e) {
      console.error("RAG vector query fallback:", e && e.message);
    }
  }

  // KV lexical fallback (covers immediate read-after-write & embedding quota outages)
  if (results.length < topK) {
    try {
      const idx = (await env2.KV.get("rag:user:" + userId, { type: "json" })) || [];
      const docs = (Array.isArray(idx) ? idx : []).filter((d) => d && (!allowSet || allowSet.has(String(d.id)))).slice(0, 10);
      const lexHits = [];
      for (const meta of docs) {
        const doc = await env2.KV.get("rag_doc:" + userId + ":" + meta.id, { type: "json" });
        if (!doc || !Array.isArray(doc.chunks)) continue;
        for (const ch of doc.chunks) {
          const k = String(doc.id) + "#" + String(ch.index);
          if (seen.has(k)) continue;
          const sc = lexicalRagScore(query, doc.title + " " + ch.text);
          if (sc > 0) {
            lexHits.push({
              docId: String(doc.id),
              title: String(doc.title || "Doc"),
              chunkIndex: Number(ch.index || 0),
              score: Number(sc.toFixed(4)),
              source: "lexical",
              citation: "[doc:" + String(doc.title || doc.id) + "#" + Number(ch.index || 0) + "]",
              text: String(ch.text || "").slice(0, 800)
            });
          }
        }
      }
      lexHits.sort((a, b) => b.score - a.score);
      for (const h of lexHits) {
        if (results.length >= topK) break;
        results.push(h);
      }
    } catch (_) {}
  }

  return results.sort((a, b) => b.score - a.score).slice(0, topK);
}

async function handleRagSearch(env2, auth, body) {
  if (!devUserOk(auth)) return apiError("USER_REQUIRED", "Valid X-User-ID required", 401);
  const query = String(body.query || body.message || "").trim();
  if (!query) return apiError("QUERY_REQUIRED", "query is required", 400);
  const topK = Math.min(Math.max(Number(body.topK) || 4, 1), 10);
  const results = await queryRagForUser(env2, auth.userId, query, topK, Array.isArray(body.docIds) ? body.docIds : null);
  return jsonResponse({ success: true, query, results, total: results.length, schemaVersion: 2 });
}

async function handleRagList(env2, auth) {
  if (!devUserOk(auth)) return apiError("USER_REQUIRED", "Valid X-User-ID required", 401);
  const docs = (await env2.KV.get("rag:user:" + auth.userId, { type: "json" })) || [];
  return jsonResponse({ success: true, docs: Array.isArray(docs) ? docs : [], total: Array.isArray(docs) ? docs.length : 0, schemaVersion: 2 });
}

async function handleRagDelete(env2, auth, body) {
  if (!devUserOk(auth)) return apiError("USER_REQUIRED", "Valid X-User-ID required", 401);
  const docId = String(body.docId || body.id || "").trim();
  if (!docId) return apiError("DOC_ID_REQUIRED", "docId is required", 400);
  const key = "rag_doc:" + auth.userId + ":" + docId;
  const doc = await env2.KV.get(key, { type: "json" });
  if (doc && env2.VECTOR && Array.isArray(doc.vectorIds) && doc.vectorIds.length) {
    try { await env2.VECTOR.deleteByIds(doc.vectorIds); } catch (_) {}
  }
  await env2.KV.delete(key);
  const idx = (await env2.KV.get("rag:user:" + auth.userId, { type: "json" })) || [];
  await env2.KV.put("rag:user:" + auth.userId, JSON.stringify((Array.isArray(idx) ? idx : []).filter((d) => d && d.id !== docId)));
  return jsonResponse({ success: true, deleted: docId, schemaVersion: 2 });
}

// ── #3 Spaced-Repetition (SM-2) Flashcard Mastery Tracker ──
function sm2NextState(card, quality) {
  const q = Math.min(Math.max(Math.round(Number(quality)), 0), 5);
  let reps = Number(card.repetitions || 0);
  let ef = Number(card.easeFactor || 2.5);
  let interval = Number(card.intervalDays || 0);
  let lapses = Number(card.lapses || 0);
  if (q < 3) {
    reps = 0;
    interval = 1;
    lapses += 1;
  } else {
    if (reps === 0) interval = 1;
    else if (reps === 1) interval = 6;
    else interval = Math.max(1, Math.round(interval * ef));
    reps += 1;
  }
  ef = Math.max(1.3, Number((ef + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02))).toFixed(2)));
  const dueAt = Date.now() + interval * 86400000;
  return { ...card, repetitions: reps, easeFactor: ef, intervalDays: interval, lapses, dueAt, mastered: reps >= 3 && interval >= 14, lastQuality: q, lastReviewedAt: new Date().toISOString() };
}

async function saveSm2DeckRecord(env2, userId, payload) {
  const now = Date.now();
  const title = String(payload.title || "Study Deck").trim().slice(0, 80);
  const id = String(payload.id || (devSlug(title) + "-" + Math.random().toString(36).slice(2, 7)));
  const cards = (Array.isArray(payload.cards) ? payload.cards : []).slice(0, 100).map((c, i) => ({
    id: String(c.id || ("c" + (i + 1))),
    front: String(c.front || ""),
    back: String(c.back || ""),
    hint: c.hint ? String(c.hint) : null,
    tag: c.tag ? String(c.tag) : null,
    repetitions: 0,
    easeFactor: 2.5,
    intervalDays: 0,
    lapses: 0,
    mastered: false,
    dueAt: now,
    lastReviewedAt: null
  })).filter((c) => c.front && c.back);
  const deck = { id, title, topic: String(payload.topic || title), difficulty: String(payload.difficulty || "medium"), cards, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
  await env2.KV.put("deck:" + userId + ":" + id, JSON.stringify(deck));
  const idxKey = "decks:user:" + userId;
  const idx = (await env2.KV.get(idxKey, { type: "json" })) || [];
  const next = [{ id, title, topic: deck.topic, totalCards: cards.length, masteredCount: 0, updatedAt: deck.updatedAt }].concat((Array.isArray(idx) ? idx : []).filter((d) => d && d.id !== id)).slice(0, 50);
  await env2.KV.put(idxKey, JSON.stringify(next));
  return deck;
}

async function handleDeckSave(env2, auth, body) {
  if (!devUserOk(auth)) return apiError("USER_REQUIRED", "Valid X-User-ID required", 401);
  if (!Array.isArray(body.cards) || !body.cards.length) return apiError("CARDS_REQUIRED", "cards array is required", 400);
  const deck = await saveSm2DeckRecord(env2, auth.userId, body);
  return jsonResponse({ success: true, deck, schemaVersion: 2 });
}

async function handleDeckList(env2, auth) {
  if (!devUserOk(auth)) return apiError("USER_REQUIRED", "Valid X-User-ID required", 401);
  const decks = (await env2.KV.get("decks:user:" + auth.userId, { type: "json" })) || [];
  return jsonResponse({ success: true, decks: Array.isArray(decks) ? decks : [], total: Array.isArray(decks) ? decks.length : 0, schemaVersion: 2 });
}

async function handleDeckGet(env2, auth, body) {
  if (!devUserOk(auth)) return apiError("USER_REQUIRED", "Valid X-User-ID required", 401);
  const id = String(body.deckId || body.id || "");
  const deck = await env2.KV.get("deck:" + auth.userId + ":" + id, { type: "json" });
  if (!deck) return apiError("DECK_NOT_FOUND", "No deck with that id", 404);
  return jsonResponse({ success: true, deck, schemaVersion: 2 });
}

async function handleDeckDue(env2, auth, body) {
  if (!devUserOk(auth)) return apiError("USER_REQUIRED", "Valid X-User-ID required", 401);
  const now = Date.now();
  const singleId = body.deckId || body.id || null;
  const idx = singleId ? [{ id: String(singleId) }] : ((await env2.KV.get("decks:user:" + auth.userId, { type: "json" })) || []);
  const due = [];
  let totalCards = 0;
  let masteredCount = 0;
  for (const meta of (Array.isArray(idx) ? idx : []).slice(0, 30)) {
    const deck = await env2.KV.get("deck:" + auth.userId + ":" + meta.id, { type: "json" });
    if (!deck || !Array.isArray(deck.cards)) continue;
    totalCards += deck.cards.length;
    for (const c of deck.cards) {
      if (c.mastered) masteredCount++;
      if (!c.dueAt || c.dueAt <= now) due.push({ deckId: deck.id, deckTitle: deck.title, ...c });
    }
  }
  due.sort((a, b) => (a.dueAt || 0) - (b.dueAt || 0));
  return jsonResponse({ success: true, due, dueCount: due.length, totalCards, masteredCount, schemaVersion: 2 });
}

async function handleDeckReview(env2, auth, body) {
  if (!devUserOk(auth)) return apiError("USER_REQUIRED", "Valid X-User-ID required", 401);
  const deckId = String(body.deckId || body.id || "");
  const cardId = String(body.cardId || "");
  if (!deckId || !cardId || body.quality == null) return apiError("REVIEW_PARAMS_REQUIRED", "deckId, cardId, and quality (0-5) are required", 400);
  const key = "deck:" + auth.userId + ":" + deckId;
  const deck = await env2.KV.get(key, { type: "json" });
  if (!deck || !Array.isArray(deck.cards)) return apiError("DECK_NOT_FOUND", "No deck with that id", 404);
  const ci = deck.cards.findIndex((c) => c && c.id === cardId);
  if (ci === -1) return apiError("CARD_NOT_FOUND", "No card with that id", 404);
  const updated = sm2NextState(deck.cards[ci], body.quality);
  deck.cards[ci] = updated;
  deck.updatedAt = new Date().toISOString();
  await env2.KV.put(key, JSON.stringify(deck));
  const masteredCount = deck.cards.filter((c) => c.mastered).length;
  const idx = (await env2.KV.get("decks:user:" + auth.userId, { type: "json" })) || [];
  await env2.KV.put("decks:user:" + auth.userId, JSON.stringify((Array.isArray(idx) ? idx : []).map((d) => d && d.id === deckId ? { ...d, masteredCount, updatedAt: deck.updatedAt } : d)));
  return jsonResponse({ success: true, deckId, card: updated, nextReviewInDays: updated.intervalDays, masteredCount, schemaVersion: 2 });
}

async function handleDeckDelete(env2, auth, body) {
  if (!devUserOk(auth)) return apiError("USER_REQUIRED", "Valid X-User-ID required", 401);
  const deckId = String(body.deckId || body.id || "");
  await env2.KV.delete("deck:" + auth.userId + ":" + deckId);
  const idx = (await env2.KV.get("decks:user:" + auth.userId, { type: "json" })) || [];
  await env2.KV.put("decks:user:" + auth.userId, JSON.stringify((Array.isArray(idx) ? idx : []).filter((d) => d && d.id !== deckId)));
  return jsonResponse({ success: true, deleted: deckId, schemaVersion: 2 });
}

// ── #4 Autonomous Scheduled Briefings (Cron, 0 KV.list()) ──
async function executeBriefing(env2, briefing) {
  let context = "";
  let sources = [];
  if (briefing.useWebSearch !== false) {
    try {
      const sr = await performWebSearch(briefing.prompt);
      if (sr && sr.content) {
        context = "**LIVE WEB SEARCH:**\\n" + sr.content.slice(0, 5000);
        sources = normalizeWebSources(sr.sources || []);
      }
    } catch (_) {}
  }
  const sys = getMasterPrompt() + "\\n\\nWrite a crisp autonomous briefing digest with ## heading, key bullets, and source links if available. Today: " + getCurrentDate().full;
  const usr = (context ? context + "\\n\\n" : "") + "**Briefing task:** " + briefing.prompt;
  const aiOut = await quantumAIOrchestrator(sys + "\\n\\n" + usr, [{ role: "system", content: sys }, { role: "user", content: usr }], { webSearch: false, priority: "quality", taskType: "general", env2 });
  const digestText = String((aiOut && aiOut.response) || "").replace(/\\u3010[^\\u3011]*\\u3011/g, "").trim();
  const entry = { id: crypto.randomUUID(), briefingId: briefing.id, title: briefing.title, digest: digestText, sources, generatedAt: new Date().toISOString() };
  briefing.lastRunAt = entry.generatedAt;
  briefing.lastDigest = digestText.slice(0, 4000);
  briefing.nextRunAt = Date.now() + (Math.max(Number(briefing.intervalMinutes) || 1440, 15) * 60000);
  await env2.KV.put("briefing:" + briefing.userId + ":" + briefing.id, JSON.stringify(briefing));
  const inboxKey = "briefings:inbox:" + briefing.userId;
  const inbox = (await env2.KV.get(inboxKey, { type: "json" })) || [];
  await env2.KV.put(inboxKey, JSON.stringify([entry].concat(Array.isArray(inbox) ? inbox : []).slice(0, 20)));
  await env2.KV.put("pending_notification:" + briefing.userId, "Briefing ready — " + briefing.title + ": " + digestText.slice(0, 220));
  return entry;
}

async function runDueBriefings(env2) {
  try {
    const queue = (await env2.KV.get("briefings:index", { type: "json" })) || [];
    if (!Array.isArray(queue) || !queue.length) return;
    const now = Date.now();
    let ran = 0;
    let changed = false;
    for (const item of queue) {
      if (ran >= 2) break;
      if (!item || item.enabled === false || !item.nextRunAt || item.nextRunAt > now) continue;
      const briefing = await env2.KV.get("briefing:" + item.userId + ":" + item.id, { type: "json" });
      if (!briefing || briefing.enabled === false) {
        item.enabled = false;
        changed = true;
        continue;
      }
      try {
        await executeBriefing(env2, briefing);
        item.nextRunAt = briefing.nextRunAt;
        changed = true;
        ran++;
      } catch (e) {
        item.nextRunAt = now + 15 * 60000;
        changed = true;
        console.error("briefing run failed:", e && e.message);
      }
    }
    if (changed) await env2.KV.put("briefings:index", JSON.stringify(queue.slice(-100)));
  } catch (e) {
    console.error("runDueBriefings:", e && e.message);
  }
}

async function handleBriefingCreate(env2, auth, body) {
  if (!devUserOk(auth)) return apiError("USER_REQUIRED", "Valid X-User-ID required", 401);
  const title = String(body.title || "").trim().slice(0, 80);
  const prompt = String(body.prompt || body.message || "").trim().slice(0, 1000);
  if (!title || !prompt) return apiError("BRIEFING_FIELDS_REQUIRED", "title and prompt are required", 400);
  const intervalMinutes = Math.min(Math.max(Number(body.intervalMinutes) || 1440, 15), 43200);
  const nextRunAt = body.nextRunAt ? Number(body.nextRunAt) : (Date.now() + intervalMinutes * 60000);
  const id = devSlug(title) + "-" + Math.random().toString(36).slice(2, 7);
  const briefing = { id, userId: auth.userId, title, prompt, intervalMinutes, useWebSearch: body.useWebSearch !== false, enabled: true, nextRunAt, lastRunAt: null, lastDigest: null, createdAt: new Date().toISOString() };
  await env2.KV.put("briefing:" + auth.userId + ":" + id, JSON.stringify(briefing));
  const uIdxKey = "briefings:user:" + auth.userId;
  const uIdx = (await env2.KV.get(uIdxKey, { type: "json" })) || [];
  await env2.KV.put(uIdxKey, JSON.stringify([{ id, title, intervalMinutes, useWebSearch: briefing.useWebSearch, enabled: true, nextRunAt }].concat((Array.isArray(uIdx) ? uIdx : []).filter((b) => b && b.id !== id)).slice(0, 30)));
  const gIdx = (await env2.KV.get("briefings:index", { type: "json" })) || [];
  await env2.KV.put("briefings:index", JSON.stringify((Array.isArray(gIdx) ? gIdx : []).filter((b) => !(b && b.userId === auth.userId && b.id === id)).concat([{ userId: auth.userId, id, nextRunAt, intervalMinutes, enabled: true }]).slice(-100)));
  return jsonResponse({ success: true, briefing, schemaVersion: 2 });
}

async function handleBriefingList(env2, auth) {
  if (!devUserOk(auth)) return apiError("USER_REQUIRED", "Valid X-User-ID required", 401);
  const briefings = (await env2.KV.get("briefings:user:" + auth.userId, { type: "json" })) || [];
  return jsonResponse({ success: true, briefings: Array.isArray(briefings) ? briefings : [], total: Array.isArray(briefings) ? briefings.length : 0, schemaVersion: 2 });
}

async function handleBriefingGet(env2, auth, body) {
  if (!devUserOk(auth)) return apiError("USER_REQUIRED", "Valid X-User-ID required", 401);
  const id = String(body.briefingId || body.id || "");
  const briefing = await env2.KV.get("briefing:" + auth.userId + ":" + id, { type: "json" });
  if (!briefing) return apiError("BRIEFING_NOT_FOUND", "No briefing with that id", 404);
  return jsonResponse({ success: true, briefing, schemaVersion: 2 });
}

async function handleBriefingRunAction(env2, auth, body) {
  if (!devUserOk(auth)) return apiError("USER_REQUIRED", "Valid X-User-ID required", 401);
  const id = String(body.briefingId || body.id || "");
  const briefing = await env2.KV.get("briefing:" + auth.userId + ":" + id, { type: "json" });
  if (!briefing) return apiError("BRIEFING_NOT_FOUND", "No briefing with that id", 404);
  const entry = await executeBriefing(env2, briefing);
  const gIdx = (await env2.KV.get("briefings:index", { type: "json" })) || [];
  await env2.KV.put("briefings:index", JSON.stringify((Array.isArray(gIdx) ? gIdx : []).map((b) => (b && b.userId === auth.userId && b.id === id) ? { ...b, nextRunAt: briefing.nextRunAt } : b)));
  return jsonResponse({ success: true, entry, nextRunAt: briefing.nextRunAt, schemaVersion: 2 });
}

async function handleBriefingDelete(env2, auth, body) {
  if (!devUserOk(auth)) return apiError("USER_REQUIRED", "Valid X-User-ID required", 401);
  const id = String(body.briefingId || body.id || "");
  await env2.KV.delete("briefing:" + auth.userId + ":" + id);
  const uIdx = (await env2.KV.get("briefings:user:" + auth.userId, { type: "json" })) || [];
  await env2.KV.put("briefings:user:" + auth.userId, JSON.stringify((Array.isArray(uIdx) ? uIdx : []).filter((b) => b && b.id !== id)));
  const gIdx = (await env2.KV.get("briefings:index", { type: "json" })) || [];
  await env2.KV.put("briefings:index", JSON.stringify((Array.isArray(gIdx) ? gIdx : []).filter((b) => !(b && b.userId === auth.userId && b.id === id))));
  return jsonResponse({ success: true, deleted: id, schemaVersion: 2 });
}

async function handleBriefingInbox(env2, auth) {
  if (!devUserOk(auth)) return apiError("USER_REQUIRED", "Valid X-User-ID required", 401);
  const items = (await env2.KV.get("briefings:inbox:" + auth.userId, { type: "json" })) || [];
  return jsonResponse({ success: true, items: Array.isArray(items) ? items : [], total: Array.isArray(items) ? items.length : 0, schemaVersion: 2 });
}

// ── #6 Inline Code Diff / Patch Mode ──
async function handleCodeEditAction(env2, auth, body) {
  const code = String(body.code || "");
  const instruction = String(body.instruction || body.message || "").trim();
  if (!code.trim() || !instruction) return apiError("CODE_EDIT_REQUIRED", "code and instruction are required", 400);
  const filename = String(body.filename || ("file." + (body.language === "python" ? "py" : body.language === "typescript" ? "ts" : "js"))).slice(0, 80);
  const prompt = [
    "You produce minimal, exact unified git diffs instead of rewriting whole files.",
    "Filename: " + filename,
    "Instruction: " + instruction,
    "Original code:",
    "\`\`\`",
    code.slice(0, 20000),
    "\`\`\`",
    "Return ONLY valid JSON (no markdown fences):",
    '{"summary":"1-2 line summary of edits","diff":"--- a/' + filename + '\\n+++ b/' + filename + '\\n@@ ... @@\\n..."}'
  ].join("\\n");
  try {
    const aiOut = await quantumAIOrchestrator(prompt, [{ role: "user", content: prompt }], { webSearch: false, priority: "quality", taskType: "code", env2 });
    const parsed = parseJsonObjectFromText(aiOut && aiOut.response);
    let diff = parsed && typeof parsed.diff === "string" ? parsed.diff.trim() : "";
    let summary = parsed && parsed.summary ? String(parsed.summary) : "Proposed code patch.";
    if (!diff) {
      const m = String((aiOut && aiOut.response) || "").match(/\`\`\`diff\\s*([\\s\\S]*?)\`\`\`/i);
      diff = m ? m[1].trim() : String((aiOut && aiOut.response) || "").trim();
    }
    let additions = 0;
    let deletions = 0;
    for (const line of diff.split("\\n")) {
      if (line.startsWith("+") && !line.startsWith("+++")) additions++;
      else if (line.startsWith("-") && !line.startsWith("---")) deletions++;
    }
    const responseMd = summary + "\\n\\n\`\`\`diff\\n" + diff + "\\n\`\`\`";
    return jsonResponse({ success: true, action: "code_edit", filename, summary, diff, stats: { additions, deletions }, response: responseMd, model: (aiOut && aiOut.model) || "auto", schemaVersion: 2 });
  } catch (e) {
    return apiError("CODE_EDIT_FAILED", e && e.message ? e.message : "failed", 502);
  }
}

// ── #7 Voice Note -> Summary + Action Items + Flashcards (1-shot) ──
async function handleVoiceNotesAction(env2, auth, body) {
  let transcript = String(body.transcript || body.text || "").trim();
  if (!transcript && (body.audio_base64 || body.audioBase64)) {
    const b64 = String(body.audio_base64 || body.audioBase64);
    if (b64.length > 8000000) return apiError("AUDIO_TOO_LARGE", "audio exceeds limit", 413);
    try {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const blob = new Blob([bytes], { type: body.mime || body.contentType || "audio/wav" });
      const stt = await divineVoiceToText(blob, body.language || body.lang || "en");
      if (!stt || !stt.success || !stt.text) return apiError("TRANSCRIBE_FAILED", (stt && stt.error) || "Transcription failed", 502);
      transcript = String(stt.text).trim();
    } catch (_) {
      return apiError("AUDIO_INVALID", "audio_base64 is invalid", 400);
    }
  }
  if (!transcript) return apiError("TRANSCRIPT_REQUIRED", "transcript or audio_base64 is required", 400);
  const prompt = [
    "Convert this voice note transcript into clean structured notes, action items, and study flashcards in a single JSON object.",
    "Reply in the exact same language as the transcript (English, Hindi, or Hinglish).",
    "Transcript: " + JSON.stringify(transcript.slice(0, 12000)),
    "Return ONLY valid JSON (no markdown fences):",
    '{"title":"Short note title","summary":"2-3 sentence summary","keyPoints":["point 1"],"actionItems":[{"task":"concrete action","owner":null,"priority":"high|medium|low"}],"flashcards":[{"id":"c1","front":"question","back":"answer","hint":null,"tag":"Voice Note"}]}'
  ].join("\\n");
  try {
    const aiOut = await quantumAIOrchestrator(prompt, [{ role: "user", content: prompt }], { webSearch: false, priority: "quality", taskType: "general", env2 });
    const parsed = parseJsonObjectFromText(aiOut && aiOut.response);
    if (!parsed) return apiError("VOICE_NOTES_FAILED", "Could not structure voice note", 502);
    const title = String(parsed.title || "Voice Note Summary");
    const summary = String(parsed.summary || "");
    const keyPoints = (Array.isArray(parsed.keyPoints) ? parsed.keyPoints : []).map(String).slice(0, 10);
    const actionItems = (Array.isArray(parsed.actionItems) ? parsed.actionItems : []).slice(0, 10).map((a) => ({ task: String((a && a.task) || a), owner: (a && a.owner) || null, priority: String((a && a.priority) || "medium") }));
    const flashcards = (Array.isArray(parsed.flashcards) ? parsed.flashcards : []).slice(0, 10).map((c, i) => ({ id: String(c.id || ("vn" + (i + 1))), front: String(c.front || ""), back: String(c.back || ""), hint: c.hint ? String(c.hint) : null, tag: String(c.tag || "Voice Note") })).filter((c) => c.front && c.back);
    let deckId = null;
    if (body.saveDeck === true && flashcards.length && devUserOk(auth)) {
      try {
        const d = await saveSm2DeckRecord(env2, auth.userId, { title, topic: title, cards: flashcards });
        if (d && d.id) deckId = d.id;
      } catch (_) {}
    }
    const md = "## " + title + "\\n" + summary + (keyPoints.length ? "\\n\\n### Key Points\\n" + keyPoints.map((k) => "- " + k).join("\\n") : "") + (actionItems.length ? "\\n\\n### Action Items\\n" + actionItems.map((a) => "- [ ] **" + a.task + "** *(" + a.priority + ")*").join("\\n") : "") + (flashcards.length ? "\\n\\n### Flashcards (" + flashcards.length + ")\\n" + flashcards.map((c) => "- **" + c.front + "** → " + c.back).join("\\n") : "");
    return jsonResponse({ success: true, action: "voice_notes", transcript, title, summary, keyPoints, actionItems, flashcards, ...(deckId ? { deckId } : {}), response: md, model: (aiOut && aiOut.model) || "auto", schemaVersion: 2 });
  } catch (e) {
    return apiError("VOICE_NOTES_FAILED", e && e.message ? e.message : "failed", 502);
  }
}

export {
  worker_default as default, `,
  "9. Append Power Pack helpers (RAG, SM-2, Briefings, Cache+Router, Code Diff, Voice Notes, SSE Auto-Route)"
);

fs.writeFileSync(path, src, "utf8");
console.log("All 7 Power Pack features applied cleanly to", path);
