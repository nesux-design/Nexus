#!/usr/bin/env python3
"""Harden web search: parallel free providers + UA + cleaner queries. No model/MCP break."""
from pathlib import Path
import sys

w = Path("worker.ts").read_text(encoding="utf-8")
if "PLACEHOLDER" in w[:300]:
    print("BAD"); sys.exit(1)
if "SEARCH_HARDEN_V1" in w:
    print("already"); sys.exit(0)

changes = 0

start = w.find("async function performWebSearchUncached(query) {")
if start < 0:
    print("MISS start"); sys.exit(1)
end = w.find("__name(performWebSearchUncached, \"performWebSearchUncached\");", start)
if end < 0:
    print("MISS end"); sys.exit(1)

new_fn = r'''async function performWebSearchUncached(query) {
  // SEARCH_HARDEN_V1 — parallel free sources + UA; Gemini/Groq still first if keys work
  const today = (/* @__PURE__ */ new Date()).toISOString().split("T")[0];
  const q = String(query || "").trim();
  let newsQuery = q + " " + today;
  if (/\b(weather|temperature|temp|baarish|mausam|aaj ka)\b/i.test(q)) {
    newsQuery = q + " current conditions " + today;
  } else if (/\b(news|breaking|headline|score|match|election|price|stock)\b/i.test(q)) {
    newsQuery = q + " " + today + " latest";
  }
  const UA = { "User-Agent": "NexusAI/8.1 (+https://nexus-a1.apikeyakhilka.workers.dev; research-bot)", "Accept": "application/json, text/xml, */*" };

  try {
    const geminiResult = await webSearchGeminiFlash(newsQuery);
    if (geminiResult && geminiResult.content && geminiResult.content.length > 50) {
      console.log("✅ Web Search: Gemini Flash");
      return geminiResult;
    }
  } catch (e) { console.error("Gemini Flash failed:", e.message); }
  try {
    const groqResult = await callGroqCompound([{ role: "user", content: newsQuery }], true);
    if (groqResult && groqResult.content && groqResult.content.length > 50) {
      console.log("✅ Web Search: Groq Compound");
      return groqResult;
    }
  } catch (e) { console.error("Groq Compound failed:", e.message); }

  const freeTasks = [
    (async () => {
      try {
        const r = await webSearchRSS(newsQuery);
        if (r && r.content && r.content.length > 40) return r;
      } catch (_) {}
      return null;
    })(),
    (async () => {
      try {
        const r = await webSearchWikipedia(q.replace(/\b(latest|today|breaking|right now)\b/ig, " ").trim() || q);
        if (r && r.content && r.content.length > 40) return r;
      } catch (_) {}
      return null;
    })(),
    (async () => {
      try {
        const r = await webSearchDuckDuckGo(q);
        if (r && r.content && r.content.length > 40) return r;
      } catch (_) {}
      return null;
    })(),
    (async () => {
      try {
        const url = "https://www.bing.com/news/search?q=" + encodeURIComponent(newsQuery) + "&format=RSS";
        const response = await fetch(url, { headers: UA });
        if (!response.ok) return null;
        const text = await response.text();
        const items = text.match(/<title>(?:<!\[CDATA\[)?(.*?)(?:\]\]>)?<\/title>/g) || [];
        const links = text.match(/<link>(.*?)<\/link>/g) || [];
        let content = "📰 News headlines:\n\n";
        let sources = [];
        let count = 0;
        for (let i = 1; i < Math.min(items.length, 12); i++) {
          const headline = items[i].replace(/<\/?title>/g, "").replace(/<!\[CDATA\[|\]\]>/g, "").trim();
          const link = links[i] ? links[i].replace(/<\/?link>/g, "").trim() : null;
          if (headline && headline.length > 8 && !/bing news/i.test(headline)) {
            content += "• " + headline + "\n";
            count++;
            if (link && /^https?:/i.test(link)) sources.push({ title: headline, url: link });
          }
        }
        if (count > 0) return { source: "Bing News (RSS)", content, sources };
      } catch (_) {}
      return null;
    })(),
    (async () => {
      try {
        const term = encodeURIComponent((q.split(/\s+/).slice(0, 6).join(" ") || q).substring(0, 80));
        const response = await fetch("https://en.wikipedia.org/api/rest_v1/page/summary/" + term, {
          headers: { ...UA, "Accept": "application/json" }
        });
        if (!response.ok) return null;
        const data = await response.json();
        const extract = data.extract || data.description;
        if (extract && extract.length > 40) {
          return {
            source: "Wikipedia REST",
            content: String(extract).substring(0, 3000),
            sources: [{ title: data.title || q, url: (data.content_urls && data.content_urls.desktop && data.content_urls.desktop.page) || ("https://en.wikipedia.org/wiki/" + term) }]
          };
        }
      } catch (_) {}
      return null;
    })()
  ];

  try {
    const winner = await Promise.race([
      Promise.any(freeTasks.map((p) => p.then((r) => {
        if (r && r.content) return r;
        return Promise.reject(new Error("empty"));
      }))),
      new Promise((resolve) => setTimeout(() => resolve(null), 8000))
    ]);
    if (winner && winner.content) {
      console.log("✅ Web Search free:", winner.source);
      return winner;
    }
  } catch (_) {}

  try {
    const all = await Promise.all(freeTasks);
    const hit = all.find((r) => r && r.content && r.content.length > 40);
    if (hit) {
      console.log("✅ Web Search free (collect):", hit.source);
      return hit;
    }
  } catch (_) {}

  console.log("⚠️ All search sources failed");
  return null;
}
'''

