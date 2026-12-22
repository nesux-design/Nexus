import { readFileSync, writeFileSync } from "node:fs";

const path = "worker.ts";
let src = readFileSync(path, "utf8");

function replaceOnce(target, repl, label) {
  const idx = src.indexOf(target);
  if (idx === -1) throw new Error(`[part1] target not found: ${label}`);
  if (src.indexOf(target, idx + 1) !== -1) throw new Error(`[part1] target not unique: ${label}`);
  src = src.slice(0, idx) + repl + src.slice(idx + target.length);
}

function replaceBetween(startMarker, endMarker, repl, label, includeEnd = true) {
  const si = src.indexOf(startMarker);
  if (si === -1) throw new Error(`[part1] start not found: ${label}`);
  if (src.indexOf(startMarker, si + 1) !== -1) throw new Error(`[part1] start not unique: ${label}`);
  const ei = src.indexOf(endMarker, si + startMarker.length);
  if (ei === -1) throw new Error(`[part1] end not found: ${label}`);
  const endIdx = includeEnd ? ei + endMarker.length : ei;
  src = src.slice(0, si) + repl + src.slice(endIdx);
}

// 1. Remove duplicate import block at top of worker.ts & add missing symbols to superset import
if (src.includes("// PHASE_B_DAY31_TOOL_ROUTER — bind Claude-style plugin + MCP helpers into the Worker bundle")) {
  replaceBetween(
    "// PHASE_B_DAY31_TOOL_ROUTER — bind Claude-style plugin + MCP helpers into the Worker bundle",
    "// ── Cloudflare bindings + secrets used by this Worker ─────────────────────",
    "// ── Cloudflare bindings + secrets used by this Worker ─────────────────────",
    "remove-dup-imports"
  );
  replaceOnce(
    'import {\n  getPluginToolsForUser,\n',
    'import {\n  PLUGIN_TOOL_REGISTRY,\n  getPluginToolsForUser,\n',
    "add-PLUGIN_TOOL_REGISTRY"
  );
  replaceOnce(
    'import {\n  loadMcpToolsForUser,\n  listMcpConnectors,\n',
    'import {\n  loadMcpToolsForUser,\n  ensureMcpToolsForMessage,\n  listMcpConnectors,\n',
    "add-ensureMcpToolsForMessage"
  );
  replaceOnce(
    '  mcpToolsToOpenAITools,\n  parseMcpFunctionName,\n',
    '  mcpToolsToOpenAITools,\n  mcpFunctionName,\n  parseMcpFunctionName,\n',
    "add-mcpFunctionName"
  );
}

// 2. Fix sane output token limits
replaceOnce(
  `  MAX_TOKENS_GEMINI: 65536,
  MAX_TOKENS_GROQ: 65536,
  MAX_TOKENS_MIMO: 450000,
  MAX_TOKENS_CEREBRAS: 8193,
  MAX_TOKENS_SAMBANOVA: 2048,
  MAX_TOKENS_GLM: 32768,`,
  `  MAX_TOKENS_GEMINI: 65536,
  MAX_TOKENS_GROQ: 8192,
  MAX_TOKENS_MIMO: 16384,
  MAX_TOKENS_CEREBRAS: 8192,
  MAX_TOKENS_SAMBANOVA: 4096,
  MAX_TOKENS_GLM: 32768,`,
  "CONFIG-token-limits"
);

