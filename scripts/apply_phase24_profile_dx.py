#!/usr/bin/env python3
"""Phase 24 — user_profile richer: D1 user, usage, integrations count, schemaVersion."""
from pathlib import Path
import sys
w = Path("worker.ts").read_text(encoding="utf-8")
if "PHASE24_PROFILE_DX" in w:
    print("already"); sys.exit(0)
if "PLACEHOLDER" in w[:300]:
    print("BAD"); sys.exit(1)
start = w.find("async function handleUserProfileAction(env2, auth) {")
end = w.find('__name(handleUserProfileAction, "handleUserProfileAction");', start)
if start < 0 or end < 0:
    print("MISS"); sys.exit(1)
new_fn = r'''async function handleUserProfileAction(env2, auth) {
  // PHASE24_PROFILE_DX
  if (!auth.userId || auth.userId === "anonymous") {
    return apiError("USER_REQUIRED", "Valid X-User-ID required", 401);
  }
  let userData = null;
  let premiumStatus = { isPremium: false, plan: "free", premiumExpiry: null };
  try {
    if (auth.supabase && typeof auth.supabase.getUser === "function") {
      userData = await auth.supabase.getUser(auth.userId, auth.token);
    }
  } catch (_) {}
  try {
    if (auth.supabase && typeof auth.supabase.getPremiumStatus === "function") {
      premiumStatus = await auth.supabase.getPremiumStatus(auth.userId, auth.token) || premiumStatus;
    }
  } catch (_) {}
  let d1User = null;
  try {
    d1User = await getUser(env2, auth.userId);
  } catch (_) {}
  let usage = null;
  try {
    const snap = await getUsageSnapshot2026(env2, auth.userId);
    usage = snap && snap.usage ? snap.usage : null;
  } catch (_) {}
  let integrationsCount = null;
  try {
    const ints = await listIntegrations(env2, auth.userId);
    integrationsCount = Array.isArray(ints) ? ints.filter((i) => String(i.status || "").toUpperCase() === "CONNECTED").length : 0;
  } catch (_) {
    integrationsCount = null;
  }
  const plan = (d1User && d1User.plan) || premiumStatus.plan || "free";
  const isPremium = !!(d1User && d1User.isPremium) || !!(premiumStatus && premiumStatus.isPremium);
  return jsonResponse({
    success: true,
    profile: {
      id: auth.userId,
      email: auth.email || (userData && userData.email) || null,
      fullName: (userData && (userData.full_name || userData.fullName)) || null,
      avatarUrl: (userData && (userData.avatar_url || userData.avatarUrl)) || null,
      isPremium,
      plan,
      premiumExpiry: (d1User && d1User.premiumExpiry) || premiumStatus.premiumExpiry || null,
      createdAt: (userData && userData.created_at) || null,
      lastLogin: (userData && userData.last_login) || null,
      role: isAdmin(auth.userId) ? "admin" : (isPremium ? "premium" : "free")
    },
    usageToday: usage,
    integrationsConnected: integrationsCount,
    schemaVersion: 2
  });
}
'''
w = w[:start] + new_fn + w[end:]
if 'case "profile":' not in w:
    w = w.replace(
        'case "user_profile":\n      return await handleUserProfileAction(env2, auth);',
        'case "user_profile":\n    case "profile":\n      return await handleUserProfileAction(env2, auth);',
        1
    )
    print("alias ok")
if "phase24_profile_dx" not in w:
    for m in ["phase23_reminder_dx: true", "phase22_qr_shop: true", "phase21_translate_dx: true"]:
        if m in w:
            w = w.replace(m, m + ",\n    phase24_profile_dx: true", 1)
            break
Path("worker.ts").write_text(w, encoding="utf-8")
print("DONE")
assert "PHASE24_PROFILE_DX" in Path("worker.ts").read_text()
