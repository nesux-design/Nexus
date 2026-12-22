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

// 1. Fix /health HTTP 500 Error 1101:
//    - Remove stray pasted self_test probes (`push(...)` and `auth.userId`) from handleHealthAction(env2)
//    - Pass `env2` at the `/health` route caller
replaceExact(
`    phase25_research_dx: true
  };
  // PHASE26_PEAK_BATCH self_test probes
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

  let billing = null;`,
`    phase25_research_dx: true
  };

  let billing = null;`,
  "1a. Remove stray self_test probes from handleHealthAction"
);

replaceExact(
`    if (path === "/health")
      return await handleHealthAction();`,
`    if (path === "/health")
      return await handleHealthAction(env2);`,
  "1b. Pass env2 into handleHealthAction"
);

// 2. Prevent MCP OAuth auto-probe from hijacking deep_research & comparison/conceptual queries
//    (e.g. "deep research: Cloudflare Workers vs AWS Lambda") in BOTH non-stream and stream paths.
replaceExact(
`  // PHASE_B_DAY36 — ensure MCP tools for named connectors even if catalog was empty
  // PHASE4_MEMORY_SKIP_MCP — define once for all MCP force gates
  const isMemoryUtterance = /\\b(remember|yaad\\s*rakh|memory_save|forget that)\\b/i.test(String(message||""));
  // PHASE_B_DAY46 — also when planner wrongly chose web_search (e.g. "cloudflare whoami")
  if (!isMemoryUtterance && (thinking.action === "general_chat" || thinking.action === "web_search") && typeof ensureMcpToolsForMessage === "function") {
    try {
      thinking.mcp_tools = await ensureMcpToolsForMessage(env2, auth.userId, message, thinking.mcp_tools || []);
    } catch (e) {
      console.error("ensureMcpToolsForMessage", e && e.message);
    }
  }
  // PHASE_B_DAY39 — named MCP connector => force execute_mcp so user gets reauth URL, not CLI tutorial
  // PHASE_B_DAY41 — probe even if OTHER connectors already filled mcp_tools (was skipping cloudflare oauth)
  // PHASE_B_DAY46 — override web_search when user named an MCP connector
  if (!isMemoryUtterance && (thinking.action === "general_chat" || thinking.action === "web_search") && typeof listMcpTools === "function") {`,
`  // PHASE_B_DAY36 — ensure MCP tools for named connectors even if catalog was empty
  // PHASE4_MEMORY_SKIP_MCP — define once for all MCP force gates
  const _mcpMsgLower = String(message || "").toLowerCase();
  const isMemoryUtterance = /\\b(remember|yaad\\s*rakh|memory_save|forget that)\\b/i.test(_mcpMsgLower);
  const isResearchOrCompare = body.deepResearch === true || body.mode === "deep_research" || /\\b(vs\\.?|versus|compare|comparison|difference between|deep research|research report|explain|what is|how does|tutorial|guide|pros and cons)\\b/i.test(_mcpMsgLower);
  const hasMcpAccountIntent = /\\b(my|mera|meri|mere|whoami|identity|account|profile|connected|am i connected|is \\w+ connected|authorize|list|show|fetch|get|create|update|delete|deploy|check my|read|write|send|issues|prs|pull requests|repos|repositories|workers|zones|dns|projects|deployments|tables|rows|pages|tasks|invoices|designs|dikhao|batao)\\b/i.test(_mcpMsgLower);
  const allowMcpAutoProbe = !isMemoryUtterance && (!isResearchOrCompare || /\\b(whoami|my account|mera account|am i connected|is \\w+ connected|check connection)\\b/i.test(_mcpMsgLower)) && hasMcpAccountIntent;
  // PHASE_B_DAY46 — also when planner wrongly chose web_search (e.g. "cloudflare whoami")
  if (allowMcpAutoProbe && (thinking.action === "general_chat" || thinking.action === "web_search") && typeof ensureMcpToolsForMessage === "function") {
    try {
      thinking.mcp_tools = await ensureMcpToolsForMessage(env2, auth.userId, message, thinking.mcp_tools || []);
    } catch (e) {
      console.error("ensureMcpToolsForMessage", e && e.message);
    }
  }
  // PHASE_B_DAY39 — named MCP connector => force execute_mcp only when user wants live account/tool action (not research/vs)
  // PHASE_B_DAY41 — probe even if OTHER connectors already filled mcp_tools (was skipping cloudflare oauth)
  // PHASE_B_DAY46 — override web_search when user named an MCP connector with account intent
  if (allowMcpAutoProbe && (thinking.action === "general_chat" || thinking.action === "web_search") && typeof listMcpTools === "function") {`,
  "2a. Guard non-stream MCP auto-probe against deep_research / comparison hijacks"
);

