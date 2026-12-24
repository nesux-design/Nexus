/**
 * NEXUS Council, Live Action Cards v2 & Web Workspace Console:
 *   #7  4-Agent Debate / Council (Fact-Checker + Logic/Code + Contrarian -> Coordinator)
 *   #10 Real-Data Action Cards v2 (OSM Nominatim Places + Wikivoyage Travel + Multi-Store Shopping + Cache)
 *   #40 Interactive Zero-CDN Web Console (/app) + Typed API Manifest (/api/manifest)
 */

import {
  nowIso, uid, userOk, jsonRes, errRes, safeParseJson,
  safeUrl, sanitizeText, escapeHtml
} from "./utils.js";
import { listCanonicalPlans, CREDIT_COSTS } from "./premium-admin-security.js";

// ═══════════════════════════════════════════════════════════════════════════
// #7 4-AGENT DEBATE / COUNCIL (Grok 4.20 / Perplexity Model Council style)
// ═══════════════════════════════════════════════════════════════════════════

export async function handleCouncilAction(env, auth, body, deps) {
  const question = sanitizeText(body.question || body.message || body.prompt || body.query || "", 4000);
  if (!question) return errRes("QUESTION_REQUIRED", "question or message is required", 400);

  let searchContext = "";
  let sources = [];
  if (body.useWebSearch !== false && deps.search) {
    try {
      const sr = await deps.search(question.slice(0, 140));
      if (sr?.content) searchContext = String(sr.content).slice(0, 4000);
      if (Array.isArray(sr?.sources)) sources = sr.sources.slice(0, 8);
    } catch {}
  }

  const webBlock = searchContext ? `\n\nLive web evidence:\n${searchContext}` : "";
  const agentsSpec = [
    {
      role: "fact_checker", label: "Fact-Checker", modelHint: "gemini",
      sys: "You are a strict fact-checker. Verify claims, numbers, dates, and URLs strictly against evidence. Flag anything unverified or stale. Keep it under 180 words."
    },
    {
      role: "logic_architect", label: "Logic & Code Architect", modelHint: "groq",
      sys: "You are a rigorous systems & logic specialist. Break down reasoning, math, tradeoffs, and exact technical implementation steps. Keep it under 180 words."
    },
    {
      role: "contrarian", label: "Contrarian / Devil's Advocate", modelHint: "sambanova",
      sys: "You challenge assumptions, hidden failure modes, biases, cost traps, and hype. Offer the strongest counter-argument. Keep it under 180 words."
    }
  ];

  // Run all 3 specialist agents in parallel with graceful fallback
  const agentResults = await Promise.all(agentsSpec.map(async (ag) => {
    const prompt = `${ag.sys}\n\nQuestion: ${question}${webBlock}`;
    try {
      const out = await deps.runLLM(prompt, [
        { role: "system", content: ag.sys },
        { role: "user", content: `${question}${webBlock}` }
      ], { webSearch: false, priority: "balanced", modelPreference: ag.modelHint });
      return { role: ag.role, label: ag.label, model: out?.model || ag.modelHint, perspective: sanitizeText(out?.response || "", 2000) };
    } catch (e) {
      return { role: ag.role, label: ag.label, model: "unavailable", perspective: `Agent skipped: ${e?.message || "timeout"}` };
    }
  }));

  const debateText = agentResults.map((a) => `### ${a.label} (${a.model})\n${a.perspective}`).join("\n\n");
  const coordPrompt = `You are the Council Coordinator. Synthesize the 3 independent agent perspectives below into ONE high-trust, crystal-clear answer. Resolve disagreements explicitly instead of hand-waving.\n\nQuestion: ${question}${webBlock}\n\nAgent perspectives:\n${debateText}\n\nReturn ONLY valid JSON:\n{"consensus":"complete markdown answer (concise, authoritative, well-structured)","disagreements":["point where agents differed"],"keyTakeaways":["bullet 1","bullet 2","bullet 3"],"confidence":0.0-1.0}`;

  const coordOut = await deps.runLLM(coordPrompt, [{ role: "user", content: coordPrompt }], { webSearch: false, priority: "quality" });
  const parsed = safeParseJson(coordOut?.response, null);
  const consensus = parsed?.consensus || String(coordOut?.response || debateText);
  const disagreements = Array.isArray(parsed?.disagreements) ? parsed.disagreements.slice(0, 6) : [];
  const keyTakeaways = Array.isArray(parsed?.keyTakeaways) ? parsed.keyTakeaways.slice(0, 6) : [];
  const confidence = typeof parsed?.confidence === "number" ? Math.max(0, Math.min(1, parsed.confidence)) : 0.82;

  return jsonRes({
    success: true,
    action: "council",
    question,
    response: consensus,
    consensus,
    agents: agentResults,
    disagreements,
    keyTakeaways,
    confidence,
    coordinatorModel: coordOut?.model || "auto",
    sources,
    presentation: { version: 1, kind: "council", features: { hasCouncil: true, agentCount: agentResults.length } },
    schemaVersion: 2
  });
}

// ═══════════════════════════════════════════════════════════════════════════
// #10 REAL-DATA RICH ACTION CARDS v2 (OSM Nominatim + Wikivoyage + Multi-Store)
// ═══════════════════════════════════════════════════════════════════════════

