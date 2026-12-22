import { readFileSync, writeFileSync } from "node:fs";

const path = "worker.ts";
let src = readFileSync(path, "utf8");

function replaceOnce(target, repl, label) {
  const idx = src.indexOf(target);
  if (idx === -1) throw new Error(`[part2] target not found: ${label}`);
  if (src.indexOf(target, idx + 1) !== -1) throw new Error(`[part2] target not unique: ${label}`);
  src = src.slice(0, idx) + repl + src.slice(idx + target.length);
}

function replaceBetween(startMarker, endMarker, repl, label, includeEnd = true) {
  const si = src.indexOf(startMarker);
  if (si === -1) throw new Error(`[part2] start not found: ${label}`);
  if (src.indexOf(startMarker, si + 1) !== -1) throw new Error(`[part2] start not unique: ${label}`);
  const ei = src.indexOf(endMarker, si + startMarker.length);
  if (ei === -1) throw new Error(`[part2] end not found: ${label}`);
  const endIdx = includeEnd ? ei + endMarker.length : ei;
  src = src.slice(0, si) + repl + src.slice(endIdx);
}

// 1. Raise extractArtifact threshold so normal code snippets stay inline
replaceOnce(
  "  if (largestBlock && largestBlock.content.trim().length >= 80) {",
  '  if (largestBlock && (largestBlock.content.trim().length >= 600 || largestBlock.content.trim().split("\\n").length >= 20)) {',
  "extractArtifact-threshold"
);

// 2. quantumResponse: skip wasted generateDeepThinking unless showThinking, avoid dup memory inject, proper system/user roles, keep code blocks intact
replaceOnce(
  `  const [reasoning, deepThinkingText] = await Promise.all([
    multiStageReasoning(query, context, {
      stages: ["plan", "search", "reason"]
    }),
    generateDeepThinking(query, context)
  ]);`,
  `  const [reasoning, deepThinkingText] = await Promise.all([
    multiStageReasoning(query, context, {
      stages: ["plan", "search", "reason"]
    }),
    config.showThinking ? generateDeepThinking(query, context) : Promise.resolve(null)
  ]);`,
  "quantumResponse-skip-fake-thinking"
);

replaceOnce(
  '    if (userId && userId !== "anonymous" && typeof MemorySystem === "function") {\n      const memQ = new MemorySystem(env2, userId, null);',
  '    if (!config.memoryAlreadyInjected && userId && userId !== "anonymous" && typeof MemorySystem === "function") {\n      const memQ = new MemorySystem(env2, userId, null);',
  "quantumResponse-no-dup-memory"
);

replaceBetween(
  "  let finalPrompt;\n  if (isAgentChat && agentPrompt) {",
  "  let thinking = deepThinkingText || (reasoning.thinking && reasoning.thinking.length ? reasoning.thinking : null);",
  `  const liveDate = getCurrentDate().full;
  let systemPrompt;
  let userTurnContent;
  if (isAgentChat && agentPrompt) {
    systemPrompt = agentPrompt + "\\n\\nRespond in " + (INDIAN_LANGUAGES[responseLanguage]?.name || responseLanguage) + ". Use clean GitHub Flavored Markdown. No NEXUS intro.";
    userTurnContent = (enrichedContext ? enrichedContext + "\\n\\n" : "") + "**Query:** " + query;
  } else {
    systemPrompt = getMasterPrompt() + "\\n\\n**Response Language:** " + (INDIAN_LANGUAGES[responseLanguage]?.name || responseLanguage) + "\\n**Today:** " + liveDate + "\\n**Complexity:** " + (reasoning.plan?.complexity || "medium") + "\\n**Approach:** " + (reasoning.plan?.approach || "direct");
    if (typeof deepResearchMode !== "undefined" && deepResearchMode) {
      systemPrompt += "\\n\\n**DEEP RESEARCH OUTPUT FORMAT (required):**\\n1. Start with a crisp 3–5 sentence executive summary.\\n2. Organize findings under clear \`##\` sections with concise \`-\` bullets and Markdown comparison tables where helpful.\\n3. Cite sources inline as \`[1]\`, \`[2]\` matching the source list.\\n4. End with \`## Sources\` listing numbered clickable links \`[Title](url)\` you relied on.\\n5. Prefer exact numbers and dates from LIVE SEARCH blocks; never invent statistics.\\n6. Explicitly state any gaps or uncertainty.";
    }
    if (!isPremium && /(premium|upgrade|plan|price|subscription)/i.test(query)) {
      systemPrompt += "\\n\\n**Premium Plans:** Monthly: ₹299 | Yearly: ₹1,499 | Pro: ₹2,999/year. UPI: " + CONFIG.UPI_ID;
    }
    userTurnContent = (enrichedContext ? enrichedContext + "\\n\\n" : "") + "**Query:** " + query;
  }
  const finalPrompt = systemPrompt + "\\n\\n" + userTurnContent;
  const messages = [
    { role: "system", content: systemPrompt },
    { role: "user", content: userTurnContent }
  ];
  if (config.responseFormat === "json") {
    const schemaHint = config.jsonSchema
      ? "\\n\\n**Respond with ONLY valid JSON matching this schema (no markdown fences, no commentary):**\\n" + JSON.stringify(config.jsonSchema)
      : "\\n\\n**Respond with ONLY valid JSON (no markdown fences, no commentary).**";
    messages[1].content += schemaHint;
  }
  let thinking = deepThinkingText || (reasoning.plan?.plan ? String(reasoning.plan.plan) : null);`,
  "quantumResponse-roles"
);