replaceExact(
`  if ((thinking.action === "general_chat" || thinking.action === "web_search") && thinking.mcp_tools && thinking.mcp_tools.length && typeof matchMcpFromMessage === "function") {`,
`  if (allowMcpAutoProbe && (thinking.action === "general_chat" || thinking.action === "web_search") && thinking.mcp_tools && thinking.mcp_tools.length && typeof matchMcpFromMessage === "function") {`,
  "2b. Guard non-stream matchMcpFromMessage force-route"
);

replaceExact(
`          // PHASE_B_DAY36 — fill tools if catalog empty but user named a connector
          if (typeof ensureMcpToolsForMessage === "function") {
            mcpTools = await ensureMcpToolsForMessage(env2, userId, message, mcpTools);
          }
          // PHASE_B_DAY40 — stream parity: named connector oauth probe
          // PHASE_B_DAY41 — probe even if other MCP tools already loaded
          let streamForcedConnector = null;
          let streamForcedTool = null;
          if (typeof listMcpTools === "function") {`,
`          // Guard stream MCP auto-probe against deep_research & comparison/conceptual questions
          const _streamMcpMsg = String(message || "").toLowerCase();
          const _streamIsResearch = options.deepResearch === true || /\\b(vs\\.?|versus|compare|comparison|difference between|deep research|research report|explain|what is|how does|tutorial|guide|pros and cons)\\b/i.test(_streamMcpMsg);
          const _streamHasAccountIntent = /\\b(my|mera|meri|mere|whoami|identity|account|profile|connected|am i connected|is \\w+ connected|authorize|list|show|fetch|get|create|update|delete|deploy|check my|read|write|send|issues|prs|pull requests|repos|repositories|workers|zones|dns|projects|deployments|tables|rows|pages|tasks|invoices|designs|dikhao|batao)\\b/i.test(_streamMcpMsg);
          const _streamAllowMcpProbe = (! _streamIsResearch || /\\b(whoami|my account|mera account|am i connected|is \\w+ connected|check connection)\\b/i.test(_streamMcpMsg)) && _streamHasAccountIntent;
          // PHASE_B_DAY36 — fill tools if catalog empty but user named a connector
          if (_streamAllowMcpProbe && typeof ensureMcpToolsForMessage === "function") {
            mcpTools = await ensureMcpToolsForMessage(env2, userId, message, mcpTools);
          }
          // PHASE_B_DAY40 — stream parity: named connector oauth probe
          // PHASE_B_DAY41 — probe even if other MCP tools already loaded
          let streamForcedConnector = null;
          let streamForcedTool = null;
          if (_streamAllowMcpProbe && typeof listMcpTools === "function") {`,
  "2c. Guard stream MCP auto-probe against deep_research / comparison hijacks"
);

