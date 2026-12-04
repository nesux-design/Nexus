#!/usr/bin/env python3
"""Phase 13 — Wikipedia harden (UA on all fetches + REST fallback) + self_test wiki probe fix."""
from pathlib import Path
import sys
w = Path("worker.ts").read_text(encoding="utf-8")
if "PHASE13_WIKI" in w:
    print("already"); sys.exit(0)
if "PLACEHOLDER" in w[:300]:
    print("BAD"); sys.exit(1)
start = w.find("async function webSearchWikipedia(query) {")
end = w.find('__name(webSearchWikipedia, "webSearchWikipedia");', start)
if start < 0 or end < 0:
    print("MISS wiki"); sys.exit(1)
new_fn = r'''async function webSearchWikipedia(query) {
  // PHASE13_WIKI — UA on every request + REST summary fallback
  const UA = { "User-Agent": "NexusAI/8.2 (research; +https://nexus-a1.apikeyakhilka.workers.dev)", "Accept": "application/json" };
  const q = String(query || "").trim();
  if (!q) return null;
  try {
    const searchUrl = "https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=" + encodeURIComponent(q) + "&format=json&origin=*";
    const searchResponse = await fetch(searchUrl, { headers: UA });
    if (searchResponse.ok) {
      const searchData = await searchResponse.json();
      if (searchData.query && searchData.query.search && searchData.query.search[0]) {
        const title = searchData.query.search[0].title;
        const contentUrl = "https://en.wikipedia.org/w/api.php?action=query&prop=extracts&exintro=true&explaintext=true&titles=" + encodeURIComponent(title) + "&format=json&origin=*";
        const contentResponse = await fetch(contentUrl, { headers: UA });
        if (contentResponse.ok) {
          const contentData = await contentResponse.json();
          const pages = contentData.query && contentData.query.pages;
          const pageKeys = pages ? Object.keys(pages) : [];
          if (pageKeys.length > 0) {
            const extract = pages[pageKeys[0]].extract;
            if (extract && extract.length > 40) {
              return {
                source: "Wikipedia",
                content: extract.substring(0, 3e3),
                sources: [{ title, url: "https://en.wikipedia.org/wiki/" + encodeURIComponent(title.replace(/ /g, "_")) }]
              };
            }
          }
        }
      }
    }
  } catch (e) {
    console.error("Wikipedia Search Error:", e && e.message);
  }
  try {
    const term = encodeURIComponent(q.split(/\s+/).slice(0, 8).join(" ").substring(0, 80));
    const rest = await fetch("https://en.wikipedia.org/api/rest_v1/page/summary/" + term, {
      headers: { ...UA, "Accept": "application/json" }
    });
    if (rest.ok) {
      const data = await rest.json();
      const extract = data.extract || data.description;
      if (extract && String(extract).length > 40) {
        return {
          source: "Wikipedia REST",
          content: String(extract).substring(0, 3e3),
          sources: [{
            title: data.title || q,
            url: (data.content_urls && data.content_urls.desktop && data.content_urls.desktop.page) || ("https://en.wikipedia.org/wiki/" + term)
          }]
        };
      }
    }
  } catch (e2) {
    console.error("Wikipedia REST Error:", e2 && e2.message);
  }
  return null;
}
'''
w = w[:start] + new_fn + w[end:]
old_probe = '''  try {
    if (typeof webSearchWikipedia === "function") {
      const wiki = await webSearchWikipedia("India");
      push("wiki_search_probe", !!(wiki && wiki.content && wiki.content.length > 40), wiki && wiki.source);
    } else {
      push("wiki_search_probe", false, "missing fn");
    }
  } catch (e2) {
    push("wiki_search_probe", false, e2 && e2.message);
  }'''
new_probe = '''  try {
    if (typeof webSearchWikipedia === "function") {
      const wiki = await webSearchWikipedia("India");
      push("wiki_search_probe", !!(wiki && wiki.content && String(wiki.content).length > 40), wiki && (wiki.source || "ok"));
    } else {
      push("wiki_search_probe", false, "missing fn");
    }
  } catch (e2) {
    push("wiki_search_probe", false, e2 && e2.message);
  }'''
if old_probe in w:
    w = w.replace(old_probe, new_probe, 1)
    print("probe ok")
if "phase13_wiki" not in w:
    for m in ["phase12_selftest: true", "phase11_realphoto: true", "phase10_media: true"]:
        if m in w:
            w = w.replace(m, m + ",\n    phase13_wiki: true", 1)
            break
Path("worker.ts").write_text(w, encoding="utf-8")
print("DONE")
assert "PHASE13_WIKI" in Path("worker.ts").read_text()