replaceOnce(
  `  const artifact = extractArtifact(response);
  if (artifact && artifact.type === "code" && artifact.fullMatch) {
    response = response.replace(artifact.fullMatch, \`\\u{1F4C4} **\${artifact.title}** \\u2014 shown in the artifact panel\`);
  }`,
  `  const artifact = extractArtifact(response);
  // Keep code blocks intact inside the markdown response for all clients.`,
  "quantumResponse-keep-code-inline"
);

// 3. True pass-through zero-buffer streaming + fix stream generator bugs
replaceBetween(
  "async function quantumStreaming(gen, stream, mode, metadata, onComplete) {",
  "    if (!response.ok) {\n      if (response.status === 429)\n        markKeyFailed(\"groq\", key, 60);\n      return;\n    }",
  `async function quantumStreaming(gen, stream, mode, metadata, onComplete) {
  const config = STREAMING_MODES[mode] || STREAMING_MODES.quantum;
  let fullResponse = "";
  let totalChunks = 0;
  let providerSeen = null;
  stream.thinking("Preparing your response...");
  try {
    for await (const chunk of gen) {
      if (chunk && chunk.provider && chunk.provider !== providerSeen) {
        providerSeen = chunk.provider;
        stream.send({ type: "provider", provider: chunk.provider });
      }
      if (chunk && chunk.text) {
        fullResponse += chunk.text;
        totalChunks += 1;
        stream.chunk(chunk.text);
      }
    }
    if (!fullResponse) {
      stream.error("No response generated");
      return "";
    }
    let completionMetadata = {};
    if (typeof onComplete === "function") {
      try { completionMetadata = await onComplete(fullResponse) || {}; } catch (_) {}
    }
    const sourceList = normalizeWebSources(metadata && metadata.sources);
    let streamArtifact = null;
    try { streamArtifact = extractArtifact(fullResponse); } catch (_) {}
    const thinkingSteps = (metadata && metadata.thinking_steps) || (completionMetadata && completionMetadata.thinking_steps) || [];
    const searchPerformed = !!(metadata && (metadata.searchPerformed || (metadata.sources && metadata.sources.length)));
    stream.done(fullResponse, {
      mode: config.name,
      totalChunks,
      schemaVersion: 2,
      ...(metadata || {}),
      ...completionMetadata,
      artifact: streamArtifact || (completionMetadata && completionMetadata.artifact) || null,
      thinking_steps: thinkingSteps,
      searchPerformed,
      sources: sourceList,
      presentation: buildPresentationHint(fullResponse, sourceList, streamArtifact, completionMetadata.relatedQuestions || [])
    });
    return fullResponse;
  } catch (e) {
    stream.error(e.message);
    return fullResponse;
  }
}
__name(quantumStreaming, "quantumStreaming");
__name2(quantumStreaming, "quantumStreaming");
__name22(quantumStreaming, "quantumStreaming");
async function* quantumStreamGenerator(messages, prompt, options = {}) {
  const enableWebSearch = !!options.enableWebSearch;
  const streamers = [
    { name: "gemini", gen: () => quantumGeminiStream(prompt, messages, enableWebSearch) },
    { name: "groq", gen: () => quantumGroqStream(messages, enableWebSearch) },
    { name: "mimo", gen: () => quantumMimoStream(messages) },
    { name: "cerebras", gen: () => quantumCerebrasStream(messages) },
    { name: "sambanova", gen: () => quantumSambaNovaStream(messages) }
  ];
  for (const s of streamers) {
    try {
      let hasContent = false;
      for await (const chunk of s.gen()) {
        if (chunk) { hasContent = true; yield { text: chunk, provider: s.name }; }
      }
      if (hasContent) return;
    } catch (e) { console.error("stream provider failed:", s.name, e && e.message); }
  }
  yield { text: "I could not reach any language model just now. Please retry in a moment.", provider: "fallback" };
}
__name(quantumStreamGenerator, "quantumStreamGenerator");
__name2(quantumStreamGenerator, "quantumStreamGenerator");
__name22(quantumStreamGenerator, "quantumStreamGenerator");
async function* quantumGeminiStream(prompt, messages, enableWebSearch = false) {
  const key = getNextKey("gemini");
  if (!key) return;
  try {
    const sysMsg = Array.isArray(messages) ? messages.find((m) => m && m.role === "system" && m.content) : null;
    const body = { contents: toGeminiContents(messages, prompt), generationConfig: { maxOutputTokens: CONFIG.MAX_TOKENS_GEMINI, temperature: 0.4 } };
    if (sysMsg) body.systemInstruction = { parts: [{ text: String(sysMsg.content) }] };
    if (enableWebSearch) body.tools = [{ googleSearch: {} }];
    const response = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse&key=" + key,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
    );
    if (!response.ok) {
      if (response.status === 429 || response.status === 503) markKeyFailed("gemini", key, 60);
      console.error("quantumGeminiStream HTTP", response.status);
      return;
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\\n");
      buffer = lines.pop() || "";
      for (const line of lines) {
        if (line.startsWith("data: ") && !line.includes("[DONE]")) {
          try {
            const text = extractGeminiText(JSON.parse(line.substring(6)));
            if (text) yield text;
          } catch (e) {}
        }
      }
    }
  } catch (e) { console.error("quantumGeminiStream error:", e && e.message); }
}
__name(quantumGeminiStream, "quantumGeminiStream");
__name2(quantumGeminiStream, "quantumGeminiStream");
__name22(quantumGeminiStream, "quantumGeminiStream");
async function* quantumGroqStream(messages, enableWebSearch = false) {
  const key = getNextKey("groq");
  if (!key) return;
  try {
    const reqBody = {
      model: "openai/gpt-oss-120b",
      messages,
      temperature: 0.4,
      max_tokens: CONFIG.MAX_TOKENS_GROQ,
      reasoning_effort: "medium",
      stream: true
    };
    if (enableWebSearch) {
      reqBody.tools = [{ type: "browser_search" }];
      reqBody.tool_choice = "auto";
    }
    const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { "Authorization": "Bearer " + key, "Content-Type": "application/json" },
      body: JSON.stringify(reqBody)
    });
    if (!response.ok) {
      if (response.status === 429) markKeyFailed("groq", key, 60);
      console.error("quantumGroqStream HTTP", response.status);
      return;
    }`,
  "streaming-upgrade"
);

