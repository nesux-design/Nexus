#!/usr/bin/env python3
"""Phase 17 — image edit/enhance accept imageId; JSON envelope; gallery schemaVersion."""
from pathlib import Path
import sys
w = Path("worker.ts").read_text(encoding="utf-8")
if "PHASE17_IMAGE_DX" in w:
    print("already"); sys.exit(0)
if "PLACEHOLDER" in w[:300]:
    print("BAD"); sys.exit(1)
start = w.find("async function handleImageEditAction(env2, auth, body) {")
end = w.find('__name(handleImageEditAction, "handleImageEditAction");', start)
if start < 0 or end < 0:
    print("MISS edit"); sys.exit(1)
new_edit = r'''async function handleImageEditAction(env2, auth, body) {
  // PHASE17_IMAGE_DX — image | imageId | base64; optional format json
  const instruction = body.instruction || body.prompt || body.edit;
  let imageData = body.image || body.imageBase64 || body.base64 || null;
  const imageIdIn = body.imageId || body.image_id || null;
  if (!imageData && imageIdIn && typeof getImageFromKV === "function") {
    try {
      const stored = await getImageFromKV(env2, imageIdIn);
      if (stored) {
        const buf = stored instanceof ArrayBuffer ? stored : await stored.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let binary = "";
        const chunk = 0x8000;
        for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
        imageData = "data:image/png;base64," + btoa(binary);
      }
    } catch (_) {}
  }
  if (!imageData || !instruction) {
    return apiError("IMAGE_EDIT_REQUIRED", "image (or imageId) and instruction required", 400);
  }
  const imageCheck = await checkUsageLimit2026(env2, auth.userId, "images");
  if (!imageCheck.allowed) {
    return apiError("USAGE_LIMIT", imageCheck.upgradeMessage || "Image limit reached", 403, { limitType: "images" });
  }
  const result = await quantumImageTransform(env2, imageData, instruction);
  if (result.success) {
    try { await saveImageMetadata(env2, result.imageId, auth.userId, instruction, result.provider); } catch (_) {}
    try { await updateDailyStat(env2, "images"); } catch (_) {}
    const wantJson = body.format === "json" || body.json === true;
    if (wantJson) {
      return jsonResponse({
        success: true,
        imageId: result.imageId,
        provider: result.provider,
        url: result.url || null,
        schemaVersion: 2
      });
    }
    return new Response(result.blob, { headers: { "Content-Type": "image/png", "X-Provider": result.provider || "", "X-Image-Id": result.imageId || "", ...CORS_HEADERS } });
  }
  return apiError("IMAGE_EDIT_FAILED", "Image editing failed", 500);
}
'''
w = w[:start] + new_edit + w[end:]
start2 = w.find("async function handleImageEnhanceAction(env2, auth, body) {")
end2 = w.find('__name(handleImageEnhanceAction, "handleImageEnhanceAction");', start2)
if start2 < 0 or end2 < 0:
    print("MISS enhance"); sys.exit(1)
new_enh = r'''async function handleImageEnhanceAction(env2, auth, body) {
  // PHASE17_IMAGE_DX
  let imageData = body.image || body.imageBase64 || body.base64 || null;
  const imageIdIn = body.imageId || body.image_id || null;
  if (!imageData && imageIdIn && typeof getImageFromKV === "function") {
    try {
      const stored = await getImageFromKV(env2, imageIdIn);
      if (stored) {
        const buf = stored instanceof ArrayBuffer ? stored : await stored.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let binary = "";
        const chunk = 0x8000;
        for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
        imageData = "data:image/png;base64," + btoa(binary);
      }
    } catch (_) {}
  }
  if (!imageData) {
    return apiError("IMAGE_REQUIRED", "image or imageId required", 400);
  }
  if (!env2?.AI) {
    return apiError("AI_UNAVAILABLE", "AI binding not available", 500);
  }
  const imageCheck = await checkUsageLimit2026(env2, auth.userId, "images");
  if (!imageCheck.allowed) {
    return apiError("USAGE_LIMIT", imageCheck.upgradeMessage || "Image limit reached", 403, { limitType: "images" });
  }
  try {
    let img = imageData;
    if (!String(img).startsWith("data:")) img = "data:image/png;base64," + img;
    const r = await env2.AI.run("@cf/stabilityai/stable-diffusion-xl-base-1.0", {
      prompt: body.prompt || "enhance quality, improve details, sharpen, high resolution, professional quality, 4K, HDR",
      image: img,
      strength: 0.3,
      guidance: 4,
      steps: 15
    });
    if (r?.image) {
      const bs = atob(r.image);
      const ua = new Uint8Array(bs.length);
      for (let i = 0; i < bs.length; i++) ua[i] = bs.charCodeAt(i);
      const blob = new Blob([ua], { type: "image/png" });
      const iid = generateId();
      await saveImageToKV(env2, iid, blob);
      try { await saveImageMetadata(env2, iid, auth.userId, "enhance", "Quality Enhancer"); } catch (_) {}
      try { await updateDailyStat(env2, "images"); } catch (_) {}
      if (body.format === "json" || body.json === true) {
        return jsonResponse({ success: true, imageId: iid, provider: "Quality Enhancer", schemaVersion: 2 });
      }
      return new Response(blob, { headers: { "Content-Type": "image/png", "X-Provider": "Quality Enhancer", "X-Image-Id": iid, ...CORS_HEADERS } });
    }
  } catch (e) {
    return apiError("IMAGE_ENHANCE_FAILED", (e && e.message) || "Enhancement failed", 500);
  }
  return apiError("IMAGE_ENHANCE_FAILED", "Enhancement failed", 500);
}
'''
w = w[:start2] + new_enh + w[end2:]
old_gal = '''async function handleImageGalleryAction(env2, auth) {
  const images = await getUserImageGallery(env2, auth.userId);
  return new Response(JSON.stringify({ success: true, images, total: images.length }), { headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
}'''
new_gal = '''async function handleImageGalleryAction(env2, auth) {
  // PHASE17_IMAGE_DX
  if (!auth.userId || auth.userId === "anonymous") {
    return apiError("USER_REQUIRED", "Valid X-User-ID required", 401);
  }
  const images = await getUserImageGallery(env2, auth.userId);
  return jsonResponse({ success: true, images, total: (images || []).length, schemaVersion: 2 });
}'''
if old_gal in w:
    w = w.replace(old_gal, new_gal, 1)
    print("gal ok")
if "phase17_image_dx" not in w:
    for m in ["phase16_conv_search: true", "phase15_dx: true", "phase14_yt_file: true"]:
        if m in w:
            w = w.replace(m, m + ",\n    phase17_image_dx: true", 1)
            break
Path("worker.ts").write_text(w, encoding="utf-8")
print("DONE")
assert "PHASE17_IMAGE_DX" in Path("worker.ts").read_text()
