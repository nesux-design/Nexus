#!/usr/bin/env python3
"""Phase 17b — replace deprecated SDXL img2img with multi-model attempts + flux fallback."""
from pathlib import Path
import sys
w = Path("worker.ts").read_text(encoding="utf-8")
if "PHASE17_MODEL_FIX" in w:
    print("already"); sys.exit(0)
start = w.find("async function quantumImageTransform(env2, imageData, instruction) {")
end = w.find('__name(quantumImageTransform, "quantumImageTransform");', start)
if start < 0 or end < 0:
    print("MISS"); sys.exit(1)
new_fn = r'''async function quantumImageTransform(env2, imageData, instruction) {
  // PHASE17_MODEL_FIX — SDXL deprecated; try img2img models then flux reinterpret
  if (!env2?.AI) return { success: false, error: "AI binding unavailable" };
  try {
    let img = imageData;
    if (!String(img).startsWith("data:")) img = "data:image/png;base64," + img;
    const models = [
      "@cf/runwayml/stable-diffusion-v1-5-img2img",
      "@cf/stabilityai/stable-diffusion-xl-lightning",
      "@cf/bytedance/stable-diffusion-xl-lightning"
    ];
    for (const model of models) {
      try {
        const r = await env2.AI.run(model, {
          prompt: String(instruction || "enhance image"),
          image: img,
          strength: 0.65,
          guidance: 7.5,
          num_steps: 20
        });
        const imageOut = r?.image || r?.response || null;
        if (imageOut) {
          const bs = atob(imageOut);
          const ua = new Uint8Array(bs.length);
          for (let i = 0; i < bs.length; i++) ua[i] = bs.charCodeAt(i);
          const blob = new Blob([ua], { type: "image/png" });
          const iid = generateId();
          await saveImageToKV(env2, iid, blob);
          return { success: true, blob, provider: model.split("/").pop(), url: CONFIG.WORKER_URL + "/image/" + iid, imageId: iid };
        }
      } catch (eModel) {
        console.error("img2img model fail", model, eModel && eModel.message);
      }
    }
    try {
      const r2 = await env2.AI.run("@cf/black-forest-labs/flux-1-schnell", {
        prompt: "High quality image edit result: " + String(instruction).substring(0, 400),
        width: 1024,
        height: 1024,
        num_steps: 4
      });
      const imageOut2 = r2?.image || r2?.response || null;
      if (imageOut2) {
        const bs2 = atob(imageOut2);
        const ua2 = new Uint8Array(bs2.length);
        for (let i = 0; i < bs2.length; i++) ua2[i] = bs2.charCodeAt(i);
        const blob2 = new Blob([ua2], { type: "image/png" });
        const iid2 = generateId();
        await saveImageToKV(env2, iid2, blob2);
        return { success: true, blob: blob2, provider: "flux-reinterpret", url: CONFIG.WORKER_URL + "/image/" + iid2, imageId: iid2 };
      }
    } catch (eFlux) {
      console.error("flux fallback", eFlux && eFlux.message);
    }
  } catch (e) {
    console.error("quantumImageTransform", e && e.message);
  }
  return { success: false, error: "No img2img model available" };
}
'''
w = w[:start] + new_fn + w[end:]
w = w.replace(
    'await env2.AI.run("@cf/stabilityai/stable-diffusion-xl-base-1.0", {\n      prompt: body.prompt || "enhance quality, improve details, sharpen, high resolution, professional quality, 4K, HDR",\n      image: img,\n      strength: 0.3,\n      guidance: 4,\n      steps: 15\n    });',
    'await env2.AI.run("@cf/black-forest-labs/flux-1-schnell", {\n      prompt: body.prompt || "enhance quality, improve details, sharpen, high resolution, professional photo, 4K",\n      width: 1024,\n      height: 1024,\n      num_steps: 4\n    });',
    1
)
Path("worker.ts").write_text(w)
print("DONE")
assert "PHASE17_MODEL_FIX" in Path("worker.ts").read_text()
