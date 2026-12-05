#!/usr/bin/env python3
"""Phase 14 — YouTube oEmbed+LLM summary + richer file_analysis."""
from pathlib import Path
import sys
w = Path("worker.ts").read_text(encoding="utf-8")
if "PHASE14_YT_FILE" in w:
    print("already"); sys.exit(0)
if "PLACEHOLDER" in w[:300]:
    print("BAD"); sys.exit(1)
start = w.find("async function quantumYoutubeSummary(videoUrl) {")
end = w.find('__name(quantumYoutubeSummary, "quantumYoutubeSummary");', start)
if start < 0 or end < 0:
    print("MISS yt"); sys.exit(1)
new_yt = r'''async function quantumYoutubeSummary(videoUrl) {
  // PHASE14_YT_FILE — oEmbed metadata + LLM summary (no noisy RSS on video id)
  try {
    const videoId = String(videoUrl || "").match(/(?:v=|youtu\.be\/|\/embed\/|\/shorts\/)([0-9A-Za-z_-]{11})/)?.[1];
    if (!videoId) {
      return { text: "## 🎬 YouTube\n\nWatch: " + videoUrl, videoId: null, title: null, author: null, thumbnail: null };
    }
    let title = "YouTube Video";
    let author = null;
    let thumbnail = "https://i.ytimg.com/vi/" + videoId + "/hqdefault.jpg";
    try {
      const oembedResponse = await fetch("https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=" + videoId + "&format=json", {
        headers: { "User-Agent": "NexusAI/8.2", "Accept": "application/json" }
      });
      if (oembedResponse.ok) {
        const oembedData = await oembedResponse.json();
        title = oembedData.title || title;
        author = oembedData.author_name || null;
        if (oembedData.thumbnail_url) thumbnail = oembedData.thumbnail_url;
      }
    } catch (_) {}
    let summaryText = null;
    try {
      const prompt = "Summarize this YouTube video for a busy reader in under 180 words.\nTitle: " + title + "\nChannel: " + (author || "unknown") + "\nURL: https://www.youtube.com/watch?v=" + videoId + "\n\nGive: 1) one-line premise 2) 3-5 key points 3) who it's for. If you only know the title, say what the title implies without inventing fake quotes.";
      if (typeof quantumAIOrchestrator === "function") {
        const ai = await quantumAIOrchestrator(prompt, [{ role: "user", content: prompt }], { webSearch: false, priority: "speed", taskType: "general" });
        if (ai && ai.response && String(ai.response).length > 40) summaryText = String(ai.response).trim();
      }
    } catch (_) {}
    if (!summaryText) {
      summaryText = "Title suggests: **" + title + "**" + (author ? " by " + author : "") + ". Open the link for the full video.";
    }
    const text = "## 🎬 " + title + "\n\n" + (author ? "**Channel:** " + author + "\n\n" : "") + summaryText + "\n\n🔗 **Watch:** https://www.youtube.com/watch?v=" + videoId;
    return { text, videoId, title, author, thumbnail };
  } catch (e) {
    return { text: "## 🎬 YouTube Video\n\nWatch: " + videoUrl, videoId: null, title: null, author: null, thumbnail: null };
  }
}
'''
w = w[:start] + new_yt + w[end:]
old_hyt = '''async function handleYoutubeAction(body) {
  const videoUrl = body.videoUrl || body.url;
  if (!videoUrl)
    return new Response(JSON.stringify({ error: "YouTube URL required" }), { status: 400, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
  const summary = await quantumYoutubeSummary(videoUrl);
  return new Response(JSON.stringify({ response: summary }), { headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
}'''
new_hyt = '''async function handleYoutubeAction(body) {
  // PHASE14_YT_FILE
  const videoUrl = body.videoUrl || body.url;
  if (!videoUrl)
    return new Response(JSON.stringify({ error: "YouTube URL required" }), { status: 400, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
  const summary = await quantumYoutubeSummary(videoUrl);
  const text = summary && typeof summary === "object" ? summary.text : summary;
  return new Response(JSON.stringify({
    response: text,
    videoId: summary && summary.videoId || null,
    title: summary && summary.title || null,
    author: summary && summary.author || null,
    thumbnail: summary && summary.thumbnail || null,
    schemaVersion: 2
  }), { headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
}'''
if old_hyt in w:
    w = w.replace(old_hyt, new_hyt, 1)
    print("hyt ok")
