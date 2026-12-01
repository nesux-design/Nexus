#!/usr/bin/env python3
"""Phase 2 slice 2 — Open-Meteo live weather + force needsSearch. No model/MCP break."""
from pathlib import Path
import sys

wpath = Path("worker.ts")
w = wpath.read_text(encoding="utf-8")
if "PLACEHOLDER" in w[:300]:
    print("BAD"); sys.exit(1)
if "PHASE2_SLICE2_LIVEFACTS" in w:
    print("already"); sys.exit(0)

changes = 0

anchor = "async function performWebSearchUncached(query) {"
b = "\\" + "b"
helper = f'''// PHASE2_SLICE2_LIVEFACTS — direct Open-Meteo (no LLM search dependency)
async function fetchLiveWeather(query) {{
  try {{
    const q = String(query || "");
    if (!/{b}(weather|temperature|temp|baarish|mausam|humidity|wind){b}/i.test(q)) return null;
    let place = null;
    const m1 = q.match(/{b}(?:in|at|for|of)\\s+([A-Za-z][A-Za-z\\s]{{1,40}}?)(?:\\s+(?:right\\s+now|today|abhi|currently)|[?.!,]|$)/i);
    if (m1) place = m1[1].trim();
    if (!place) {{
      const m2 = q.match(/{b}([A-Z][a-z]+(?:\\s+[A-Z][a-z]+)?){b}/);
      if (m2 && !/^(What|Current|Today|Please|Weather|Temperature){b}/i.test(m2[1])) place = m2[1];
    }}
    if (!place) place = "Lucknow";
    place = place.replace(/{b}(right now|currently|today|abhi|ka|ki|ke){b}/ig, "").trim();
    if (!place || place.length < 2) place = "Lucknow";
    const geoRes = await fetch("https://geocoding-api.open-meteo.com/v1/search?name=" + encodeURIComponent(place) + "&count=1&language=en&format=json");
    if (!geoRes.ok) return null;
    const geo = await geoRes.json();
    if (!geo || !geo.results || !geo.results[0]) return null;
    const g = geo.results[0];
    const lat = g.latitude, lon = g.longitude;
    const label = [g.name, g.admin1, g.country].filter(Boolean).join(", ");
    const wRes = await fetch("https://api.open-meteo.com/v1/forecast?latitude=" + lat + "&longitude=" + lon + "&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m,apparent_temperature&timezone=auto");
    if (!wRes.ok) return null;
    const wj = await wRes.json();
    const cur = wj && wj.current;
    if (!cur || cur.temperature_2m == null) return null;
    const content = [
      "LIVE WEATHER (Open-Meteo):",
      "Location: " + label,
      "Temperature: " + cur.temperature_2m + "°C (feels like " + (cur.apparent_temperature ?? cur.temperature_2m) + "°C)",
      "Humidity: " + (cur.relative_humidity_2m ?? "n/a") + "%",
      "Wind: " + (cur.wind_speed_10m ?? "n/a") + " km/h",
      "Observed: " + (cur.time || "now"),
      "Source: Open-Meteo (open-meteo.com) — use these numbers; do not invent."
    ].join("\\n");
    return {{
      content,
      source: "open-meteo",
      sources: [{{ title: "Open-Meteo — " + label, url: "https://open-meteo.com/" }}]
    }};
  }} catch (e) {{
    console.error("fetchLiveWeather", e && e.message);
    return null;
  }}
}}
__name(fetchLiveWeather, "fetchLiveWeather");

async function performWebSearchUncached(query) {{
'''

if anchor in w and "fetchLiveWeather" not in w:
    w = w.replace(anchor, helper, 1)
    changes += 1
    print("1 fetchLiveWeather")
else:
    print("MISS 1")

old_gate = '''  if (reasoning.plan && reasoning.plan.needsSearch && !(typeof isTrivialChatMessage === "function" && isTrivialChatMessage(query))) {
    const searchFlags = await getFeatureFlags(env2, userId);
    if (searchFlags && searchFlags.web_search === false) {
      enrichedContext = "\\n\\n(Live web search skipped: web_search feature is disabled for this user/plan.)\\n" + enrichedContext;
    } else {
    const searchQuota = await checkUsageLimit2026(env2, userId, "search");
    if (!searchQuota.allowed) {
      enrichedContext = "\\n\\n(Live web search skipped: daily search limit reached for this plan.)\\n" + enrichedContext;
    } else {
    const searchResult = await performWebSearch(query);'''

new_gate = f'''  // PHASE2_SLICE2_LIVEFACTS — planner cannot skip live weather/time/news facts
  try {{
    if (/{b}(weather|temperature|temp|baarish|mausam|humidity|current time|kitna baja|news|latest|today|aaj|breaking|score|match|price|stock){b}/i.test(String(query || ""))) {{
      reasoning.plan = reasoning.plan || {{}};
      reasoning.plan.needsSearch = true;
    }}
  }} catch (_) {{}}
  if (reasoning.plan && reasoning.plan.needsSearch && !(typeof isTrivialChatMessage === "function" && isTrivialChatMessage(query))) {{
    try {{
      if (typeof fetchLiveWeather === "function") {{
        const liveW = await fetchLiveWeather(query);
        if (liveW && liveW.content) {{
          didRunWebSearch = true;
          enrichedContext = "\\n\\n**LIVE WEATHER DATA:**\\n" + liveW.content + "\\n\\n" + enrichedContext;
          webSources = normalizeWebSources((webSources || []).concat(liveW.sources || []));
        }}
      }}
    }} catch (eW) {{ console.error("live weather", eW && eW.message); }}
    const searchFlags = await getFeatureFlags(env2, userId);
    if (searchFlags && searchFlags.web_search === false) {{
      enrichedContext = "\\n\\n(Live web search skipped: web_search feature is disabled for this user/plan.)\\n" + enrichedContext;
    }} else {{
    const searchQuota = await checkUsageLimit2026(env2, userId, "search");
    if (!searchQuota.allowed) {{
      enrichedContext = "\\n\\n(Live web search skipped: daily search limit reached for this plan.)\\n" + enrichedContext;
    }} else if (!didRunWebSearch) {{
    const searchResult = await performWebSearch(query);'''

if old_gate in w:
    w = w.replace(old_gate, new_gate, 1)
    changes += 1
    print("2 force + open-meteo")
else:
    print("MISS 2")

if "\x08" in w:
    w = w.replace("\x08", "\\b")
    print("fixed backspace")

wpath.write_text(w, encoding="utf-8")
print("DONE", changes)
if changes < 2:
    sys.exit(1)
text = wpath.read_text()
assert "PHASE2_SLICE2_LIVEFACTS" in text
assert "\x08" not in text
assert r"\b(weather" in text
print("sanity ok")