// 3. Fix reminders list hitting Cloudflare KV daily list() quota limit by using a per-user index key
replaceExact(
`  await env2.KV.put("reminder:" + reminderId, JSON.stringify({
    id: reminderId,
    userId,
    message,
    time: reminderTime,
    createdAt: Date.now()
  }), { expirationTtl: minutes * 60 + 3600 });`,
`  const reminderRecord = {
    id: reminderId,
    userId,
    message,
    time: reminderTime,
    createdAt: Date.now()
  };
  await env2.KV.put("reminder:" + reminderId, JSON.stringify(reminderRecord), { expirationTtl: minutes * 60 + 3600 });
  try {
    const idxKey = "reminders:user:" + userId;
    const existing = (await env2.KV.get(idxKey, { type: "json" })) || [];
    const nowMs = Date.now();
    const cleaned = (Array.isArray(existing) ? existing : []).filter((r) => r && r.id && r.id !== reminderId && (!r.time || r.time > nowMs - 86400000));
    cleaned.push(reminderRecord);
    cleaned.sort((a, b) => (a.time || 0) - (b.time || 0));
    await env2.KV.put(idxKey, JSON.stringify(cleaned.slice(-100)));
  } catch (_) {}`,
  "3a. Maintain per-user reminder KV index in setQuantumReminder"
);

replaceExact(
`      if (body.list === true || body.action === "reminders_list") {
        try {
          const list = await env2.KV.list({ prefix: "reminder:" });
          const items = [];
          for (const key of (list.keys || []).slice(0, 50)) {
            const raw = await env2.KV.get(key.name, { type: "json" });
            if (raw && raw.userId === auth.userId) items.push(raw);
          }
          items.sort((a, b) => (a.time || 0) - (b.time || 0));
          return jsonResponse({ success: true, reminders: items, total: items.length, schemaVersion: 2 });
        } catch (e) {
          return apiError("REMINDER_LIST_FAILED", e && e.message ? e.message : "list failed", 500);
        }
      }`,
`      if (body.list === true || body.action === "reminders_list") {
        try {
          const idxKey = "reminders:user:" + auth.userId;
          const indexed = await env2.KV.get(idxKey, { type: "json" });
          if (Array.isArray(indexed)) {
            const nowMs = Date.now();
            const items = indexed.filter((r) => r && r.id && (!r.time || r.time > nowMs - 86400000));
            items.sort((a, b) => (a.time || 0) - (b.time || 0));
            return jsonResponse({ success: true, reminders: items, total: items.length, source: "index", schemaVersion: 2 });
          }
          try {
            const list = await env2.KV.list({ prefix: "reminder:" });
            const items = [];
            for (const key of (list.keys || []).slice(0, 50)) {
              const raw = await env2.KV.get(key.name, { type: "json" });
              if (raw && raw.userId === auth.userId) items.push(raw);
            }
            items.sort((a, b) => (a.time || 0) - (b.time || 0));
            await env2.KV.put(idxKey, JSON.stringify(items.slice(-100)));
            return jsonResponse({ success: true, reminders: items, total: items.length, source: "kv_scan", schemaVersion: 2 });
          } catch (listErr) {
            const msg = String((listErr && listErr.message) || "");
            if (/limit exceeded/i.test(msg)) {
              return jsonResponse({ success: true, reminders: [], total: 0, source: "index_empty", warning: "KV daily list quota exceeded; newly created reminders are indexed without KV.list().", schemaVersion: 2 });
            }
            throw listErr;
          }
        } catch (e) {
          return apiError("REMINDER_LIST_FAILED", e && e.message ? e.message : "list failed", 500);
        }
      }`,
  "3b. Read reminders from per-user KV index before KV.list() fallback"
);

// 4. Clean leaked raw citation tokens like 【1†L4-L8】 from web search responses
replaceExact(
`  const normalizedSources = normalizeWebSources(webSources);
  const presentation = buildPresentationHint(response, normalizedSources, artifact, relatedQuestions);`,
`  if (typeof response === "string") {
    response = response.replace(/\\u3010[^\\u3011]*\\u3011/g, "").replace(/[ \\t]+\\n/g, "\\n").replace(/ {2,}(?=[.,;:!?])/g, "").trim();
  }
  const normalizedSources = normalizeWebSources(webSources);
  const presentation = buildPresentationHint(response, normalizedSources, artifact, relatedQuestions);`,
  "4a. Strip raw 【...】 citation tokens in quantumResponse"
);

