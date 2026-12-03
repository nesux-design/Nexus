#!/usr/bin/env python3
"""Search harden V2: sequential only (no parallel) to protect API limits."""
from pathlib import Path
import sys
w = Path("worker.ts").read_text(encoding="utf-8")
if "SEARCH_HARDEN_V2" in w:
    print("already"); sys.exit(0)
start = w.find("async function performWebSearchUncached(query) {")
end = w.find('__name(performWebSearchUncached, "performWebSearchUncached");', start)
if start < 0 or end < 0:
    print("MISS"); sys.exit(1)
new_fn = r'''async function performWebSearchUncached(query) {
  // SEARCH_HARDEN_V2 — sequential only (API limit safe); Gemini → Groq → RSS → Bing → Wiki → WikiREST → DDG
  const today = (/* @__PURE__ */ new Date()).toISOString().split("T")[0];
  const q = String(query || "").trim();
  let newsQuery = q + " " + today;
  if (/\b(weather|temperature|temp|baarish|mausam|aaj ka)\b/i.test(q)) {
    newsQuery = q + " current conditions " + today;
  } else if (/\b(news|breaking|headline|score|match|election|price|stock)\b/i.test(q)) {
    newsQuery = q + " " + today + " latest";
  }
  const wikiQuery = q.replace(/\b(latest|today|breaking|right now)\b/ig, " ").replace(/\s+/g, " ").trim() || q;
  const UA = { "User-Agent": "NexusAI/8.1 (+https://nexus-a1.apikeyakhilka.workers.dev; research-bot)", "Accept": "application/json, text/xml, */*" };

  try {
    const geminiResult = await webSearchGeminiFlash(newsQuery);
    if (geminiResult && geminiResult.content && geminiResult.content.length > 50) {
      console.log("✅ Web Search: Gemini Flash");
      return geminiResult;
    }
  } catch (e) { console.error("Gemini Flash failed:", e && e.message); }

  try {
    const groqResult = await callGroqCompound([{ role: "user", content: newsQuery }], true);
    if (groqResult && groqResult.content && groqResult.content.length > 50) {
      console.log("✅ Web Search: Groq Compound");
      return groqResult;
    }
  } catch (e) { console.error("Groq Compound failed:", e && e.message); }

  try {
    const rssResult = await webSearchRSS(newsQuery);
    if (rssResult && rssResult.content && rssResult.content.length > 40) {
      console.log("✅ Web Search: Google News RSS");
      return rssResult;
    }
  } catch (e) { console.error("RSS failed:", e && e.message); }

  try {
    const url = "https://www.bing.com/news/search?q=" + encodeURIComponent(newsQuery) + "&format=RSS";
    const response = await fetch(url, { headers: UA });
    if (response.ok) {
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
      if (count > 0) {
        console.log("✅ Web Search: Bing News RSS");
        return { source: "Bing News (RSS)", content, sources };
      }
    }
  } catch (e) { console.error("Bing RSS failed:", e && e.message); }

  try {
    const wikiResult = await webSearchWikipedia(wikiQuery);
    if (wikiResult && wikiResult.content && wikiResult.content.length > 40) {
      console.log("✅ Web Search: Wikipedia");
      return wikiResult;
    }
  } catch (e) { console.error("Wikipedia failed:", e && e.message); }

  try {
    const term = encodeURIComponent((wikiQuery.split(/\s+/).slice(0, 6).join(" ") || wikiQuery).substring(0, 80));
    const response = await fetch("https://en.wikipedia.org/api/rest_v1/page/summary/" + term, {
      headers: { ...UA, "Accept": "application/json" }
    });
    if (response.ok) {
      const data = await response.json();
      const extract = data.extract || data.description;
      if (extract && extract.length > 40) {
        console.log("✅ Web Search: Wikipedia REST");
        return {
          source: "Wikipedia REST",
          content: String(extract).substring(0, 3000),
          sources: [{ title: data.title || q, url: (data.content_urls && data.content_urls.desktop && data.content_urls.desktop.page) || ("https://en.wikipedia.org/wiki/" + term) }]
        };
      }
    }
  } catch (e) { console.error("Wiki REST failed:", e && e.message); }

  try {
    const ddgResult = await webSearchDuckDuckGo(q);
    if (ddgResult && ddgResult.content && ddgResult.content.length > 40) {
      console.log("✅ Web Search: DuckDuckGo");
      return ddgResult;
    }
  } catch (e) { console.error("DuckDuckGo failed:", e && e.message); }

  console.log("⚠️ All search sources failed");
  return null;
}
'''
Path("worker.ts").write_text(w[:start] + new_fn + w[end:], encoding="utf-8")
print("DONE")
assert "SEARCH_HARDEN_V2" in Path("worker.ts").read_text()