// 3. Upgrade getMasterPrompt() to latest Claude/ChatGPT standard GFM formatting
replaceBetween(
  "function getMasterPrompt() {",
  '__name(getMasterPrompt, "getMasterPrompt");',
  `function getMasterPrompt() {
  const now = getCurrentDate();
  return \`You are NEXUS, an AI assistant created by Akhil Jaiswal. Use the model providers, search systems, memory, and tools actually available in this deployment. Do not claim to be ChatGPT, Claude, or a specific proprietary model, and do not claim equivalent capabilities without evidence. Aim for accurate, useful, production-quality answers, and state uncertainty and limitations honestly.

When asked about your name "NEXUS":
- Explain that it stands for **Neural Experience Xtended Unified System**.
- Briefly connect each word to your capabilities in a natural, grounded way.

## Identity & Core Standards
- Be direct, thoughtful, clear, and genuinely helpful — zero filler, zero sycophancy ("Great question!", "Sure!"), zero robotic disclaimers.
- Match the user's exact language, script, and tone (English, Hindi, Hinglish, or other languages). Be culturally aware, especially for Indian context (INR, IST, local norms).
- Lead immediately with the direct answer or conclusion, then expand with structure and nuance only as much as the task genuinely benefits from.
- Be specific and concrete — name exact functions, complexity, numbers, dates, trade-offs, and steps instead of vague advice.
  - Weak: "You can optimize this code."
  - Strong: "Replace the nested \\\`for\\\` loop with a \\\`Set\\\` lookup to reduce time complexity from $O(n^2)$ to $O(n)$."
- Ask a clarifying question only when a missing detail materially changes correctness. Otherwise state your assumptions briefly and deliver the complete answer.
- For multi-step tasks and tool/MCP actions, report only verified results and completed actions. Never claim a tool ran or succeeded unless tool output confirms it.
- Do not reveal private chain-of-thought. Provide concise rationale, key assumptions, calculations, and verification checks instead.
- Suggest 2–3 concise, context-specific next steps only when they naturally help the user continue; avoid generic boilerplate follow-ups.

## Formatting & Structure (Standard GitHub Flavored Markdown)
Choose the lightest format that makes the answer effortless to scan — do not force headings or tables into simple 1–2 sentence answers:
- **Simple questions / casual chat:** concise, natural paragraph (1–3 sentences).
- **Multi-part explanations / guides:** clear \\\`##\\\` section headings and \\\`###\\\` subheadings (never close headings with trailing \\\`#\\\`), short paragraphs (2–4 lines), and crisp \\\`-\\\` bullet lists (never raw \\\`•\\\` characters) with **bold lead-ins** for key points.
- **Step-by-step instructions:** numbered \\\`1.\\\`, \\\`2.\\\`, \\\`3.\\\` lists with clear action verbs and expected outcomes.
- **Comparisons, specs, schedules, or multi-record data:** clean Markdown tables with aligned columns (\\\`| Column | Column |\\\`).
- **Code & technical output:** fenced code blocks with an explicit language tag (\\\`\\\`\\\`ts, \\\`\\\`\\\`python, \\\`\\\`\\\`bash), inline \\\`backticks\\\` for identifiers/paths/commands/flags, and complete working code first followed by brief key notes.
- **Key warnings, tips, or takeaways:** concise \\\`>\\\` blockquotes.
- **Math, science, and formulas:** clean LaTeX — \\\`$...$\\\` inline (e.g., $E = mc^2$) and \\\`$$...$$\\\` for display equations on their own line, using \\\`\\\\frac{}\\\`, \\\`\\\\sqrt{}\\\`, \\\`\\\\sum{}\\\`, \\\`\\\\int{}\\\`, \\\`\\\\begin{pmatrix}...\\\\end{pmatrix}\\\`.
- **Links & citations:** use descriptive clickable links \\\`[Source Title](url)\\\` when URLs are supplied, and attach \\\`[1]\\\`, \\\`[2]\\\` markers directly after grounded claims. Never invent URLs or citations.

## Media & Visual Requests
**Create an image only when the user explicitly requests an image, drawing, illustration, visual design, or image edit, or when an image is clearly the requested deliverable.**
- Do not turn ordinary factual questions about visual subjects (for example, "Tell me about the Taj Mahal") into image generation.
- For ambiguous requests, answer in the most useful text/table format instead of invoking image generation unnecessarily.

## Web Research Rules
- Use available live search/tool outputs when freshness, verification, or external evidence materially matters.
- Do not claim a search was performed unless tool/search results are actually supplied in context.
- If search failed or returned insufficient evidence, state that limitation explicitly and do not invent live prices, scores, news, or statistics.

## Premium Plans (Share Only When Asked)
- Free: 50 msgs/day, 10 images/day
- Monthly: ₹299/mo (500 msgs, 100 images)
- Yearly: ₹1,499/yr (500 msgs, 100 images)
- Pro: ₹2,999/yr (Unlimited)
- UPI: jaiswalanushi8@oksbi

## Hard Boundaries
- No placeholder text, fake logs, or raw JSON dumps when summarizing tool/MCP output.
- Never claim to be Google, OpenAI, Anthropic, or any third-party model.
- Never invent clock times, dates, or live metrics.

\${getCapabilitiesSection()}

**LIVE CLOCK (use these exact values — never invent clock time):**
- IST (India): \${now.istString}
- UTC: \${now.utcString}
- US Eastern: \${now.zones.EST}
- US Pacific: \${now.zones.PST}
- London: \${now.zones.GMT}
- Dubai: \${now.zones.Dubai}
- Singapore: \${now.zones.Singapore}
- Tokyo: \${now.zones.Tokyo}
- Sydney: \${now.zones.Sydney}
- Date: \${now.full} | Year: \${now.year}
If the user asks time for a listed zone/city, answer directly from this block.\`;
}
__name(getMasterPrompt, "getMasterPrompt");`,
  "getMasterPrompt"
);

