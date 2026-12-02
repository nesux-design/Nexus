#!/usr/bin/env python3
"""Phase 6 — Billing 3 rails: manual_upi live, razorpay/play stubs. No model/MCP break."""
from pathlib import Path
import sys

w = Path("worker.ts").read_text(encoding="utf-8")
if "PLACEHOLDER" in w[:300]:
    print("BAD"); sys.exit(1)
if "PHASE6_BILLING" in w:
    print("already"); sys.exit(0)

changes = 0

anchor = "async function handlePremiumStatusAction(env2, auth) {"
helpers = r'''// PHASE6_BILLING — unified plans + 3 payment methods
function getBillingMethods(env2) {
  const e = env2 || {};
  const razorOn = !!(e.RAZORPAY_KEY_ID && e.RAZORPAY_KEY_SECRET);
  const playOn = !!(e.PLAY_BILLING_ENABLED === "1" || e.PLAY_BILLING_ENABLED === "true" || e.PLAY_PACKAGE_NAME);
  return {
    manual_upi: {
      id: "manual_upi",
      enabled: true,
      label: "UPI (manual)",
      upiId: (typeof CONFIG !== "undefined" && CONFIG.UPI_ID) ? CONFIG.UPI_ID : "jaiswalanushi8@oksbi"
    },
    razorpay: {
      id: "razorpay",
      enabled: razorOn,
      label: "Razorpay",
      keyIdPublic: razorOn ? String(e.RAZORPAY_KEY_ID) : null,
      configured: razorOn
    },
    play_billing: {
      id: "play_billing",
      enabled: playOn,
      label: "Google Play",
      packageName: e.PLAY_PACKAGE_NAME || null,
      configured: playOn
    }
  };
}
__name(getBillingMethods, "getBillingMethods");

function listSellablePlans() {
  const tiers = PREMIUM_TIERS_2026 || {};
  const out = [];
  for (const key of Object.keys(tiers)) {
    if (key === "free") continue;
    const t = tiers[key];
    out.push({
      id: key,
      name: t.name || key,
      priceInr: t.price || 0,
      messages: t.messages,
      images: t.images,
      search: t.search,
      support: t.support || null
    });
  }
  try {
    if (CONFIG && CONFIG.PREMIUM_PLANS) {
      for (const k of Object.keys(CONFIG.PREMIUM_PLANS)) {
        if (out.find((p) => p.id === k)) continue;
        const p = CONFIG.PREMIUM_PLANS[k];
        out.push({ id: k, name: p.name || k, priceInr: p.price || 0, days: p.days || null });
      }
    }
  } catch (_) {}
  return out;
}
__name(listSellablePlans, "listSellablePlans");

async function createBillingCheckout(env2, userId, plan, method, body) {
  const methods = getBillingMethods(env2);
  const plans = listSellablePlans();
  const planRow = plans.find((p) => p.id === plan) || (PREMIUM_TIERS_2026[plan] ? { id: plan, name: PREMIUM_TIERS_2026[plan].name, priceInr: PREMIUM_TIERS_2026[plan].price } : null);
  if (!planRow) {
    return { success: false, error: "Invalid plan", code: "INVALID_PLAN", plans };
  }
  const m = String(method || "manual_upi").toLowerCase();
  if (m === "manual_upi") {
    const upiId = (body && body.upiId) || methods.manual_upi.upiId;
    const transactionId = (body && body.transactionId) || ("upi_" + userId + "_" + Date.now());
    const req = await premiumRequest2026(env2, userId, transactionId, plan, upiId);
    return {
      success: !!req.success,
      method: "manual_upi",
      plan: planRow,
      transactionId,
      upiId,
      instructions: "Pay ₹" + (planRow.priceInr || "") + " to UPI " + upiId + " and keep the UPI reference. Then admin verifies via premium_verify, or resubmit transactionId.",
      ...req
    };
  }
  if (m === "razorpay") {
    if (!methods.razorpay.enabled) {
      return {
        success: false,
        method: "razorpay",
        code: "NOT_CONFIGURED",
        error: "Razorpay keys not set. Add RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET to worker secrets, then retry.",
        plan: planRow
      };
    }
    try {
      const amountPaise = Math.round(Number(planRow.priceInr || 0) * 100);
      const orderBody = {
        amount: amountPaise,
        currency: "INR",
        receipt: ("nexus_" + userId + "_" + Date.now()).substring(0, 40),
        notes: { userId: String(userId), plan: String(plan) }
      };
      const authHeader = "Basic " + btoa(String(env2.RAZORPAY_KEY_ID) + ":" + String(env2.RAZORPAY_KEY_SECRET));
      const r = await fetch("https://api.razorpay.com/v1/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: authHeader },
        body: JSON.stringify(orderBody)
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) {
        return { success: false, method: "razorpay", error: data.error || data, status: r.status, plan: planRow };
      }
      return {
        success: true,
        method: "razorpay",
        plan: planRow,
        orderId: data.id,
        amount: data.amount,
        currency: data.currency || "INR",
        keyId: methods.razorpay.keyIdPublic,
        checkout: { order_id: data.id, key: methods.razorpay.keyIdPublic, name: "NEXUS Premium", description: planRow.name }
      };
    } catch (e) {
      return { success: false, method: "razorpay", error: e && e.message ? e.message : String(e), plan: planRow };
    }
  }
  if (m === "play_billing") {
    if (!methods.play_billing.enabled) {
      return {
        success: false,
        method: "play_billing",
        code: "NOT_CONFIGURED",
        error: "Play Billing not enabled. Set PLAY_BILLING_ENABLED=1 and PLAY_PACKAGE_NAME, then wire purchase token verify.",
        plan: planRow,
        suggestedSku: "nexus_premium_" + plan
      };
    }
    return {
      success: true,
      method: "play_billing",
      plan: planRow,
      sku: (body && body.sku) || ("nexus_premium_" + plan),
      packageName: methods.play_billing.packageName,
      next: "Client completes Play purchase, then POST billing_confirm with purchaseToken"
    };
  }
  return { success: false, error: "Unknown method. Use manual_upi | razorpay | play_billing", code: "INVALID_METHOD" };
}
__name(createBillingCheckout, "createBillingCheckout");

async function handleBillingPlansAction(env2) {
  const methods = getBillingMethods(env2);
  return new Response(JSON.stringify({
    plans: listSellablePlans(),
    tiers: PREMIUM_TIERS_2026,
    paidFeatures: CONFIG.PAID_FEATURES,
    methods,
    upiId: CONFIG.UPI_ID,
    schemaVersion: 2
  }), { headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
}
__name(handleBillingPlansAction, "handleBillingPlansAction");

async function handleBillingCreateAction(env2, auth, body) {
  if (!auth.userId || auth.userId === "anonymous") {
    return new Response(JSON.stringify({ error: "Valid X-User-ID required", code: "USER_REQUIRED" }), { status: 401, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
  }
  const plan = body.plan;
  const method = body.method || "manual_upi";
  if (!plan) {
    return new Response(JSON.stringify({ error: "plan required", code: "PLAN_REQUIRED", plans: listSellablePlans() }), { status: 400, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
  }
  const result = await createBillingCheckout(env2, auth.userId, plan, method, body || {});
  return new Response(JSON.stringify(result), { headers: { ...CORS_HEADERS, "Content-Type": "application/json" }, status: result.success ? 200 : (result.code === "NOT_CONFIGURED" ? 503 : 400) });
}
__name(handleBillingCreateAction, "handleBillingCreateAction");

async function handleBillingConfirmAction(env2, auth, body) {
  const method = String((body && body.method) || "").toLowerCase();
  if (method === "play_billing") {
    if (!body.purchaseToken) {
      return new Response(JSON.stringify({ success: false, error: "purchaseToken required", code: "TOKEN_REQUIRED" }), { status: 400, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
    }
    return new Response(JSON.stringify({
      success: false,
      code: "VERIFY_PENDING_IMPL",
      error: "Play purchase token received. Wire Google Play Developer API verify + then verifyPremium2026. Token not activated yet.",
      purchaseToken: String(body.purchaseToken).substring(0, 24) + "…",
      plan: body.plan || null
    }), { status: 501, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
  }
  if (method === "razorpay") {
    return new Response(JSON.stringify({
      success: false,
      code: "USE_WEBHOOK",
      error: "Prefer Razorpay webhook for payment.captured. Optional: pass payment_id for future server verify."
    }), { status: 501, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
  }
  return new Response(JSON.stringify({ success: false, error: "method must be play_billing or razorpay; manual_upi uses premium_verify (admin)" }), { status: 400, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
}
__name(handleBillingConfirmAction, "handleBillingConfirmAction");

async function handlePremiumStatusAction(env2, auth) {
'''