replaceOnce('model: "gpt-oss120",', 'model: "gpt-oss-120b",', "cerebras-stream-typo");
replaceOnce(
  `        model: "gemma-4-31b-it",
        messages,
        temperature: 0.3,
        max_tokens: CONFIG.MAX_TOKENS_SAMBANOVA
      })
    });
    if (!response.ok)
      return;`,
  `        model: "gemma-4-31b-it",
        messages,
        temperature: 0.3,
        max_tokens: CONFIG.MAX_TOKENS_SAMBANOVA,
        stream: true
      })
    });
    if (!response.ok)
      return;`,
  "sambanova-stream-true"
);

// 4. OpenRouter resolver typo :freeh -> :free
replaceOnce("nvidia/nemotron-3.5-super-vl:freeh", "nvidia/nemotron-3.5-super-vl:free", "resolver-freeh-typo");

// 5. ultimateChatHandler parity + strict whoami + presentation hint + real streaming options
replaceOnce(
  "async function ultimateChatHandler(env2, message, context, userId, sessionId, ip, mode) {",
  "async function ultimateChatHandler(env2, message, context, userId, sessionId, ip, mode, options = {}) {",
  "ultimateChatHandler-sig"
);
replaceOnce(
  `            if (userId !== "anonymous") {
              await addMessage(env2, ip, userId, sessionId, message, natural);
            }
            ultra.done(natural, {
              intent: "execute_plugin",
              thinking_steps: steps,
              plugin: { app: forced.app, tool: pluginAction, result: pluginResult },
              model: "plugin+llm",
              presentation: { version: 1, kind: "prose", features: { hasCode: false, hasTable: false, hasLinks: false, hasNumberedSteps: false, hasCitations: false, hasSources: false, hasArtifact: false, hasRelatedQuestions: false } }
            });`,
  `            if (userId !== "anonymous") await addMessage(env2, ip, userId, sessionId, message, natural, false);
            ultra.done(natural, {
              intent: "execute_plugin",
              thinking_steps: steps,
              plugin: { app: forced.app, tool: pluginAction, result: pluginResult },
              model: "plugin+llm",
              presentation: buildPresentationHint(natural, [], null, [])
            });`,
  "stream-plugin-pres"
);
replaceOnce(
  `          if (!streamForcedConnector && /\\b(cloudflare|github|vercel|netlify|supabase|linear|notion)\\b/i.test(String(message||"")) && /\\b(whoami|identity|profile|connected)\\b/i.test(String(message||""))) {`,
  `          if (!streamForcedConnector && /\\b(cloudflare|github|vercel|netlify|supabase|linear|notion)\\b/i.test(String(message||"")) && /\\b(whoami|my identity|connected identity|my account|mera account|is \\w+ connected|am i connected|check connection)\\b/i.test(String(message||""))) {`,
  "stream-whoami-strict"
);
replaceOnce(
  `            if (userId !== "anonymous") {
              await addMessage(env2, ip, userId, sessionId, message, natural);
            }
            // PHASE_B_DAY43 - stream sources from MCP result
            const streamMcpSources = (typeof extractMcpSourcesFromResult === "function")
              ? extractMcpSourcesFromResult(mcpResult, 8)
              : [];
            ultra.done(natural, {
              intent: "execute_mcp",
              thinking_steps: steps,
              mcp: { connector: forcedMcp.connector, tool: forcedMcp.name, result: mcpResult },
              model: "mcp+llm",
              sources: streamMcpSources,
              presentation: { version: 1, kind: "prose", features: { hasCode: /\`\`\`/.test(String(natural||"")), hasTable: false, hasLinks: streamMcpSources.length > 0, hasNumberedSteps: false, hasCitations: streamMcpSources.length > 0, hasSources: streamMcpSources.length > 0, hasArtifact: false, hasRelatedQuestions: false } }
            });`,
  `            if (userId !== "anonymous") await addMessage(env2, ip, userId, sessionId, message, natural, false);
            const streamMcpSources = (typeof extractMcpSourcesFromResult === "function")
              ? extractMcpSourcesFromResult(mcpResult, 8)
              : [];
            ultra.done(natural, {
              intent: "execute_mcp",
              thinking_steps: steps,
              mcp: { connector: forcedMcp.connector, tool: forcedMcp.name, result: mcpResult },
              model: "mcp+llm",
              sources: streamMcpSources,
              presentation: buildPresentationHint(natural, streamMcpSources, null, [])
            });`,
  "stream-mcp-pres"
);
replaceOnce(
  `      try {
        if (userId && userId !== "anonymous" && typeof MemorySystem === "function") {
          const memS = new MemorySystem(env2, userId, null);`,
  `      try {
        if (!options.memoryAlreadyInjected && userId && userId !== "anonymous" && typeof MemorySystem === "function") {
          const memS = new MemorySystem(env2, userId, null);`,
  "stream-no-dup-memory"
);
replaceOnce(
  `      const detectedLanguage = detectLanguage(message);
      const finalPrompt = getMasterPrompt() + "\\n\\n**Language: " + (INDIAN_LANGUAGES[detectedLanguage]?.name || "English") + "**\\n**Today: " + TODAY + "**\\n\\n" + enrichedContext;
      const messages = [{ role: "user", content: finalPrompt }];
      const gen = quantumStreamGenerator(messages, finalPrompt);`,
  `      const detectedLanguage = detectLanguage(message);
      const liveDate = getCurrentDate().full;
      let streamSystem = getMasterPrompt() + "\\n\\n**Response Language:** " + (INDIAN_LANGUAGES[detectedLanguage]?.name || "English") + "\\n**Today:** " + liveDate;
      if (options.deepResearch) {
        streamSystem += "\\n\\n**DEEP RESEARCH OUTPUT FORMAT (required):** Start with a 3–5 sentence executive summary, then clear \`##\` sections with \`-\` bullets and tables, inline \`[1]\`/\`[2]\` citations, and end with \`## Sources\` listing clickable \`[Title](url)\` links.";
      }
      const streamUser = (enrichedContext ? enrichedContext + "\\n\\n" : "") + "**Query:** " + message;
      const finalPrompt = streamSystem + "\\n\\n" + streamUser;
      const messages = [{ role: "system", content: streamSystem }, { role: "user", content: streamUser }];
      const gen = quantumStreamGenerator(messages, finalPrompt, { enableWebSearch: streamNeedSearch && streamSources.length === 0 });`,
  "stream-roles"
);
replaceOnce(
  `        await addMessage(env2, ip, userId, sessionId, message, fullResponse);
        await saveToVectorDB(env2, userId, message, {
          response: fullResponse.substring(0, 500),
          type: "chat",
          intent: decision.intent
        });
        await updateDailyStat(env2, "messages");`,
  `        await addMessage(env2, ip, userId, sessionId, message, fullResponse, false);
        await saveToVectorDB(env2, userId, message, {
          response: fullResponse.substring(0, 500),
          type: "chat",
          intent: decision.intent
        });`,
  "stream-no-dup-stat"
);

