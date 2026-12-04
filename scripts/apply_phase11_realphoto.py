#!/usr/bin/env python3
"""Phase 11 — real_photo free fallbacks: Openverse + Wikimedia (no API keys)."""
from pathlib import Path
import sys
w = Path("worker.ts").read_text(encoding="utf-8")
if "PHASE11_REALPHOTO" in w:
    print("already"); sys.exit(0)
if "PLACEHOLDER" in w[:300]:
    print("BAD"); sys.exit(1)
start = w.find("async function unifiedRealPhotoSearch(query, options) {")
end = w.find('__name(unifiedRealPhotoSearch, "unifiedRealPhotoSearch");', start)
if start < 0 or end < 0:
    print("MISS fn"); sys.exit(1)
new_fn = r'''async function unifiedRealPhotoSearch(query, options) {
  // PHASE11_REALPHOTO — Unsplash → Pixabay → Openverse → Wikimedia (free, sequential)
  const config = options || {};
  const limit = Math.min(Number(config.per_page) || 10, 20);
  const unsplashResult = await unsplashSearch(query, config);
  if (unsplashResult.success && unsplashResult.photos.length > 0) {
    console.log("✅ Photos from Unsplash: " + unsplashResult.photos.length + " results");
    return unsplashResult;
  }
  console.log("⚠️ Unsplash failed, trying Pixabay...");
  const pixabayResult = await pixabaySearch(query, config);
  if (pixabayResult.success && pixabayResult.photos.length > 0) {
    console.log("✅ Photos from Pixabay: " + pixabayResult.photos.length + " results");
    return pixabayResult;
  }
  try {
    const ovUrl = "https://api.openverse.org/v1/images/?q=" + encodeURIComponent(query) + "&page_size=" + limit;
    const ovRes = await fetch(ovUrl, {
      headers: { "User-Agent": "NexusAI/8.1 (real-photo; +https://nexus-a1.apikeyakhilka.workers.dev)", "Accept": "application/json" }
    });
    if (ovRes.ok) {
      const ovData = await ovRes.json();
      const results = ovData.results || [];
      if (results.length > 0) {
        const photos = results.slice(0, limit).map((p, i) => ({
          id: String(p.id || ("ov_" + i)),
          thumbnail: p.thumbnail || p.url,
          medium: p.url || p.thumbnail,
          full: p.url,
          hd: p.url,
          description: p.title || query,
          tags: (p.tags || []).map((t) => (typeof t === "string" ? t : t.name)).filter(Boolean).join(", "),
          likes: 0,
          user: (p.creator || p.attribution || "Openverse"),
          pageUrl: p.foreign_landing_url || p.url,
          width: p.width || 0,
          height: p.height || 0,
          source: "Openverse"
        }));
        console.log("✅ Photos from Openverse: " + photos.length);
        return { success: true, total: ovData.result_count || photos.length, photos, query, source: "Openverse" };
      }
    }
  } catch (e) {
    console.error("Openverse", e && e.message);
  }
  try {
    const wmUrl = "https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=" + encodeURIComponent(query) + "&gsrlimit=" + limit + "&gsrnamespace=6&prop=imageinfo&iiprop=url|size|user|mime&iiurlwidth=800&format=json&origin=*";
    const wmRes = await fetch(wmUrl, {
      headers: { "User-Agent": "NexusAI/8.1 (research; contact nexus)", "Accept": "application/json" }
    });
    if (wmRes.ok) {
      const wmData = await wmRes.json();
      const pages = (wmData.query && wmData.query.pages) || {};
      const photos = [];
      for (const key of Object.keys(pages)) {
        const page = pages[key];
        const info = (page.imageinfo && page.imageinfo[0]) || null;
        if (!info || !info.url) continue;
        if (info.mime && !String(info.mime).startsWith("image/")) continue;
        photos.push({
          id: String(page.pageid || key),
          thumbnail: info.thumburl || info.url,
          medium: info.thumburl || info.url,
          full: info.url,
          hd: info.url,
          description: page.title || query,
          tags: query,
          likes: 0,
          user: info.user || "Wikimedia",
          pageUrl: page.canonicalurl || info.descriptionurl || info.url,
          width: info.width || info.thumbwidth || 0,
          height: info.height || info.thumbheight || 0,
          source: "Wikimedia Commons"
        });
      }
      if (photos.length > 0) {
        console.log("✅ Photos from Wikimedia: " + photos.length);
        return { success: true, total: photos.length, photos, query, source: "Wikimedia Commons" };
      }
    }
  } catch (e2) {
    console.error("Wikimedia", e2 && e2.message);
  }
  return { success: false, error: "No photos found from any source", photos: [], query };
}
'''
w = w[:start] + new_fn + w[end:]
if "phase11_realphoto" not in w:
    for marker in ["phase10_media: true", "phase9_stream_parity: true", "phase8_agents: true"]:
        if marker in w:
            w = w.replace(marker, marker + ",\n    phase11_realphoto: true", 1)
            break
Path("worker.ts").write_text(w, encoding="utf-8")
print("DONE")
assert "PHASE11_REALPHOTO" in Path("worker.ts").read_text()
