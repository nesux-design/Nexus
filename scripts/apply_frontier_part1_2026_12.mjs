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

// 1. Add xhigh to styles_list & expand canvas_templates with slides, dashboard, sheet, three3d
replaceExact(
`    case "styles_list":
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
      });`,
`    case "styles_list":
      return jsonResponse({ success: true, styles: RESPONSE_STYLES_CATALOG, efforts: ["low", "medium", "high", "xhigh"], schemaVersion: 2 });
    case "canvas_templates":
      return jsonResponse({
        success: true,
        templates: [
          { id: "slides", name: "Presentation Slides", description: "Keyboard/tap slide deck with progress bar and speaker notes", action: "artifact_studio", param: "template: 'slides', prompt" },
          { id: "dashboard", name: "Data Dashboard", description: "KPI cards, inline SVG bar/line charts, and sortable table", action: "artifact_studio", param: "template: 'dashboard', prompt" },
          { id: "sheet", name: "Interactive Sheet", description: "Editable mini-spreadsheet with live SUM/AVG/MIN/MAX formulas", action: "artifact_studio", param: "template: 'sheet', prompt" },
          { id: "three3d", name: "3D Interactive Viewer", description: "Zero-CDN 3D perspective viewer with drag rotate, zoom, wireframe", action: "artifact_studio", param: "template: 'three3d', prompt" },
          { id: "flashcards", name: "Interactive Flashcards", description: "Flip-card deck with shuffle, hints, and progress counter", action: "flashcards", param: "asCanvas: true" },
          { id: "quiz", name: "Interactive Quiz", description: "Self-grading multiple choice quiz with explanations", action: "quiz", param: "asCanvas: true" },
          { id: "html", name: "Custom HTML/CSS/JS", description: "Sandboxed live web preview", action: "canvas", param: "html, css, js" }
        ],
        schemaVersion: 2
      });`,
  "1. Upgrade styles_list (xhigh) and canvas_templates (slides, dashboard, sheet, three3d)"
);

// 2. Register Frontier 2026-12 actions in handleAction switch & supported list
replaceExact(
`    case "voice_notes":
      return await handleVoiceNotesAction(env2, auth, body);`,
`    case "voice_notes":
      return await handleVoiceNotesAction(env2, auth, body);
    // Frontier 2026-12 (#1-#6)
    case "deeper_search":
      return await handleDeeperSearchAction(env2, auth, body);
    case "history_search":
      return await handleHistorySearchAction(env2, auth, body);
    case "big_brain":
      return await handleBigBrainAction(env2, auth, body);
    case "artifact_studio":
      return await handleArtifactStudioAction(env2, auth, body);
    case "workflow_create":
      return await handleWorkflowCreate(env2, auth, body);
    case "workflow_list":
      return await handleWorkflowList(env2, auth);
    case "workflow_run":
      return await handleWorkflowRun(env2, auth, body);
    case "workflow_delete":
      return await handleWorkflowDelete(env2, auth, body);
    case "approvals_list":
      return await handleApprovalsList(env2, auth);
    case "approval_decide":
      return await handleApprovalDecide(env2, auth, body);
    case "verify_citations":
      return await handleVerifyCitationsAction(env2, auth, body);`,
  "2a. Register Frontier actions in handleAction switch"
);

replaceExact(
`          "voice_notes"
        ]`,
`          "voice_notes",
          "deeper_search",
          "history_search",
          "big_brain",
          "artifact_studio",
          "workflow_create",
          "workflow_list",
          "workflow_run",
          "workflow_delete",
          "approvals_list",
          "approval_decide",
          "verify_citations"
        ]`,
  "2b. Add Frontier actions to supported list"
);

// 3. Upgrade effort validation & prompt for xhigh / Big Brain
replaceExact(
`  const responseEffort = ["low", "medium", "high"].includes(String(body.effort || "").toLowerCase()) ? String(body.effort).toLowerCase() : (body.deepResearch === true || body.mode === "deep_research" ? "high" : "medium");`,
`  const responseEffort = ["low", "medium", "high", "xhigh"].includes(String(body.effort || "").toLowerCase()) ? String(body.effort).toLowerCase() : (body.bigBrain === true || body.mode === "think" ? "xhigh" : (body.deepResearch === true || body.mode === "deep_research" ? "high" : "medium"));`,
  "3a. Support xhigh/bigBrain/think effort modes in handleChatAction"
);