async function fetchRealPlacesOsm(query, location = "") {
  const q = location ? `${query} ${location}` : query;
  const headers = { "User-Agent": "NEXUS-AI-Worker/2.5 (places-enrichment)" };
  const [nomRes, phoRes] = await Promise.allSettled([
    fetch(`https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&limit=6&q=${encodeURIComponent(q)}`, { headers }).then((r) => r.ok ? r.json() : []).catch(() => []),
    fetch(`https://photon.komoot.io/api/?limit=6&q=${encodeURIComponent(q)}`, { headers }).then((r) => r.ok ? r.json() : null).catch(() => null)
  ]);

  const results = [];
  const seen = new Set();
  const pushPlace = (place) => {
    if (!place?.name || !Number.isFinite(place.lat) || !Number.isFinite(place.lon)) return;
    const key = `${place.name.toLowerCase().trim()}:${place.lat.toFixed(3)}:${place.lon.toFixed(3)}`;
    if (seen.has(key)) return;
    seen.add(key);
    results.push(place);
  };

  const nomArr = nomRes.status === "fulfilled" && Array.isArray(nomRes.value) ? nomRes.value : [];
  for (let i = 0; i < nomArr.length; i++) {
    const p = nomArr[i];
    const lat = Number(p.lat), lon = Number(p.lon);
    pushPlace({
      id: `osm-${p.place_id || i}`,
      name: String(p.name || (p.display_name || "").split(",")[0] || query).trim(),
      category: String(p.type || p.class || "place").replace(/_/g, " "),
      address: String(p.display_name || ""),
      lat, lon,
      foundOn: "OpenStreetMap",
      verified: true,
      mapsUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${lat},${lon}`)}`,
      osmUrl: `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=16/${lat}/${lon}`
    });
  }

  const phoFeats = phoRes.status === "fulfilled" && Array.isArray(phoRes.value?.features) ? phoRes.value.features : [];
  for (let i = 0; i < phoFeats.length; i++) {
    const f = phoFeats[i];
    const coords = f?.geometry?.coordinates;
    if (!Array.isArray(coords) || coords.length < 2) continue;
    const lon = Number(coords[0]), lat = Number(coords[1]);
    const pr = f.properties || {};
    const name = String(pr.name || pr.street || query).trim();
    const addrParts = [pr.street, pr.district, pr.city, pr.state, pr.country].filter(Boolean);
    pushPlace({
      id: `photon-${pr.osm_id || i}`,
      name,
      category: String(pr.osm_value || pr.osm_key || "place").replace(/_/g, " "),
      address: addrParts.join(", ") || location || "",
      lat, lon,
      foundOn: "Photon (OSM)",
      verified: true,
      mapsUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${lat},${lon}`)}`,
      osmUrl: `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=16/${lat}/${lon}`
    });
  }

  return results.slice(0, 6);
}

async function fetchRealTravelWiki(destination) {
  const clean = encodeURIComponent(String(destination || "").trim().replace(/\s+/g, "_"));
  const urls = [
    `https://en.wikivoyage.org/api/rest_v1/page/summary/${clean}`,
    `https://en.wikipedia.org/api/rest_v1/page/summary/${clean}`
  ];
  for (const u of urls) {
    try {
      const r = await fetch(u, { headers: { "User-Agent": "NEXUS-AI-Worker/2.0 (travel-enrichment)" } });
      if (!r.ok) continue;
      const d = await r.json();
      if (d?.extract) {
        return {
          title: d.title || destination,
          extract: String(d.extract).slice(0, 700),
          source: u.includes("wikivoyage") ? "Wikivoyage" : "Wikipedia",
          url: safeUrl(d.content_urls?.desktop?.page) || u,
          thumbnail: safeUrl(d.thumbnail?.source) || null
        };
      }
    } catch {}
  }
  return null;
}

function buildMultiStoreLinks(productName) {
  const q = encodeURIComponent(String(productName || "").trim());
  return [
    { store: "Amazon India", url: `https://www.amazon.in/s?k=${q}` },
    { store: "Flipkart", url: `https://www.flipkart.com/search?q=${q}` },
    { store: "Croma", url: `https://www.croma.com/searchB?q=${q}%3Arelevance` }
  ];
}

export async function handleActionCardV2(env, auth, body, deps) {
  const query = sanitizeText(body.query || body.product || body.message || "", 300);
  if (!query) return errRes("QUERY_REQUIRED", "query is required", 400);
  const reqType = String(body.type || body.cardType || body.kind || "shopping").toLowerCase();
  const type = ["shopping", "places", "travel", "compare"].includes(reqType) ? reqType : "shopping";
  const location = sanitizeText(body.location || "", 120);
  const budget = body.budget ? String(body.budget) : "";
  const cacheKey = `cardv2:${type}:${query.toLowerCase()}:${location.toLowerCase()}:${budget}`.slice(0, 180);

  if (body.noCache !== true && env?.KV) {
    const cached = await env.KV.get(cacheKey, { type: "json" }).catch(() => null);
    if (cached?.card) return jsonRes({ ...cached, cached: true, schemaVersion: 2 });
  }

  let realPlaces = [];
  let wikiTravel = null;
  let searchText = "";
  let sources = [];
  const dataSourcesUsed = [];

  await Promise.all([
    (async () => {
      if (type === "places") {
        realPlaces = await fetchRealPlacesOsm(query, location);
        if (realPlaces.length) {
          const srcs = [...new Set(realPlaces.map((p) => p.foundOn).filter(Boolean))];
          dataSourcesUsed.push(...srcs);
        }
      }
    })(),
    (async () => {
      if (type === "travel") {
        wikiTravel = await fetchRealTravelWiki(location || query);
        if (wikiTravel) dataSourcesUsed.push(wikiTravel.source);
      }
    })(),
    (async () => {
      if (body.useWebSearch !== false && deps.search) {
        try {
          const sq = type === "shopping" ? `best ${query} ${budget ? "under INR " + budget : ""} india price specs reviews`
            : type === "places" ? `${query} ${location} ratings timings best`
              : type === "travel" ? `${location || query} travel guide hotels budget best time`
                : `${query} comparison specs pros cons`;
          const sr = await deps.search(sq);
          if (sr?.content) { searchText = String(sr.content).slice(0, 4500); dataSourcesUsed.push("Live Web Search"); }
          if (Array.isArray(sr?.sources)) sources = sr.sources.slice(0, 6);
        } catch {}
      }
    })()
  ]);

  let card = null;
  if (type === "places" && realPlaces.length) {
    card = {
      id: uid("card"), type: "places", title: `Places: ${query}${location ? " in " + location : ""}`,
      location, items: realPlaces, dataSourcesUsed, sources, verified: true, createdAt: nowIso()
    };
  } else {
    const prompt = `Build a high-signal verified ${type} card using real context below (never fabricate ratings or URLs).
Query: ${query}
${location ? `Location: ${location}` : ""}
${budget ? `Budget: INR ${budget}` : ""}
${wikiTravel ? `\nVerified Destination Guide (${wikiTravel.source}): ${wikiTravel.extract}` : ""}
${searchText ? `\nWeb snippets:\n${searchText}` : ""}

Return ONLY valid JSON:
${type === "shopping"
      ? `{"title":"...","currency":"INR","items":[{"name":"...","price":"INR ...","rating":4.5,"valueScore":88,"pros":["..."],"cons":["..."],"pairsWellWith":["..."],"bestFor":"..."}],"budgetTip":"..."}`
      : type === "travel"
        ? `{"title":"...","destination":"...","overview":"...","bestSeason":"...","items":[{"kind":"attraction|hotel|food|tip","name":"...","priceRange":"...","highlights":["..."]}],"tips":["..."]}`
        : type === "compare"
          ? `{"title":"...","options":["A","B"],"criteria":[{"name":"...","scores":["...","..."],"winner":0,"weight":1}],"verdict":"...","bestOverall":0}`
          : `{"title":"...","items":[{"name":"...","category":"...","address":"...","highlights":["..."]}]}`}`;

    const aiOut = await deps.runLLM(prompt, [{ role: "user", content: prompt }], { webSearch: false, priority: "quality" });
    card = safeParseJson(aiOut?.response, null) || { title: `${type}: ${query}`, items: [{ name: query, highlights: [searchText.slice(0, 200) || "Check links below"] }] };
    card.id = uid("card");
    card.type = type;
    card.createdAt = nowIso();
    card.sources = sources;
    card.dataSourcesUsed = dataSourcesUsed;
    if (type === "shopping" && Array.isArray(card.items)) {
      card.items = card.items.slice(0, 6).map((it, idx) => ({
        ...it,
        id: it.id || `shop-${idx + 1}`,
        stores: buildMultiStoreLinks(it.name || query),
        url: `https://www.amazon.in/s?k=${encodeURIComponent(it.name || query)}`
      }));
    }
    if (type === "travel" && wikiTravel) {
      card.verifiedOverview = wikiTravel.extract;
      card.guideUrl = wikiTravel.url;
      card.thumbnail = wikiTravel.thumbnail;
    }
  }

  const md = `## ${card.title}\n` + (card.items || []).slice(0, 5).map((it) => {
    const line = `- **${it.name}**` + (it.price ? ` — ${it.price}` : it.address ? ` — ${it.address}` : "");
    const link = it.mapsUrl ? ` · [Maps](${it.mapsUrl})` : it.url ? ` · [Buy](${it.url})` : "";
    return line + link;
  }).join("\n") + (card.budgetTip ? `\n\n> ${card.budgetTip}` : "");

  const payload = {
    success: true, action: "action_card", card, cards: [card], response: md,
    dataSourcesUsed, cached: false,
    presentation: { version: 2, kind: "action_card", cardType: type, features: { hasCards: true, liveVerified: dataSourcesUsed.length > 0 } }
  };
  if (env?.KV && dataSourcesUsed.length) {
    await env.KV.put(cacheKey, JSON.stringify(payload), { expirationTtl: 3600 }).catch(() => {});
  }
  return jsonRes({ ...payload, schemaVersion: 2 });
}

