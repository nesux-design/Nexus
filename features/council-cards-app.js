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
import { WEB_APP_HTML } from "./web-app-bundle.js";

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

  const publicAgents = agentResults.map((a) => ({ ...a, model: auth?.isVerifiedAdmin ? a.model : "NEXUS Specialist" }));
  return jsonRes({
    success: true,
    action: "council",
    question,
    response: consensus,
    consensus,
    agents: publicAgents,
    disagreements,
    keyTakeaways,
    confidence,
    coordinatorModel: auth?.isVerifiedAdmin ? (coordOut?.model || "auto") : "NEXUS Pro",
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

  const locToken = String(location || "").toLowerCase().trim().split(/[\s,]+/)[0];
  if (locToken && locToken.length >= 3) {
    const cityAliases = locToken === "bengaluru" ? ["bengaluru", "bangalore"] : locToken === "bangalore" ? ["bangalore", "bengaluru"] : locToken === "mumbai" ? ["mumbai", "bombay"] : locToken === "kolkata" ? ["kolkata", "calcutta"] : locToken === "chennai" ? ["chennai", "madras"] : locToken === "gurugram" ? ["gurugram", "gurgaon"] : [locToken];
    const inCity = results.filter((r) => {
      const hay = String(r.address || "").toLowerCase();
      return cityAliases.some((a) => hay.includes(a));
    });
    if (inCity.length > 0) return inCity.slice(0, 6);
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
    version: "v3.1-studio",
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
  return WEB_APP_HTML;
}