replaceExact(
`  if (e === "high") return "**EFFORT: HIGH** — Think deeply before answering. Double-check edge cases, numbers, trade-offs, and structure thoroughly.";`,
`  if (e === "xhigh") return "**EFFORT: XHIGH (BIG BRAIN)** — Perform rigorous multi-angle verification of logic, numbers, constraints, and edge cases before finalizing.";
  if (e === "high") return "**EFFORT: HIGH** — Think deeply before answering. Double-check edge cases, numbers, trade-offs, and structure thoroughly.";`,
  "3b. Add xhigh prompt in getEffortPrompt"
);

// 4. Route deeper_search / bigBrain / think directly from action:"chat" when requested + auto cross-chat recall
replaceExact(
`  if (message && (body.clarify === true || body.mode === "clarify") && !body.clarifyAnswers) {
    return await handleClarifyAction(env2, auth, { ...body, message });
  }`,
`  if (message && (body.clarify === true || body.mode === "clarify") && !body.clarifyAnswers) {
    return await handleClarifyAction(env2, auth, { ...body, message });
  }
  if (message && !image && (body.deeperSearch === true || body.mode === "deeper_search")) {
    return await handleDeeperSearchAction(env2, auth, { ...body, query: message });
  }
  if (message && !image && (body.bigBrain === true || body.mode === "think" || responseEffort === "xhigh") && streamMode === "normal") {
    return await handleBigBrainAction(env2, auth, { ...body, message, style: responseStyle });
  }`,
  "4a. Route deeper_search and big_brain/xhigh directly inside action:chat"
);

replaceExact(
`  // RAG auto-inject when body.rag === true or body.useRag === true
  let _ragSources = [];`,
`  // #2 Automatic Cross-Chat Semantic Recall when user refers to past conversations
  let _recalledChats = [];
  if (!isTemporaryChat && message && auth.userId && auth.userId !== "anonymous" && (body.recallHistory === true || /\\b(last time|previously|earlier we|past chat|pichle chat|pichli baar|humne pehle|before we discussed|remember when we|we talked about|we fixed|previous conversation)\\b/i.test(String(message)))) {
    try {
      const _histHits = await searchChatHistoryForUser(env2, auth.userId, message, 4);
      if (_histHits.length) {
        _recalledChats = _histHits;
        const _histBlock = _histHits.map((h, i) => "[past:" + (i + 1) + "] (" + String(h.title || "Chat") + " · " + String(h.ts || "").slice(0, 10) + ")\\nUser: " + h.user + "\\nAssistant: " + h.assistant).join("\\n\\n");
        sessionContext = (sessionContext ? sessionContext + "\\n\\n" : "") + "**RECALLED PAST CHATS (cite naturally when relevant):**\\n" + _histBlock;
      }
    } catch (_) {}
  }
  // RAG auto-inject when body.rag === true or body.useRag === true
  let _ragSources = [];`,
  "4b. Auto-inject cross-chat history recall when user references past chats"
);

// 5. Index every non-temporary chat turn into per-user KV history ring buffer (0 KV.list())
replaceExact(
`  if (!isTemporaryChat) await saveToVectorDB(env2, auth.userId, message, { response: response.response?.substring(0, 500), type: "chat", intent: thinking.action });`,
`  if (!isTemporaryChat) {
    await saveToVectorDB(env2, auth.userId, message, { response: response.response?.substring(0, 500), type: "chat", kind: "chat_turn", conversationId: conversationId || null, title: conversationTitle || String(message || "").slice(0, 60), intent: thinking.action });
    if (auth.userId && auth.userId !== "anonymous") {
      try { await appendHistoryRecallIndex(env2, auth.userId, { conversationId: conversationId || null, title: conversationTitle || String(message || "").slice(0, 60), user: String(message || "").slice(0, 500), assistant: String(response.response || "").slice(0, 700) }); } catch (_) {}
    }
  }`,
  "5. Index chat turns for cross-chat recall in Vectorize + KV ring buffer"
);