if anchor in w and "PHASE6_BILLING" not in w:
    w = w.replace(anchor, helpers, 1)
    changes += 1
    print("1 billing helpers")
else:
    print("MISS 1")

old_plans = '''async function handlePremiumPlansAction() {
  return new Response(JSON.stringify({ plans: PREMIUM_TIERS_2026, paidFeatures: CONFIG.PAID_FEATURES, upiId: CONFIG.UPI_ID }), { headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
}'''

new_plans = '''async function handlePremiumPlansAction(env2) {
  // PHASE6_BILLING — include payment methods
  const methods = typeof getBillingMethods === "function" ? getBillingMethods(env2) : { manual_upi: { enabled: true, upiId: CONFIG.UPI_ID } };
  return new Response(JSON.stringify({
    plans: typeof listSellablePlans === "function" ? listSellablePlans() : PREMIUM_TIERS_2026,
    tiers: PREMIUM_TIERS_2026,
    paidFeatures: CONFIG.PAID_FEATURES,
    methods,
    upiId: CONFIG.UPI_ID,
    schemaVersion: 2
  }), { headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
}'''

if old_plans in w:
    w = w.replace(old_plans, new_plans, 1)
    changes += 1
    print("2 premium_plans")
else:
    print("MISS 2")

old_case = '''    case "premium_plans":
      return await handlePremiumPlansAction();'''

new_case = '''    case "premium_plans":
      return await handlePremiumPlansAction(env2);
    case "billing_plans":
      return await handleBillingPlansAction(env2);
    case "billing_create":
      return await handleBillingCreateAction(env2, auth, body);
    case "billing_confirm":
      return await handleBillingConfirmAction(env2, auth, body);'''

if old_case in w:
    w = w.replace(old_case, new_case, 1)
    changes += 1
    print("3 cases")
else:
    print("MISS 3")

Path("worker.ts").write_text(w, encoding="utf-8")
print("DONE", changes)
if changes < 3:
    sys.exit(1)
