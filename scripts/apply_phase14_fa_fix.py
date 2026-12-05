#!/usr/bin/env python3
from pathlib import Path
import sys
w = Path("worker.ts").read_text(encoding="utf-8")
if "analysisKind: isCode" in w:
    print("already"); sys.exit(0)
start = w.find("async function handleFileAnalysisAction(env2, auth, body) {")
end = w.find('__name(handleFileAnalysisAction, "handleFileAnalysisAction");', start)
if start < 0 or end < 0:
    print("MISS"); sys.exit(1)
new = r'''async function handleFileAnalysisAction(env2, auth, body) {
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
}
'''
Path("worker.ts").write_text(w[:start] + new + w[end:])
print("DONE")