// ═══════════════════════════════════════════════════════════════════════════
// #40 MANIFEST + INTERACTIVE ZERO-CDN WEB COMMAND CONSOLE (GET /app)
// ═══════════════════════════════════════════════════════════════════════════

export function buildFeaturesManifest(workerBase = "https://nexus-a1.apikeyakhilka.workers.dev") {
  return {
    name: "NEXUS AI",
    version: "v3.0-apex",
    baseUrl: workerBase,
    consoleUrl: `${workerBase}/app`,
    plans: listCanonicalPlans(),
    creditCosts: CREDIT_COSTS,
    auth: {
      userAuth: ["Authorization: Bearer <supabase_jwt>", "X-API-Key + X-User-ID (legacy/dev)"],
      adminAuth: ["X-Admin-Secret (constant-time + 5-fail IP lockout)", "X-Admin-Token (short-lived HMAC, revocable)", "Verified Supabase Admin JWT"],
      note: "X-User-ID alone can NEVER grant admin privileges."
    },
    endpoints: {
      chat: "/chat",
      api: "/api",
      voiceChat: "/voice-chat",
      appConsole: "/app",
      manifest: "/api/manifest",
      wikiPublic: "/wiki/<token>",
      docExport: "/doc/<token>",
      audioStudio: "/audio/<token>",
      artifactState: "/artifact-state/<id>",
      telegramWebhook: "/telegram/events",
      razorpayWebhook: "/billing/razorpay/webhook"
    },
    actions: {
      core: ["chat", "deep_research", "deeper_search", "big_brain", "council", "verify_citations", "clarify", "flashcards", "quiz", "code_edit", "capabilities_search", "capability_schema", "regenerate_variants"],
      apexTools: ["smart_calc", "dev_tools", "prompt_enhance", "prompt_templates", "answer_feedback", "router_insights", "focus_session", "chat_export"],
      bots: ["bot_create", "bot_update", "bot_list", "bot_get", "bot_history", "bot_rollback", "bot_chat", "bot_handoff", "bot_delete"],
      wiki: ["wiki_create", "wiki_update", "wiki_refresh", "wiki_list", "wiki_get", "wiki_rollback", "wiki_share", "wiki_delete"],
      cards: ["action_card", "card_react", "card_saved_list", "shopping"],
      memory: ["memory_save", "memory_list", "memory_forget", "memory_settings_get", "memory_settings_update", "memory_update", "memory_pin", "memory_pause", "memory_search", "memory_clear", "memory_export", "dream_run", "dream_status", "dream_reports", "dream_review"],
      skillsAndPacks: ["skill_save", "skill_list", "skill_get", "skill_delete", "skill_run", "skill_history", "skill_diff", "skill_rollback", "skill_export", "skill_import", "skill_match", "agent_packs_list", "agent_pack_get", "agent_pack_run", "agent_pack_install"],
      agents: ["outcome_run", "outcome_create", "outcome_list", "outcome_get", "outcome_retry", "outcome_delete", "dispatch_create", "dispatch_list", "dispatch_get", "dispatch_tick", "dispatch_steer", "dispatch_pause", "dispatch_resume", "dispatch_cancel", "dispatch_delete", "workflow_create", "workflow_list", "workflow_run", "approvals_list", "approval_decide"],
      collabAndDocs: ["project_create", "project_invite_create", "project_invite_join", "project_shared_list", "project_members_list", "group_thread_create", "group_thread_send", "rag_index", "rag_search", "rag_parse_preview", "rag_query_table", "doc_export"],
      mediaAndApps: ["artifact_studio", "artifact_live_create", "artifact_live_list", "artifact_live_share", "image_generate", "image_edit_v2", "tts_speak", "audio_overview", "audio_sfx", "voice_notes"],
      discovery: ["pulse_settings", "pulse_generate", "pulse_feed", "pulse_feedback", "app_discover", "app_action_confirm", "briefing_create", "briefing_inbox"],
      billingAndAdmin: ["credits_balance", "premium_status", "premium_plans", "billing_create", "billing_confirm", "admin_token_issue", "admin_token_revoke", "admin_security_events", "admin_grant_credits", "admin_set_feature_flag", "admin_audit_list", "premium_verify"]
    }
  };
}

