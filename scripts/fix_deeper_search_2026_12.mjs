import fs from "node:fs";

const path = "worker.ts";
let src = fs.readFileSync(path, "utf8");

function replaceExact(target, replacement, label) {
  if (!src.includes(target)) throw new Error("Missing target for: " + label);
  const idx = src.indexOf(target);
  if (src.indexOf(target, idx + 1) !== -1) throw new Error("Ambiguous target for: " + label);
  src = src.replace(target, replacement);
  console.log("OK:", label);
}

// 1. Upgrade fetchSocialPulse with compact keyword query + HN retry + StackOverflow API
replaceExact(
`// #1 Grok DeeperSearch + Live Social Pulse (HN Algolia + Reddit + 2-round gap loop)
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
}`,
`// #1 Grok DeeperSearch + Live Social Pulse (HN Algolia + StackOverflow + Reddit + 2-round gap loop)
function compactSocialKeywords(query, maxWords = 4) {
  const stop = new Set(["vs","versus","and","the","for","with","of","in","on","to","a","an","is","are","was","were","how","what","why","when","where","which","best","latest","new","top","comparison","compare","benchmarks","benchmark","review","reviews","guide","explained","performance","difference","between","real","world"]);
  const words = String(query || "").toLowerCase().replace(/[^a-z0-9\\s+-]/g, " ").split(/\\s+/).filter((w) => w.length >= 2 && !stop.has(w) && !/^202\\d$/.test(w));
  const uniq = [...new Set(words)];
  return (uniq.length ? uniq.slice(0, maxWords).join(" ") : String(query || "").trim().split(/\\s+/).slice(0, maxWords).join(" ")).trim();
}

async function fetchSocialPulse(query) {
  const qCompact = compactSocialKeywords(query, 4);
  const qShort = compactSocialKeywords(query, 2);
  const qEnc = encodeURIComponent(qCompact);
  const qOrig = encodeURIComponent(String(query || "").trim());
  const items = [];
  const UA = { "User-Agent": "NexusAI/8.2 (+https://nexus-a1.apikeyakhilka.workers.dev)" };
  const [hnRes, soRes, rdRes] = await Promise.allSettled([
    fetch("https://hn.algolia.com/api/v1/search?query=" + qEnc + "&tags=story&hitsPerPage=6", { signal: AbortSignal.timeout(5000) }).then((r) => r.ok ? r.json() : null),
    fetch("https://api.stackexchange.com/2.3/search/advanced?order=desc&sort=relevance&site=stackoverflow&pagesize=4&q=" + qEnc, { headers: UA, signal: AbortSignal.timeout(5000) }).then((r) => r.ok ? r.json() : null),
    fetch("https://www.reddit.com/search.json?q=" + qOrig + "&sort=relevance&t=year&limit=5", { headers: UA, signal: AbortSignal.timeout(4000) }).then((r) => r.ok ? r.json() : null)
  ]);
  let hnHits = (hnRes.status === "fulfilled" && hnRes.value && Array.isArray(hnRes.value.hits)) ? hnRes.value.hits : [];
  if (!hnHits.length && qShort && qShort !== qCompact) {
    try {
      const retry = await fetch("https://hn.algolia.com/api/v1/search?query=" + encodeURIComponent(qShort) + "&tags=story&hitsPerPage=6", { signal: AbortSignal.timeout(4500) }).then((r) => r.ok ? r.json() : null);
      if (retry && Array.isArray(retry.hits)) hnHits = retry.hits;
    } catch (_) {}
  }
  for (const h of hnHits.slice(0, 5)) {
    const title = String(h.title || h.story_title || "").trim();
    const url = h.url || ("https://news.ycombinator.com/item?id=" + h.objectID);
    if (!title) continue;
    items.push({ platform: "HackerNews", title, url, points: Number(h.points || 0), comments: Number(h.num_comments || 0), snippet: title + " (" + Number(h.points || 0) + " pts, " + Number(h.num_comments || 0) + " comments on HN)" });
  }
  if (soRes.status === "fulfilled" && soRes.value && Array.isArray(soRes.value.items)) {
    for (const it of soRes.value.items.slice(0, 4)) {
      if (!it || !it.title || !it.link) continue;
      const title = stripHtmlTagsLite(it.title).replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
      items.push({ platform: "StackOverflow", title, url: String(it.link), points: Number(it.score || 0), comments: Number(it.answer_count || 0), snippet: title + " (" + Number(it.score || 0) + " score, " + Number(it.answer_count || 0) + " answers on StackOverflow)" });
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
}`,
  "1. Upgrade fetchSocialPulse with compact keyword query + HN retry + StackOverflow"
);