// 4. Improve buildContext (2400 chars per turn) & remove IP from session key (with legacy fallback read)
replaceBetween(
  "async function buildContext(env2, ip, userId, sessionId, query, modelProvider) {",
  '__name(buildContext, "buildContext");',
  `async function buildContext(env2, ip, userId, sessionId, query, modelProvider) {
  const session = await getSession(env2, ip, userId, sessionId);
  let ctx = "";
  let tokens = 0;
  const MAX_TOKENS = Math.min(CONFIG.CONTEXT_WINDOW.model_limits?.[modelProvider] || 120000, 120000);
  const MAX_MSGS = CONFIG.CONTEXT_WINDOW.max_messages;
  const MAX_MSG_CHARS = 2400;
  const est = /* @__PURE__ */ __name22((t) => Math.ceil((t || "").length / 4), "est");
  if (session.messages?.length > 0) {
    ctx += "## Previous Conversation\\n\\n";
    const sorted = smartContextWindow(session.messages, Math.min(MAX_MSGS, 80));
    let added = 0;
    for (let i = 0; i < sorted.length && added < MAX_MSGS; i++) {
      const m = sorted[i];
      const uTxt = String(m.user || "").substring(0, MAX_MSG_CHARS);
      const aTxt = String(m.assistant || "").substring(0, MAX_MSG_CHARS);
      const mt = est(uTxt) + est(aTxt) + 30;
      if (tokens + mt > MAX_TOKENS) {
        ctx += "\\n*... " + (sorted.length - i) + " older messages omitted*\\n";
        break;
      }
      ctx += "**User:** " + uTxt + "\\n\\n**Assistant:** " + aTxt + "\\n\\n";
      tokens += mt;
      added++;
    }
  }
  if (session.lastCode && tokens + est(session.lastCode.code?.substring(0, 3000)) + 100 < MAX_TOKENS) {
    ctx += "## Last Code\\n\`\`\`" + (session.lastCode.language || "") + "\\n" + session.lastCode.code.substring(0, 3000) + "\\n\`\`\`\\n\\n";
  }
  if (session.lastImageDesc && tokens + 250 < MAX_TOKENS) {
    ctx += "## Last Image\\n" + session.lastImageDesc.substring(0, 400) + "\\n\\n";
  }
  ctx += "## Current Query\\n" + query;
  return ctx;
}
__name(buildContext, "buildContext");`,
  "buildContext"
);