w = w[:start] + new_fn + w[end:]
changes += 1
print("1 performWebSearchUncached")

old_rss = '''async function webSearchRSS(query) {
  try {
    const rssUrl = "https://news.google.com/rss/search?q=" + encodeURIComponent(query) + "&hl=en-IN&gl=IN&ceid=IN:en";
    const response = await fetch(rssUrl);
    const text = await response.text();
    const items = text.match(/<title>(.*?)<\\/title>/g);
    const links = text.match(/<link>(.*?)<\\/link>/g);'''

new_rss = '''async function webSearchRSS(query) {
  try {
    const rssUrl = "https://news.google.com/rss/search?q=" + encodeURIComponent(query) + "&hl=en-IN&gl=IN&ceid=IN:en";
    const response = await fetch(rssUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; NexusAI/8.1; +https://nexus-a1.apikeyakhilka.workers.dev)",
        "Accept": "application/rss+xml, application/xml, text/xml, */*"
      }
    });
    if (!response.ok) {
      console.error("RSS status", response.status);
      return null;
    }
    const text = await response.text();
    const items = text.match(/<title>(?:<!\\[CDATA\\[)?(.*?)(?:\\]\\]>)?<\\/title>/g);
    const links = text.match(/<link>(.*?)<\\/link>/g);'''

if old_rss in w:
    w = w.replace(old_rss, new_rss, 1)
    changes += 1
    print("2 rss UA")
else:
    print("MISS 2 rss")

old_wiki = '''async function webSearchWikipedia(query) {
  try {
    const searchUrl = "https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=" + encodeURIComponent(query) + "&format=json&origin=*";
    const searchResponse = await fetch(searchUrl);'''

new_wiki = '''async function webSearchWikipedia(query) {
  try {
    const searchUrl = "https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=" + encodeURIComponent(query) + "&format=json&origin=*";
    const searchResponse = await fetch(searchUrl, {
      headers: { "User-Agent": "NexusAI/8.1 (research; contact nexus)", "Accept": "application/json" }
    });'''

if old_wiki in w:
    w = w.replace(old_wiki, new_wiki, 1)
    changes += 1
    print("3 wiki UA")
else:
    print("MISS 3 wiki")

idx = w.find("async function webSearchDuckDuckGo")
if idx > 0:
    chunk = w[idx:idx+800]
    if "User-Agent" not in chunk:
        w = w.replace(
            'const url = "https://api.duckduckgo.com/?q=" + encodeURIComponent(query) + "&format=json&no_html=1&skip_disambig=1";\n    const response = await fetch(url);',
            'const url = "https://api.duckduckgo.com/?q=" + encodeURIComponent(query) + "&format=json&no_html=1&skip_disambig=1";\n    const response = await fetch(url, { headers: { "User-Agent": "NexusAI/8.1", "Accept": "application/json" } });',
            1
        )
        changes += 1
        print("4 ddg UA")
    else:
        print("4 ddg already")
else:
    print("MISS 4")

if "phase8_agents" not in w and "phase7_dx: true" in w:
    w = w.replace("phase7_dx: true", "phase7_dx: true,\n    phase8_agents: true", 1)
    changes += 1
    print("5 health phase8")

Path("worker.ts").write_text(w, encoding="utf-8")
print("DONE", changes)
assert "SEARCH_HARDEN_V1" in Path("worker.ts").read_text()
print("ok")