// 6. Optional claim-to-quote verification on chat response + expose recalledChats
replaceExact(
`    ...(_ragSources.length ? { ragSources: _ragSources } : {}),
    ...(body.projectId ? { projectId: String(body.projectId) } : {}),`,
`    ...(_ragSources.length ? { ragSources: _ragSources } : {}),
    ...(_recalledChats.length ? { recalledChats: _recalledChats } : {}),
    ...(body.verifyCitations === true && Array.isArray(response.sources) && response.sources.length ? { citations: verifyClaimsAgainstSources(response.response, response.sources) } : {}),
    ...(body.projectId ? { projectId: String(body.projectId) } : {}),`,
  "6. Expose recalledChats and optional verifyCitations output in chat response"
);

// 7. Append #1 DeeperSearch, #2 Chat History Search, #3 Big Brain Verify Loop, and #6 Citation Verifier
replaceExact(
`export {
  worker_default as default, `,
`// ── Frontier Pack 2026-12 Part 1 (#1 DeeperSearch, #2 Cross-Chat Recall, #3 Big Brain, #6 Citation Verifier) ──

function stripHtmlTagsLite(s) {
  return String(s || "").replace(/<[^>]*>/g, " ").replace(/\\s+/g, " ").trim();
}

// #6 Deterministic Claim-to-Quote Citation Verifier
function verifyClaimsAgainstSources(answerText, sources) {
  const ans = String(answerText || "").trim();
  const srcList = (Array.isArray(sources) ? sources : []).map((s, idx) => ({
    index: idx + 1,
    title: String((s && (s.title || s.name)) || ("Source " + (idx + 1))),
    url: String((s && (s.url || s.href || s.link)) || ""),
    snippet: stripHtmlTagsLite((s && (s.snippet || s.content || s.text || s.description)) || "")
  }));
  if (!ans || !srcList.length) return { groundingScore: 0, claims: [], unverifiedNumbers: [], sourceCount: srcList.length };

  const stop = new Set(["this","that","with","from","have","were","been","they","their","about","which","when","where","will","would","could","should","into","also","more","than","some","such","only","very","over","after","before","between","through","other","your","there","these","those","each","many","most","much","does","what","then"]);
  const tokenize = (t) => String(t || "").toLowerCase().split(/[^a-z0-9\\u0900-\\u097f.%]+/).filter((w) => w.length >= 3 && !stop.has(w));
  const rawSentences = ans.replace(/\`\`\`[\\s\\S]*?\`\`\`/g, " ").split(/(?<=[.!?।])\\s+|\\n+/).map((x) => x.replace(/^[-*#\\d.)\\s]+/, "").trim()).filter((x) => x.length >= 25 && x.length <= 320 && !/^sources?:/i.test(x));
  const picked = rawSentences.slice(0, 8);
  const allSnippetText = srcList.map((s) => s.snippet.toLowerCase()).join(" ");
  const numMatches = [...new Set((ans.match(/\\b\\d{2,}(?:[.,]\\d+)?%?\\b/g) || []).filter((n) => n !== "2026" && n !== "2027" && n !== "2025"))].slice(0, 12);
  const unverifiedNumbers = numMatches.filter((n) => !allSnippetText.includes(n.toLowerCase().replace(/,/g, "")) && !allSnippetText.includes(n.toLowerCase()));

  const claims = picked.map((claim) => {
    const cTokens = [...new Set(tokenize(claim))];
    if (!cTokens.length) return { claim, status: "unverified", confidence: 0, sourceIndex: null, sourceTitle: null, sourceUrl: null, quote: null };
    let best = null;
    for (const s of srcList) {
      if (!s.snippet) continue;
      const sLow = s.snippet.toLowerCase();
      let hits = 0;
      for (const tok of cTokens) if (sLow.includes(tok)) hits++;
      const score = hits / cTokens.length;
      if (!best || score > best.score) best = { src: s, score, hits };
    }
    const conf = best ? Number(Math.min(1, best.score).toFixed(2)) : 0;
    const status = conf >= 0.45 ? "supported" : (conf >= 0.22 ? "partial" : "unverified");
    let quote = null;
    if (best && best.src.snippet && status !== "unverified") {
      const sParts = best.src.snippet.split(/(?<=[.!?])\\s+/);
      let bSent = sParts[0] || best.src.snippet;
      let bHit = -1;
      for (const sp of sParts) {
        const spL = sp.toLowerCase();
        const h = cTokens.reduce((acc, tok) => acc + (spL.includes(tok) ? 1 : 0), 0);
        if (h > bHit) { bHit = h; bSent = sp; }
      }
      quote = bSent.trim().slice(0, 220);
    }
    return {
      claim: claim.slice(0, 260),
      status,
      confidence: conf,
      sourceIndex: best ? best.src.index : null,
      sourceTitle: best ? best.src.title : null,
      sourceUrl: best ? best.src.url : null,
      quote
    };
  });
  const totalWeight = claims.reduce((a, c) => a + (c.status === "supported" ? 1 : (c.status === "partial" ? 0.5 : 0)), 0);
  const groundingScore = claims.length ? Math.round((totalWeight / claims.length) * 100) : 0;
  return { groundingScore, supportedCount: claims.filter((c) => c.status === "supported").length, partialCount: claims.filter((c) => c.status === "partial").length, unverifiedCount: claims.filter((c) => c.status === "unverified").length, unverifiedNumbers, claims, sourceCount: srcList.length };
}

async function handleVerifyCitationsAction(env2, auth, body) {
  const answer = String(body.answer || body.text || body.response || "").trim();
  const sources = Array.isArray(body.sources) ? body.sources : [];
  if (!answer || !sources.length) return apiError("VERIFY_INPUT_REQUIRED", "answer and non-empty sources array are required", 400);
  const result = verifyClaimsAgainstSources(answer, sources);
  return jsonResponse({ success: true, action: "verify_citations", ...result, schemaVersion: 2 });
}

// #1 Grok DeeperSearch + Live Social Pulse (HN Algolia + Reddit + 2-round gap loop)
async function fetchSocialPulse(query) {
  const q = encodeURIComponent(String(query || "").trim());
  const items = [];
  const [hnRes, rdRes] = await Promise.allSettled([
    fetch("https://hn.algolia.com/api/v1/search?query=" + q + "&hitsPerPage=6", { signal: AbortSignal.timeout(5000) }).then((r) => r.ok ? r.json() : null),
    fetch("https://www.reddit.com/search.json?q=" + q + "&sort=relevance&t=year&limit=5", { headers: { "User-Agent": "NexusAI/8.2 (+https://nexus-a1.apikeyakhilka.workers.dev)" }, signal: AbortSignal.timeout(5000) }).then((r) => r.ok ? r.json() : null)
  ]);
  if (hnRes.status === "fulfilled" && hnRes.value && Array.isArray(hnRes.value.hits)) {
    for (const h of hnRes.value.hits.slice(0, 5)) {
      const title = String(h.title || h.story_title || "").trim();
      const url = h.url || ("https://news.ycombinator.com/item?id=" + h.objectID);
      if (!title) continue;
      items.push({ platform: "HackerNews", title, url, points: Number(h.points || 0), comments: Number(h.num_comments || 0), snippet: title + " (" + Number(h.points || 0) + " pts, " + Number(h.num_comments || 0) + " comments on HN)" });
    }
  }
  if (rdRes.status === "fulfilled" && rdRes.value && rdRes.value.data && Array.isArray(rdRes.value.data.children)) {
    for (const ch of rdRes.value.data.children.slice(0, 5)) {
      const d = ch && ch.data;
      if (!d || !d.title) continue;
      const bodySnip = stripHtmlTagsLite(d.selftext || "").slice(0, 220);
      items.push({ platform: "Reddit", title: String(d.title), url: "https://www.reddit.com" + String(d.permalink || ""), points: Number(d.score || 0), comments: Number(d.num_comments || 0), snippet: ("r/" + (d.subreddit || "") + ": " + d.title + (bodySnip ? " — " + bodySnip : "")).slice(0, 320) });
    }
  }
  return items;
}

async function handleDeeperSearchAction(env2, auth, body) {
  const query = String(body.query || body.message || "").trim();
  if (!query) return apiError("QUERY_REQUIRED", "query or message is required", 400);
  const started = Date.now();
  const sources = [];
  const seenUrls = new Set();
  const pushSrc = (s) => {
    const url = String((s && (s.url || s.href || s.link)) || "").trim();
    const key = url || String((s && s.title) || "");
    if (!key || seenUrls.has(key)) return;
    seenUrls.add(key);
    sources.push({ title: String((s && s.title) || url || "Source"), url, snippet: stripHtmlTagsLite((s && (s.snippet || s.content || s.text || s.description)) || "").slice(0, 500), platform: (s && s.platform) || "Web" });
  };

  // Round 1: Parallel web search + Live Social Pulse (HN + Reddit)
  const [web1, social] = await Promise.allSettled([
    Promise.race([performWebSearch(query), new Promise((_, rej) => setTimeout(() => rej(new Error("web1_timeout")), 7000))]),
    fetchSocialPulse(query)
  ]);
  let scratchpad = "";
  let webHits = 0;
  if (web1.status === "fulfilled" && web1.value && web1.value.content) {
    scratchpad += "## Round 1 — Web Findings\\n" + String(web1.value.content).slice(0, 3500) + "\\n\\n";
    for (const s of (web1.value.sources || [])) { pushSrc(s); webHits++; }
  }
  const socialItems = (social.status === "fulfilled" && Array.isArray(social.value)) ? social.value : [];
  if (socialItems.length) {
    scratchpad += "## Live Community Discourse (HN / Reddit)\\n" + socialItems.map((it) => "- [" + it.platform + "] " + it.snippet + " (" + it.url + ")").join("\\n") + "\\n\\n";
    for (const it of socialItems) pushSrc(it);
  }

  // Gap Planner: ask fast LLM for 2 targeted follow-up gap queries
  let gapQueries = [];
  try {
    const gapPrompt = "You are Grok DeeperSearch planner. Given query: " + JSON.stringify(query) + "\\nFindings so far:\\n" + scratchpad.slice(0, 1800) + "\\nReturn ONLY a JSON array of exactly 2 concise follow-up web search queries that fill missing facts, benchmarks, or criticisms.";
    const gapOut = await quantumAIOrchestrator(gapPrompt, [{ role: "user", content: gapPrompt }], { webSearch: false, priority: "speed", taskType: "general", env2 });
    const parsed = tryParseJSON(String((gapOut && gapOut.response) || "").replace(/^\`\`\`(?:json)?\\s*/i, "").replace(/\\s*\`\`\`$/i, "").trim());
    if (Array.isArray(parsed)) gapQueries = parsed.map(String).filter((x) => x.length >= 4).slice(0, 2);
  } catch (_) {}
  if (!gapQueries.length) {
    const yr = getCurrentDate().year;
    gapQueries = [query + " benchmarks numbers " + yr, query + " criticisms limitations real world experience"];
  }

  // Round 2: Parallel gap-fill searches
  const round2 = await Promise.allSettled(
    gapQueries.map((gq) => Promise.race([performWebSearch(gq), new Promise((_, rej) => setTimeout(() => rej(new Error("gap_timeout")), 6000))]))
  );
  for (let i = 0; i < round2.length; i++) {
    const r = round2[i];
    if (r.status === "fulfilled" && r.value && r.value.content) {
      scratchpad += "## Round 2 — Gap Fill: " + gapQueries[i] + "\\n" + String(r.value.content).slice(0, 2400) + "\\n\\n";
      for (const s of (r.value.sources || [])) { pushSrc(s); webHits++; }
    }
  }

  const numbered = sources.slice(0, 14).map((s, i) => "[" + (i + 1) + "] (" + s.platform + ") " + s.title + " — " + s.url + (s.snippet ? "\\n    " + s.snippet.slice(0, 220) : "")).join("\\n");
  const sys = getMasterPrompt() + "\\n\\nYou are running DeeperSearch (iterative multi-round research + live community sentiment).\\nRequired GFM format:\\n1. 3-sentence Executive Summary.\\n2. \`## Key Findings\` (bullets + comparison table where helpful, inline \`[1]\`, \`[2]\` citations).\\n3. \`## Community Sentiment & Discourse\` (summarize what developers/users say on Hacker News / Reddit, or note if limited).\\n4. \`## Gaps & Caveats\`.\\n5. \`## Sources\` with clickable \`[Title](url)\` links.\\nNever invent numbers or URLs. Today: " + getCurrentDate().full;
  const usr = "**Query:** " + query + "\\n\\n**Scratchpad:**\\n" + scratchpad.slice(0, 7500) + "\\n\\n**Numbered Sources:**\\n" + numbered;
  const synth = await quantumAIOrchestrator(sys + "\\n\\n" + usr, [{ role: "system", content: sys }, { role: "user", content: usr }], { webSearch: false, priority: "quality", taskType: "general", env2 });
  const report = String((synth && synth.response) || "").replace(/\\u3010[^\\u3011]*\\u3011/g, "").trim();
  const citations = verifyClaimsAgainstSources(report, sources.slice(0, 14));
  const platforms = [...new Set(socialItems.map((x) => x.platform))];
  return jsonResponse({
    success: true,
    action: "deeper_search",
    query,
    response: report,
    report,
    researchTrace: { rounds: 2, gapQueries, webHits, socialHits: socialItems.length, latencyMs: Date.now() - started },
    sentiment: { platforms, discussions: socialItems.slice(0, 6) },
    sources: sources.slice(0, 14),
    citations,
    presentation: buildPresentationHint(report, sources.slice(0, 14), null, []),
    model: (synth && synth.model) || "auto",
    schemaVersion: 2
  });
}

// #2 Claude Chat History Search (Semantic Cross-Chat Recall)
async function appendHistoryRecallIndex(env2, userId, turn) {
  const key = "history_idx:" + userId;
  const cur = (await env2.KV.get(key, { type: "json" })) || [];
  const item = { id: crypto.randomUUID(), conversationId: turn.conversationId || null, title: String(turn.title || "Chat").slice(0, 80), user: String(turn.user || "").slice(0, 450), assistant: String(turn.assistant || "").slice(0, 650), ts: new Date().toISOString() };
  await env2.KV.put(key, JSON.stringify([item].concat(Array.isArray(cur) ? cur : []).slice(0, 40)));
}

async function searchChatHistoryForUser(env2, userId, query, topK = 5) {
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
          if (!md || md.userId !== userId) continue;
          if (md.kind === "rag_doc") continue;
          if (md.kind && md.kind !== "chat_turn" && md.type !== "chat") continue;
          const sig = String(md.text || "").slice(0, 80).toLowerCase();
          if (!sig || seen.has(sig)) continue;
          seen.add(sig);
          results.push({ conversationId: md.conversationId || null, title: String(md.title || "Past Chat"), user: String(md.text || ""), assistant: String(md.response || ""), ts: md.timestamp ? new Date(Number(md.timestamp)).toISOString() : "", score: Number((m.score || 0).toFixed(4)), source: "vectorize" });
        }
      }
    } catch (_) {}
  }
  if (results.length < topK) {
    try {
      const idx = (await env2.KV.get("history_idx:" + userId, { type: "json" })) || [];
      const lex = [];
      for (const it of (Array.isArray(idx) ? idx : [])) {
        const sig = String(it.user || "").slice(0, 80).toLowerCase();
        if (!sig || seen.has(sig)) continue;
        const sc = lexicalRagScore(query, (it.title || "") + " " + (it.user || "") + " " + (it.assistant || ""));
        if (sc > 0) lex.push({ ...it, score: Number(sc.toFixed(4)), source: "lexical" });
      }
      lex.sort((a, b) => b.score - a.score);
      for (const h of lex) {
        if (results.length >= topK) break;
        results.push(h);
      }
    } catch (_) {}
  }
  return results.sort((a, b) => b.score - a.score).slice(0, topK);
}

async function handleHistorySearchAction(env2, auth, body) {
  if (!devUserOk(auth)) return apiError("USER_REQUIRED", "Valid X-User-ID required", 401);
  const query = String(body.query || body.message || "").trim();
  if (!query) return apiError("QUERY_REQUIRED", "query is required", 400);
  const topK = Math.min(Math.max(Number(body.topK) || 5, 1), 15);
  const results = await searchChatHistoryForUser(env2, auth.userId, query, topK);
  return jsonResponse({ success: true, action: "history_search", query, results, total: results.length, schemaVersion: 2 });
}

// #3 Grok Think / Big Brain Multi-Pass Verify Loop (Draft -> Critique -> Refine)
async function handleBigBrainAction(env2, auth, body) {
  const message = String(body.message || body.prompt || body.query || "").trim();
  if (!message) return apiError("MESSAGE_REQUIRED", "message is required", 400);
  const styleHint = getResponseStylePrompt(body.style || "normal");
  const sys = getMasterPrompt() + (styleHint ? "\\n\\n" + styleHint : "") + "\\n\\n**BIG BRAIN DRAFT:** Solve carefully, show exact reasoning steps where helpful, and check edge cases.";
  const draftOut = await quantumAIOrchestrator(sys + "\\n\\n" + message, [{ role: "system", content: sys }, { role: "user", content: message }], { webSearch: false, priority: "quality", taskType: /code|bug|function|sql|api|typescript|python|js/i.test(message) ? "code" : "general", env2 });
  const draft = String((draftOut && draftOut.response) || "").trim();
  if (!draft) return apiError("BIG_BRAIN_FAILED", "Draft generation failed", 502);

  let issues = [];
  let confidence = 0.85;
  let needsRevision = false;
  let critiqueSummary = "Passed self-verification without material defects.";
  try {
    const critPrompt = "You are a strict independent reviewer. Audit this draft answer for factual errors, math/logic mistakes, broken code, missed edge cases, or unclear formatting.\\nQuestion: " + JSON.stringify(message) + "\\nDraft:\\n" + draft.slice(0, 6000) + '\\nReturn ONLY valid JSON: {"needsRevision":true/false,"confidence":0.0-1.0,"summary":"1-line verdict","issues":["specific issue 1"]}';
    const critOut = await quantumAIOrchestrator(critPrompt, [{ role: "user", content: critPrompt }], { webSearch: false, priority: "speed", taskType: "general", env2 });
    const parsed = parseJsonObjectFromText(critOut && critOut.response);
    if (parsed) {
      issues = Array.isArray(parsed.issues) ? parsed.issues.map(String).filter(Boolean).slice(0, 6) : [];
      confidence = Math.min(Math.max(Number(parsed.confidence) || 0.8, 0), 1);
      needsRevision = !!parsed.needsRevision || issues.length > 0;
      if (parsed.summary) critiqueSummary = String(parsed.summary);
    }
  } catch (_) {}

  let finalAnswer = draft;
  let revised = false;
  let passes = 2;
  if (needsRevision) {
    passes = 3;
    try {
      const refSys = getMasterPrompt() + "\\n\\nRevise the draft to fix every listed issue cleanly. Output ONLY the improved final answer in crisp GFM (do not mention the review process).";
      const refUsr = "Question: " + message + "\\n\\nDraft:\\n" + draft.slice(0, 6000) + "\\n\\nIssues to fix:\\n" + issues.map((x) => "- " + x).join("\\n");
      const refOut = await quantumAIOrchestrator(refSys + "\\n\\n" + refUsr, [{ role: "system", content: refSys }, { role: "user", content: refUsr }], { webSearch: false, priority: "quality", taskType: "general", env2 });
      const refTxt = String((refOut && refOut.response) || "").trim();
      if (refTxt.length >= 2) { finalAnswer = refTxt; revised = true; }
    } catch (_) {}
  }

  return jsonResponse({
    success: true,
    action: "big_brain",
    response: finalAnswer,
    effort: "xhigh",
    verificationTrace: { mode: "big_brain", passes, issuesFound: issues, verdict: critiqueSummary, revised, confidence },
    presentation: buildPresentationHint(finalAnswer, [], null, []),
    model: (draftOut && draftOut.model) || "auto",
    schemaVersion: 2
  });
}

export {
  worker_default as default, `,
  "7. Append Frontier Part 1 helpers (#1 DeeperSearch, #2 Recall, #3 Big Brain, #6 Verifier)"
);

fs.writeFileSync(path, src, "utf8");
console.log("Frontier Part 1 applied cleanly to", path);