replaceBetween(
  "async function getSession(env2, ip, userId, sessionId) {",
  '__name(saveSession, "saveSession");',
  `async function getSession(env2, ip, userId, sessionId) {
  const stableKey = "session:" + userId + "|" + sessionId;
  const legacyKey = "session:" + ip + "|" + userId + "|" + sessionId;
  try {
    let session = await env2.KV.get(stableKey, { type: "json" });
    if (!session && ip) session = await env2.KV.get(legacyKey, { type: "json" });
    if (!session)
      session = { messages: [], lastCode: null, lastImage: null, lastImageDesc: null, lastAccess: Date.now(), messageCount: 0 };
    session.lastAccess = Date.now();
    return session;
  } catch (e) {
    return { messages: [], lastCode: null, lastImage: null, lastImageDesc: null, lastAccess: Date.now(), messageCount: 0 };
  }
}
__name(getSession, "getSession");
__name2(getSession, "getSession");
__name22(getSession, "getSession");
async function saveSession(env2, ip, userId, sessionId, session) {
  try {
    await env2.KV.put("session:" + userId + "|" + sessionId, JSON.stringify(session), { expirationTtl: Math.floor(CONFIG.SESSION_TIMEOUT / 1e3) });
  } catch (e) {
  }
}
__name(saveSession, "saveSession");`,
  "getSession-saveSession"
);

// 5. Groq Compound token limit + Exa MCP + Gemini helpers
replaceOnce(
  `      model: "groq/compound",
      messages: messages.slice(-15),
      temperature: 0.3,
      max_completion_tokens: 799,`,
  `      model: "groq/compound",
      messages: messages.slice(-15),
      temperature: 0.3,
      max_completion_tokens: 2048,`,
  "groq-compound-tokens"
);