// 2. Fix DeeperSearch web timeouts, fallback snippet attachment from content, and current year in gap planner
replaceExact(
`  // Round 1: Parallel web search + Live Social Pulse (HN + Reddit)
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
  }`,
`  // Round 1: Parallel web search + Live Social Pulse (HN + StackOverflow + Reddit)
  const [web1, social] = await Promise.allSettled([
    Promise.race([performWebSearch(query), new Promise((_, rej) => setTimeout(() => rej(new Error("web1_timeout")), 12000))]),
    fetchSocialPulse(query)
  ]);
  const enrichWebSrc = (s, fallbackContent) => {
    if (!s) return null;
    const rawSnip = stripHtmlTagsLite((s.snippet || s.content || s.text || s.description) || "");
    if (rawSnip.length >= 40) return s;
    return { ...s, snippet: stripHtmlTagsLite(fallbackContent || "").slice(0, 480) };
  };
  let scratchpad = "";
  let webHits = 0;
  if (web1.status === "fulfilled" && web1.value && web1.value.content) {
    const w1Txt = String(web1.value.content);
    scratchpad += "## Round 1 — Web Findings\\n" + w1Txt.slice(0, 3500) + "\\n\\n";
    for (const s of (web1.value.sources || [])) { pushSrc(enrichWebSrc(s, w1Txt)); webHits++; }
  }
  const socialItems = (social.status === "fulfilled" && Array.isArray(social.value)) ? social.value : [];
  if (socialItems.length) {
    scratchpad += "## Live Community Discourse (HN / StackOverflow / Reddit)\\n" + socialItems.map((it) => "- [" + it.platform + "] " + it.snippet + " (" + it.url + ")").join("\\n") + "\\n\\n";
    for (const it of socialItems) pushSrc(it);
  }

  // Gap Planner: ask fast LLM for 2 targeted follow-up gap queries grounded in current year
  const curDate = getCurrentDate();
  let gapQueries = [];
  try {
    const gapPrompt = "You are DeeperSearch planner. Today is " + curDate.full + " (year " + curDate.year + "). Never use outdated years like 2023/2024 unless the query asks for them. Given query: " + JSON.stringify(query) + "\\nFindings so far:\\n" + scratchpad.slice(0, 1800) + "\\nReturn ONLY a JSON array of exactly 2 concise follow-up web search queries that fill missing facts, benchmarks, or criticisms.";
    const gapOut = await quantumAIOrchestrator(gapPrompt, [{ role: "user", content: gapPrompt }], { webSearch: false, priority: "speed", taskType: "general", env2 });
    const parsed = tryParseJSON(String((gapOut && gapOut.response) || "").replace(/^\`\`\`(?:json)?\\s*/i, "").replace(/\\s*\`\`\`$/i, "").trim());
    if (Array.isArray(parsed)) gapQueries = parsed.map(String).filter((x) => x.length >= 4).slice(0, 2);
  } catch (_) {}
  if (!gapQueries.length) {
    gapQueries = [query + " benchmarks numbers " + curDate.year, query + " criticisms limitations real world experience"];
  }

  // Round 2: Parallel gap-fill searches
  const round2 = await Promise.allSettled(
    gapQueries.map((gq) => Promise.race([performWebSearch(gq), new Promise((_, rej) => setTimeout(() => rej(new Error("gap_timeout")), 10000))]))
  );
  for (let i = 0; i < round2.length; i++) {
    const r = round2[i];
    if (r.status === "fulfilled" && r.value && r.value.content) {
      const rTxt = String(r.value.content);
      scratchpad += "## Round 2 — Gap Fill: " + gapQueries[i] + "\\n" + rTxt.slice(0, 2400) + "\\n\\n";
      for (const s of (r.value.sources || [])) { pushSrc(enrichWebSrc(s, rTxt)); webHits++; }
    }
  }`,
  "2. Raise web timeouts, attach content snippets to web sources, ground gapPlanner year"
);

// 3. Also update DeeperSearch prompt mention of StackOverflow alongside HN/Reddit
replaceExact(
`3. \`## Community Sentiment & Discourse\` (summarize what developers/users say on Hacker News / Reddit, or note if limited).`,
`3. \`## Community Sentiment & Discourse\` (summarize what developers/users say on Hacker News / StackOverflow / Reddit, or note if limited).`,
  "3. Update Community Sentiment section mention"
);

fs.writeFileSync(path, src, "utf8");
console.log("DeeperSearch fix applied cleanly to", path);
