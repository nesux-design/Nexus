#!/usr/bin/env python3
"""Phase 10 — voice TTS JSON path + image JSON envelope. No search/model chain break."""
from pathlib import Path
import sys

w = Path("worker.ts").read_text(encoding="utf-8")
if "PHASE10_MEDIA" in w:
    print("already"); sys.exit(0)
if "PLACEHOLDER" in w[:300]:
    print("BAD"); sys.exit(1)

changes = 0

old_voice = '''  if (action === "voice") {
    return await handleVoiceChatSupreme(request, env2, auth.userId, params.sessionId || generateId());
  }'''

new_voice = '''  if (action === "voice") {
    // PHASE10_MEDIA — pure TTS from JSON { text|message, language } (no body re-read)
    const ttsText = body && (body.text || body.message || body.prompt);
    if (ttsText && typeof ttsText === "string" && ttsText.trim().length > 0) {
      const language = (body.language || body.lang || "en");
      const voiceLimit = await checkUsageLimit2026(env2, auth.userId, "voice");
      if (!voiceLimit.allowed) {
        return new Response(JSON.stringify({ error: voiceLimit.upgradeMessage || "Daily voice limit reached", code: "VOICE_LIMIT" }), {
          status: 403, headers: { ...CORS_HEADERS, "Content-Type": "application/json" }
        });
      }
      const voice = await divineTextToVoice(String(ttsText).substring(0, 2500), language);
      if (voice && voice.success && voice.audio) {
        try { await updateDailyStat(env2, "voice"); } catch (_) {}
        return new Response(voice.audio, {
          headers: {
            ...CORS_HEADERS,
            "Content-Type": voice.type || "audio/mpeg",
            "X-Provider": voice.provider || "unknown",
            "X-Voice": voice.voice || "default",
            "X-Quality": voice.quality || "good",
            "Access-Control-Expose-Headers": "X-Provider, X-Voice, X-Quality"
          }
        });
      }
      return new Response(JSON.stringify({
        success: false,
        error: (voice && voice.error) || "TTS failed",
        code: "TTS_FAILED",
        schemaVersion: 2
      }), { status: 502, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
    }
    return await handleVoiceChatSupreme(request, env2, auth.userId, params.sessionId || generateId());
  }'''

if old_voice in w:
    w = w.replace(old_voice, new_voice, 1)
    changes += 1
    print("1 voice TTS json")
else:
    print("MISS 1")

old_img = '''async function handleImageGenerateAction(env2, auth, body) {
  const prompt = body.prompt || body.message;
  if (!prompt)
    return new Response(JSON.stringify({ error: "Prompt required" }), { status: 400, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
  const imageCheck = await checkUsageLimit2026(env2, auth.userId, "images");
  if (!imageCheck.allowed)
    return new Response(JSON.stringify({ error: imageCheck.upgradeMessage }), { status: 403, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
  const result = await pureAIImageGenerator(env2, prompt);
  if (result.success) {
    await saveImageMetadata(env2, result.imageId, auth.userId, prompt, result.provider);
    await updateDailyStat(env2, "images");
    return new Response(result.blob, { headers: { "Content-Type": "image/png", "X-Provider": result.provider, "X-Image-Id": result.imageId, ...CORS_HEADERS } });
  }
  return new Response(JSON.stringify({ error: "Image generation failed" }), { status: 500, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
}'''

new_img = '''async function handleImageGenerateAction(env2, auth, body) {
  // PHASE10_MEDIA
  const prompt = body.prompt || body.message;
  if (!prompt)
    return new Response(JSON.stringify({ error: "Prompt required" }), { status: 400, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
  const imageCheck = await checkUsageLimit2026(env2, auth.userId, "images");
  if (!imageCheck.allowed)
    return new Response(JSON.stringify({ error: imageCheck.upgradeMessage }), { status: 403, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
  const result = await pureAIImageGenerator(env2, prompt, {
    engine: body.engine || body.style || undefined,
    width: body.width,
    height: body.height
  });
  if (result.success) {
    await saveImageMetadata(env2, result.imageId, auth.userId, prompt, result.provider);
    await updateDailyStat(env2, "images");
    const wantJson = body.format === "json" || body.responseFormat === "json" || body.json === true;
    if (wantJson) {
      let b64 = null;
      try {
        const buf = result.blob instanceof ArrayBuffer ? result.blob : await result.blob.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let binary = "";
        const chunk = 0x8000;
        for (let i = 0; i < bytes.length; i += chunk) {
          binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
        }
        b64 = btoa(binary);
      } catch (_) {}
      return new Response(JSON.stringify({
        success: true,
        imageId: result.imageId,
        provider: result.provider,
        mimeType: "image/png",
        base64: b64,
        schemaVersion: 2
      }), { headers: { ...CORS_HEADERS, "Content-Type": "application/json", "X-Provider": result.provider || "", "X-Image-Id": result.imageId || "" } });
    }
    return new Response(result.blob, { headers: { "Content-Type": "image/png", "X-Provider": result.provider, "X-Image-Id": result.imageId, ...CORS_HEADERS } });
  }
  return new Response(JSON.stringify({ success: false, error: result.error || "Image generation failed", code: "IMAGE_FAILED" }), { status: 500, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
}'''

if old_img in w:
    w = w.replace(old_img, new_img, 1)
    changes += 1
    print("2 image json")
else:
    print("MISS 2")

if "phase10_media" not in w:
    if "phase9_stream_parity: true" in w:
        w = w.replace("phase9_stream_parity: true", "phase9_stream_parity: true,\n    phase10_media: true", 1)
        changes += 1
        print("3 health")
    elif "phase8_agents: true" in w:
        w = w.replace("phase8_agents: true", "phase8_agents: true,\n    phase10_media: true", 1)
        changes += 1
        print("3 health alt")

Path("worker.ts").write_text(w, encoding="utf-8")
print("DONE", changes)
if changes < 2:
    sys.exit(1)
assert "PHASE10_MEDIA" in Path("worker.ts").read_text()