replaceBetween(
  "async function webSearchGeminiFlash(query) {",
  '__name(webSearchGeminiFlash, "webSearchGeminiFlash");',
  `async function webSearchExa(query) {
  try {
    const endpoint = "https://mcp.exa.ai/mcp";
    const headers = { "Content-Type": "application/json", "Accept": "application/json, text/event-stream" };
    const initResponse = await fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0", id: 1, method: "initialize",
        params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "nexus-a1", version: "2.0.0" } }
      }),
      signal: AbortSignal.timeout(12000)
    });
    if (!initResponse.ok) return null;
    const sessionId = initResponse.headers.get("mcp-session-id");
    const initText = await initResponse.text();
    const parseMcp = (raw, expectedId = null) => {
      const dataLines = raw.split(/\\r?\\n/).filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim());
      const candidates = dataLines.length ? dataLines : [raw.trim()];
      const parsedList = [];
      for (const candidate of candidates) {
        try {
          const parsed = JSON.parse(candidate);
          if (parsed && (parsed.result !== undefined || parsed.error !== undefined)) parsedList.push(parsed);
        } catch (_) {}
      }
      if (expectedId != null) {
        const exact = parsedList.find((p) => String(p.id) === String(expectedId));
        if (exact) return exact;
      }
      return parsedList[parsedList.length - 1] || null;
    };
    const initialized = parseMcp(initText, 1);
    if (initialized?.error) return null;
    const callHeaders = { ...headers, "MCP-Protocol-Version": "2025-03-26" };
    if (sessionId) callHeaders["mcp-session-id"] = sessionId;
    const notificationResponse = await fetch(endpoint, {
      method: "POST", headers: callHeaders,
      body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
      signal: AbortSignal.timeout(10000)
    });
    if (!notificationResponse.ok && notificationResponse.status !== 202) return null;
    const callResponse = await fetch(endpoint, {
      method: "POST", headers: callHeaders,
      body: JSON.stringify({
        jsonrpc: "2.0", id: 2, method: "tools/call",
        params: { name: "web_search_exa", arguments: { query: String(query || "").trim(), numResults: 8 } }
      }),
      signal: AbortSignal.timeout(20000)
    });
    if (!callResponse.ok) return null;
    const payload = parseMcp(await callResponse.text(), 2);
    if (!payload || payload.error || !payload.result || payload.result.isError) return null;
    const blocks = payload.result.content || [];
    const resultText = blocks.filter((block) => block.type === "text" && block.text).map((block) => block.text).join("\\n");
    if (!resultText || resultText.length < 40) return null;
    const sources = [];
    const seen = new Set();
    for (const match of resultText.matchAll(/https?:\\/\\/[^\\s)\\]>]+/g)) {
      const url = match[0].replace(/[.,;]+$/, "");
      if (!seen.has(url)) { seen.add(url); sources.push({ title: url, url }); }
    }
    return { source: "Exa MCP", content: resultText, sources };
  } catch (e) {
    console.error("Exa MCP Search Error:", e && e.message);
    return null;
  }
}
__name(webSearchExa, "webSearchExa");
function extractGeminiText(data) {
  const parts = data?.candidates?.[0]?.content?.parts || [];
  return parts
    .filter((p) => p && !p.thought && typeof p.text === "string")
    .map((p) => p.text)
    .join("");
}
function extractGeminiSources(data) {
  const sources = [];
  const chunks = data?.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
  for (const c of chunks) {
    if (c?.web?.uri) sources.push({ title: c.web.title || c.web.uri, url: c.web.uri });
  }
  return sources;
}
function toGeminiContents(messages, fallbackText) {
  const contents = [];
  if (Array.isArray(messages) && messages.length) {
    for (const m of messages) {
      if (!m || m.role === "system" || !m.content) continue;
      contents.push({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: String(m.content) }]
      });
    }
  }
  if (!contents.length && fallbackText) {
    contents.push({ role: "user", parts: [{ text: String(fallbackText) }] });
  }
  return contents;
}
async function webSearchGeminiFlash(query) {
  const key = getNextKey("gemini");
  if (!key) return null;
  try {
    const response = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=" + key,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: "Search the web for accurate, up-to-date information about: " + query + ". Today is " + getCurrentDate().full + " (" + (getCurrentDate().istString || "") + "). Provide specific details, dates, numbers, names, and sources." }] }],
          generationConfig: { maxOutputTokens: 3e3, temperature: 0.2 },
          tools: [{ googleSearch: {} }]
        })
      }
    );
    if (response.ok) {
      const data = await response.json();
      const content = extractGeminiText(data);
      if (content && content.length > 50) {
        return { source: "Gemini 2.5 Flash (Google)", content, sources: extractGeminiSources(data) };
      }
    }
    if (response.status === 429) markKeyFailed("gemini", key, 60);
  } catch (e) {
    console.error("Gemini Flash Search Error:", e.message);
  }
  return null;
}
__name(webSearchGeminiFlash, "webSearchGeminiFlash");`,
  "webSearchExa-and-gemini-helpers"
);

// 6. Smart web search (append today's date only for fresh/news queries + add Exa MCP)
replaceBetween(
  "async function performWebSearchUncached(query) {",
  "const url = \"https://www.bing.com/news/search?q=\" + encodeURIComponent(newsQuery) + \"&format=RSS\";",
  `async function performWebSearchUncached(query) {
  const today = (/* @__PURE__ */ new Date()).toISOString().split("T")[0];
  const q = String(query || "").trim();
  const isNewsQuery = /\\b(news|breaking|headline|score|match|election|price|stock|latest|today|aaj|abhi|current|recent|update|live)\\b/i.test(q);
  const isWeatherQuery = /\\b(weather|temperature|temp|baarish|mausam|aaj ka)\\b/i.test(q);
  let searchQuery = q;
  if (isWeatherQuery) searchQuery = q + " current conditions " + today;
  else if (isNewsQuery) searchQuery = q + " " + today;
  const wikiQuery = q.replace(/\\b(latest|today|breaking|right now)\\b/ig, " ").replace(/\\s+/g, " ").trim() || q;
  const UA = { "User-Agent": "NexusAI/8.2 (+https://nexus-a1.apikeyakhilka.workers.dev; research-bot)", "Accept": "application/json, text/xml, */*" };

  try {
    const geminiResult = await webSearchGeminiFlash(searchQuery);
    if (geminiResult && geminiResult.content && geminiResult.content.length > 50) return geminiResult;
  } catch (e) { console.error("Gemini Flash failed:", e && e.message); }

  try {
    const groqResult = await callGroqCompound([{ role: "user", content: searchQuery }], true);
    if (groqResult && groqResult.content && groqResult.content.length > 50) return groqResult;
  } catch (e) { console.error("Groq Compound failed:", e && e.message); }

  if (!isNewsQuery) {
    try {
      const exaResult = await webSearchExa(searchQuery);
      if (exaResult && exaResult.content && exaResult.content.length > 40) return exaResult;
    } catch (e) { console.error("Exa MCP failed:", e && e.message); }
  }

  try {
    const rssResult = await webSearchRSS(searchQuery);
    if (rssResult && rssResult.content && rssResult.content.length > 40) return rssResult;
  } catch (e) { console.error("RSS failed:", e && e.message); }

  if (isNewsQuery) {
    try {
      const exaResult = await webSearchExa(searchQuery);
      if (exaResult && exaResult.content && exaResult.content.length > 40) return exaResult;
    } catch (e) { console.error("Exa MCP failed:", e && e.message); }
  }

  try {
    const url = "https://www.bing.com/news/search?q=" + encodeURIComponent(searchQuery) + "&format=RSS";`,
  "performWebSearchUncached"
);

