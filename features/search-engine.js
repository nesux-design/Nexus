/**
 * NEXUS Pro Search Engine — Keyless Exa MCP (web_search_exa + web_fetch_exa)
 * + Parallel Multi-Source Fusion, Canonical Dedup & Authority/Freshness Reranking.
 *
 * Zero-dependency, Cloudflare Workers & Node 22 compatible.
 * Never calls KV.list() and never stores secrets in source.
 */

const EXA_MCP_ENDPOINT = "https://mcp.exa.ai/mcp";
const JINA_READER_BASE = "https://r.jina.ai/";
const DEFAULT_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

function makeTimeoutSignal(ms) {
  const controller = new AbortController();
  const id = setTimeout(() => {
    try { controller.abort(new Error("timeout")); } catch {}
  }, ms);
  return { signal: controller.signal, clear: () => clearTimeout(id) };
}

const TRACKING_PARAMS = new Set([
  "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "utm_id",
  "fbclid", "gclid", "dclid", "msclkid", "mc_cid", "mc_eid", "igshid", "ref_src", "spm"
]);

const HIGH_AUTHORITY_DOMAINS = [
  // Official tech & standards
  "developers.cloudflare.com", "developer.mozilla.org", "react.dev", "nextjs.org",
  "nodejs.org", "docs.python.org", "doc.rust-lang.org", "go.dev", "kotlinlang.org",
  "developer.android.com", "typescriptlang.org", "github.com", "arxiv.org",
  "stackoverflow.com", "news.ycombinator.com", "w3.org", "ietf.org", "wikipedia.org",
  // Indian education & official portals
  "ncert.nic.in", "cbseacademic.nic.in", "cbse.gov.in", "learncbse.in", "vedantu.com",
  "byjus.com", "toppr.com", "tiwariacademy.com", "mycbseguide.com", "pw.live",
  "gov.in", "nic.in", "education.gov.in", "isro.gov.in", "rbi.org.in",
  // Trusted global & Indian journalism
  "reuters.com", "apnews.com", "bbc.com", "bbc.co.uk", "theguardian.com",
  "thehindu.com", "indianexpress.com", "livemint.com", "economictimes.indiatimes.com",
  "ndtv.com", "hindustantimes.com", "timesofindia.indiatimes.com", "techcrunch.com",
  "theverge.com", "arstechnica.com", "wired.com", "bloomberg.com", "nature.com",
  "openai.com", "anthropic.com", "deepmind.google", "blog.google", "cloudflare.com"
];

const LOW_SIGNAL_DOMAINS = [
  "pinterest.com", "pinterest.in", "quora.com", "facebook.com", "instagram.com",
  "tiktok.com", "scribd.com"
];

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "from", "about", "what", "when", "where", "which",
  "how", "who", "whom", "whose", "why", "this", "that", "these", "those", "into",
  "over", "under", "after", "before", "between", "is", "are", "was", "were", "can",
  "could", "should", "would", "will", "just", "very", "also", "more", "most", "some",
  "any", "all", "our", "your", "their", "its", "web", "search", "google", "online",
  "internet", "latest", "new", "kya", "hai", "hain", "ka", "ki", "ke", "ko", "se",
  "mein", "me", "par", "pe", "aur", "do", "de", "karo", "karke", "batao", "bata",
  "khojo", "khoj", "please", "pls", "give", "find", "show", "tell", "hindi", "english",
  "summary", "notes", "class", "grade", "chapter", "paath", "path", "book", "textbook",
  "board", "cbse", "ncert", "icse", "pdf"
]);

const PERSON_QUERY_STOP_WORDS = new Set([
  "a", "an", "the", "my", "our", "your", "their", "someone", "anyone", "person", "people",
  "father", "dad", "papa", "mother", "mom", "mummy", "brother", "sister", "friend", "bhai", "behen"
]);