export function renderWebConsoleHtml() {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>NEXUS AI Studio</title>
<style>
*{box-sizing:border-box}
:root{--bg:#060913;--surface:#0c1222;--card:#11192e;--border:#1e2b45;--text:#e6ecf8;--muted:#8da0c2;--pri:#6366f1;--pri2:#4f46e5;--ok:#10b981;--warn:#f59e0b;--err:#ef4444}
body{margin:0;background:radial-gradient(circle at top right,#161d3a 0%,var(--bg) 48%);color:var(--text);font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;display:flex;flex-direction:column;min-height:100vh}
header{position:sticky;top:0;z-index:20;display:flex;align-items:center;justify-content:space-between;padding:10px 16px;background:rgba(8,12,24,.92);backdrop-filter:blur(12px);border-bottom:1px solid var(--border);gap:10px;flex-wrap:wrap}
.brand{font-weight:800;letter-spacing:.05em;background:linear-gradient(90deg,#a5b4fc,#38bdf8);-webkit-background-clip:text;color:transparent;font-size:16px}
.badge{font-size:10px;padding:2px 7px;border-radius:99px;background:#1e293b;color:#93c5fd;border:1px solid #334155;margin-left:6px;vertical-align:middle}
.tabs{display:flex;gap:5px;flex-wrap:wrap}
button,input,select,textarea{background:var(--surface);color:var(--text);border:1px solid #2b3a59;border-radius:10px;padding:9px 12px;font-size:13px;outline:none}
input:focus,textarea:focus,select:focus{border-color:var(--pri)}
button{cursor:pointer;font-weight:600;transition:.15s}
button:hover{border-color:#4b608e}
button.pri{background:linear-gradient(135deg,var(--pri),var(--pri2));border-color:transparent;color:#fff}
button.tab{padding:7px 11px;font-size:12px;background:transparent;border-color:transparent;color:var(--muted)}
button.tab.act{background:#18233d;border-color:#435580;color:#fff}
main{max-width:1040px;width:100%;margin:0 auto;padding:16px;flex:1}
.panel{display:none}.panel.act{display:block}
.card{background:rgba(17,25,46,.88);border:1px solid var(--border);border-radius:16px;padding:16px;margin-bottom:14px}
.card h3{margin:0 0 10px;font-size:15px}
.row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.out{white-space:pre-wrap;background:#070c18;border:1px solid var(--border);border-radius:12px;padding:12px;margin-top:10px;font-size:13px;line-height:1.58;max-height:460px;overflow:auto}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px}
.mini{background:#0b1223;border:1px solid var(--border);border-radius:12px;padding:12px}
.muted{color:var(--muted);font-size:12px}
.bar{height:8px;background:#1e293b;border-radius:99px;overflow:hidden;margin-top:6px}
.bar>i{display:block;height:100%;background:linear-gradient(90deg,#6366f1,#38bdf8);border-radius:99px}
.bar.warn>i{background:linear-gradient(90deg,#f59e0b,#ef4444)}
.pill{display:inline-block;padding:3px 8px;border-radius:99px;font-size:11px;background:#172544;color:#bfdbfe;margin:2px 4px 2px 0;text-decoration:none}
.pill:hover{background:#243866}
.toast{position:fixed;bottom:16px;right:16px;background:#111c36;border:1px solid var(--pri);color:#fff;padding:10px 14px;border-radius:10px;font-size:12px;display:none;z-index:50;box-shadow:0 8px 24px rgba(0,0,0,.4)}
a{color:#7dd3fc}
</style></head><body>
<header>
  <div><span class="brand">⚡ NEXUS AI</span><span class="badge">v3.0 Apex Studio</span></div>
  <div class="tabs">
    <button class="tab act" onclick="tab('chat',this)">Chat / Council</button>
    <button class="tab" onclick="tab('tools',this)">Apex Tools</button>
    <button class="tab" onclick="tab('cards',this)">Cards & Wiki</button>
    <button class="tab" onclick="tab('agents',this)">Agents & Memory</button>
    <button class="tab" onclick="tab('studio',this)">Docs & Audio</button>
    <button class="tab" onclick="tab('plans',this)">Quotas & Plans</button>
    <button class="tab" onclick="tab('setup',this)">Auth</button>
  </div>
</header>
<main>
  <section id="p-chat" class="panel act">
    <div class="card">
      <div class="row">
        <select id="chatMode">
          <option value="chat">Standard Chat</option>
          <option value="council">4-Agent Council</option>
          <option value="big_brain">Big Brain (xhigh)</option>
          <option value="deeper_search">Deeper Search</option>
          <option value="deep_research">Deep Research</option>
        </select>
        <input id="chatMsg" placeholder="Ask anything, @bot, or @app..." style="flex:1;min-width:220px" onkeydown="if(event.key==='Enter')runChat()">
        <button class="pri" onclick="runChat()">Send</button>
      </div>
      <div id="chatOut" class="out">Ready. Set User ID in Auth for personal memory, Dreaming, and rolling 5h quotas.</div>
      <div id="chatActions" class="row" style="margin-top:8px;display:none">
        <button onclick="sendFeedback('up')">👍 Helpful</button>
        <button onclick="sendFeedback('down')">👎 Improve</button>
        <button onclick="copyLastChat()">Copy</button>
        <button onclick="quickExport('pdf')">Export PDF</button>
        <button onclick="quickExport('xlsx')">Export Excel</button>
        <button onclick="quickFollow('podcast')">2-Host Podcast</button>
        <button onclick="quickFollow('council')">Verify w/ Council</button>
        <button onclick="quickFollow('variants')">3 Tones</button>
      </div>
      <div id="chatQuickOut" style="margin-top:8px"></div>
      <div id="councilGrid" class="grid" style="margin-top:10px"></div>
    </div>
  </section>

  <section id="p-tools" class="panel">
    <div class="card">
      <h3>Live Capability Discovery (72+ Superpowers)</h3>
      <div class="row">
        <input id="capQ" placeholder="Search capabilities (e.g. podcast, excel, jwt, tax, wiki)..." style="flex:1;min-width:200px" onkeydown="if(event.key==='Enter')runCapSearch()">
        <button class="pri" onclick="runCapSearch()">Search</button>
      </div>
      <div id="capOut" class="out" style="display:none"></div>
    </div>
    <div class="card">
      <h3>Prompt Studio (Enhancer &amp; 12 India-First Templates)</h3>
      <div class="row">
        <select id="ptSel" onchange="pickTemplate()" style="max-width:240px"><option value="">Load a template...</option></select>
        <select id="peTarget"><option value="chat">Chat</option><option value="coding">Coding</option><option value="writing">Writing</option><option value="research">Research</option><option value="image">Image</option></select>
        <button class="pri" onclick="runPromptEnhance()">Enhance Prompt</button>
      </div>
      <textarea id="peIn" rows="3" style="width:100%;margin-top:8px" placeholder="Type a rough idea to turn into a structured mega-prompt..."></textarea>
      <div id="peOut" class="out" style="display:none"></div>
    </div>
    <div class="grid">
      <div class="card">
        <h3>India Finance &amp; FX Calculator</h3>
        <div class="row">
          <select id="calcMode" onchange="syncCalcHint()">
            <option value="emi">Loan EMI</option>
            <option value="sip">SIP Wealth</option>
            <option value="gst">GST (CGST/SGST)</option>
            <option value="tax_india">Income Tax (FY 26-27)</option>
            <option value="fd">Fixed Deposit</option>
            <option value="goal">Goal SIP</option>
            <option value="currency">Live FX (USD→INR)</option>
          </select>
          <input id="calcAmt" type="number" value="1000000" placeholder="Amount / Income" style="width:135px">
          <input id="calcRate" type="number" value="8.5" step="0.1" placeholder="Rate %" style="width:85px">
          <input id="calcYears" type="number" value="10" placeholder="Years" style="width:75px">
          <button class="pri" onclick="runCalc()">Calc</button>
        </div>
        <div id="calcHint" class="muted" style="margin-top:6px">EMI: principal ₹, annual rate %, tenure years.</div>
        <div id="calcOut" class="out" style="display:none"></div>
      </div>
      <div class="card">
        <h3>Developer Utility Belt</h3>
        <div class="row">
          <select id="devTool">
            <option value="json_format">JSON Format</option>
            <option value="json_minify">JSON Minify</option>
            <option value="cron_explain">Cron Explain + IST</option>
            <option value="jwt_decode">JWT Decode</option>
            <option value="sha256">SHA-256 Hash</option>
            <option value="base64_encode">Base64 Encode</option>
            <option value="base64_decode">Base64 Decode</option>
            <option value="timestamp">Timestamp / IST</option>
            <option value="url_parse">URL Parse</option>
          </select>
          <button class="pri" onclick="runDevTool()">Run</button>
        </div>
        <textarea id="devIn" rows="3" style="width:100%;margin-top:8px" placeholder='Paste JSON, JWT, URL, or cron (e.g. 0 9 * * 1-5)...'></textarea>
        <div id="devOut" class="out" style="display:none"></div>
      </div>
    </div>
    <div class="grid">
      <div class="card">
        <h3>Adaptive Router Insights</h3>
        <div class="row">
          <button class="pri" onclick="loadInsights()">Refresh 7d Telemetry</button>
        </div>
        <div id="insOut" class="out" style="display:none"></div>
      </div>
      <div class="card">
        <h3>Deep-Work Focus Timer &amp; Streak</h3>
        <div class="row">
          <input id="focLabel" placeholder="Task label..." value="Deep Work" style="flex:1;min-width:130px">
          <input id="focMin" type="number" value="25" style="width:70px">
          <button class="pri" onclick="runFocus('start')">Start</button>
          <button onclick="runFocus('complete')">Complete</button>
          <button onclick="runFocus('stats')">Stats</button>
        </div>
        <div id="focOut" class="out" style="display:none"></div>
      </div>
    </div>
  </section>

  <section id="p-cards" class="panel">
    <div class="card">
      <h3>Rich Action Cards (Live OSM + Photon + Wikivoyage + Multi-Store)</h3>
      <div class="row">
        <select id="cardType"><option value="places">Places (OSM/Photon)</option><option value="shopping">Shopping</option><option value="travel">Travel (Wikivoyage)</option><option value="compare">Compare</option></select>
        <input id="cardQ" placeholder="e.g. cafe, wireless earbuds, Jaipur" style="flex:1;min-width:180px">
        <input id="cardLoc" placeholder="City (optional)" style="width:150px">
        <button class="pri" onclick="runCard()">Generate</button>
      </div>
      <div id="cardGrid" class="grid" style="margin-top:10px"></div>
      <div id="cardOut" class="out" style="display:none"></div>
    </div>
    <div class="card">
      <h3>Living Wiki & Live Stateful Apps</h3>
      <div class="row">
        <input id="wikiTopic" placeholder="Living Wiki topic..." style="flex:1;min-width:180px">
        <button onclick="runWiki()">Build Wiki</button>
        <select id="artTpl"><option value="habit_tracker">Habit Tracker</option><option value="budget_sheet">Budget Sheet</option><option value="kanban">Kanban</option><option value="scoreboard">Scoreboard</option></select>
        <button class="pri" onclick="runLiveApp()">Launch Live App</button>
      </div>
      <div id="wikiOut" class="out"></div>
    </div>
  </section>

  <section id="p-agents" class="panel">
    <div class="card">
      <h3>Outcomes & Multi-Day Dispatch</h3>
      <div class="row">
        <input id="outGoal" placeholder="Goal for self-verifying Outcome..." style="flex:1;min-width:200px">
        <button class="pri" onclick="runOutcome()">Run Outcome</button>
        <button onclick="loadPacks()">Load 8 Agent Packs</button>
      </div>
      <div id="agOut" class="out"></div>
    </div>
    <div class="card">
      <h3>Memory Control, Dreaming & Pulse Feed</h3>
      <div class="row">
        <button onclick="runMem('memory_list')">Memories</button>
        <button onclick="runMem('dream_run')">Run Dreaming</button>
        <button onclick="runMem('pulse_feed')">Pulse Feed</button>
        <button class="pri" onclick="runMem('pulse_generate')">Generate Pulse</button>
        <button onclick="runMem('approvals_list')">Approvals</button>
      </div>
      <div id="memOut" class="out"></div>
    </div>
  </section>

  <section id="p-studio" class="panel">
    <div class="card">
      <h3>Document Export (DOCX / XLSX / PDF / Unicode Hindi Print)</h3>
      <div class="row">
        <input id="docTitle" placeholder="Title" value="NEXUS Report" style="flex:1;min-width:160px">
        <select id="docFmt"><option value="docx">Word (.docx)</option><option value="xlsx">Excel (.xlsx)</option><option value="pdf">PDF (.pdf)</option><option value="html_print">Unicode Print (Hindi OK)</option><option value="csv">CSV</option><option value="md">Markdown</option></select>
        <button class="pri" onclick="runDoc()">Export</button>
      </div>
      <textarea id="docBody" rows="4" style="width:100%;margin-top:8px" placeholder="Paste markdown, prose, or CSV rows here..."></textarea>
      <div id="docOut" class="out"></div>
    </div>
    <div class="card">
      <h3>Audio Overview Podcast & Ambient Soundscapes</h3>
      <div class="row">
        <input id="audTopic" placeholder="2-host podcast topic..." style="flex:1;min-width:180px">
        <button class="pri" onclick="runPodcast()">Generate Podcast</button>
        <select id="sfxPre"><option value="rain">Rain</option><option value="ocean">Ocean</option><option value="brown_noise">Brown Noise</option><option value="lofi_pad">Lo-Fi Pad</option><option value="focus_binaural">Focus Binaural</option></select>
        <button onclick="runSfx()">Soundscape</button>
      </div>
      <div id="audOut" class="out"></div>
    </div>
  </section>

  <section id="p-plans" class="panel">
    <div class="card">
      <div class="row" style="justify-content:space-between">
        <h3 style="margin:0">Rolling 5h Window, Weekly Allowance & Credits</h3>
        <button class="pri" onclick="loadQuota()">Refresh</button>
      </div>
      <div id="quotaBars" class="grid" style="margin-top:12px"></div>
    </div>
    <div id="planGrid" class="grid"></div>
  </section>

  <section id="p-setup" class="panel">
    <div class="card">
      <h3>Client Credentials</h3>
      <p class="muted">Stored only in browser localStorage. Admin endpoints strictly require cryptographic X-Admin-Token (X-User-ID alone can never grant admin access).</p>
      <div class="row">
        <input id="cfgUid" placeholder="User ID" style="flex:1;min-width:160px">
        <input id="cfgKey" placeholder="X-API-Key" style="flex:1;min-width:160px">
        <input id="cfgAdm" type="password" placeholder="X-Admin-Token (optional)" style="flex:1;min-width:180px">
        <button class="pri" onclick="saveCfg()">Save</button>
      </div>
    </div>
  </section>
</main>
<div id="toast" class="toast"></div>
<script>
const $ = id => document.getElementById(id);
const toast = m => { const t = $("toast"); t.textContent = m; t.style.display = "block"; clearTimeout(window._tt); window._tt = setTimeout(() => t.style.display = "none", 2600); };
const cfg = () => ({ uid: localStorage.getItem("nx_uid") || "web-guest", key: localStorage.getItem("nx_key") || "nexus-web", adm: localStorage.getItem("nx_adm") || "" });
const saveCfg = () => { localStorage.setItem("nx_uid", $("cfgUid").value.trim()); localStorage.setItem("nx_key", $("cfgKey").value.trim()); localStorage.setItem("nx_adm", $("cfgAdm").value.trim()); toast("Credentials saved locally"); };
window.addEventListener("load", () => { const c = cfg(); $("cfgUid").value = c.uid; $("cfgKey").value = c.key; $("cfgAdm").value = c.adm; });
function tab(id, btn){ document.querySelectorAll(".panel").forEach(p=>p.classList.remove("act")); document.querySelectorAll(".tab").forEach(b=>b.classList.remove("act")); $("p-"+id).classList.add("act"); btn.classList.add("act"); if (id === "plans") loadQuota(); if (id === "tools") initApexTools(); }
async function api(body){
  const c = cfg();
  const h = { "Content-Type": "application/json", "X-API-Key": c.key, "X-User-ID": c.uid };
  if (c.adm) h["X-Admin-Token"] = c.adm;
  const r = await fetch("/api", { method: "POST", headers: h, body: JSON.stringify(body) });
  return await r.json().catch(()=>({error:"Bad JSON"}));
}
window._lastChat = { prompt: "", response: "", model: "auto", intent: "chat", latency: 0 };
async function runChat(){
  const mode = $("chatMode").value, msg = $("chatMsg").value.trim(); if(!msg) return;
  $("chatOut").textContent = "Thinking..."; $("councilGrid").innerHTML = ""; $("chatQuickOut").innerHTML = ""; $("chatActions").style.display = "none";
  const t0 = Date.now();
  const d = await api(mode === "chat" ? { action: "chat", message: msg } : { action: mode, message: msg, question: msg, query: msg });
  const text = d.response || d.consensus || d.error || JSON.stringify(d, null, 2);
  $("chatOut").textContent = text;
  window._lastChat = { prompt: msg, response: text, model: d.model || "auto", intent: d.intent || mode, latency: d.latency || (Date.now() - t0) };
  $("chatActions").style.display = "flex";
  if (Array.isArray(d.agents)) {
    d.agents.forEach(a => {
      const m = document.createElement("div"); m.className = "mini";
      const h = document.createElement("strong"); h.textContent = a.label + " (" + a.model + ")";
      const p = document.createElement("div"); p.className = "muted"; p.style.marginTop = "6px"; p.textContent = a.perspective || "";
      m.append(h, p); $("councilGrid").appendChild(m);
    });
  }
}
async function sendFeedback(rating){
  const lc = window._lastChat || {};
  const d = await api({ action: "answer_feedback", rating, model: lc.model, taskType: lc.intent, latencyMs: lc.latency, messagePreview: (lc.prompt || "").slice(0, 80) });
  toast(d.success ? (rating === "up" ? "Thanks! Logged thumbs up" : "Noted! Logged for router tuning") : (d.error || "Feedback failed"));
}
function copyLastChat(){
  const txt = (window._lastChat && window._lastChat.response) || "";
  if (!txt) return;
  if (navigator.clipboard) navigator.clipboard.writeText(txt).then(() => toast("Copied answer!")).catch(() => toast("Copy blocked"));
}
async function quickExport(fmt){
  const lc = window._lastChat || {}; if (!lc.response) return;
  $("chatQuickOut").textContent = "Generating " + fmt.toUpperCase() + "...";
  const d = await api({ action: "chat_export", format: fmt, title: (lc.prompt || "NEXUS Export").slice(0, 48), content: lc.response });
  $("chatQuickOut").innerHTML = "";
  const a = document.createElement("a"); a.className = "pill"; a.href = d.downloadUrl || "#"; a.target = "_blank";
  a.textContent = d.downloadUrl ? ("Download " + (d.fileName || fmt) + " (" + (d.sizeBytes || 0) + " bytes)") : (d.error || "Export failed");
  $("chatQuickOut").appendChild(a);
}
async function quickFollow(kind){
  const lc = window._lastChat || {}; if (!lc.prompt) return;
  $("chatQuickOut").textContent = "Running " + kind + "...";
  if (kind === "podcast") {
    const d = await api({ action: "audio_overview", topic: lc.prompt.slice(0, 120), duration: "short" });
    $("chatQuickOut").innerHTML = "";
    const a = document.createElement("a"); a.className = "pill"; a.href = d.url || "#"; a.target = "_blank"; a.textContent = d.url ? "Open 2-Host Podcast" : (d.error || "Podcast failed");
    $("chatQuickOut").appendChild(a);
  } else if (kind === "council") {
    const d = await api({ action: "council", question: lc.prompt });
    $("chatQuickOut").textContent = "";
    const pre = document.createElement("div"); pre.className = "out"; pre.textContent = d.consensus || d.response || d.error || "Failed";
    $("chatQuickOut").appendChild(pre);
  } else if (kind === "variants") {
    const d = await api({ action: "regenerate_variants", prompt: lc.prompt });
    $("chatQuickOut").textContent = "";
    const pre = document.createElement("div"); pre.className = "out"; pre.textContent = d.response || d.error || "Failed";
    $("chatQuickOut").appendChild(pre);
  }
}
window._tplMap = {};
async function initApexTools(){
  if (Object.keys(window._tplMap).length) return;
  const d = await api({ action: "prompt_templates" });
  const sel = $("ptSel");
  (d.templates || []).forEach(t => {
    window._tplMap[t.id] = t.prompt;
    const o = document.createElement("option"); o.value = t.id; o.textContent = "[" + t.category + "] " + t.title; sel.appendChild(o);
  });
}
function pickTemplate(){ const id = $("ptSel").value; if (id && window._tplMap[id]) $("peIn").value = window._tplMap[id]; }
async function runCapSearch(){
  const q = $("capQ").value.trim() || "all";
  const box = $("capOut"); box.style.display = "block"; box.textContent = "Searching...";
  const d = await api({ action: "capabilities_search", query: q, limit: 20 });
  const rows = (d.matches || []).map(m => "• " + m.title + " (" + m.id + ", " + (m.creditCost || 0) + " cr) — " + m.description);
  box.textContent = "Found " + (d.matches?.length || 0) + " / " + (d.totalCatalogFeatures || 0) + " superpowers:\\n\\n" + rows.join("\\n");
}
async function runPromptEnhance(){
  const prompt = $("peIn").value.trim(); if (!prompt) return toast("Enter a prompt first");
  const box = $("peOut"); box.style.display = "block"; box.textContent = "Enhancing...";
  const d = await api({ action: "prompt_enhance", prompt, target: $("peTarget").value });
  box.textContent = d.enhancedPrompt || d.error || JSON.stringify(d, null, 2);
}
function syncCalcHint(){
  const m = $("calcMode").value;
  const hints = { emi: "EMI: principal ₹, annual rate %, tenure years.", sip: "SIP: monthly ₹, expected return %, years.", gst: "GST: amount ₹, GST rate % (5/12/18/28).", tax_india: "Tax FY26-27: annual salary ₹ (Rate=80C ₹, Years=other ded ₹).", fd: "FD: principal ₹, annual rate %, years.", goal: "Goal SIP: target corpus ₹, return %, years.", currency: "Live FX: amount USD (converts USD → INR)." };
  $("calcHint").textContent = hints[m] || "";
}
async function runCalc(){
  const mode = $("calcMode").value, amt = Number($("calcAmt").value) || 0, rate = Number($("calcRate").value) || 0, yrs = Number($("calcYears").value) || 1;
  const box = $("calcOut"); box.style.display = "block"; box.textContent = "Calculating...";
  const payload = mode === "emi" ? { action: "smart_calc", mode, principal: amt, annualRate: rate, tenureMonths: yrs * 12 }
    : mode === "sip" ? { action: "smart_calc", mode, monthlyInvestment: amt, annualReturn: rate, years: yrs }
    : mode === "gst" ? { action: "smart_calc", mode, amount: amt, rate: rate || 18 }
    : mode === "tax_india" ? { action: "smart_calc", mode, annualIncome: amt, deductions80c: rate, otherDeductions: yrs }
    : mode === "goal" ? { action: "smart_calc", mode, targetCorpus: amt, annualReturn: rate || 12, years: yrs }
    : mode === "currency" ? { action: "smart_calc", mode, amount: amt || 1, from: "USD", to: "INR" }
    : { action: "smart_calc", mode, principal: amt, annualRate: rate || 7, years: yrs };
  const d = await api(payload);
  box.textContent = d.response || d.error || JSON.stringify(d, null, 2);
}
async function runDevTool(){
  const box = $("devOut"); box.style.display = "block"; box.textContent = "Running...";
  const d = await api({ action: "dev_tools", tool: $("devTool").value, input: $("devIn").value });
  box.textContent = d.result ? JSON.stringify(d.result, null, 2) : (d.error || "Error");
}
async function loadInsights(){
  const box = $("insOut"); box.style.display = "block"; box.textContent = "Loading telemetry...";
  const d = await api({ action: "router_insights", days: 7 });
  box.textContent = JSON.stringify(d, null, 2);
}
async function runFocus(op){
  const box = $("focOut"); box.style.display = "block"; box.textContent = "Updating...";
  const d = await api({ action: "focus_session", op, label: $("focLabel").value, minutes: Number($("focMin").value) || 25 });
  box.textContent = d.response || JSON.stringify(d, null, 2);
}
async function runCard(){
  $("cardGrid").innerHTML = ""; $("cardOut").style.display = "block"; $("cardOut").textContent = "Fetching live data...";
  const d = await api({ action: "action_card", type: $("cardType").value, query: $("cardQ").value, location: $("cardLoc").value });
  const items = d.card?.items || [];
  if (items.length) {
    $("cardOut").style.display = "none";
    items.forEach(it => {
      const m = document.createElement("div"); m.className = "mini";
      const h = document.createElement("strong"); h.textContent = it.name || "Item";
      const sub = document.createElement("div"); sub.className = "muted"; sub.style.margin = "4px 0 8px"; sub.textContent = [it.category, it.price, it.address, it.foundOn].filter(Boolean).join(" · ");
      m.append(h, sub);
      const links = document.createElement("div");
      if (it.mapsUrl) { const a = document.createElement("a"); a.className = "pill"; a.href = it.mapsUrl; a.target = "_blank"; a.textContent = "Google Maps"; links.appendChild(a); }
      if (it.osmUrl) { const a = document.createElement("a"); a.className = "pill"; a.href = it.osmUrl; a.target = "_blank"; a.textContent = "OSM"; links.appendChild(a); }
      (it.stores || []).forEach(s => { const a = document.createElement("a"); a.className = "pill"; a.href = s.url; a.target = "_blank"; a.textContent = s.store; links.appendChild(a); });
      if (!links.childNodes.length && it.url) { const a = document.createElement("a"); a.className = "pill"; a.href = it.url; a.target = "_blank"; a.textContent = "Open"; links.appendChild(a); }
      m.appendChild(links); $("cardGrid").appendChild(m);
    });
  } else {
    $("cardOut").textContent = d.response || d.error || JSON.stringify(d, null, 2);
  }
}
async function runWiki(){
  $("wikiOut").textContent = "Researching & building wiki...";
  const d = await api({ action: "wiki_create", topic: $("wikiTopic").value });
  $("wikiOut").textContent = d.response || d.error || JSON.stringify(d, null, 2);
}
async function runLiveApp(){
  const d = await api({ action: "artifact_live_create", template: $("artTpl").value, title: "My " + $("artTpl").value });
  $("wikiOut").innerHTML = "";
  const a = document.createElement("a"); a.className = "pill"; a.href = d.artifact?.url || "#"; a.target = "_blank"; a.textContent = "Open Live App: " + (d.artifact?.url || d.error || "error");
  $("wikiOut").appendChild(a);
}
async function runOutcome(){
  const g = $("outGoal").value.trim(); if (!g) return toast("Enter a goal first");
  $("agOut").textContent = "Running self-verifying outcome loop...";
  const d = await api({ action: "outcome_run", goal: g });
  $("agOut").textContent = d.response || JSON.stringify(d, null, 2);
}
async function loadPacks(){
  const d = await api({ action: "agent_packs_list" });
  $("agOut").textContent = (d.packs || []).map(p => "• " + p.name + " (" + p.id + ") — " + (p.description || "")).join("\\n") || JSON.stringify(d, null, 2);
}
async function runMem(action){
  $("memOut").textContent = "Loading " + action + "...";
  const d = await api({ action });
  $("memOut").textContent = JSON.stringify(d, null, 2);
}
async function runDoc(){
  const d = await api({ action: "doc_export", format: $("docFmt").value, title: $("docTitle").value, content: $("docBody").value });
  $("docOut").innerHTML = "";
  const a = document.createElement("a"); a.className = "pill"; a.href = d.downloadUrl || "#"; a.target = "_blank"; a.textContent = "Download " + (d.fileName || "file") + " (" + (d.sizeBytes || 0) + " bytes)";
  $("docOut").appendChild(a);
}
async function runPodcast(){
  $("audOut").textContent = "Generating 2-host podcast...";
  const d = await api({ action: "audio_overview", topic: $("audTopic").value });
  $("audOut").innerHTML = "";
  const a = document.createElement("a"); a.className = "pill"; a.href = d.url || "#"; a.target = "_blank"; a.textContent = "Open Podcast Player: " + (d.url || d.error || "error");
  $("audOut").appendChild(a);
}
async function runSfx(){
  const d = await api({ action: "audio_sfx", preset: $("sfxPre").value });
  $("audOut").innerHTML = "";
  const a = document.createElement("a"); a.className = "pill"; a.href = d.url || "#"; a.target = "_blank"; a.textContent = "Open Soundscape: " + (d.url || d.error || "error");
  $("audOut").appendChild(a);
}
function meter(label, used, limit){
  const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  const w = document.createElement("div"); w.className = "mini";
  const t = document.createElement("div"); t.style.fontSize = "12px"; t.textContent = label + ": " + used + " / " + limit + " (" + pct + "%)";
  const b = document.createElement("div"); b.className = "bar" + (pct > 80 ? " warn" : "");
  const fill = document.createElement("i"); fill.style.width = pct + "%"; b.appendChild(fill);
  w.append(t, b); return w;
}
async function loadQuota(){
  const d = await api({ action: "credits_balance" });
  const qb = $("quotaBars"); qb.innerHTML = "";
  if (d.rolling5h) qb.appendChild(meter("Rolling 5h Messages", d.rolling5h.used || 0, d.rolling5h.limit || 20));
  if (d.weekly) qb.appendChild(meter("Weekly Messages", d.weekly.used || 0, d.weekly.limit || 200));
  if (d.credits) qb.appendChild(meter("Monthly Credits Used", d.credits.used || 0, d.credits.totalAvailable || d.credits.monthlyAllowance || d.credits.allowance || 60));
  $("planGrid").innerHTML = "";
  (d.plans || []).forEach(p => {
    const c = document.createElement("div"); c.className = "card";
    const h = document.createElement("h3"); h.textContent = p.name + " — ₹" + p.priceMonthlyInr + "/mo";
    const m = document.createElement("div"); m.className = "muted"; m.textContent = p.rolling5hMessages + " msgs/5h · " + p.monthlyCredits + " credits/mo" + (p.savingsPercent ? " · Save " + p.savingsPercent + "%" : "");
    c.append(h, m); $("planGrid").appendChild(c);
  });
}
</script></body></html>`;
}