// 6. handleChatAction fixes (no false-positive blocker, no image quota theft, agentic MCP loop, code_help context, no dup stat)
replaceOnce(
  `    const { stream, processPromise } = await ultimateChatHandler(env2, message, context, auth.userId, sessionId, ip, streamMode);`,
  `    const { stream, processPromise } = await ultimateChatHandler(env2, message, context, auth.userId, sessionId, ip, streamMode, { memoryAlreadyInjected: true, deepResearch: body.deepResearch === true || body.mode === "deep_research" });`,
  "chat-stream-opts"
);
replaceOnce(
  `  if (!isMemoryUtterance && (thinking.action === "general_chat" || thinking.action === "web_search") && /\\b(cloudflare|github|vercel|netlify|supabase|linear|notion)\\b/i.test(String(message||"")) && /\\b(whoami|identity|profile|connected)\\b/i.test(String(message||""))) {`,
  `  if (!isMemoryUtterance && (thinking.action === "general_chat" || thinking.action === "web_search") && /\\b(cloudflare|github|vercel|netlify|supabase|linear|notion)\\b/i.test(String(message||"")) && /\\b(whoami|my identity|connected identity|my account|mera account|is \\w+ connected|am i connected|check connection)\\b/i.test(String(message||""))) {`,
  "chat-whoami-strict"
);
replaceOnce(
  `  if (thinking.action === "general_chat" && typeof reauthPayload === "function") {
    const lower = String(message || "").toLowerCase();
    const appHints = ["discord", "spotify", "slack", "notion", "github", "twitter", "figma", "canva", "dropbox", "asana", "linear", "twitch", "linkedin"];
    const asked = appHints.find(a => lower.includes(a));`,
  `  if (thinking.action === "general_chat" && typeof reauthPayload === "function") {
    const lower = String(message || "").toLowerCase();
    const hasPersonalAccountIntent = /\\b(my|mera|meri|mere|connect|login|authorize|account|profile|repos|repositories|servers|guilds|channels|issues|tasks|playlists?|top tracks|now playing|designs|files|folder|meetings|inbox|dm|post to|send to|list my|show my|fetch my|get my)\\b/i.test(lower);
    const appHints = ["discord", "spotify", "slack", "notion", "github", "twitter", "figma", "canva", "dropbox", "asana", "linear", "twitch", "linkedin"];
    const asked = hasPersonalAccountIntent ? appHints.find((a) => new RegExp("\\\\b" + a + "\\\\b", "i").test(lower)) : null;`,
  "chat-oauth-blocker-fix"
);

