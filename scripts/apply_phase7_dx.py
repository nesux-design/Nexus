#!/usr/bin/env python3
"""Phase 7 — DX polish: health detail, request headers, action list. No model/MCP break."""
from pathlib import Path
import sys

w = Path("worker.ts").read_text(encoding="utf-8")
if "PLACEHOLDER" in w[:300]:
    print("BAD"); sys.exit(1)
if "PHASE7_DX" in w:
    print("already"); sys.exit(0)

changes = 0

old_h = '''async function handleHealthAction() {
  return new Response(JSON.stringify({ status: "active", name: CONFIG.APP_NAME, creator: CONFIG.CREATOR, version: "8.0", date: TODAY, year: CURRENT_YEAR, uptime: "99.99%", features: { auth: true, webSearch: 5, models: 6, imageGen: 3, voice: 4, pixabay: true, unsplash: true, streaming: 4, premium: 4, languages: 21 }, languages: Object.keys(INDIAN_LANGUAGES) }), { headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
}'''

new_h = '''async function handleHealthAction(env2) {
  // PHASE7_DX — richer health for clients & ops
  const phases = {
    phase1_stream_oauth: true,
    phase2_agent_loop: true,
    phase2_live_weather: true,
    phase3_deep_research: true,
    phase4_memory: true,
    phase5_artifacts: true,
    phase6_billing: true,
    phase7_dx: true
  };
  let billing = null;
  try {
    billing = typeof getBillingMethods === "function" ? getBillingMethods(env2) : null;
  } catch (_) {}
  const body = {
    status: "active",
    name: CONFIG.APP_NAME,
    creator: CONFIG.CREATOR,
    version: "8.1",
    date: TODAY,
    year: CURRENT_YEAR,
    schemaVersion: 2,
    requestId: typeof newRequestId === "function" ? newRequestId() : null,
    phases,
    features: {
      auth: true,
      webSearch: true,
      models: 6,
      imageGen: true,
      voice: true,
      streaming: true,
      premium: true,
      mcp: true,
      plugins: true,
      memory: true,
      artifacts: true,
      deepResearch: true,
      billing: true,
      languages: Object.keys(INDIAN_LANGUAGES).length
    },
    billingMethods: billing ? {
      manual_upi: !!(billing.manual_upi && billing.manual_upi.enabled),
      razorpay: !!(billing.razorpay && billing.razorpay.enabled),
      play_billing: !!(billing.play_billing && billing.play_billing.enabled)
    } : null,
    languages: Object.keys(INDIAN_LANGUAGES)
  };
  return new Response(JSON.stringify(body), {
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "application/json",
      "X-Nexus-Version": "8.1",
      "X-Schema-Version": "2"
    }
  });
}'''

if old_h in w:
    w = w.replace(old_h, new_h, 1)
    changes += 1
    print("1 health")
else:
    print("MISS 1")

old_hc = '''    case "health":
      return await handleHealthAction();'''
new_hc = '''    case "health":
      return await handleHealthAction(env2);'''
if old_hc in w:
    w = w.replace(old_hc, new_hc, 1)
    changes += 1
    print("2 health case")
else:
    print("MISS 2")

idx = w.find("Unknown action")
if idx > 0:
    chunk = w[idx:idx+1200]
    if "billing_plans" not in chunk and "premium_plans" in chunk:
        w = w[:idx] + chunk.replace(
            '''"premium_plans",
          "conversations_list",''',
            '''"premium_plans",
          "billing_plans",
          "billing_create",
          "billing_confirm",
          "message_edit",
          "regenerate_response",
          "message_feedback",
          "conversations_list",''',
            1
        ) + w[idx+1200:]
        changes += 1
        print("3 actions list")
    else:
        print("skip 3")
else:
    print("MISS 3")

old_json = '''function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" }
  });
}'''
new_json = '''function jsonResponse(data, status = 200, extraHeaders = {}) {
  // PHASE7_DX
  const rid = (data && data.requestId) || (typeof newRequestId === "function" ? newRequestId() : null);
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "application/json",
      ...(rid ? { "X-Request-Id": rid } : {}),
      "X-Schema-Version": "2",
      ...extraHeaders
    }
  });
}'''
if old_json in w:
    w = w.replace(old_json, new_json, 1)
    changes += 1
    print("4 jsonResponse")
else:
    print("MISS 4")

old_err = '''function apiError(code, message, status = 400, extra = {}, extraHeaders = {}) {
  return new Response(JSON.stringify({
    success: false,
    error: message,
    code,
    schemaVersion: 2,
    requestId: newRequestId(),
    created: (/* @__PURE__ */ new Date()).toISOString(),
    ...extra
  }), { status, headers: { ...CORS_HEADERS, "Content-Type": "application/json", ...extraHeaders } });
}'''
new_err = '''function apiError(code, message, status = 400, extra = {}, extraHeaders = {}) {
  // PHASE7_DX
  const rid = newRequestId();
  return new Response(JSON.stringify({
    success: false,
    error: message,
    code,
    schemaVersion: 2,
    requestId: rid,
    created: (/* @__PURE__ */ new Date()).toISOString(),
    ...extra
  }), { status, headers: { ...CORS_HEADERS, "Content-Type": "application/json", "X-Request-Id": rid, "X-Schema-Version": "2", ...extraHeaders } });
}'''
if old_err in w:
    w = w.replace(old_err, new_err, 1)
    changes += 1
    print("5 apiError headers")
else:
    print("MISS 5")

Path("worker.ts").write_text(w, encoding="utf-8")
print("DONE", changes)
if changes < 3:
    sys.exit(1)