export function classifyPersonLookup(query) {
  const q = String(query || "").trim();
  if (!q || q.length > 500) return { isPersonLookup: false, isRealPhotoLookup: false, target: "" };
  const targetAfterPrefix = q.match(/^(?:who\s+(?:is|was|are)|who's|biography\s+(?:of|for)|profile\s+of|age\s+of|how\s+old\s+is)\s+(.+)$/i)?.[1]
    || q.match(/^(?:when|where)\s+was\s+(.+?)\s+born\b/i)?.[1];
  const targetBeforeSuffix = q.match(/^(.+?)\s+(?:kaun\s+hai|kaun\s+tha|ke\s+baare\s+mein|ke\s+bare\s+me(?:in)?|ki\s+(?:age|umar)(?:\s+kya\s+hai)?)\s*[?!.]*$/i)?.[1];
  const informalAboutTarget = q.match(/^(?:tell\s+me\s+about|details\s+about|about)\s+(.+)$/i)?.[1] || "";
  const informalNameLike = /^(?:[A-Z][\p{L}\p{M}'’.-]*)(?:\s+[A-Z][\p{L}\p{M}'’.-]*){1,5}$/u.test(informalAboutTarget.trim());
  const personTarget = String(targetAfterPrefix || targetBeforeSuffix || (informalNameLike ? informalAboutTarget : "")).replace(/[?!.]+$/, "").replace(/^(?:the|a|an)\s+/i, "").trim();
  const firstTargetWord = personTarget.match(/[\p{L}\p{M}][\p{L}\p{M}'’.-]*/u)?.[0]?.toLowerCase() || "";
  const isPersonLookup = !!personTarget && !PERSON_QUERY_STOP_WORDS.has(firstTargetWord);
  const visualNoun = "(?:photo|photos|picture|pictures|image|images|pic|pics|tasveer|tasvir|logo)";
  const realWord = "(?:real|actual|verified|official|original|asli)";
  const hiShowTail = "(?:\\s+(?:dikhao|dikha\\s*do|dikha\\s*de|dikhana|bhejo|bhej\\s*do|nikalo|nikal\\s*do|laao|do|de|search\\s*karo|khojo))?";
  const visualTarget = q.match(new RegExp(`\\b${realWord}\\s+${visualNoun}\\s+(?:of|for|ki|ka|ke)\\s+(.+?)${hiShowTail}\\s*[?!.]*$`, "i"))?.[1]
    || q.match(new RegExp(`\\b(?:find|show|search\\s+for|get|display|give)\\s+(?:me\\s+)?(?:a\\s+)?(?:${realWord}\\s+)?${visualNoun}\\s+(?:of|for|ki|ka|ke)\\s+(.+?)\\s*[?!.]*$`, "i"))?.[1]
    || q.match(new RegExp(`\\b(?:find|show|search\\s+for|get|display)\\s+(?:me\\s+)?(?:the\\s+)?(.+?)\\s+(?:${realWord}\\s+)?${visualNoun}\\s*[?!.]*$`, "i"))?.[1]
    || q.match(new RegExp(`\\b${visualNoun}\\s+(?:of|for)\\s+(.+?)\\s+${realWord}\\b`, "i"))?.[1]
    || q.match(new RegExp(`^${visualNoun}\\s+(?:of|for)\\s+(.+?)\\s*[?!.]*$`, "i"))?.[1]
    || q.match(new RegExp(`^(.+?)\\s+(?:ki|ka|ke)\\s+(?:${realWord}\\s+)?${visualNoun}${hiShowTail}\\s*[?!.]*$`, "i"))?.[1]
    || q.match(new RegExp(`^(.+?)\\s+${realWord}\\s+${visualNoun}${hiShowTail}\\s*[?!.]*$`, "i"))?.[1];
  const realPhotoTarget = String(visualTarget || "").replace(/[?!.]+$/, "").replace(/^(?:the|a|an)\s+/i, "").trim();
  const hasCreateVerb = /\b(?:generate|create|make|draw|design|paint|illustrate|sketch|bana|banao|banado|bna|bnado)\b/i.test(q);
  const hasRealWord = new RegExp(`\\b${realWord}\\b`, "i").test(q);
  const isRealPhotoLookup = !!realPhotoTarget
    && !/^(?:my|our|your|their|mere|meri|mera|hamare|hamari|tumhare|tumhari|father|dad|papa|mother|mom|mummy|brother|sister|friend|bhai|behen|ek|a|an)\b/i.test(realPhotoTarget)
    && !/^(?:how\s+to|how\s+do|can\s+you|make|create|design|draw|generate|bana|banao|banado)\b/i.test(realPhotoTarget)
    && !(hasCreateVerb && !hasRealWord);
  const target = isRealPhotoLookup ? realPhotoTarget : personTarget;
  return { isPersonLookup: (isPersonLookup && !/^(?:my|our|your|their|mere|meri|mera|hamare|hamari|tumhare|tumhari)\b/i.test(personTarget)) || isRealPhotoLookup, isRealPhotoLookup, target };
}

export function decodeEntities(str) {
  return String(str || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => {
      try { return String.fromCodePoint(parseInt(h, 16)); } catch { return ""; }
    })
    .replace(/&#(\d+);/g, (_, d) => {
      try { return String.fromCodePoint(parseInt(d, 10)); } catch { return ""; }
    })
    .trim();
}

export function canonicalizeSearchUrl(rawUrl) {
  let u = decodeEntities(String(rawUrl || ""))
    .replace(/\\+n$/gi, "")
    .replace(/\\+["'\\]*$/g, "")
    .replace(/["'\\),.;:]+$/g, "")
    .trim();
  if (!u || !/^https?:\/\//i.test(u)) return null;
  try {
    const parsed = new URL(u);
    if ((parsed.protocol !== "https:" && parsed.protocol !== "http:") || parsed.username || parsed.password) return null;
    // Block SSRF/local hosts
    const hostLower = parsed.hostname.toLowerCase();
    if (
      hostLower === "localhost" ||
      hostLower.endsWith(".local") ||
      /^127\./.test(hostLower) ||
      /^10\./.test(hostLower) ||
      /^192\.168\./.test(hostLower) ||
      /^169\.254\./.test(hostLower) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(hostLower)
    ) {
      return null;
    }
    // Unwrap Bing News redirect
    if (/bing\.com$/i.test(hostLower) && /apiclick\.aspx/i.test(parsed.pathname)) {
      const realTarget = parsed.searchParams.get("url");
      if (realTarget && /^https?:\/\//i.test(realTarget)) {
        return canonicalizeSearchUrl(realTarget);
      }
    }
    // Reject RSS/search feed pages as citations
    if (
      /format=rss/i.test(parsed.search) ||
      /\/rss\/search/i.test(parsed.pathname) ||
      (/bing\.com$/i.test(hostLower) && /\/news\/search/i.test(parsed.pathname))
    ) {
      return null;
    }
    // Strip tracking params
    for (const key of [...parsed.searchParams.keys()]) {
      if (TRACKING_PARAMS.has(key.toLowerCase()) || /^utm_/i.test(key)) {
        parsed.searchParams.delete(key);
      }
    }
    parsed.hash = "";
    let out = parsed.toString();
    if (out.endsWith("/") && parsed.pathname.length > 1 && !parsed.search) {
      out = out.slice(0, -1);
    }
    return out;
  } catch {
    return null;
  }
}

export function extractDomain(url) {
  try {
    return new URL(url).hostname.replace(/^www\./i, "").toLowerCase();
  } catch {
    return "";
  }
}

export function classifySearchQuery(query) {
  const q = String(query || "").trim();
  const lower = q.toLowerCase();
  const isSchoolTextbook = /\b(book|textbook|chapter|paath|path|syllabus|ncert|cbse|up\s*board|icse|state\s*board|class\s*\d+|grade\s*\d+|hindi\s*book|english\s*book|math\s*book|science\s*book)\b/i.test(q);
  const isEvergreenEdu = isSchoolTextbook || /\b(summary|notes|poem|kavita|essay|tutorial|docs|documentation|guide|meaning|definition|formula|theorem|biography|history of|saransh|prashna)\b/i.test(q);
  const isWeather = /\b(weather|temperature|temp|baarish|mausam|aaj ka mausam|forecast|humidity)\b/i.test(q);
  const isNews = !isEvergreenEdu && /\b(news|breaking|headline|headlines|score|match|cricket|ipl|election|price|stock|share|crypto|bitcoin|today|aaj|abhi|current events|recent news|live update|launched|released|announcement|this week|yesterday)\b/i.test(q);
  const isComparison = /\b(vs\.?|versus|compare|comparison|difference between|better than|pros and cons|alternatives?)\b/i.test(q);
  const personLookup = classifyPersonLookup(q);
  const isTech = /\b(cloudflare|workers?|d1|kv|vectorize|postgres|supabase|firebase|react|next\.?js|vite|typescript|javascript|python|rust|go|kotlin|compose|android|docker|kubernetes|linux|api|sdk|npm|pnpm|sql|graphql|rest|oauth|mcp|jwt|error|exception|bug|fix|benchmark|latency|performance|github|git|css|html|tailwind)\b/i.test(lower);
  const hasDevanagari = /[\u0900-\u097F]/.test(q);
  const isHinglish = /\b(aaj|abhi|kya|kaise|kahan|kaun|kab|kyon|kyo|bhai|yaar|batao|bata|karo|karke|mujhe|mera|meri|mere|mein|hai|hain|aur|nahi|nhi|samjhao|saransh|paath|khabar|samachar)\b/i.test(lower);
  const isIndianOrHindi = hasDevanagari || isHinglish || /\b(india|indian|bharat|hindi|ncert|cbse|icse|up\s*board|jee|neet|upsc|ipl|rupee|inr|delhi|mumbai|lucknow|bangalore|bengaluru|jaipur|hyderabad|chennai|kolkata|pune)\b/i.test(lower);

  const baseCleanQuery = q
    .replace(/\b(web\s*search|google\s*search|online\s*search|internet\s*(?:par|pe|search)|search\s*karke|search\s*karo|karke\s*do|khojo|khoj\s*na|google\s*it)\b/ig, " ")
    .replace(/\s+/g, " ")
    .trim() || q;
  const wantsLogo = /\b(logo|icon|symbol|emblem)\b/i.test(q);
  const cleanQuery = personLookup.target
    ? (personLookup.isRealPhotoLookup ? `${personLookup.target} ${wantsLogo ? "official logo" : "official photo"}` : `${personLookup.target} biography profile`)
    : baseCleanQuery;

  const wikiQuery = cleanQuery
    .replace(/\b(today|breaking|right now|latest|new|summary|do|ka|ki|ke|ko|se|mein|batao|bata)\b/ig, " ")
    .replace(/\s+/g, " ")
    .trim() || cleanQuery;

  let kind = "general";
  if (isSchoolTextbook) kind = "textbook";
  else if (personLookup.isPersonLookup) kind = "person";
  else if (isNews) kind = "news";
  else if (isComparison) kind = "comparison";
  else if (isTech) kind = "coding";
  else if (isEvergreenEdu) kind = "edu";

  return {
    kind,
    isSchoolTextbook,
    isEvergreenEdu,
    isNews,
    isTech,
    isWeather,
    isComparison,
    isPersonLookup: personLookup.isPersonLookup,
    isRealPhotoLookup: personLookup.isRealPhotoLookup,
    hasDevanagari,
    isHinglish,
    isIndianOrHindi,
    cleanQuery,
    wikiQuery
  };
}

/** Decide when chat should browse without waiting for an explicit "search" command. */
export function shouldAutoSearchQuery(query) {
  const q = String(query || "").trim();
  if (!q || q.length > 1200) return false;
  const cls = classifySearchQuery(q);
  if (cls.isPersonLookup || cls.isRealPhotoLookup || cls.isSchoolTextbook || cls.isNews || cls.isWeather || cls.isComparison) return true;
  return /\b(?:web\s*search|google\s*search|online\s*search|internet\s*(?:par|pe|search)|search\s*karke|search\s*karo|khojo|khoj\s*na|google\s*it|latest|newest|current(?:ly)?|right\s+now|today|this\s+week|recent(?:ly)?|as\s+of|release(?:d)?|pricing|prices?|costs?|fees|exchange\s+rate|stock\s+price|availability|forecast|who\s+won|live\s+score|breaking\s+news)\b/i.test(q);
}

export function buildSearchObjective(query, kind = "general", region = "in") {
  const regionNote = region === "in" ? " Prioritize authoritative Indian context when relevant." : "";
  if (kind === "textbook") {
    return "Find the exact official textbook chapter title, author name, board/class syllabus match, concise chapter summary, and key takeaways from verified education portals (NCERT, LearnCBSE, Vedantu, Byju's, TiwariAcademy).";
  }
  if (kind === "news") {
    return "Find the most recent verified news reports with exact publication dates, numbers, official statements, and primary sources." + regionNote;
  }
  if (kind === "coding") {
    return "Find official developer documentation, working code examples, GitHub issues/PRs, release notes, and real production benchmarks.";
  }
  if (kind === "comparison") {
    return "Find factual side-by-side comparisons with real metrics, pricing, limits, strengths, trade-offs, and developer experiences." + regionNote;
  }
  if (kind === "person") {
    return "Verify the person's identity and relevant facts using reliable primary or reputable sources. Distinguish confirmed facts from uncertain matches, and do not substitute a similarly named person." + regionNote;
  }
  if (kind === "edu") {
    return "Find accurate, well-structured explanations, definitions, dates, and reliable educational references." + regionNote;
  }
  return "Find accurate, current, authoritative answers from primary and high-trust sources." + regionNote;
}

export function extractUrlsFromMessage(text) {
  const raw = String(text || "").trim();
  if (!raw) return { urls: [], shouldAutoFetch: false };
  const matches = [...raw.matchAll(/https?:\/\/[^\s<>"')\]}]+/gi)].map((m) => m[0]);
  const urls = [];
  const seen = new Set();
  for (const m of matches) {
    const clean = canonicalizeSearchUrl(m);
    if (!clean || seen.has(clean)) continue;
    const dom = extractDomain(clean);
    // Skip YouTube (handled separately) and direct media files
    if (/youtube\.com|youtu\.be|vimeo\.com/i.test(dom)) continue;
    if (/\.(png|jpg|jpeg|webp|gif|svg|mp4|mp3|wav|zip|tar|gz)$/i.test(clean.split("?")[0])) continue;
    seen.add(clean);
    urls.push(clean);
    if (urls.length >= 3) break;
  }
  if (!urls.length) return { urls: [], shouldAutoFetch: false };
  // Auto-fetch when user pastes a link asking to read/summarize/explain/compare/translate OR sends mostly the URL
  const nonUrlText = raw.replace(/https?:\/\/[^\s<>"')\]}]+/gi, " ").trim();
  const hasReadIntent = /\b(read|fetch|open|visit|analy[sz]e|summari[sz]e|summary|explain|review|audit|extract|key points|tldr|tl;dr|what(?:'s| is) (?:on|in|this)|padh(?:o|na)?|samjha(?:o|na)?|bata(?:o|na)?|saransh|dekho|check|compare|translate|is link|is page|this link|this url|this article|this site|ye link|ye site|ye article)\b/i.test(nonUrlText);
  const isMostlyUrl = nonUrlText.length <= 28;
  const isQrOrImage = /\b(qr|qr\s*code|barcode|draw|generate\s+(?:an?\s+)?image)\b/i.test(nonUrlText);
  return { urls, shouldAutoFetch: !isQrOrImage && (hasReadIntent || isMostlyUrl) };
}

export function parseMcpJsonRpc(raw, expectedId = null) {
  const str = String(raw || "");
  const dataLines = str.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim());
  const candidates = dataLines.length ? dataLines : [str.trim()];
  const parsedList = [];
  for (const candidate of candidates) {
    if (!candidate || candidate === "[DONE]") continue;
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && (parsed.result !== undefined || parsed.error !== undefined)) parsedList.push(parsed);
    } catch {}
  }
  if (expectedId != null) {
    const exact = parsedList.find((p) => String(p.id) === String(expectedId));
    if (exact) return exact;
  }
  return parsedList[parsedList.length - 1] || null;
}

export function parseExaSearchPayload(payload) {
  if (!payload || payload.error || !payload.result || payload.result.isError) return null;
  const blocks = payload.result.content || [];
  const resultText = blocks.filter((b) => b && b.type === "text" && b.text).map((b) => b.text).join("\n");
  if (!resultText || resultText.length < 40) return null;
  const sources = [];
  const seen = new Set();
  const sections = resultText.split(/\n---+\n|\n(?=Title:\s*)/);
  for (const sec of sections) {
    const tm = sec.match(/Title:\s*([^\n]+)/i);
    const um = sec.match(/URL:\s*(https?:\/\/[^\s)\]>]+)/i);
    if (!um) continue;
    const url = canonicalizeSearchUrl(um[1]);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const title = decodeEntities(tm ? tm[1] : url).replace(/\s+/g, " ").trim().slice(0, 200);
    const pm = sec.match(/(?:Published(?:\s+Date)?|Date):\s*([^\n]+)/i);
    const pubDate = pm ? String(pm[1]).trim().slice(0, 40) : undefined;
    const hm = sec.match(/(?:Highlights|Text|Summary):\s*([\s\S]*)/i);
    const snippet = String(hm ? hm[1] : sec)
      .replace(/^Title:.*\n?/i, "")
      .replace(/^URL:.*\n?/i, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 420);
    sources.push({
      title: title || url,
      url,
      snippet,
      ...(pubDate ? { pubDate } : {}),
      engine: "exa"
    });
  }
  if (!sources.length) {
    for (const match of resultText.matchAll(/https?:\/\/[^\s)\]>]+/g)) {
      const url = canonicalizeSearchUrl(match[0]);
      if (url && !seen.has(url)) {
        seen.add(url);
        sources.push({ title: extractDomain(url) || url, url, snippet: "", engine: "exa" });
      }
    }
  }
  if (!sources.length) return null;
  return {
    source: "Exa Web Search",
    engine: "exa",
    content: resultText.slice(0, 12000),
    sources: sources.slice(0, 10)
  };
}

export function parseExaFetchPayload(payload, requestedUrls = []) {
  if (!payload || payload.error || !payload.result || payload.result.isError) return null;
  const blocks = payload.result.content || [];
  const raw = blocks.filter((b) => b && b.type === "text" && b.text).map((b) => b.text).join("\n\n").trim();
  if (!raw || raw.length < 40) return null;
  // Extract title/url if present in Exa fetch markdown output
  const urlMatch = raw.match(/(?:URL|Source):\s*(https?:\/\/[^\s)\]>]+)/i);
  const titleMatch = raw.match(/(?:Title:\s*([^\n]+)|^#\s+([^\n]+))/im);
  const url = canonicalizeSearchUrl(urlMatch?.[1] || requestedUrls[0] || "") || requestedUrls[0] || "";
  const title = decodeEntities(titleMatch?.[1] || titleMatch?.[2] || extractDomain(url) || url).slice(0, 180);
  return {
    url,
    title,
    content: raw.slice(0, 7500),
    charCount: raw.length,
    engine: "exa_fetch"
  };
}

async function callExaMcpTool(toolName, args, timeoutMs = 6500, retries = 1) {
  const headers = {
    "Content-Type": "application/json",
    "Accept": "application/json, text/event-stream",
    "User-Agent": DEFAULT_UA
  };
  const body = JSON.stringify({
    jsonrpc: "2.0",
    id: 2,
    method: "tools/call",
    params: { name: toolName, arguments: args }
  });
  let lastStatus = 0;
  let lastErr = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const t = makeTimeoutSignal(attempt === 0 ? timeoutMs : Math.min(timeoutMs, 5000));
    try {
      const res = await fetch(EXA_MCP_ENDPOINT, {
        method: "POST",
        headers,
        body,
        signal: t.signal
      });
      lastStatus = res.status;
      if (res.ok) {
        const parsed = parseMcpJsonRpc(await res.text(), 2);
        if (parsed && parsed.result && !parsed.result.isError) return parsed;
        lastErr = parsed?.error?.message || "mcp_empty_or_error";
      } else {
        lastErr = `http_${res.status}`;
        if (res.status !== 429 && res.status < 500) break;
      }
    } catch (e) {
      lastErr = (e && e.message) || "fetch_err";
    } finally {
      t.clear();
    }
    if (attempt < retries) {
      await new Promise((r) => setTimeout(r, 180));
    }
  }
  if (lastErr) console.warn(`Exa ${toolName} miss:`, lastErr);
  // Session handshake fallback only if stateless returned 400/406
  if (lastStatus === 400 || lastStatus === 406) {
    const t1 = makeTimeoutSignal(4500);
    try {
      const initRes = await fetch(EXA_MCP_ENDPOINT, {
        method: "POST",
        headers,
        body: JSON.stringify({
          jsonrpc: "2.0", id: 1, method: "initialize",
          params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "nexus-a1", version: "3.0.0" } }
        }),
        signal: t1.signal
      });
      t1.clear();
      if (initRes.ok) {
        const sid = initRes.headers.get("mcp-session-id");
        await initRes.text().catch(() => "");
        const callHeaders = { ...headers, "MCP-Protocol-Version": "2025-03-26" };
        if (sid) callHeaders["mcp-session-id"] = sid;
        const t2 = makeTimeoutSignal(timeoutMs);
        try {
          const callRes = await fetch(EXA_MCP_ENDPOINT, {
            method: "POST", headers: callHeaders, body, signal: t2.signal
          });
          if (callRes.ok) return parseMcpJsonRpc(await callRes.text(), 2);
        } finally { t2.clear(); }
      }
    } catch { t1.clear(); }
  }
  return null;
}

export async function webSearchExaPro(query, opts = {}) {
  const q = String(query || "").trim();
  if (!q) return null;
  const numResults = Math.min(Math.max(Number(opts.numResults) || 6, 3), 10);
  const args = { query: q, numResults };
  if (opts.objective) args.objective = String(opts.objective).slice(0, 420);
  let payload = await callExaMcpTool("web_search_exa", args, opts.timeoutMs || 6800, opts.retries ?? 1);
  if (!payload && opts.objective) {
    payload = await callExaMcpTool("web_search_exa", { query: q, numResults }, 5500, 0);
  }
  return payload ? parseExaSearchPayload(payload) : null;
}

export async function webFetchExa(urls, opts = {}) {
  const list = (Array.isArray(urls) ? urls : [urls])
    .map((u) => canonicalizeSearchUrl(u))
    .filter(Boolean)
    .slice(0, 3);
  if (!list.length) return null;
  const maxCharacters = Math.min(Math.max(Number(opts.maxCharacters) || 6000, 1000), 12000);
  const payload = await callExaMcpTool(
    "web_fetch_exa",
    { urls: list, maxCharacters },
    opts.timeoutMs || 7000,
    opts.retries ?? 1
  );
  return payload ? parseExaFetchPayload(payload, list) : null;
}

export async function webFetchJina(url, opts = {}) {
  const clean = canonicalizeSearchUrl(url);
  if (!clean) return null;
  const t = makeTimeoutSignal(opts.timeoutMs || 6500);
  try {
    const res = await fetch(`${JINA_READER_BASE}${clean}`, {
      headers: {
        "Accept": "text/plain",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        ...(opts.apiKey ? { "Authorization": `Bearer ${opts.apiKey}` } : {})
      },
      signal: t.signal
    });
    if (!res.ok) {
      console.warn(`Jina reader miss: http_${res.status}`);
      return null;
    }
    const raw = (await res.text()).trim();
    if (!raw || raw.length < 60) return null;
    const titleMatch = raw.match(/^Title:\s*([^\n]+)/im);
    const mdIdx = raw.indexOf("Markdown Content:");
    const body = (mdIdx >= 0 ? raw.slice(mdIdx + "Markdown Content:".length) : raw).trim();
    const maxCharacters = Math.min(Math.max(Number(opts.maxCharacters) || 6500, 1000), 12000);
    return {
      url: clean,
      title: decodeEntities(titleMatch?.[1] || extractDomain(clean) || clean).slice(0, 180),
      content: body.slice(0, maxCharacters),
      charCount: body.length,
      engine: "jina_reader"
    };
  } catch (e) {
    console.warn("Jina reader err:", (e && e.message) || "err");
    return null;
  } finally {
    t.clear();
  }
}

export function htmlToCleanText(html, maxChars = 6500) {
  const raw = String(html || "");
  const titleMatch = raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const descMatch = raw.match(/<meta[^>]+(?:name=["']description["']|property=["']og:description["'])[^>]+content=["']([^"']+)["']/i)
    || raw.match(/<meta[^>]+content=["']([^"']+)["'][^>]+(?:name=["']description["']|property=["']og:description["'])/i);
  const cleaned = raw
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|canvas|iframe|header|footer|nav|aside)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<(h[1-6]|p|li|tr|div|section|article|br)\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const text = decodeEntities(cleaned);
  const title = decodeEntities(titleMatch ? titleMatch[1] : "").replace(/\s+/g, " ").trim().slice(0, 180);
  const description = decodeEntities(descMatch ? descMatch[1] : "").replace(/\s+/g, " ").trim().slice(0, 320);
  const combined = (description && !text.slice(0, 400).includes(description.slice(0, 40)) ? `${description}\n\n${text}` : text).slice(0, maxChars);
  return { title, description, content: combined, charCount: combined.length };
}

/** SSRF-safe direct HTML page reader (works inside Cloudflare Workers even when proxy readers 403). */
export async function webFetchDirect(url, opts = {}) {
  const clean = canonicalizeSearchUrl(url);
  if (!clean) return null;
  const t = makeTimeoutSignal(opts.timeoutMs || 5500);
  try {
    const res = await fetch(clean, {
      redirect: "follow",
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,text/plain,text/markdown;q=0.9,*/*;q=0.5",
        "Accept-Language": "en-IN,en;q=0.9"
      },
      signal: t.signal
    });
    if (!res.ok) return null;
    // Block redirects to private/local IPs
    const finalSafe = canonicalizeSearchUrl(res.url || clean);
    if (!finalSafe) return null;
    const ct = String(res.headers.get("content-type") || "").toLowerCase();
    if (!ct.includes("text/") && !ct.includes("html") && !ct.includes("xml") && !ct.includes("json")) return null;
    const body = (await res.text()).slice(0, 180000);
    if (!body || body.length < 60) return null;
    const maxCharacters = Math.min(Math.max(Number(opts.maxCharacters) || 6500, 1000), 12000);
    if (ct.includes("text/plain") || ct.includes("text/markdown")) {
      return { url: finalSafe, title: extractDomain(finalSafe), content: body.slice(0, maxCharacters), charCount: body.length, engine: "direct_fetch" };
    }
    const parsed = htmlToCleanText(body, maxCharacters);
    if (!parsed.content || parsed.content.length < 60) return null;
    // Reject Cloudflare/CAPTCHA interstitial pages
    if (/just a moment\.\.\.|verify you are human|cf-browser-verification|attention required! \| cloudflare/i.test(parsed.title + " " + parsed.content.slice(0, 300))) {
      return null;
    }
    return {
      url: finalSafe,
      title: parsed.title || extractDomain(finalSafe),
      content: parsed.content,
      charCount: parsed.charCount,
      engine: "direct_fetch"
    };
  } catch (e) {
    console.warn("direct fetch err:", (e && e.message) || "err");
    return null;
  } finally {
    t.clear();
  }
}

/** Optional authenticated Exa REST search (activates automatically when EXA_API_KEY secret is set). */
export async function webSearchExaApi(query, apiKey, opts = {}) {
  const key = String(apiKey || "").trim();
  const q = String(query || "").trim();
  if (!key || !q) return null;
  const t = makeTimeoutSignal(opts.timeoutMs || 6500);
  try {
    const res = await fetch("https://api.exa.ai/search", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": key },
      body: JSON.stringify({
        query: q,
        numResults: Math.min(Math.max(Number(opts.numResults) || 6, 3), 10),
        type: "auto",
        contents: { highlights: { numSentences: 4 } }
      }),
      signal: t.signal
    });
    if (!res.ok) {
      if (typeof opts.onHttpError === "function") opts.onHttpError(res.status);
      return null;
    }
    const data = await res.json();
    const results = Array.isArray(data?.results) ? data.results : [];
    const sources = results.map((r) => {
      const url = canonicalizeSearchUrl(r?.url);
      if (!url) return null;
      const snippet = (Array.isArray(r?.highlights) ? r.highlights.join(" ") : (r?.text || "")).replace(/\s+/g, " ").trim().slice(0, 420);
      return { title: String(r?.title || extractDomain(url)).slice(0, 200), url, snippet, pubDate: r?.publishedDate ? String(r.publishedDate).slice(0, 16) : undefined, engine: "exa" };
    }).filter(Boolean);
    if (!sources.length) return null;
    return { source: "Exa API", engine: "exa", content: sources.map((s) => `${s.title} (${s.url}): ${s.snippet}`).join("\n\n").slice(0, 12000), sources };
  } catch {
    if (typeof opts.onRequestError === "function") opts.onRequestError();
    return null;
  } finally { t.clear(); }
}

/** Optional authenticated Tavily REST search (activates automatically when TAVILY_API_KEY secret is set). */
export async function webSearchTavilyApi(query, apiKey, opts = {}) {
  const key = String(apiKey || "").trim();
  const q = String(query || "").trim();
  if (!key || !q) return null;
  const t = makeTimeoutSignal(opts.timeoutMs || 6500);
  try {
    const res = await fetch("https://api.tavily.com/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ api_key: key, query: q, search_depth: opts.deep ? "advanced" : "basic", max_results: Math.min(Number(opts.numResults) || 6, 10) }),
      signal: t.signal
    });
    if (!res.ok) {
      if (typeof opts.onHttpError === "function") opts.onHttpError(res.status);
      return null;
    }
    const data = await res.json();
    const results = Array.isArray(data?.results) ? data.results : [];
    const sources = results.map((r) => {
      const url = canonicalizeSearchUrl(r?.url);
      if (!url) return null;
      return { title: String(r?.title || extractDomain(url)).slice(0, 200), url, snippet: String(r?.content || "").replace(/\s+/g, " ").trim().slice(0, 420), engine: "tavily" };
    }).filter(Boolean);
    if (!sources.length) return null;
    return { source: "Tavily", engine: "tavily", content: sources.map((s) => `${s.title} (${s.url}): ${s.snippet}`).join("\n\n").slice(0, 12000), sources };
  } catch {
    if (typeof opts.onRequestError === "function") opts.onRequestError();
    return null;
  } finally { t.clear(); }
}

/** Optional authenticated Brave Search REST API (2,000 free queries/mo; activates when BRAVE_API_KEY is set). */
export async function webSearchBraveApi(query, apiKey, opts = {}) {
  const key = String(apiKey || "").trim();
  const q = String(query || "").trim();
  if (!key || !q) return null;
  const t = makeTimeoutSignal(opts.timeoutMs || 6500);
  try {
    const params = new URLSearchParams({ q, count: String(Math.min(Math.max(Number(opts.numResults) || 6, 3), 10)) });
    const res = await fetch(`https://api.search.brave.com/res/v1/web/search?${params}`, {
      headers: { "Accept": "application/json", "X-Subscription-Token": key },
      signal: t.signal
    });
    if (!res.ok) {
      if (typeof opts.onHttpError === "function") opts.onHttpError(res.status);
      return null;
    }
    const data = await res.json();
    const results = Array.isArray(data?.web?.results) ? data.web.results : [];
    const sources = results.map((r) => {
      const url = canonicalizeSearchUrl(r?.url);
      if (!url) return null;
      return {
        title: decodeEntities(String(r?.title || extractDomain(url))).slice(0, 200),
        url,
        snippet: decodeEntities(String(r?.description || "")).replace(/\s+/g, " ").trim().slice(0, 420),
        pubDate: r?.page_age ? String(r.page_age).slice(0, 16) : undefined,
        engine: "brave"
      };
    }).filter(Boolean);
    if (!sources.length) return null;
    return { source: "Brave Search", engine: "brave", content: sources.map((s) => `${s.title} (${s.url}): ${s.snippet}`).join("\n\n").slice(0, 12000), sources };
  } catch {
    if (typeof opts.onRequestError === "function") opts.onRequestError();
    return null;
  } finally { t.clear(); }
}

/** Optional authenticated Serper.dev Google Search API (2,500 free credits; activates when SERPER_API_KEY is set). */
export async function webSearchSerperApi(query, apiKey, opts = {}) {
  const key = String(apiKey || "").trim();
  const q = String(query || "").trim();
  if (!key || !q) return null;
  const t = makeTimeoutSignal(opts.timeoutMs || 6500);
  try {
    const res = await fetch("https://google.serper.dev/search", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-API-KEY": key },
      body: JSON.stringify({
        q,
        num: Math.min(Math.max(Number(opts.numResults) || 6, 3), 10),
        gl: opts.region === "global" ? "us" : "in"
      }),
      signal: t.signal
    });
    if (!res.ok) {
      if (typeof opts.onHttpError === "function") opts.onHttpError(res.status);
      return null;
    }
    const data = await res.json();
    const results = Array.isArray(data?.organic) ? data.organic : [];
    const sources = results.map((r) => {
      const url = canonicalizeSearchUrl(r?.link);
      if (!url) return null;
      return {
        title: String(r?.title || extractDomain(url)).slice(0, 200),
        url,
        snippet: String(r?.snippet || "").replace(/\s+/g, " ").trim().slice(0, 420),
        pubDate: r?.date ? String(r.date).slice(0, 24) : undefined,
        engine: "serper"
      };
    }).filter(Boolean);
    if (!sources.length) return null;
    return { source: "Serper Google Search", engine: "serper", content: sources.map((s) => `${s.title} (${s.url}): ${s.snippet}`).join("\n\n").slice(0, 12000), sources };
  } catch {
    if (typeof opts.onRequestError === "function") opts.onRequestError();
    return null;
  } finally { t.clear(); }
}

/** Optional authenticated Jina Search API (s.jina.ai requires Bearer key; activates when JINA_API_KEY is set). */
export async function webSearchJinaApi(query, apiKey, opts = {}) {
  const key = String(apiKey || "").trim();
  const q = String(query || "").trim();
  if (!key || !q) return null;
  const t = makeTimeoutSignal(opts.timeoutMs || 7000);
  try {
    const res = await fetch(`https://s.jina.ai/?q=${encodeURIComponent(q)}`, {
      headers: {
        "Accept": "application/json",
        "Authorization": `Bearer ${key}`,
        "X-Retain-Images": "none",
        "X-Respond-With": "no-content"
      },
      signal: t.signal
    });
    if (!res.ok) {
      if (typeof opts.onHttpError === "function") opts.onHttpError(res.status);
      return null;
    }
    const data = await res.json();
    const results = Array.isArray(data?.data) ? data.data : [];
    const sources = results.slice(0, Math.min(Number(opts.numResults) || 6, 10)).map((r) => {
      const url = canonicalizeSearchUrl(r?.url);
      if (!url) return null;
      return {
        title: String(r?.title || extractDomain(url)).slice(0, 200),
        url,
        snippet: String(r?.description || r?.content || "").replace(/\s+/g, " ").trim().slice(0, 420),
        engine: "jina"
      };
    }).filter(Boolean);
    if (!sources.length) return null;
    return { source: "Jina Search", engine: "jina", content: sources.map((s) => `${s.title} (${s.url}): ${s.snippet}`).join("\n\n").slice(0, 12000), sources };
  } catch {
    if (typeof opts.onRequestError === "function") opts.onRequestError();
    return null;
  } finally { t.clear(); }
}

/** Optional official TinyFish Search REST API (GET https://api.search.tinyfish.ai, X-API-Key; 500 free req/hr on Hobby). */
export async function webSearchTinyFishApi(query, apiKey, opts = {}) {
  const key = String(apiKey || "").trim();
  const q = String(query || "").trim();
  if (!key || !q) return null;
  const t = makeTimeoutSignal(opts.timeoutMs || 6500);
  try {
    const params = new URLSearchParams({ query: q.slice(0, 2000) });
    if (opts.purpose) params.set("purpose", String(opts.purpose).slice(0, 2000));
    if (opts.location) params.set("location", String(opts.location));
    if (opts.language) params.set("language", String(opts.language));
    if (opts.domainType && ["web", "news", "research_paper"].includes(opts.domainType)) {
      params.set("domain_type", opts.domainType);
    }
    if (opts.recencyMinutes && Number(opts.recencyMinutes) > 0) {
      params.set("recency_minutes", String(Math.floor(Number(opts.recencyMinutes))));
    }
    const res = await fetch(`https://api.search.tinyfish.ai/?${params.toString()}`, {
      method: "GET",
      headers: { "Accept": "application/json", "X-API-Key": key },
      signal: t.signal
    });
    if (!res.ok) {
      if (typeof opts.onHttpError === "function") opts.onHttpError(res.status);
      console.warn(`TinySearch miss: http_${res.status}`);
      return null;
    }
    const data = await res.json();
    const results = Array.isArray(data?.results) ? data.results : [];
    const maxN = Math.min(Math.max(Number(opts.numResults) || 8, 3), 12);
    const sources = results.slice(0, maxN).map((r) => {
      const url = canonicalizeSearchUrl(r?.url);
      if (!url) return null;
      return {
        title: decodeEntities(String(r?.title || r?.site_name || extractDomain(url))).slice(0, 200),
        url,
        snippet: decodeEntities(String(r?.snippet || "")).replace(/\s+/g, " ").trim().slice(0, 420),
        pubDate: r?.published_date ? String(r.published_date).slice(0, 24) : undefined,
        engine: "tinyfish"
      };
    }).filter(Boolean);
    if (!sources.length) return null;
    return {
      source: "TinySearch",
      engine: "tinyfish",
      content: sources.map((s) => `${s.title} (${s.url}): ${s.snippet}`).join("\n\n").slice(0, 12000),
      sources
    };
  } catch (e) {
    if (typeof opts.onRequestError === "function") opts.onRequestError();
    console.warn("TinySearch err:", (e && e.message) || "err");
    return null;
  } finally { t.clear(); }
}

/** Optional official TinyFish Fetch REST API (POST https://api.fetch.tinyfish.ai, X-API-Key; 1,000 free URLs/day on Hobby, JS-rendered). */
export async function webFetchTinyFishApi(urls, apiKey, opts = {}) {
  const key = String(apiKey || "").trim();
  const list = (Array.isArray(urls) ? urls : [urls])
    .map((u) => canonicalizeSearchUrl(u))
    .filter(Boolean)
    .slice(0, 10);
  if (!key || !list.length) return null;
  const t = makeTimeoutSignal(opts.timeoutMs || 8000);
  try {
    const body = { urls: list, format: "markdown" };
    if (opts.purpose) body.purpose = String(opts.purpose).slice(0, 2000);
    const res = await fetch("https://api.fetch.tinyfish.ai/", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Accept": "application/json", "X-API-Key": key },
      body: JSON.stringify(body),
      signal: t.signal
    });
    if (!res.ok) {
      console.warn(`TinyFetch miss: http_${res.status}`);
      return null;
    }
    const data = await res.json();
    const results = Array.isArray(data?.results) ? data.results : [];
    const hit = results.find((r) => r && typeof r.text === "string" && r.text.trim().length >= 40);
    if (!hit) return null;
    const finalUrl = canonicalizeSearchUrl(hit.final_url || hit.url || list[0]) || list[0];
    const maxCharacters = Math.min(Math.max(Number(opts.maxCharacters) || 6500, 1000), 12000);
    const desc = hit.description ? `${String(hit.description).trim()}\n\n` : "";
    const text = (desc && !hit.text.slice(0, 240).includes(String(hit.description).slice(0, 40)) ? desc + hit.text : hit.text).trim().slice(0, maxCharacters);
    return {
      url: finalUrl,
      title: decodeEntities(String(hit.title || extractDomain(finalUrl) || finalUrl)).slice(0, 180),
      content: text,
      charCount: text.length,
      engine: "tinyfish_fetch"
    };
  } catch (e) {
    console.warn("TinyFetch err:", (e && e.message) || "err");
    return null;
  } finally { t.clear(); }
}

/** Races TinyFetch (if key set) + Exa web_fetch_exa + Jina Reader + SSRF-safe direct HTML fetch for ultra-fast, high-uptime reading. */
export async function webFetchUrlPro(urls, opts = {}) {
  const list = (Array.isArray(urls) ? urls : [urls])
    .map((u) => canonicalizeSearchUrl(u))
    .filter(Boolean)
    .slice(0, 3);
  if (!list.length) return null;
  const wrapNonNull = async (p) => {
    const v = await p;
    if (!v || !v.content || v.content.length < 60) throw new Error("empty");
    return v;
  };
  const racers = [
    wrapNonNull(webFetchDirect(list[0], opts)),
    wrapNonNull(webFetchExa(list, { ...opts, retries: 0 })),
    wrapNonNull(webFetchJina(list[0], opts))
  ];
  if (opts.tinyfishApiKey) {
    racers.unshift(wrapNonNull(webFetchTinyFishApi(list, opts.tinyfishApiKey, opts)));
  }
  try {
    return await Promise.any(racers);
  } catch {
    return null;
  }
}

/** Safe read-only diagnostic probe for Cloudflare Worker egress verification (exact HTTP status + head). */
export async function probeSearchEngines() {
  const CHROME_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
  const timeFetch = async (name, url, init, timeoutMs = 5500) => {
    const t0 = Date.now();
    const t = makeTimeoutSignal(timeoutMs);
    try {
      const r = await fetch(url, { ...init, signal: t.signal });
      const txt = await r.text();
      return {
        name,
        ok: r.ok,
        status: r.status,
        ms: Date.now() - t0,
        len: txt.length,
        head: txt.replace(/\s+/g, " ").slice(0, 140)
      };
    } catch (e) {
      return { name, ok: false, status: 0, ms: Date.now() - t0, error: (e && e.message) || String(e) };
    } finally { t.clear(); }
  };
  const probes = await Promise.all([
    timeFetch("exa_search_chrome", EXA_MCP_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Accept": "application/json, text/event-stream", "User-Agent": CHROME_UA },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "web_search_exa", arguments: { query: "Class 9 Hindi Ganga chapter 5 summary", numResults: 3 } } })
    }),
    timeFetch("exa_fetch_chrome", EXA_MCP_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Accept": "application/json, text/event-stream", "User-Agent": CHROME_UA },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "web_fetch_exa", arguments: { urls: ["https://open-meteo.com/"], maxCharacters: 1500 } } })
    }),
    timeFetch("jina_reader_chrome", "https://r.jina.ai/https://open-meteo.com/", {
      headers: { "Accept": "text/plain", "User-Agent": CHROME_UA }
    }),
    timeFetch("jina_search_chrome", "https://s.jina.ai/?q=" + encodeURIComponent("Class 9 Hindi Ganga chapter 5"), {
      headers: { "Accept": "text/plain", "User-Agent": CHROME_UA }
    }),
    timeFetch("ddg_lite_post_chrome", "https://lite.duckduckgo.com/lite/", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": CHROME_UA, "Accept": "text/html" },
      body: new URLSearchParams({ q: "Class 9 Hindi Ganga chapter 5 summary" })
    }),
    timeFetch("ddg_html_post_chrome", "https://html.duckduckgo.com/html/", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": CHROME_UA, "Accept": "text/html" },
      body: new URLSearchParams({ q: "Class 9 Hindi Ganga chapter 5 summary" })
    }),
    timeFetch("direct_fetch_open_meteo", "https://open-meteo.com/", {
      headers: { "User-Agent": CHROME_UA, "Accept": "text/html,application/xhtml+xml", "Accept-Language": "en-IN,en;q=0.9" }
    }),
    timeFetch("hn_algolia_chrome", "https://hn.algolia.com/api/v1/search?query=Cloudflare+Workers&tags=story&hitsPerPage=3", {
      headers: { "User-Agent": CHROME_UA, "Accept": "application/json" }
    }, 4500),
    timeFetch("stackoverflow_chrome", "https://api.stackexchange.com/2.3/search/advanced?order=desc&sort=relevance&site=stackoverflow&pagesize=3&q=Cloudflare+Workers+D1", {
      headers: { "User-Agent": CHROME_UA, "Accept": "application/json" }
    }, 4500),
    timeFetch("google_news_rss_chrome", "https://news.google.com/rss/search?q=AI+news&hl=en-IN&gl=IN&ceid=IN:en", {
      headers: { "User-Agent": CHROME_UA, "Accept": "application/rss+xml, application/xml, text/xml" }
    }, 4500),
    timeFetch("bing_news_rss_chrome", "https://www.bing.com/news/search?q=AI+news&format=RSS", {
      headers: { "User-Agent": CHROME_UA, "Accept": "application/rss+xml, application/xml, text/xml" }
    }, 4500),
    timeFetch("wikipedia_en", "https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=Open-Meteo&format=json", {
      headers: { "User-Agent": "NexusAI/9.0 (research; +https://nexus-a1.apikeyakhilka.workers.dev)", "Accept": "application/json" }
    }, 4500)
  ]);
  return probes;
}

export async function webSearchHnAlgolia(query, opts = {}) {
  try {
    const q = String(query || "").trim();
    if (!q) return null;
    const endpoint = opts.recent
      ? "https://hn.algolia.com/api/v1/search_by_date"
      : "https://hn.algolia.com/api/v1/search";
    const url = `${endpoint}?query=${encodeURIComponent(q)}&tags=story&hitsPerPage=${Math.min(Number(opts.limit) || 6, 8)}`;
    const res = await fetch(url, {
      headers: { "User-Agent": DEFAULT_UA, "Accept": "application/json" },
      signal: AbortSignal.timeout(opts.timeoutMs || 4500)
    });
    if (!res.ok) return null;
    const data = await res.json();
    const hits = Array.isArray(data?.hits) ? data.hits : [];
    const sources = [];
    for (const h of hits) {
      const target = canonicalizeSearchUrl(h.url || `https://news.ycombinator.com/item?id=${h.objectID}`);
      if (!target) continue;
      const title = String(h.title || "").trim().slice(0, 180);
      if (!title) continue;
      const snippet = `${h.points ?? 0} pts · ${h.num_comments ?? 0} comments on HN` + (h.story_text ? ` — ${String(h.story_text).replace(/<[^>]+>/g, " ").slice(0, 200)}` : "");
      sources.push({
        title,
        url: target,
        snippet,
        pubDate: h.created_at ? String(h.created_at).slice(0, 10) : undefined,
        engine: "hn"
      });
    }
    if (!sources.length) return null;
    return {
      source: "Hacker News",
      engine: "hn",
      content: sources.map((s) => `- ${s.title} (${s.pubDate || ""}): ${s.snippet}`).join("\n"),
      sources
    };
  } catch {
    return null;
  }
}

export async function webSearchStackOverflow(query, opts = {}) {
  try {
    const q = String(query || "").trim();
    if (!q) return null;
    const url = `https://api.stackexchange.com/2.3/search/advanced?order=desc&sort=relevance&site=stackoverflow&pagesize=${Math.min(Number(opts.limit) || 5, 6)}&q=${encodeURIComponent(q)}`;
    const res = await fetch(url, {
      headers: { "User-Agent": DEFAULT_UA, "Accept": "application/json" },
      signal: AbortSignal.timeout(opts.timeoutMs || 4500)
    });
    if (!res.ok) return null;
    const data = await res.json();
    const items = Array.isArray(data?.items) ? data.items : [];
    const sources = [];
    for (const it of items) {
      const link = canonicalizeSearchUrl(it.link);
      if (!link || !it.title) continue;
      const tags = Array.isArray(it.tags) ? it.tags.slice(0, 4).join(", ") : "";
      const snippet = `${it.is_answered ? "Answered" : "Open"} · score ${it.score ?? 0} · ${it.answer_count ?? 0} answers` + (tags ? ` · [${tags}]` : "");
      sources.push({
        title: decodeEntities(it.title).slice(0, 180),
        url: link,
        snippet,
        pubDate: it.last_activity_date ? new Date(it.last_activity_date * 1000).toISOString().slice(0, 10) : undefined,
        engine: "stackoverflow"
      });
    }
    if (!sources.length) return null;
    return {
      source: "Stack Overflow",
      engine: "stackoverflow",
      content: sources.map((s) => `- ${s.title}: ${s.snippet}`).join("\n"),
      sources
    };
  } catch {
    return null;
  }
}

export function parseRssItemsClean(xmlText, limit = 8, engine = "rss") {
  const blocks = String(xmlText || "").match(/<item\b[^>]*>[\s\S]*?<\/item>/gi) || [];
  const items = [];
  for (const block of blocks) {
    if (items.length >= limit) break;
    const tMatch = block.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const lMatch = block.match(/<link[^>]*>([\s\S]*?)<\/link>/i);
    const dMatch = block.match(/<description[^>]*>([\s\S]*?)<\/description>/i);
    const pMatch = block.match(/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i);
    const title = decodeEntities(tMatch ? tMatch[1] : "").replace(/\s+/g, " ").trim();
    const url = canonicalizeSearchUrl(lMatch ? lMatch[1] : "");
    const snippet = decodeEntities(dMatch ? dMatch[1] : "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 280);
    const pubDate = decodeEntities(pMatch ? pMatch[1] : "").trim();
    if (!title || title.length < 6 || /^(bing news|google news)$/i.test(title) || !url) continue;
    items.push({ title: title.slice(0, 200), url, snippet: snippet || title, ...(pubDate ? { pubDate } : {}), engine });
  }
  return items;
}

export async function webSearchGoogleNewsRss(query, opts = {}) {
  try {
    const region = opts.region === "global" ? "global" : "in";
    const lang = opts.lang === "hi" ? "hi" : "en";
    const locale = region === "in"
      ? (lang === "hi" ? "hl=hi&gl=IN&ceid=IN:hi" : "hl=en-IN&gl=IN&ceid=IN:en")
      : "hl=en-US&gl=US&ceid=US:en";
    const rssUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(String(query || "").trim())}&${locale}`;
    const res = await fetch(rssUrl, {
      headers: { "User-Agent": DEFAULT_UA, "Accept": "application/rss+xml, application/xml, text/xml, */*" },
      signal: AbortSignal.timeout(opts.timeoutMs || 5000)
    });
    if (!res.ok) return null;
    const sources = parseRssItemsClean(await res.text(), opts.limit || 8, lang === "hi" ? "gnews_hi" : "gnews");
    if (!sources.length) return null;
    return {
      source: lang === "hi" ? "Google News (HI)" : "Google News",
      engine: lang === "hi" ? "gnews_hi" : "gnews",
      content: sources.map((s) => `- ${s.title}${s.pubDate ? ` (${s.pubDate.slice(0, 16)})` : ""}${s.snippet && s.snippet !== s.title ? ` — ${s.snippet}` : ""}`).join("\n"),
      sources
    };
  } catch {
    return null;
  }
}

function queryTokens(query) {
  return String(query || "")
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u097F]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
}

function authorityBonus(domain) {
  if (!domain) return 0;
  for (const d of LOW_SIGNAL_DOMAINS) {
    if (domain === d || domain.endsWith("." + d)) return -1.8;
  }
  for (const d of HIGH_AUTHORITY_DOMAINS) {
    if (domain === d || domain.endsWith("." + d)) return 1.6;
  }
  if (/\.gov$|\.edu$|\.ac\.in$|\.nic\.in$/i.test(domain)) return 1.8;
  return 0;
}

function freshnessBonus(pubDateStr, isNews) {
  if (!pubDateStr || !isNews) return 0;
  const t = Date.parse(pubDateStr);
  if (Number.isNaN(t)) return 0;
  const ageDays = (Date.now() - t) / 86400000;
  if (ageDays <= 1.5) return 2.2;
  if (ageDays <= 4) return 1.4;
  if (ageDays <= 14) return 0.7;
  if (ageDays > 180) return -0.8;
  return 0;
}

const UPCOMING_EVENT_RE = /\b(when\s+(?:will|does|is)|upcoming|next\s+(?:season|edition|match|release|launch|exam|ipl|world\s*cup|election|version)|start\s+date|kick\s*-?\s*off|release\s+date|launch\s+date|schedule|kab\s+(?:start|shuru|hoga|hogi|aayega|aayegi|chalega))\b/i;

export function enrichTemporalSearchQuery(query, now = new Date()) {
  const raw = String(query || "").trim();
  if (!raw || raw.length < 6) return raw;
  // Never rewrite queries that already name a specific year (2020-2039) or are pure code/math
  if (/\b20[23]\d\b/.test(raw)) return raw;
  if (UPCOMING_EVENT_RE.test(raw)) {
    const curYear = now.getUTCFullYear();
    const targetYear = now.getUTCMonth() >= 9 ? curYear + 1 : curYear;
    return `${raw} ${targetYear}`;
  }
  return raw;
}

function yearRecencyBonus(item, query, now = new Date()) {
  const q = String(query || "").toLowerCase();
  const isUpcoming = UPCOMING_EVENT_RE.test(q);
  const wantsLatest = isUpcoming || /\b(latest|new|revised|updated|current|curriculum|syllabus|edition|2026|2027)\b/.test(q);
  if (!wantsLatest) return 0;
  const hay = `${item.title || ""} ${item.url || ""} ${item.snippet || ""}`.toLowerCase();
  const curYear = now.getUTCFullYear();
  const hasNextYear = new RegExp(`2026\\s*[-–/]\\s*27|curriculum\\s*main\\s*27|\\b${curYear + 1}\\b`).test(hay);
  const hasCurYear = new RegExp(`\\b${curYear}\\b`).test(hay);
  const hasPastYear = new RegExp(`\\b(${curYear - 1}|${curYear - 2}|${curYear - 3})\\b`).test(hay);
  const hasStaleCycle = /2025\s*[-–/]\s*26|2024\s*[-–/]\s*25|2023\s*[-–/]\s*24|curriculum\s*main\s*2[456]/.test(hay);
  let bonus = 0;
  if (hasNextYear) bonus += isUpcoming ? 3.4 : 2.6;
  else if (hasCurYear) bonus += 1.5;
  if (isUpcoming && hasPastYear && !hasNextYear && !hasCurYear) bonus -= 4.0;
  else if (hasStaleCycle && !hasNextYear) bonus -= 3.2;
  if (/(?:youtube\.com|youtu\.be)$/i.test(item.domain || "") && /\b(chapter|chapters|syllabus|book|list|table|curriculum|specs|pricing|docs)\b/.test(q)) {
    bonus -= 1.4;
  }
  return bonus;
}

export function shouldAutoFetchTopPages(query, cls = {}, searchMode = "fusion") {
  if (searchMode === "deep") return true;
  if (searchMode === "fast") return false;
  if (cls?.isSchoolTextbook || cls?.isComparison) return true;
  return /\b(all\s+chapters|chapter\s+list|chapters?|syllabus|index|table\s+of\s+contents|curriculum|full\s+list|complete\s+list|price\s+list|specs?|specifications|2026|2027|latest|revised)\b/i.test(String(query || ""));
}

export function pickReadableFetchTargets(sources, maxTargets = 2) {
  const list = Array.isArray(sources) ? sources : [];
  const skipHost = /(?:^|\.)(wikipedia\.org|youtube\.com|youtu\.be|instagram\.com|facebook\.com|reddit\.com|x\.com|twitter\.com|linkedin\.com|pinterest\.com|quora\.com)$/i;
  const seenDomains = new Set();
  const picks = [];
  for (const s of list) {
    const u = String(s?.url || "").trim();
    if (!u || !/^https?:\/\//i.test(u)) continue;
    if (/\.pdf(?:[?#]|$)/i.test(u)) continue;
    const dom = String(s?.domain || extractDomain(u) || "").toLowerCase();
    if (!dom || skipHost.test(dom) || seenDomains.has(dom)) continue;
    seenDomains.add(dom);
    picks.push(s);
    if (picks.length >= maxTargets) break;
  }
  return picks;
}

export function fuseAndRerankSearchResults(query, engineResults = [], opts = {}) {
  const cls = opts.cls || classifySearchQuery(query);
  const tokens = queryTokens(query);
  const maxSources = Math.min(Math.max(Number(opts.maxSources) || 8, 3), 12);
  const maxPerDomain = cls.isSchoolTextbook ? 3 : 2;
  const byUrl = new Map();
  const enginesUsedSet = new Set();
  const rawContents = [];

  for (const res of engineResults) {
    if (!res || typeof res !== "object") continue;
    const eng = res.engine || String(res.source || "web").toLowerCase().replace(/[^a-z0-9]+/g, "_");
    const srcs = Array.isArray(res.sources) ? res.sources : [];
    if (srcs.length) enginesUsedSet.add(res.source || eng);
    if (res.content && String(res.content).length > 50) {
      rawContents.push({
        source: res.source || eng,
        engine: eng,
        url: srcs[0]?.url || undefined,
        content: String(res.content).slice(0, 6200)
      });
    }
    for (const s of srcs) {
      const url = canonicalizeSearchUrl(s?.url);
      if (!url) continue;
      const domain = extractDomain(url);
      const title = decodeEntities(String(s?.title || domain || url)).replace(/\s+/g, " ").trim().slice(0, 200);
      const snippet = String(s?.snippet || "").replace(/\s+/g, " ").trim().slice(0, 420);
      const prev = byUrl.get(url);
      if (prev) {
        if (!prev.engines.includes(eng)) prev.engines.push(eng);
        if (snippet.length > prev.snippet.length) prev.snippet = snippet;
        if (!prev.pubDate && s?.pubDate) prev.pubDate = s.pubDate;
        if ((prev.title === prev.url || prev.title === prev.domain) && title && title !== url) prev.title = title;
      } else {
        byUrl.set(url, {
          title: title || domain || url,
          url,
          domain,
          snippet,
          pubDate: s?.pubDate || undefined,
          engines: [eng]
        });
      }
    }
  }

  const scored = [];
  for (const item of byUrl.values()) {
    const titleLow = item.title.toLowerCase();
    const snipLow = item.snippet.toLowerCase();
    let score = 0;

    // Exa semantic richness boost
    if (item.engines.includes("exa")) score += 1.4;
    if (item.engines.includes("exa_fetch")) score += 2.6;
    // Multi-engine consensus boost
    if (item.engines.length >= 2) score += 1.6 * (item.engines.length - 1);

    // Relevance match
    if (tokens.length) {
      let titleHits = 0;
      let snipHits = 0;
      for (const tok of tokens) {
        if (titleLow.includes(tok)) titleHits++;
        if (snipLow.includes(tok)) snipHits++;
      }
      score += (titleHits / tokens.length) * 3.0;
      score += (snipHits / tokens.length) * 1.6;
    }

    // Authority, freshness & academic/edition recency
    score += authorityBonus(item.domain);
    score += freshnessBonus(item.pubDate, cls.isNews);
    score += yearRecencyBonus(item, query);

    // Prefer richer excerpts
    if (item.snippet.length >= 120) score += 0.5;
    if (cls.isSchoolTextbook && /wikipedia\.org$/i.test(item.domain)) score -= 4.0;

    scored.push({ ...item, score: Number(score.toFixed(2)) });
  }

  scored.sort((a, b) => b.score - a.score);

  // Domain diversity cap
  const domainCount = new Map();
  const selected = [];
  for (const item of scored) {
    const cnt = domainCount.get(item.domain) || 0;
    if (cnt >= maxPerDomain) continue;
    domainCount.set(item.domain, cnt + 1);
    selected.push({
      title: item.title,
      url: item.url,
      snippet: item.snippet || undefined,
      pubDate: item.pubDate || undefined,
      engine: item.engines.join("+"),
      domain: item.domain
    });
    if (selected.length >= maxSources) break;
  }

  if (!selected.length && !rawContents.length) return null;

  const enginesUsed = [...enginesUsedSet];
  const lines = [];
  if (selected.length) {
    lines.push(`Fused ${selected.length} verified sources (${enginesUsed.join(" + ") || "Web"}):`);
    selected.forEach((s, i) => {
      const meta = [s.domain, s.pubDate ? String(s.pubDate).slice(0, 16) : ""].filter(Boolean).join(" · ");
      lines.push(`\n[${i + 1}] ${s.title}${meta ? ` (${meta})` : ""}`);
      if (s.snippet) lines.push(s.snippet);
    });
  }
  // Include rich Exa / fetched full-page markdown context (up to 2 primary pages) so synthesis never fills gaps from stale memory
  const fetchedPages = rawContents.filter((c) => c.engine === "exa_fetch").slice(0, 2);
  const exaSearchRich = rawContents.find((c) => c.engine === "exa");
  const extraParts = [];
  for (let fi = 0; fi < fetchedPages.length; fi++) {
    const fp = fetchedPages[fi];
    const citeIdx = fp.url ? selected.findIndex((s) => s.url === fp.url) + 1 : 0;
    const tag = citeIdx > 0 ? `[${citeIdx}] ` : "";
    extraParts.push(`\n\n--- FULL PAGE EXCERPT ${tag}(${fp.source}${fp.url ? " · " + fp.url : ""}) ---\n${fp.content.slice(0, 5600)}`);
  }
  if (exaSearchRich && (!selected.length || exaSearchRich.content.length > 600)) {
    extraParts.push(`\n\n--- DETAILED WEB CONTEXT (${exaSearchRich.source}) ---\n${exaSearchRich.content.slice(0, 4200)}`);
  } else if (!selected.length && rawContents[0]) {
    extraParts.push(`\n\n${rawContents[0].content.slice(0, 4200)}`);
  }

  const primaryLabel = enginesUsed.length > 1
    ? `NEXUS Fusion (${enginesUsed.slice(0, 3).join(" + ")})`
    : (enginesUsed[0] || "NEXUS Web Search");

  return {
    source: primaryLabel,
    content: (lines.join("\n") + extraParts.join("")).slice(0, 18500),
    sources: selected,
    enginesUsed,
    fusedCount: selected.length
  };
}

function isSafeHttpsImageUrl(raw) {
  try {
    const u = new URL(String(raw || "").trim());
    if (u.protocol !== "https:" && u.protocol !== "http:") return false;
    const h = u.hostname.toLowerCase();
    if (!h || h === "localhost" || h.endsWith(".local") || /^(\d+\.){3}\d+$/.test(h)) return false;
    if (/gstatic\.com\/images\?q=tbn:/i.test(u.href)) return true; // valid Google image thumbnail
    if (/data:|javascript:/i.test(u.href)) return false;
    return true;
  } catch {
    return false;
  }
}

/** Real-time Google Images search via Serper.dev (POST https://google.serper.dev/images). */
export async function webSearchSerperImages(query, apiKey, opts = {}) {
  const key = String(apiKey || "").trim();
  const q = String(query || "").trim();
  if (!key || !q) return null;
  const t = makeTimeoutSignal(opts.timeoutMs || 6500);
  try {
    const res = await fetch("https://google.serper.dev/images", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-API-KEY": key },
      body: JSON.stringify({
        q,
        num: Math.min(Math.max(Number(opts.numResults) || 8, 3), 12),
        gl: opts.region === "global" ? "us" : "in"
      }),
      signal: t.signal
    });
    if (!res.ok) {
      if (typeof opts.onHttpError === "function") opts.onHttpError(res.status);
      return null;
    }
    const data = await res.json();
    const items = Array.isArray(data?.images) ? data.images : [];
    const photos = [];
    for (let i = 0; i < items.length; i++) {
      const it = items[i] || {};
      const full = String(it.imageUrl || "").trim();
      const thumb = String(it.thumbnailUrl || full).trim();
      if (!isSafeHttpsImageUrl(full) && !isSafeHttpsImageUrl(thumb)) continue;
      const safeFull = isSafeHttpsImageUrl(full) ? full : thumb;
      const safeThumb = isSafeHttpsImageUrl(thumb) ? thumb : safeFull;
      const pageUrl = canonicalizeSearchUrl(it.link) || safeFull;
      photos.push({
        id: "srp_" + i + "_" + Math.abs(safeFull.length * 31 + i),
        thumbnail: safeThumb,
        medium: safeThumb,
        full: safeFull,
        hd: safeFull,
        description: String(it.title || q).slice(0, 200),
        tags: String(it.title || q).slice(0, 140),
        likes: 0,
        user: String(it.source || extractDomain(pageUrl) || "Google Images").slice(0, 80),
        pageUrl,
        width: Number(it.imageWidth || it.thumbnailWidth || 0),
        height: Number(it.imageHeight || it.thumbnailHeight || 0),
        source: "Google Images"
      });
    }
    if (!photos.length) return null;
    return { success: true, total: photos.length, photos, query: q, source: "Google Images", engine: "serper_images" };
  } catch {
    if (typeof opts.onRequestError === "function") opts.onRequestError();
    return null;
  } finally { t.clear(); }
}

/** Real-time Web Images search via Tavily Search API (include_images + descriptions). */
export async function webSearchTavilyImages(query, apiKey, opts = {}) {
  const key = String(apiKey || "").trim();
  const q = String(query || "").trim();
  if (!key || !q) return null;
  const t = makeTimeoutSignal(opts.timeoutMs || 6500);
  try {
    const res = await fetch("https://api.tavily.com/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: key,
        query: q,
        search_depth: "basic",
        include_images: true,
        include_image_descriptions: true,
        max_results: Math.min(Math.max(Number(opts.numResults) || 8, 3), 10)
      }),
      signal: t.signal
    });
    if (!res.ok) {
      if (typeof opts.onHttpError === "function") opts.onHttpError(res.status);
      return null;
    }
    const data = await res.json();
    const images = Array.isArray(data?.images) ? data.images : [];
    const results = Array.isArray(data?.results) ? data.results : [];
    const photos = [];
    for (let i = 0; i < images.length; i++) {
      const it = images[i];
      const url = typeof it === "string" ? it : String(it?.url || "");
      const desc = typeof it === "string" ? q : String(it?.description || q);
      if (!isSafeHttpsImageUrl(url)) continue;
      const pageUrl = canonicalizeSearchUrl(results[i]?.url || results[0]?.url) || url;
      photos.push({
        id: "tvl_" + i + "_" + Math.abs(url.length * 17 + i),
        thumbnail: url,
        medium: url,
        full: url,
        hd: url,
        description: desc.slice(0, 200),
        tags: desc.slice(0, 140),
        likes: 0,
        user: extractDomain(url) || "Tavily Images",
        pageUrl,
        width: 0,
        height: 0,
        source: "Tavily Images"
      });
    }
    if (!photos.length) return null;
    return { success: true, total: photos.length, photos, query: q, source: "Tavily Images", engine: "tavily_images" };
  } catch {
    if (typeof opts.onRequestError === "function") opts.onRequestError();
    return null;
  } finally { t.clear(); }
}

/** Real-time Web Images search via Brave Search API (activates when BRAVE_API_KEY is set). */
export async function webSearchBraveImages(query, apiKey, opts = {}) {
  const key = String(apiKey || "").trim();
  const q = String(query || "").trim();
  if (!key || !q) return null;
  const t = makeTimeoutSignal(opts.timeoutMs || 6500);
  try {
    const count = Math.min(Math.max(Number(opts.numResults) || 8, 3), 12);
    const res = await fetch(`https://api.search.brave.com/res/v1/images/search?q=${encodeURIComponent(q)}&count=${count}&safesearch=strict`, {
      headers: { "Accept": "application/json", "X-Subscription-Token": key },
      signal: t.signal
    });
    if (!res.ok) {
      if (typeof opts.onHttpError === "function") opts.onHttpError(res.status);
      return null;
    }
    const data = await res.json();
    const results = Array.isArray(data?.results) ? data.results : [];
    const photos = [];
    for (let i = 0; i < results.length; i++) {
      const r = results[i] || {};
      const full = String(r?.properties?.url || r?.thumbnail?.src || "").trim();
      const thumb = String(r?.thumbnail?.src || full).trim();
      if (!isSafeHttpsImageUrl(full) && !isSafeHttpsImageUrl(thumb)) continue;
      const pageUrl = canonicalizeSearchUrl(r?.url) || (isSafeHttpsImageUrl(full) ? full : thumb);
      photos.push({
        id: "brv_" + i + "_" + Math.abs(full.length * 19 + i),
        thumbnail: isSafeHttpsImageUrl(thumb) ? thumb : full,
        medium: isSafeHttpsImageUrl(thumb) ? thumb : full,
        full: isSafeHttpsImageUrl(full) ? full : thumb,
        hd: isSafeHttpsImageUrl(full) ? full : thumb,
        description: String(r?.title || q).slice(0, 200),
        tags: String(r?.title || q).slice(0, 140),
        likes: 0,
        user: String(r?.source || extractDomain(pageUrl) || "Brave Images").slice(0, 80),
        pageUrl,
        width: Number(r?.properties?.width || r?.thumbnail?.width || 0),
        height: Number(r?.properties?.height || r?.thumbnail?.height || 0),
        source: "Brave Images"
      });
    }
    if (!photos.length) return null;
    return { success: true, total: photos.length, photos, query: q, source: "Brave Images", engine: "brave_images" };
  } catch {
    if (typeof opts.onRequestError === "function") opts.onRequestError();
    return null;
  } finally { t.clear(); }
}

/**
 * Ranks & deduplicates real photos by subject relevance (fixes "Virat Kohli"
 * returning "Rohit Sharma" first), source quality, and logo/portrait suitability.
 */
export function rankRealPhotosByRelevance(query, photos, maxResults = 8) {
  const arr = Array.isArray(photos) ? photos : [];
  if (!arr.length) return [];
  const qNorm = String(query || "").toLowerCase().trim();
  const stop = new Set(["real", "actual", "official", "photo", "photos", "pic", "pics", "picture", "image", "images", "portrait", "headshot", "dikhao", "dikha", "batao", "ka", "ki", "ke", "of", "the", "latest", "hd", "4k", "free"]);
  const tokens = qNorm.replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w.length >= 2 && !stop.has(w));
  const corePhrase = tokens.join(" ");
  const wantsLogo = /\b(logo|icon|symbol|emblem|brand\s*mark)\b/i.test(qNorm);

  const seenUrls = new Set();
  const scored = [];
  for (const p of arr) {
    if (!p) continue;
    const url = String(p.full || p.medium || p.thumbnail || "").trim();
    if (!url || !isSafeHttpsImageUrl(url)) continue;
    const urlKey = url.split("?")[0].toLowerCase();
    if (seenUrls.has(urlKey)) continue;
    seenUrls.add(urlKey);

    const hay = `${p.description || ""} ${p.pageUrl || ""} ${p.full || ""}`.toLowerCase();
    const titleLow = String(p.description || "").toLowerCase();
    let score = 0;

    if (p.source === "Google Images") score += 4.2;
    else if (p.source === "Brave Images") score += 3.6;
    else if (p.source === "Tavily Images") score += 3.3;
    else if (p.source === "Unsplash" || p.source === "Pixabay") score += 3.0;
    else if (p.source === "Wikimedia Commons") score += 2.6;
    else if (p.source === "Wikipedia") score += 2.5;
    else score += 1.8;

    if (corePhrase.length >= 3) {
      if (titleLow === corePhrase) score += 8.0;
      else if (titleLow.startsWith(corePhrase)) score += 6.0;
      else if (titleLow.includes(corePhrase)) score += 4.5;
      else if (hay.includes(corePhrase)) score += 2.8;
    }
    if (tokens.length) {
      let matched = 0;
      for (const tok of tokens) {
        if (titleLow.includes(tok)) { score += 1.8; matched++; }
        else if (hay.includes(tok)) { score += 0.9; matched++; }
      }
      if (matched === 0) score -= 5.0;
      else if (matched === tokens.length) score += 2.5;
    }
    if (/list of |disambiguation|category:/i.test(titleLow)) score -= 2.5;
    if (wantsLogo && /\b(logo|svg|png|brand|vector|transparent)\b/i.test(hay)) score += 2.4;
    if (wantsLogo && /\.(svg|png)(\?|$)/i.test(url)) score += 1.5;
    if (p.width >= 400 && p.height >= 250) score += 0.8;
    if (p.width > 0 && p.width < 120) score -= 3.0;
    if (url.startsWith("https://")) score += 0.4;

    scored.push({ p, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, maxResults).map((s) => s.p);
}