replaceExact(
`    const sourceList = normalizeWebSources(metadata && metadata.sources);
    let streamArtifact = null;`,
`    if (typeof fullResponse === "string") {
      fullResponse = fullResponse.replace(/\\u3010[^\\u3011]*\\u3011/g, "").replace(/[ \\t]+\\n/g, "\\n").replace(/ {2,}(?=[.,;:!?])/g, "").trim();
    }
    const sourceList = normalizeWebSources(metadata && metadata.sources);
    let streamArtifact = null;`,
  "4b. Strip raw 【...】 citation tokens in quantumStreaming completion"
);

// 5. Improve Wikimedia Commons User-Agent & return diagnostic error details for real_photo_probe
replaceExact(
`    const ovRes = await fetch(ovUrl, {
      headers: { "User-Agent": "NexusAI/8.1 (real-photo; +https://nexus-a1.apikeyakhilka.workers.dev)", "Accept": "application/json" }
    });`,
`    const ovRes = await fetch(ovUrl, {
      headers: { "User-Agent": "NexusAI/8.2 (+https://nexus-a1.apikeyakhilka.workers.dev)", "Accept": "application/json" },
      signal: AbortSignal.timeout(8000)
    });`,
  "5a. Add timeout to Openverse fetch"
);

replaceExact(
`    const wmRes = await fetch(wmUrl, {
      headers: { "User-Agent": "NexusAI/8.1 (research; contact nexus)", "Accept": "application/json" }
    });`,
`    const wmRes = await fetch(wmUrl, {
      headers: { "User-Agent": "NexusAI/8.2 (+https://nexus-a1.apikeyakhilka.workers.dev; apikeyakhilka@gmail.com)", "Accept": "application/json" },
      signal: AbortSignal.timeout(8000)
    });`,
  "5b. Use policy-compliant Wikimedia User-Agent + timeout"
);

replaceExact(
`      const photos = await unifiedRealPhotoSearch("Taj Mahal", { per_page: 2 });
      push("real_photo_probe", !!(photos && photos.success && photos.photos && photos.photos.length), photos && photos.source);`,
`      const photos = await unifiedRealPhotoSearch("Taj Mahal", { per_page: 2 });
      push("real_photo_probe", !!(photos && photos.success && photos.photos && photos.photos.length), (photos && (photos.source || photos.error)) || "no_source");`,
  "5c. Show diagnostic detail when real_photo_probe fails"
);

// 6. Support self-hosted SANDBOX_PISTON_URL and return clear HTTP 503 when public Piston is whitelist-only
replaceExact(
`  try {
    const res = await fetch("https://emkc.org/api/v2/piston/execute", {`,
`  const pistonBase = String(env2.SANDBOX_PISTON_URL || "https://emkc.org/api/v2/piston").replace(/\\/+$/, "");
  if (env2.SANDBOX_PISTON_URL && !publicHttps(pistonBase)) {
    return apiError("RUNNER_URL_BLOCKED", "SANDBOX_PISTON_URL must be public https", 400);
  }
  try {
    const res = await fetch(pistonBase + "/execute", {`,
  "6a. Support custom SANDBOX_PISTON_URL for code execution"
);

replaceExact(
`    payload = await res.json();
    if (!res.ok) return apiError("SANDBOX_FAILED", payload && payload.message ? payload.message : "execute failed", 502);`,
`    payload = await res.json();
    if (!res.ok) {
      const msg = payload && payload.message ? payload.message : "execute failed";
      if (/whitelist only/i.test(String(msg))) {
        return apiError("SANDBOX_RUNNER_REQUIRED", "Public Piston execute API is whitelist-only. Set worker secret SANDBOX_RUNNER_URL or SANDBOX_PISTON_URL (self-hosted Piston) to enable live code execution.", 503);
      }
      return apiError("SANDBOX_FAILED", msg, 502);
    }`,
  "6b. Return clear 503 SANDBOX_RUNNER_REQUIRED for public Piston whitelist block"
);

fs.writeFileSync(path, src, "utf8");
console.log("All smoke fixes applied cleanly to", path);