// Replace 12 non-image addMessage(..., true) calls in handleChatAction with false
const chatStart = src.indexOf("async function handleChatAction(");
const chatEnd = src.indexOf("async function handleImageGenerateAction(");
if (chatStart === -1 || chatEnd === -1) throw new Error("[part2] handleChatAction bounds missing");
let chatBlock = src.slice(chatStart, chatEnd);
chatBlock = chatBlock.replaceAll(
  'await addMessage(env2, ip, auth.userId, sessionId, message, msg, true);',
  'await addMessage(env2, ip, auth.userId, sessionId, message, msg, false);'
);
chatBlock = chatBlock.replaceAll(
  'await addMessage(env2, ip, auth.userId, sessionId, message, natural, true);',
  'await addMessage(env2, ip, auth.userId, sessionId, message, natural, false);'
);
chatBlock = chatBlock.replaceAll(
  'await addMessage(env2, ip, auth.userId, sessionId, message, response2, true);',
  'await addMessage(env2, ip, auth.userId, sessionId, message, response2, false);'
);
chatBlock = chatBlock.replaceAll(
  'await addMessage(env2, ip, auth.userId, sessionId, message, summary, true);',
  'await addMessage(env2, ip, auth.userId, sessionId, message, summary, false);'
);
chatBlock = chatBlock.replaceAll(
  'await addMessage(env2, ip, auth.userId, sessionId, message, codeChainResult.response, true);',
  'await addMessage(env2, ip, auth.userId, sessionId, message, codeChainResult.response, false);'
);
chatBlock = chatBlock.replaceAll(
  'await addMessage(env2, ip, auth.userId, sessionId, message, codeExecResult, true);',
  'await addMessage(env2, ip, auth.userId, sessionId, message, codeExecResult, false);'
);
// Raise plugin/mcp synthesis maxTokens 1200 -> 2500
chatBlock = chatBlock.replaceAll("maxTokens: 1200, useWebSearch: false", "maxTokens: 2500, useWebSearch: false");
// Remove duplicate updateDailyStat("messages") after addMessage in videoUrl, shoppingProduct, and final chat turn
chatBlock = chatBlock.replace(
  'await addMessage(env2, ip, auth.userId, sessionId, "YouTube: " + body.videoUrl, summary);\n    await updateDailyStat(env2, "messages");',
  'await addMessage(env2, ip, auth.userId, sessionId, "YouTube: " + body.videoUrl, summary, false);'
);
chatBlock = chatBlock.replace(
  'await addMessage(env2, ip, auth.userId, sessionId, "Shopping: " + body.shoppingProduct, response2);\n    await updateDailyStat(env2, "messages");',
  'await addMessage(env2, ip, auth.userId, sessionId, "Shopping: " + body.shoppingProduct, response2, false);'
);
chatBlock = chatBlock.replace(
  'await saveToVectorDB(env2, auth.userId, message, { response: response.response?.substring(0, 500), type: "chat", intent: thinking.action });\n  await updateDailyStat(env2, "messages");',
  'await saveToVectorDB(env2, auth.userId, message, { response: response.response?.substring(0, 500), type: "chat", intent: thinking.action });'
);
// Fix code_help to include sessionContext + proper system/user roles
chatBlock = chatBlock.replace(
  `    const codePrompt = getMasterPrompt() + "\\n\\nYou are an expert software engineer. Write correct, clean, production-quality code. Include a short explanation and a minimal usage example when helpful. Prefer the language the user asked for.\\n\\nUser request:\\n" + codeReq;
    const codeChainResult = await quantumAIOrchestrator(
      codePrompt,
      [{ role: "user", content: codeReq }],
      { webSearch: false, priority: "quality", taskType: "code", env2, userId: auth.userId }
    );`,
  `    const codeSystem = getMasterPrompt() + "\\n\\nYou are a principal software engineer. Deliver correct, clean, complete, production-ready code first using fenced code blocks with language tags, followed by brief actionable notes on edge cases and usage.";
    const codeUser = (sessionContext ? sessionContext + "\\n\\n" : "") + "**Coding Request:**\\n" + codeReq;
    const codeChainResult = await quantumAIOrchestrator(
      codeSystem + "\\n\\n" + codeUser,
      [{ role: "system", content: codeSystem }, { role: "user", content: codeUser }],
      { webSearch: false, priority: "quality", taskType: "code", env2, userId: auth.userId }
    );`
);
// Pass memoryAlreadyInjected: true to quantumResponse
chatBlock = chatBlock.replace(
  'includeRelatedQuestions: body.includeRelatedQuestions === true || body.deepResearch === true || body.mode === "deep_research" });',
  'includeRelatedQuestions: body.includeRelatedQuestions === true || body.deepResearch === true || body.mode === "deep_research", memoryAlreadyInjected: true });'
);
// Use real buildPresentationHint for plugin response
chatBlock = chatBlock.replace(
  'presentation: { version: 1, kind: "prose", features: { hasCode: false, hasTable: false, hasLinks: false, hasNumberedSteps: false, hasCitations: false, hasSources: false, hasArtifact: false, hasRelatedQuestions: false } },',
  'presentation: buildPresentationHint(natural, [], null, []),'
);
// Upgrade execute_mcp to 3-step agentic loop + real buildPresentationHint
const mcpBranchStart = chatBlock.indexOf('  if (thinking.action === "execute_mcp") {');
const mcpBranchEnd = chatBlock.indexOf('  if (thinking.action === "real_photo") {');
if (mcpBranchStart === -1 || mcpBranchEnd === -1) throw new Error("[part2] execute_mcp bounds missing");
const newMcpBranch = `  if (thinking.action === "execute_mcp") {
    let connector = thinking.args?.connector || thinking.args?.app;
    let toolName = thinking.args?.tool || thinking.args?.action || thinking.args?.name;
    let toolArgs = { ...(thinking.args || {}) };
    delete toolArgs.connector; delete toolArgs.app; delete toolArgs.tool; delete toolArgs.action; delete toolArgs.name;
    if (typeof extractMcpToolArgs === "function" && Object.keys(toolArgs || {}).length === 0) {
      const inferred = extractMcpToolArgs(message, connector, toolName, null);
      if (inferred && typeof inferred === "object") Object.assign(toolArgs, inferred);
    }
    const mcpTrace = [];
    const seenCalls = new Set();
    let mcpResult = { success: false, error: "callMcpTool unavailable" };
    let steps = [];
    const mcpToolsList = Array.isArray(thinking.mcp_tools) ? thinking.mcp_tools : [];
    const { decls: loopDecls, nameMap: loopNameMap } = typeof mcpToolsToGeminiDeclarations === "function" ? mcpToolsToGeminiDeclarations(mcpToolsList) : { decls: [], nameMap: {} };
    const loopOpenAI = typeof mcpToolsToOpenAITools === "function" ? mcpToolsToOpenAITools(mcpToolsList) : [];
    for (let stepIdx = 0; stepIdx < 3; stepIdx++) {
      const callKey = \`\${connector}:\${toolName}:\${JSON.stringify(toolArgs)}\`;
      if (seenCalls.has(callKey)) break;
      seenCalls.add(callKey);
      try { mcpResult = await callMcpTool(env2, auth.userId, connector, toolName, toolArgs); }
      catch (e) { mcpResult = { success: false, error: e && e.message ? e.message : String(e) }; }
      mcpTrace.push({ connector, tool: toolName, args: toolArgs, success: !!(mcpResult && mcpResult.success !== false), result: mcpResult });
      const stepItems = typeof buildMcpThinkingSteps === "function" ? buildMcpThinkingSteps({ message, connector, tool: toolName, result: mcpResult }) : (thinking.thinking_steps || []);
      steps = steps.concat(stepItems);
      if ((mcpResult && mcpResult.oauth_required) || !mcpResult || mcpResult.success === false || stepIdx >= 2 || !loopDecls.length) break;
      try {
        const obsSummary = mcpTrace.map((t, i) => \`Step \${i + 1} (\${t.connector}.\${t.tool}): \${JSON.stringify(t.result?.data ?? t.result).substring(0, 2500)}\`).join("\\n\\n");
        const nextDecision = await resolveToolIntent(
          message + "\\n\\n[Already executed MCP tool results — only call another MCP tool if more data is strictly required; otherwise do NOT call any tool]:\\n" + obsSummary,
          sessionContext, false, null, [], loopDecls, loopOpenAI
        );
        if (nextDecision?.action !== "execute_mcp" || !nextDecision.mcpTool) break;
        const mapped = loopNameMap[nextDecision.mcpTool];
        const nextConnector = mapped?.connector || nextDecision.args?.connector;
        const nextTool = mapped?.tool || nextDecision.args?.tool;
        if (!nextConnector || !nextTool) break;
        const nextArgs = { ...(nextDecision.args || {}) };
        delete nextArgs.connector; delete nextArgs.app; delete nextArgs.tool; delete nextArgs.action; delete nextArgs.name;
        if (seenCalls.has(\`\${nextConnector}:\${nextTool}:\${JSON.stringify(nextArgs)}\`)) break;
        connector = nextConnector; toolName = nextTool; toolArgs = nextArgs;
      } catch (_) { break; }
    }
    if (mcpResult && mcpResult.oauth_required) {
      const authUrl = await resolveMcpAuthorizeUrl(env2, auth.userId, connector, mcpResult);
      const msg = authUrl ? ("Please authorize **MCP " + connector + "** to continue.\\n\\n[Authorize " + connector + "](" + authUrl + ") *(valid ~15 min)*\\n\\nAfter you finish, ask the same question again.") : ("Please authorize **MCP " + connector + "** first. OAuth bridge could not be built — check NEXUS_INTERNAL_AUTH_SECRET.");
      await addMessage(env2, ip, auth.userId, sessionId, message, msg, false);
      const _snap = await getUsageSnapshot2026(env2, auth.userId);
      return new Response(JSON.stringify({ response: msg, thinking_steps: steps, intent: "execute_mcp", mcp: { connector, tool: toolName, result: mcpResult, oauth_required: true, authorize_url: authUrl }, model: "mcp", presentation: buildPresentationHint(msg, [], null, []), sources: [], relatedQuestions: [], searchPerformed: false, latency: Date.now() - startTime, streamingAvailable: true, conversationId: typeof conversationId !== "undefined" ? conversationId : null, ...buildSchemaV2Meta(auth, _snap.usage) }), { headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
    }
    if (mcpTrace.length <= 1 && (!mcpResult || mcpResult.success === false)) {
      const msg = "MCP **" + connector + "." + toolName + "** failed: " + (mcpResult && mcpResult.error ? mcpResult.error : "unknown");
      await addMessage(env2, ip, auth.userId, sessionId, message, msg, false);
      const _snap = await getUsageSnapshot2026(env2, auth.userId);
      return new Response(JSON.stringify({ response: msg, thinking_steps: steps, intent: "execute_mcp", mcp: { connector, tool: toolName, result: mcpResult }, model: "mcp", presentation: buildPresentationHint(msg, [], null, []), sources: [], relatedQuestions: [], searchPerformed: false, latency: Date.now() - startTime, streamingAvailable: true, conversationId: typeof conversationId !== "undefined" ? conversationId : null, ...buildSchemaV2Meta(auth, _snap.usage) }), { headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
    }
    const combinedData = mcpTrace.length > 1 ? mcpTrace.map((t) => ({ connector: t.connector, tool: t.tool, success: t.success, data: t.result?.data !== undefined ? t.result.data : t.result })) : (mcpResult.data !== undefined ? mcpResult.data : mcpResult);
    const answerPrompt = typeof buildMcpAnswerPrompt === "function" ? buildMcpAnswerPrompt(message, connector, mcpTrace.length > 1 ? mcpTrace.map((t) => t.tool).join(" → ") : toolName, combinedData) : ("User: " + message + "\\nMCP: " + JSON.stringify(combinedData).substring(0, 12000));
    let natural = null;
    try {
      const aiOut = await callGeminiOrGroq(answerPrompt, [{ role: "user", content: answerPrompt }], { temperature: 0.3, maxTokens: 2500, useWebSearch: false });
      natural = aiOut?.result || aiOut?.text || null;
    } catch (e) { console.error("mcp answer synth", e && e.message); }
    if (!natural) natural = typeof combinedData === "string" ? combinedData : JSON.stringify(combinedData, null, 2).substring(0, 4000);
    await addMessage(env2, ip, auth.userId, sessionId, message, natural, false);
    const _snap = await getUsageSnapshot2026(env2, auth.userId);
    const mcpSources = (typeof extractMcpSourcesFromResult === "function") ? extractMcpSourcesFromResult({ data: combinedData }, 8) : [];
    return new Response(JSON.stringify({ response: natural, thinking_steps: steps, intent: "execute_mcp", mcp: { connector, tool: toolName, result: mcpResult, steps: mcpTrace.length }, model: "mcp+llm", presentation: buildPresentationHint(natural, mcpSources, null, []), sources: mcpSources, relatedQuestions: [], searchPerformed: false, latency: Date.now() - startTime, streamingAvailable: true, conversationId: typeof conversationId !== "undefined" ? conversationId : null, ...buildSchemaV2Meta(auth, _snap.usage) }), { headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
  }
`;
chatBlock = chatBlock.slice(0, mcpBranchStart) + newMcpBranch + chatBlock.slice(mcpBranchEnd);
src = src.slice(0, chatStart) + chatBlock + src.slice(chatEnd);

writeFileSync(path, src, "utf8");
console.log("Part 2 applied cleanly to", path);
