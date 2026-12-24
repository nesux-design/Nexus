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
  try {
    const q = location ? `${query} ${location}` : query;
    const url = `https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&limit=5&q=${encodeURIComponent(q)}`;
    const r = await fetch(url, { headers: { "User-Agent": "NEXUS-AI-Worker/2.0 (places-enrichment)" } });
    if (!r.ok) return [];
    const arr = await r.json().catch(() => []);
    if (!Array.isArray(arr)) return [];
    return arr.map((p, idx) => ({
      id: `osm-${p.place_id || idx}`,
      name: String(p.name || (p.display_name || "").split(",")[0] || query),
      category: String(p.type || p.class || "place").replace(/_/g, " "),
      address: String(p.display_name || ""),
      lat: Number(p.lat),
      lon: Number(p.lon),
      foundOn: "OpenStreetMap",
      verified: true,
      mapsUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${p.lat},${p.lon}`)}`,
      osmUrl: `https://www.openstreetmap.org/?mlat=${p.lat}&mlon=${p.lon}#map=16/${p.lat}/${p.lon}`
    }));
  } catch {
    return [];
  }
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
  const type = ["shopping", "places", "travel", "compare"].includes(String(body.type || body.cardType || "shopping").toLowerCase())
    ? String(body.type || body.cardType || "shopping").toLowerCase()
    : "shopping";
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
        if (realPlaces.length) dataSourcesUsed.push("OpenStreetMap Nominatim");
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
    version: "v2.5-godlevel",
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
      core: ["chat", "deep_research", "deeper_search", "big_brain", "council", "verify_citations", "clarify", "flashcards", "quiz", "code_edit"],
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
<title>NEXUS AI Command Console</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#060a14;color:#e2e8f0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;display:flex;flex-direction:column;min-height:100vh}
header{display:flex;align-items:center;justify-content:space-between;padding:12px 16px;background:#0b1120;border-bottom:1px solid #1e293b;gap:10px;flex-wrap:wrap}
.brand{font-weight:800;letter-spacing:.04em;color:#a5b4fc;font-size:16px}
.tabs{display:flex;gap:6px;flex-wrap:wrap}
button,input,select,textarea{background:#0f172a;color:#e2e8f0;border:1px solid #334155;border-radius:10px;padding:8px 12px;font-size:13px}
button{cursor:pointer;font-weight:600}button.pri{background:#4f46e5;border-color:#6366f1;color:#fff}button.tab.act{background:#1e293b;border-color:#818cf8;color:#fff}
main{max-width:960px;width:100%;margin:0 auto;padding:16px;flex:1}
.panel{display:none}.panel.act{display:block}
.card{background:#0f172a;border:1px solid #1e293b;border-radius:14px;padding:14px;margin-bottom:12px}
.row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.out{white-space:pre-wrap;background:#070b14;border:1px solid #1e293b;border-radius:10px;padding:12px;margin-top:10px;font-size:13px;line-height:1.55;max-height:420px;overflow:auto}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:10px}
.muted{color:#94a3b8;font-size:12px}
a{color:#7dd3fc}
</style></head><body>
<header>
  <div class="brand">⚡ NEXUS AI Console</div>
  <div class="tabs">
    <button class="tab act" onclick="tab('chat',this)">Chat / Council</button>
    <button class="tab" onclick="tab('cards',this)">Cards & Wiki</button>
    <button class="tab" onclick="tab('studio',this)">Docs & Audio</button>
    <button class="tab" onclick="tab('plans',this)">Quotas & Plans</button>
    <button class="tab" onclick="tab('setup',this)">Auth</button>
  </div>
</header>
<main>
  <section id="p-chat" class="panel act">
    <div class="card">
      <div class="row">
        <select id="chatMode"><option value="chat">Standard Chat</option><option value="council">4-Agent Council</option><option value="big_brain">Big Brain (xhigh)</option><option value="deeper_search">Deeper Search</option></select>
        <input id="chatMsg" placeholder="Ask anything, use @bot or @app..." style="flex:1;min-width:200px">
        <button class="pri" onclick="runChat()">Send</button>
      </div>
      <div id="chatOut" class="out">Ready. Configure User ID in Auth tab for personal memory/quotas.</div>
    </div>
  </section>
  <section id="p-cards" class="panel">
    <div class="card">
      <h3>Rich Action Cards (Live Data)</h3>
      <div class="row">
        <select id="cardType"><option value="places">Places (OSM)</option><option value="shopping">Shopping</option><option value="travel">Travel (Wikivoyage)</option><option value="compare">Compare</option></select>
        <input id="cardQ" placeholder="e.g. best cafe" style="flex:1">
        <input id="cardLoc" placeholder="City (optional)" style="width:140px">
        <button class="pri" onclick="runCard()">Generate</button>
      </div>
      <div id="cardOut" class="out"></div>
    </div>
    <div class="card">
      <h3>Living Wiki & Live Apps</h3>
      <div class="row">
        <input id="wikiTopic" placeholder="Wiki topic..." style="flex:1">
        <button onclick="runWiki()">Build Wiki</button>
        <select id="artTpl"><option value="habit_tracker">Habit Tracker</option><option value="budget_sheet">Budget Sheet</option><option value="kanban">Kanban</option></select>
        <button class="pri" onclick="runLiveApp()">Launch Live App</button>
      </div>
      <div id="wikiOut" class="out"></div>
    </div>
  </section>
  <section id="p-studio" class="panel">
    <div class="card">
      <h3>Document Export (DOCX / XLSX / PDF / Hindi Print)</h3>
      <div class="row">
        <input id="docTitle" placeholder="Title" value="NEXUS Report">
        <select id="docFmt"><option value="docx">Word (.docx)</option><option value="xlsx">Excel (.xlsx)</option><option value="pdf">PDF (.pdf)</option><option value="html_print">Unicode Print (Hindi OK)</option><option value="csv">CSV</option><option value="md">Markdown</option></select>
        <button class="pri" onclick="runDoc()">Export</button>
      </div>
      <textarea id="docBody" rows="4" style="width:100%;margin-top:8px" placeholder="Paste content or rows here..."></textarea>
      <div id="docOut" class="out"></div>
    </div>
    <div class="card">
      <h3>Audio Overview Podcast & Ambient SFX</h3>
      <div class="row">
        <input id="audTopic" placeholder="Podcast topic..." style="flex:1">
        <button class="pri" onclick="runPodcast()">Generate 2-Host Podcast</button>
        <select id="sfxPre"><option value="rain">Rain</option><option value="ocean">Ocean</option><option value="brown_noise">Brown Noise</option><option value="lofi_pad">Lo-Fi Pad</option><option value="focus_binaural">Focus Binaural</option></select>
        <button onclick="runSfx()">Soundscape</button>
      </div>
      <div id="audOut" class="out"></div>
    </div>
  </section>
  <section id="p-plans" class="panel">
    <div class="card"><div class="row"><button class="pri" onclick="loadQuota()">Refresh Rolling Quotas & Plans</button></div><div id="quotaOut" class="out">Tap refresh to view 5h rolling window, weekly allowance, credits & 15–20% lower India plans.</div></div>
    <div id="planGrid" class="grid"></div>
  </section>
  <section id="p-setup" class="panel">
    <div class="card">
      <h3>Client Credentials</h3>
      <p class="muted">Stored only in your browser localStorage. Admin actions require cryptographic X-Admin-Token (never X-User-ID alone).</p>
      <div class="row"><input id="cfgUid" placeholder="User ID" style="flex:1"><input id="cfgKey" placeholder="X-API-Key" style="flex:1"><input id="cfgAdm" placeholder="X-Admin-Token (optional)" style="flex:1"><button class="pri" onclick="saveCfg()">Save</button></div>
    </div>
  </section>
</main>
<script>
const $ = id => document.getElementById(id);
const cfg = () => ({ uid: localStorage.getItem("nx_uid") || "web-guest", key: localStorage.getItem("nx_key") || "nexus-web", adm: localStorage.getItem("nx_adm") || "" });
const saveCfg = () => { localStorage.setItem("nx_uid", $("cfgUid").value.trim()); localStorage.setItem("nx_key", $("cfgKey").value.trim()); localStorage.setItem("nx_adm", $("cfgAdm").value.trim()); alert("Saved!"); };
window.addEventListener("load", () => { const c = cfg(); $("cfgUid").value = c.uid; $("cfgKey").value = c.key; $("cfgAdm").value = c.adm; });
function tab(id, btn){ document.querySelectorAll(".panel").forEach(p=>p.classList.remove("act")); document.querySelectorAll(".tab").forEach(b=>b.classList.remove("act")); $("p-"+id).classList.add("act"); btn.classList.add("act"); }
async function api(body){
  const c = cfg();
  const h = { "Content-Type": "application/json", "X-API-Key": c.key, "X-User-ID": c.uid };
  if (c.adm) h["X-Admin-Token"] = c.adm;
  const r = await fetch("/api", { method: "POST", headers: h, body: JSON.stringify(body) });
  return await r.json().catch(()=>({error:"Bad JSON"}));
}
async function runChat(){
  const mode = $("chatMode").value, msg = $("chatMsg").value.trim(); if(!msg) return;
  $("chatOut").textContent = "Thinking...";
  const d = await api(mode === "chat" ? { action: "chat", message: msg } : { action: mode, message: msg, question: msg, query: msg });
  $("chatOut").textContent = d.response || d.consensus || JSON.stringify(d, null, 2);
}
async function runCard(){
  $("cardOut").textContent = "Fetching live data...";
  const d = await api({ action: "action_card", type: $("cardType").value, query: $("cardQ").value, location: $("cardLoc").value });
  $("cardOut").textContent = (d.response || "") + "\\n\\nSources: " + (d.dataSourcesUsed || []).join(", ");
}
async function runWiki(){
  $("wikiOut").textContent = "Researching...";
  const d = await api({ action: "wiki_create", topic: $("wikiTopic").value });
  $("wikiOut").textContent = d.response || JSON.stringify(d, null, 2);
}
async function runLiveApp(){
  const d = await api({ action: "artifact_live_create", template: $("artTpl").value, title: "My " + $("artTpl").value });
  $("wikiOut").innerHTML = "";
  const a = document.createElement("a"); a.href = d.artifact?.url || "#"; a.target = "_blank"; a.textContent = "Open Live App: " + (d.artifact?.url || "error");
  $("wikiOut").appendChild(a);
}
async function runDoc(){
  const d = await api({ action: "doc_export", format: $("docFmt").value, title: $("docTitle").value, content: $("docBody").value });
  $("docOut").innerHTML = "";
  const a = document.createElement("a"); a.href = d.downloadUrl || "#"; a.target = "_blank"; a.textContent = "Download / Open " + (d.fileName || "file") + " (" + (d.sizeBytes || 0) + " bytes)";
  $("docOut").appendChild(a);
}
async function runPodcast(){
  $("audOut").textContent = "Generating 2-host podcast...";
  const d = await api({ action: "audio_overview", topic: $("audTopic").value });
  $("audOut").innerHTML = "";
  const a = document.createElement("a"); a.href = d.url || "#"; a.target = "_blank"; a.textContent = "Open Podcast Player: " + (d.url || "error");
  $("audOut").appendChild(a);
}
async function runSfx(){
  const d = await api({ action: "audio_sfx", preset: $("sfxPre").value });
  $("audOut").innerHTML = "";
  const a = document.createElement("a"); a.href = d.url || "#"; a.target = "_blank"; a.textContent = "Open Soundscape: " + (d.url || "error");
  $("audOut").appendChild(a);
}
async function loadQuota(){
  const d = await api({ action: "credits_balance" });
  $("quotaOut").textContent = JSON.stringify({ plan: d.plan, role: d.role, rolling5h: d.rolling5h, weekly: d.weekly, credits: d.credits }, null, 2);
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