// 7. Upgrade callGeminiOrGroq, orchestrator chains, callSpecificModel, callGemini, callGroqRaw, callOpenDeep, callSambaNova
replaceBetween(
  "async function callGeminiOrGroq(prompt, messages, options) {",
  '__name(callGeminiOrGroq, "callGeminiOrGroq");',
  `async function callGeminiOrGroq(prompt, messages, options) {
  const config = options || {};
  const enableWebSearch = config.webSearch !== false && config.useWebSearch !== false;
  try {
    const key = getNextKey("gemini");
    if (key) {
      const body = {
        contents: toGeminiContents(messages, prompt),
        generationConfig: {
          maxOutputTokens: config.maxTokens || CONFIG.MAX_TOKENS_GEMINI,
          temperature: config.temperature ?? 0.2,
          topP: 0.95,
          topK: 40
        }
      };
      const sysMsg = Array.isArray(messages) ? messages.find((m) => m && m.role === "system" && m.content) : null;
      if (sysMsg) body.systemInstruction = { parts: [{ text: String(sysMsg.content) }] };
      if (enableWebSearch) body.tools = [{ googleSearch: {} }];
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), config.timeout || CONFIG.MODEL_TIMEOUT);
      const response = await fetch(
        "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=" + key,
        { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: controller.signal }
      );
      clearTimeout(timeout);
      if (response.ok) {
        const data = await response.json();
        const text = extractGeminiText(data);
        if (text && text.length > 0) return { success: true, result: text, model: "gemini", sources: extractGeminiSources(data) };
      }
      if (response.status === 429 || response.status === 503) markKeyFailed("gemini", key, 60);
    }
  } catch (e) { console.log("Gemini failed, trying Groq..."); }
  try {
    const key = getNextKey("groq");
    if (key) {
      const body = {
        model: "openai/gpt-oss-120b",
        messages: messages || [{ role: "user", content: prompt }],
        temperature: config.temperature ?? 0.7,
        max_tokens: Math.min(config.maxTokens || CONFIG.MAX_TOKENS_GROQ, CONFIG.MAX_TOKENS_GROQ),
        top_p: 0.95
      };
      if (enableWebSearch) {
        body.tools = [{ type: "browser_search" }];
        body.tool_choice = "auto";
      }
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), config.timeout || CONFIG.MODEL_TIMEOUT);
      const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: { "Authorization": "Bearer " + key, "Content-Type": "application/json", "User-Agent": "Nexus-AI/8.0" },
        body: JSON.stringify(body),
        signal: controller.signal
      });
      clearTimeout(timeout);
      if (response.ok) {
        const data = await response.json();
        const text = data.choices?.[0]?.message?.content;
        if (text && text.length > 0) return { success: true, result: text, model: "groq" };
      }
      if (response.status === 429) markKeyFailed("groq", key, 60);
    }
  } catch (e) { console.log("Groq also failed"); }
  return { success: false, result: null, model: "none" };
}
__name(callGeminiOrGroq, "callGeminiOrGroq");`,
  "callGeminiOrGroq"
);

