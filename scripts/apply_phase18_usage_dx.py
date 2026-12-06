#!/usr/bin/env python3
"""Phase 18 — premium_status / usage DX: percent, resetAt, billing methods, upgrade hint."""
from pathlib import Path
import sys
w = Path("worker.ts").read_text(encoding="utf-8")
if "PHASE18_USAGE_DX" in w:
    print("already"); sys.exit(0)
if "PLACEHOLDER" in w[:300]:
    print("BAD"); sys.exit(1)
start = w.find("async function handlePremiumStatusAction(env2, auth) {")
end = w.find('__name(handlePremiumStatusAction, "handlePremiumStatusAction");', start)
if start < 0 or end < 0:
    print("MISS"); sys.exit(1)
new_fn = r'''async function handlePremiumStatusAction(env2, auth) {
  // PHASE18_USAGE_DX — richer usage panel for clients
  const isUserAdmin = isAdmin(auth.userId) || auth.userId === "akhil" || auth.userId === "8681361916";
  const snap = await getUsageSnapshot2026(env2, auth.userId);
  const usageToday = snap.usage || {};
  const enriched = {};
  for (const key of Object.keys(usageToday)) {
    const row = usageToday[key] || {};
    const limit = row.limit;
    const used = Number(row.used) || 0;
    const infinite = limit === Infinity || limit == null;
    const remaining = infinite ? null : Math.max(0, Number(limit) - used);
    const percentUsed = infinite ? 0 : (Number(limit) > 0 ? Math.min(100, Math.round((used / Number(limit)) * 100)) : 0);
    enriched[key] = {
      used,
      limit: infinite ? null : Number(limit),
      remaining,
      percentUsed,
      unlimited: !!infinite
    };
  }
  const now = new Date();
  const resetAt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0)).toISOString();
  let billingMethods = null;
  try {
    if (typeof getBillingMethods === "function") {
      const bm = getBillingMethods(env2);
      billingMethods = {
        manual_upi: !!(bm.manual_upi && bm.manual_upi.enabled),
        razorpay: !!(bm.razorpay && bm.razorpay.enabled),
        play_billing: !!(bm.play_billing && bm.play_billing.enabled)
      };
    }
  } catch (_) {}

  if (isUserAdmin) {
    return jsonResponse({
      userId: auth.userId,
      isPremium: true,
      plan: "enterprise",
      premiumExpiry: null,
      limits: { name: "Enterprise (Admin)", price: 0, days: 365, messages: null, images: null },
      usageToday: enriched,
      usageDate: snap.date,
      resetAt,
      role: "admin",
      billingMethods,
      upgradeHint: null,
      schemaVersion: 2
    });
  }

  const user = await getUser(env2, auth.userId);
  const plan = user.plan || "free";
  const tier = PREMIUM_TIERS_2026[plan] || PREMIUM_TIERS_2026.free;
  let upgradeHint = null;
  if (plan === "free") upgradeHint = "Upgrade to NEXUS Plus (₹299/yr) for more messages, images, and search.";
  else if (plan === "plus") upgradeHint = "Upgrade to NEXUS Pro for higher limits and priority support.";
  else if (plan === "pro") upgradeHint = "Upgrade to Enterprise for unlimited team usage.";

  const nearLimit = Object.keys(enriched).filter((k) => !enriched[k].unlimited && enriched[k].percentUsed >= 80);

  return jsonResponse({
    userId: auth.userId,
    isPremium: user.isPremium || false,
    plan,
    premiumExpiry: user.premiumExpiry || null,
    limits: tier,
    usageToday: enriched,
    usageDate: snap.date,
    resetAt,
    nearLimit,
    role: user.isPremium ? "premium" : "free",
    billingMethods,
    upgradeHint,
    schemaVersion: 2
  });
}
'''
w = w[:start] + new_fn + w[end:]
if 'case "usage":' not in w:
    w = w.replace(
        'case "premium_status":\n      return await handlePremiumStatusAction(env2, auth);',
        'case "premium_status":\n    case "usage":\n      return await handlePremiumStatusAction(env2, auth);',
        1
    )
    print("alias ok")
if "phase18_usage_dx" not in w:
    for m in ["phase17_image_dx: true", "phase16_conv_search: true", "phase15_dx: true"]:
        if m in w:
            w = w.replace(m, m + ",\n    phase18_usage_dx: true", 1)
            break
Path("worker.ts").write_text(w, encoding="utf-8")
print("DONE")
assert "PHASE18_USAGE_DX" in Path("worker.ts").read_text()
