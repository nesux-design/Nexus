#!/usr/bin/env python3
"""Phase 12 — self_test diagnostics action. Sequential probes, no parallel spam."""
from pathlib import Path
import sys
w = Path("worker.ts").read_text(encoding="utf-8")
if "PHASE12_SELFTEST" in w:
    print("already"); sys.exit(0)
if "PLACEHOLDER" in w[:300]:
    print("BAD"); sys.exit(1)
changes = 0
anchor = "async function handleClearSessionAction(env2, auth, params) {"
handler = r'''async function handleSelfTestAction(env2, auth) {
  // PHASE12_SELFTEST — lightweight sequential capability probes
  const started = Date.now();
  const tests = [];
  const push = (name, ok, detail) => {
    tests.push({ name, ok: !!ok, detail: detail == null ? null : String(detail).substring(0, 240) });
  };

  push("health_config", !!(typeof CONFIG !== "undefined" && CONFIG.APP_NAME), CONFIG && CONFIG.APP_NAME);
  push("extract_artifact", typeof extractArtifact === "function", "fn");
  push("perform_web_search", typeof performWebSearch === "function" || typeof performWebSearchUncached === "function", "fn");
  push("fetch_live_weather", typeof fetchLiveWeather === "function", "fn");
  push("billing_methods", typeof getBillingMethods === "function", "fn");
  push("agents", typeof AI_AGENTS === "object" && Object.keys(AI_AGENTS || {}).length > 0, String(Object.keys(AI_AGENTS || {}).length));
  push("memory_system", typeof MemorySystem === "function", "fn");
  push("tts", typeof divineTextToVoice === "function", "fn");
  push("image_gen", typeof pureAIImageGenerator === "function", "fn");
  push("real_photo", typeof unifiedRealPhotoSearch === "function", "fn");

  try {
    if (typeof fetchLiveWeather === "function") {
      const wres = await fetchLiveWeather("Lucknow temperature right now");
      push("live_weather_probe", !!(wres && wres.content), wres && (wres.source || "ok"));
    } else {
      push("live_weather_probe", false, "missing fn");
    }
  } catch (e) {
    push("live_weather_probe", false, e && e.message);
  }

  try {
    if (typeof webSearchWikipedia === "function") {
      const wiki = await webSearchWikipedia("India");
      push("wiki_search_probe", !!(wiki && wiki.content && wiki.content.length > 40), wiki && wiki.source);
    } else {
      push("wiki_search_probe", false, "missing fn");
    }
  } catch (e2) {
    push("wiki_search_probe", false, e2 && e2.message);
  }

  try {
    if (typeof unifiedRealPhotoSearch === "function") {
      const photos = await unifiedRealPhotoSearch("Taj Mahal", { per_page: 2 });
      push("real_photo_probe", !!(photos && photos.success && photos.photos && photos.photos.length), photos && photos.source);
    } else {
      push("real_photo_probe", false, "missing fn");
    }
  } catch (e3) {
    push("real_photo_probe", false, e3 && e3.message);
  }

  let billing = null;
  try {
    billing = typeof getBillingMethods === "function" ? getBillingMethods(env2) : null;
    push("billing_upi", !!(billing && billing.manual_upi && billing.manual_upi.enabled), billing && billing.manual_upi && billing.manual_upi.upiId);
  } catch (e4) {
    push("billing_upi", false, e4 && e4.message);
  }

  const passed = tests.filter((t) => t.ok).length;
  const failed = tests.filter((t) => !t.ok).length;
  const body = {
    success: failed === 0,
    action: "self_test",
    summary: { passed, failed, total: tests.length, latencyMs: Date.now() - started },
    tests,
    schemaVersion: 2,
    requestId: typeof newRequestId === "function" ? newRequestId() : null,
    userId: auth && auth.userId ? auth.userId : null,
    version: "8.2"
  };
  return new Response(JSON.stringify(body), {
    status: failed === 0 ? 200 : 207,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json", "X-Nexus-Version": "8.2" }
  });
}
__name(handleSelfTestAction, "handleSelfTestAction");

async function handleClearSessionAction(env2, auth, params) {
'''
if anchor in w:
    w = w.replace(anchor, handler, 1)
    changes += 1
    print("1 handler")
else:
    print("MISS 1")
old_case = '''    case "health":
      return await handleHealthAction(env2);'''
new_case = '''    case "health":
      return await handleHealthAction(env2);
    case "self_test":
      return await handleSelfTestAction(env2, auth);'''
if old_case in w:
    w = w.replace(old_case, new_case, 1)
    changes += 1
    print("2 case")
else:
    print("MISS 2")
if "phase12_selftest" not in w:
    w = w.replace("phase11_realphoto: true", "phase11_realphoto: true,\n    phase12_selftest: true", 1)
    changes += 1
    print("3 phase flag")
if 'version: "8.1"' in w:
    w = w.replace('version: "8.1"', 'version: "8.2"', 1)
    w = w.replace('"X-Nexus-Version": "8.1"', '"X-Nexus-Version": "8.2"', 1)
    changes += 1
    print("4 version")
Path("worker.ts").write_text(w, encoding="utf-8")
print("DONE", changes)
if changes < 2:
    sys.exit(1)
assert "PHASE12_SELFTEST" in Path("worker.ts").read_text()
