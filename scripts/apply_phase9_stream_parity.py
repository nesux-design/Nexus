#!/usr/bin/env python3
"""Phase 9 — stream parity: weather+memory on stream, artifact/thinking on done. Sequential search unchanged."""
from pathlib import Path
import sys

w = Path("worker.ts").read_text(encoding="utf-8")
if "PLACEHOLDER" in w[:300]:
    print("BAD"); sys.exit(1)
if "PHASE9_STREAM_PARITY" in w:
    print("already"); sys.exit(0)

changes = 0

old_qs = '''    let completionMetadata = {};
    if (typeof onComplete === "function") {
      try { completionMetadata = await onComplete(fullResponse) || {}; } catch (_) {}
    }
    const sourceList = normalizeWebSources(metadata && metadata.sources);
    stream.done(fullResponse, {
      mode: config.name,
      totalChunks: chunks.length,
      ...(metadata || {}),
      ...completionMetadata,
      presentation: buildPresentationHint(fullResponse, sourceList, null, completionMetadata.relatedQuestions || [])
    });
    return fullResponse;'''

new_qs = '''    let completionMetadata = {};
    if (typeof onComplete === "function") {
      try { completionMetadata = await onComplete(fullResponse) || {}; } catch (_) {}
    }
    // PHASE9_STREAM_PARITY — artifact + search flags on stream done (match non-stream)
    const sourceList = normalizeWebSources(metadata && metadata.sources);
    let streamArtifact = null;
    try {
      if (typeof extractArtifact === "function") streamArtifact = extractArtifact(fullResponse);
    } catch (_) {}
    const thinkingSteps = (metadata && metadata.thinking_steps) || (completionMetadata && completionMetadata.thinking_steps) || [];
    const searchPerformed = !!(metadata && (metadata.searchPerformed || (metadata.sources && metadata.sources.length)));
    stream.done(fullResponse, {
      mode: config.name,
      totalChunks: chunks.length,
      schemaVersion: 2,
      ...(metadata || {}),
      ...completionMetadata,
      artifact: streamArtifact || (completionMetadata && completionMetadata.artifact) || null,
      thinking_steps: thinkingSteps,
      searchPerformed,
      sources: sourceList,
      presentation: typeof buildPresentationHint === "function"
        ? buildPresentationHint(fullResponse, sourceList, streamArtifact, completionMetadata.relatedQuestions || [])
        : { version: 1, kind: "prose" }
    });
    return fullResponse;'''

if old_qs in w:
    w = w.replace(old_qs, new_qs, 1)
    changes += 1
    print("1 quantumStreaming")
else:
    print("MISS 1")

marker = "ultra.done(reminderResponse, { intent: \"reminder\", reminder: reminderResult });"
pos = w.find(marker)
if pos < 0:
    print("MISS marker")
else:
    idx = w.find("let enrichedContext = context || \"\";", pos)
    idx2 = w.find("const detectedLanguage = detectLanguage(message);", idx)
    if idx < 0 or idx2 < 0:
        print("MISS ctx block", idx, idx2)
    else:
        new_block = r'''let enrichedContext = context || "";
      let streamSources = [];
      let streamThinkingSteps = [{ title: "Plan", detail: String((decision && decision.intent) || "chat"), status: "done" }];
      // PHASE9_STREAM_PARITY — memory inject (match non-stream)
      try {
        if (userId && userId !== "anonymous" && typeof MemorySystem === "function") {
          const memS = new MemorySystem(env2, userId, null);
          const factsTxt = await memS.getExplicitMemoriesText();
          if (factsTxt && factsTxt.length > 5) {
            enrichedContext = "\n\n**User memory (explicit facts):**\n" + factsTxt + "\n\n" + enrichedContext;
            streamThinkingSteps.push({ title: "Memory", detail: "explicit facts loaded", status: "done" });
          }
        }
      } catch (eMem) { console.error("PHASE9 stream memory", eMem && eMem.message); }
      // PHASE9_STREAM_PARITY — live weather bypass
      try {
        if (typeof fetchLiveWeather === "function" && /\b(weather|temperature|temp|baarish|mausam|forecast|humidity)\b/i.test(String(message || ""))) {
          const liveW = await fetchLiveWeather(message);
          if (liveW && liveW.content) {
            ultra.searchResult(liveW.source || "open-meteo", liveW.content);
            streamSources = normalizeWebSources(liveW.sources || []);
            enrichedContext = "\n\n**LIVE WEATHER:**\n" + liveW.content + "\n\n" + enrichedContext;
            streamThinkingSteps.push({ title: "Live weather", detail: liveW.source || "open-meteo", status: "done" });
          }
        }
      } catch (eW) { console.error("PHASE9 stream weather", eW && eW.message); }
      // Force search for news/live queries even if planner said general
      let streamNeedSearch = (decision && decision.intent === "web_search");
      if (!streamNeedSearch && /\b(news|latest|today|breaking|headline|score|price|current|who won|election)\b/i.test(String(message || ""))) {
        streamNeedSearch = true;
      }
      if (streamNeedSearch && streamSources.length === 0) {
        const searchResult = await performWebSearch((decision && decision.args && decision.args.search_query) || message);
        if (searchResult) {
          ultra.searchResult(searchResult.source, searchResult.content);
          streamSources = normalizeWebSources(searchResult.sources || []);
          enrichedContext = "\n\n**🌐 SEARCH: " + searchResult.source + "**\n" + searchResult.content + "\n\n" + enrichedContext;
          streamThinkingSteps.push({ title: "Web search", detail: "Live sources (" + streamSources.length + ")", status: "done" });
          if (streamSources.length) {
            const citationList = streamSources.map((source, index) => "[" + (index + 1) + "] " + source.title).join("\n");
            enrichedContext += "\n\n**CITE SOURCES:** Add numbered citations like [1] immediately after claims supported by the matching source. Use only these sources:\n" + citationList;
          }
        } else {
          streamThinkingSteps.push({ title: "Web search", detail: "soft fail — answer carefully", status: "blocked" });
        }
      }
      '''
        w = w[:idx] + new_block + w[idx2:]
        changes += 1
        print("2 stream weather+memory+search")

if "quantumStreaming(gen, ultra, mode, { intent: decision.intent, sources: streamSources }, async (answerText) => {" in w:
    w = w.replace(
        "quantumStreaming(gen, ultra, mode, { intent: decision.intent, sources: streamSources }, async (answerText) => {",
        "quantumStreaming(gen, ultra, mode, { intent: decision.intent, sources: streamSources, searchPerformed: streamSources.length > 0, thinking_steps: typeof streamThinkingSteps !== \"undefined\" ? streamThinkingSteps : [] }, async (answerText) => {",
        1
    )
    changes += 1
    print("3 streaming metadata")
else:
    print("MISS 3")

if "phase9_stream_parity" not in w and "phase8_agents" in w:
    w = w.replace("phase8_agents: true", "phase8_agents: true,\n    phase9_stream_parity: true", 1)
    changes += 1
    print("4 health")
elif "phase9_stream_parity" not in w and "phase7_dx: true" in w:
    w = w.replace("phase7_dx: true", "phase7_dx: true,\n    phase9_stream_parity: true", 1)
    changes += 1
    print("4 health alt")

Path("worker.ts").write_text(w, encoding="utf-8")
print("DONE", changes)
if changes < 2:
    sys.exit(1)
assert "PHASE9_STREAM_PARITY" in Path("worker.ts").read_text()
