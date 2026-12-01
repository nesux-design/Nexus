#!/usr/bin/env python3
"""Phase 5 — Artifacts: richer extract + code_help returns artifact. No model/MCP break."""
from pathlib import Path
import sys

w = Path("worker.ts").read_text(encoding="utf-8")
if "PLACEHOLDER" in w[:300]:
    print("BAD"); sys.exit(1)
if "PHASE5_ARTIFACTS" in w:
    print("already"); sys.exit(0)

changes = 0

old_fn = '''function extractArtifact(responseText) {
  if (!responseText || typeof responseText !== "string") return null;
  const codeBlockRegex = /```(\\w*)\\n([\\s\\S]*?)```/g;
  let match;
  let largestBlock = null;
  while ((match = codeBlockRegex.exec(responseText)) !== null) {
    const lang = match[1] || "text";
    const code = match[2];
    if (!largestBlock || code.length > largestBlock.content.length) {
      largestBlock = { language: lang, content: code, fullMatch: match[0] };
    }
  }
  if (largestBlock && largestBlock.content.trim().length > 200) {
    const langTitles = { javascript: "Code", js: "Code", python: "Code", py: "Code", html: "HTML Document", jsx: "React Component", tsx: "React Component" };
    const title = (langTitles[largestBlock.language.toLowerCase()] || largestBlock.language.toUpperCase() || "Code") + " Snippet";
    return {
      type: "code",
      language: largestBlock.language,
      content: largestBlock.content.trim(),
      title,
      fullMatch: largestBlock.fullMatch
    };
  }
  const headerCount = (responseText.match(/^#{1,3}\\s/gm) || []).length;
  if (headerCount >= 2 && responseText.length > 1500) {
    return {
      type: "document",
      language: "markdown",
      content: responseText.trim(),
      title: "Document"
    };
  }
  return null;
}
__name(extractArtifact, "extractArtifact");'''

new_fn = '''function extractArtifact(responseText) {
  // PHASE5_ARTIFACTS — code | report | outline | document with stable shape
  if (!responseText || typeof responseText !== "string") return null;
  const codeBlockRegex = /```(\\w*)\\n([\\s\\S]*?)```/g;
  let match;
  let largestBlock = null;
  while ((match = codeBlockRegex.exec(responseText)) !== null) {
    const lang = match[1] || "text";
    const code = match[2];
    if (!largestBlock || code.length > largestBlock.content.length) {
      largestBlock = { language: lang, content: code, fullMatch: match[0] };
    }
  }
  if (largestBlock && largestBlock.content.trim().length >= 80) {
    const lang = (largestBlock.language || "text").toLowerCase();
    const body = largestBlock.content.trim();
    let title = "Code";
    const fn = body.match(/(?:function|def|class|const|let|var)\\s+([A-Za-z_][A-Za-z0-9_]*)/);
    if (fn && fn[1]) title = fn[1];
    else {
      const langTitles = { javascript: "JavaScript", js: "JavaScript", typescript: "TypeScript", ts: "TypeScript", python: "Python", py: "Python", html: "HTML", css: "CSS", jsx: "React", tsx: "React", go: "Go", rust: "Rust", sql: "SQL", bash: "Shell", sh: "Shell" };
      title = (langTitles[lang] || lang.toUpperCase() || "Code") + " snippet";
    }
    return {
      id: "art_" + Date.now().toString(36),
      type: "code",
      language: largestBlock.language || "text",
      content: body,
      title: String(title).substring(0, 80),
      fullMatch: largestBlock.fullMatch
    };
  }
  const headerCount = (responseText.match(/^#{1,3}\\s/gm) || []).length;
  const isReport = /\\b(executive summary|## sources|deep research)\\b/i.test(responseText) || (headerCount >= 2 && responseText.length > 800);
  if (isReport && responseText.length > 600) {
    const h1 = responseText.match(/^#\\s+(.+)$/m);
    return {
      id: "art_" + Date.now().toString(36),
      type: headerCount >= 3 ? "report" : "document",
      language: "markdown",
      content: responseText.trim(),
      title: h1 ? String(h1[1]).substring(0, 80) : "Report"
    };
  }
  const outlineLines = (responseText.match(/^(?:\\s*[-*]\\s+|\\s*\\d+[.)]\\s+)/gm) || []).length;
  if (outlineLines >= 6 && responseText.length > 400 && headerCount >= 1) {
    return {
      id: "art_" + Date.now().toString(36),
      type: "outline",
      language: "markdown",
      content: responseText.trim(),
      title: "Outline"
    };
  }
  return null;
}
__name(extractArtifact, "extractArtifact");'''

if old_fn in w:
    w = w.replace(old_fn, new_fn, 1)
    changes += 1
    print("1 extractArtifact")
else:
    print("MISS 1")

old_code = '''    if (codeChainResult && codeChainResult.success && codeChainResult.response) {
      await addMessage(env2, ip, auth.userId, sessionId, message, codeChainResult.response, true);
      return new Response(JSON.stringify({
        response: codeChainResult.response,
        intent: "code_help",
        model: codeChainResult.model || "code-chain",
        schemaVersion: 2
      }), { headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
    }'''

new_code = '''    if (codeChainResult && codeChainResult.success && codeChainResult.response) {
      await addMessage(env2, ip, auth.userId, sessionId, message, codeChainResult.response, true);
      // PHASE5_ARTIFACTS
      const codeArt = typeof extractArtifact === "function" ? extractArtifact(codeChainResult.response) : null;
      const codePres = typeof buildPresentationHint === "function"
        ? buildPresentationHint(codeChainResult.response, [], codeArt, [])
        : { version: 1, kind: "code", features: { hasCode: true, hasArtifact: !!codeArt } };
      return new Response(JSON.stringify({
        response: codeChainResult.response,
        intent: "code_help",
        model: codeChainResult.model || "code-chain",
        artifact: codeArt || null,
        presentation: codePres,
        thinking_steps: [{ title: "Code", detail: (codeChainResult.model || "code-chain"), status: "done" }],
        schemaVersion: 2
      }), { headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
    }'''

if old_code in w:
    w = w.replace(old_code, new_code, 1)
    changes += 1
    print("2 code_help artifact")
else:
    print("MISS 2")

old_fb = '''    if (codeExecResult) {
      await addMessage(env2, ip, auth.userId, sessionId, message, codeExecResult, true);
      return new Response(JSON.stringify({ response: codeExecResult, intent: "code_help", model: "gemini-code-execution", schemaVersion: 2 }), { headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
    }'''

new_fb = '''    if (codeExecResult) {
      await addMessage(env2, ip, auth.userId, sessionId, message, codeExecResult, true);
      const codeArt2 = typeof extractArtifact === "function" ? extractArtifact(codeExecResult) : null;
      return new Response(JSON.stringify({
        response: codeExecResult,
        intent: "code_help",
        model: "gemini-code-execution",
        artifact: codeArt2 || null,
        presentation: typeof buildPresentationHint === "function" ? buildPresentationHint(codeExecResult, [], codeArt2, []) : null,
        schemaVersion: 2
      }), { headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
    }'''

if old_fb in w:
    w = w.replace(old_fb, new_fb, 1)
    changes += 1
    print("3 code fallback artifact")
else:
    print("MISS 3")

Path("worker.ts").write_text(w, encoding="utf-8")
print("DONE", changes)
if changes < 2:
    sys.exit(1)