old_fa = '''async function handleFileAnalysisAction(env2, auth, body) {
  const fileContent = body.fileContent || body.content || body.text;
  const fileType = body.fileType || "text";
  if (!fileContent)
    return new Response(JSON.stringify({ error: "File content required" }), { status: 400, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
  const usageCheck = await checkUsageLimit2026(env2, auth.userId, "fileAnalysis");
  if (!usageCheck.allowed)
    return new Response(JSON.stringify({ error: usageCheck.upgradeMessage }), { status: 403, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
  const prompt = "Analyze this " + fileType + " content: Summary, Key Points, Insights.\n\nCONTENT:\n" + fileContent.substring(0, 1e4);
  const result = await quantumAIOrchestrator(prompt, [{ role: "user", content: prompt }], { webSearch: false, priority: "quality" });
  return new Response(JSON.stringify({ response: result.response, model: result.model }), { headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
}'''
new_fa = '''async function handleFileAnalysisAction(env2, auth, body) {
  // PHASE14_YT_FILE — stronger analysis prompt + code-aware path
  const fileContent = body.fileContent || body.content || body.text;
  const fileType = body.fileType || body.type || "text";
  const fileName = body.fileName || body.filename || null;
  if (!fileContent)
    return new Response(JSON.stringify({ error: "File content required" }), { status: 400, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
  const usageCheck = await checkUsageLimit2026(env2, auth.userId, "fileAnalysis");
  if (!usageCheck.allowed)
    return new Response(JSON.stringify({ error: usageCheck.upgradeMessage }), { status: 403, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
  const isCode = /code|javascript|typescript|python|java|go|rust|sql|json|yaml|html|css/i.test(String(fileType)) || /```|function |def |class |import |const |let /.test(String(fileContent).slice(0, 500));
  const prompt = isCode
    ? ("You are a senior engineer. Analyze this " + fileType + " " + (fileName ? "(" + fileName + ") " : "") + "snippet.\nProvide:\n1) What it does\n2) Bugs / edge cases\n3) Security notes\n4) Complexity\n5) Concrete improvements\n\nCODE:\n" + String(fileContent).substring(0, 12e3))
    : ("Analyze this " + fileType + " content" + (fileName ? " from " + fileName : "") + ".\nProvide:\n1) Executive summary\n2) Key points (bullets)\n3) Entities / numbers\n4) Risks or gaps\n5) Suggested next actions\n\nCONTENT:\n" + String(fileContent).substring(0, 12e3));
  const result = await quantumAIOrchestrator(prompt, [{ role: "user", content: prompt }], { webSearch: false, priority: "quality", taskType: isCode ? "code" : "general" });
  return new Response(JSON.stringify({
    response: result.response,
    model: result.model,
    fileType,
    fileName,
    analysisKind: isCode ? "code" : "document",
    schemaVersion: 2
  }), { headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
}'''
if old_fa in w:
    w = w.replace(old_fa, new_fa, 1)
    print("fa ok")
w = w.replace(
    "const summary = await quantumYoutubeSummary(body.videoUrl);\n    await addMessage(env2, ip, auth.userId, sessionId, \"YouTube: \" + body.videoUrl, summary);",
    "const summaryRaw = await quantumYoutubeSummary(body.videoUrl);\n    const summary = summaryRaw && typeof summaryRaw === \"object\" ? summaryRaw.text : summaryRaw;\n    await addMessage(env2, ip, auth.userId, sessionId, \"YouTube: \" + body.videoUrl, summary);",
    1
)
if "phase14_yt_file" not in w:
    for m in ["phase13_wiki: true", "phase12_selftest: true", "phase11_realphoto: true"]:
        if m in w:
            w = w.replace(m, m + ",\n    phase14_yt_file: true", 1)
            break
Path("worker.ts").write_text(w, encoding="utf-8")
print("DONE")
assert "PHASE14_YT_FILE" in Path("worker.ts").read_text()