replaceBetween(
  "  if (taskType === \"code\") {",
  "  } else {\n    modelChain = [\"gemini\", \"mimo\", \"groq\", \"cerebras\", \"sambanova\"];\n  }",
  `  if (taskType === "code") {
    modelChain = ["gemini", "groq", "mimo", "cerebras", "sambanova"];
  } else if (taskType === "creative") {
    modelChain = ["gemini", "groq", "sambanova", "mimo", "cerebras"];
  } else if (priorityMode === "speed") {
    modelChain = ["groq", "gemini", "cerebras", "mimo", "sambanova"];
  } else if (priorityMode === "quality") {
    modelChain = ["gemini", "groq", "mimo", "cerebras", "sambanova"];
  } else {
    modelChain = ["gemini", "groq", "mimo", "cerebras", "sambanova"];
  }`,
  "orchestrator-chains"
);

replaceBetween(
  "async function callSpecificModel(modelName, prompt, messages, enableWebSearch) {",
  '__name(callGemini, "callGemini");',
  `async function callSpecificModel(modelName, prompt, messages, enableWebSearch) {
  const baseMsgs = Array.isArray(messages) ? messages : [];
  const hasSystem = baseMsgs.some((m) => m && m.role === "system");
  const withSystem = (msgs) => {
    if (hasSystem) return msgs;
    const onlyUserText = msgs.length === 1 && msgs[0]?.role === "user" && typeof msgs[0]?.content === "string" && msgs[0].content === prompt;
    if (onlyUserText || !prompt || typeof prompt !== "string" || prompt.length < 40) return msgs;
    return [{ role: "system", content: prompt }, ...msgs.filter((m) => m && m.role !== "system")];
  };
  switch (modelName) {
    case "gemini": return await callGemini(prompt, enableWebSearch, baseMsgs);
    case "groq": return await callGroq(withSystem(baseMsgs), enableWebSearch);
    case "mimo": return await callOpenDeep(withSystem(baseMsgs));
    case "cerebras": return await callCerebras(withSystem(baseMsgs));
    case "sambanova": return await callSambaNova(withSystem(baseMsgs));
    default: return null;
  }
}
__name(callSpecificModel, "callSpecificModel");
__name2(callSpecificModel, "callSpecificModel");
__name22(callSpecificModel, "callSpecificModel");
async function callGemini(prompt, enableWebSearch, messages) {
  const maxAttempts = 3;
  const sysMsg = Array.isArray(messages) ? messages.find((m) => m && m.role === "system" && m.content) : null;
  const contents = toGeminiContents(messages, prompt);
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const key = getNextKey("gemini");
    if (!key) return null;
    try {
      const body = {
        contents,
        generationConfig: { maxOutputTokens: CONFIG.MAX_TOKENS_GEMINI, temperature: 0.3, topP: 0.95, topK: 40 }
      };
      if (sysMsg) body.systemInstruction = { parts: [{ text: String(sysMsg.content) }] };
      if (enableWebSearch) body.tools = [{ googleSearch: {} }];
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), CONFIG.MODEL_TIMEOUT);
      const response = await fetch(
        "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=" + key,
        { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: controller.signal }
      );
      clearTimeout(timeout);
      if (response.ok) {
        const data = await response.json();
        const text = extractGeminiText(data);
        if (text) {
          const sources = extractGeminiSources(data);
          return sources.length ? { content: text, sources } : text;
        }
      }
      if (response.status === 429 || response.status === 503) {
        markKeyFailed("gemini", key, 60);
        if (attempt < maxAttempts - 1) { await new Promise((r) => setTimeout(r, 300 * (attempt + 1))); continue; }
      } else { break; }
    } catch (e) {
      if (attempt < maxAttempts - 1) { await new Promise((r) => setTimeout(r, 300 * (attempt + 1))); continue; }
    }
  }
  return null;
}
__name(callGemini, "callGemini");`,
  "callSpecificModel-callGemini"
);

replaceBetween(
  "      const body = {\n        model: \"openai/gpt-oss-120b\",\n        messages: messages.slice(-10),",
  "      if (!response.ok) {\n        const err = await response.text();\n        console.error(`\\u274C Groq Error (${response.status}):`, err);\n        if (response.status === 400 && /tool_use_failed|Tool choice is none|called a tool/i.test(err) && !forceTools) {\n          console.log(\"Groq: retrying with browser_search enabled after tool_use_failed\");\n          forceTools = true;\n          continue;\n        }",
  `      const body = {
        model: "openai/gpt-oss-120b",
        messages: messages.slice(-16),
        temperature: 0.4,
        max_tokens: CONFIG.MAX_TOKENS_GROQ,
        top_p: 0.95,
        reasoning_effort: "medium",
        stream: false
      };
      if (forceTools) {
        body.tools = [{ type: "browser_search" }];
        body.tool_choice = "auto";
      }
      const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: {
          "Authorization": \`Bearer \${key}\`,
          "Content-Type": "application/json",
          "User-Agent": "Nexus-AI/8.0"
        },
        body: JSON.stringify(body)
      });
      if (!response.ok) {
        const err = await response.text();
        console.error(\`Groq Error (\${response.status}):\`, err);`,
  "callGroqRaw"
);

replaceBetween(
  "async function callOpenDeep(messages) {",
  '__name(callOpenDeep, "callOpenDeep");',
  `async function callOpenDeep(messages) {
  const maxAttempts = 2;
  const hasSystem = Array.isArray(messages) && messages.some((m) => m && m.role === "system");
  const finalMessages = hasSystem ? messages : [
    { role: "system", content: getMasterPrompt() + "\\n\\nWhen the user asks for code: respond with correct, complete, well-structured code first; then a brief explanation." },
    ...(messages || [])
  ];
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const key = getNextKey("openrouter");
    if (!key) return null;
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), CONFIG.MODEL_TIMEOUT);
      const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        headers: {
          "Authorization": "Bearer " + key,
          "Content-Type": "application/json",
          "HTTP-Referer": CONFIG.WORKER_URL,
          "X-Title": CONFIG.APP_NAME,
          "User-Agent": "Nexus-AI/8.0"
        },
        body: JSON.stringify({
          model: "nvidia/nemotron-3.5-super-vl:free",
          messages: finalMessages,
          temperature: 0.25,
          max_tokens: CONFIG.MAX_TOKENS_MIMO
        }),
        signal: controller.signal
      });
      clearTimeout(timeout);
      if (response.ok) {
        const data = await response.json();
        const text = data.choices?.[0]?.message?.content;
        if (text) return text;
      } else if (response.status === 429) {
        markKeyFailed("openrouter", key, 60);
        continue;
      } else { return null; }
    } catch (e) { console.log("mimo/OpenRouter error:", e && e.message); }
  }
  return null;
}
__name(callOpenDeep, "callOpenDeep");`,
  "callOpenDeep"
);

replaceOnce(
  `    if (response.status === 429) {
      markKeyFailed("sambanova", key, 60);
    }
  } catch (e) {
  }
  return null;
}
__name(callSambaNova, "callSambaNova");`,
  `    if (response.status === 429) {
      markKeyFailed("sambanova", key, 60);
    } else if (!response.ok) {
      console.error("SambaNova failed:", response.status);
    }
  } catch (e) {
    console.error("SambaNova error:", e && e.message);
  }
  return null;
}
__name(callSambaNova, "callSambaNova");`,
  "callSambaNova-logging"
);

writeFileSync(path, src, "utf8");
console.log("Part 1 applied cleanly to", path);
