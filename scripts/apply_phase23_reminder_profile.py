#!/usr/bin/env python3
"""Phase 23 — reminder accepts minutes|timeText; user_profile richer schemaVersion."""
from pathlib import Path
import sys
w = Path("worker.ts").read_text(encoding="utf-8")
if "PHASE23_REMINDER_PROFILE" in w:
    print("already"); sys.exit(0)
if "PLACEHOLDER" in w[:300]:
    print("BAD"); sys.exit(1)
old_case = '''    case "reminder":
      const { message, timeText } = body;
      if (!message || !timeText) {
        return new Response(JSON.stringify({ error: "message and timeText required" }), { status: 400 });
      }
      const reminderResult = await setChatGPTReminder(env2, auth.userId, message, timeText);
      return new Response(JSON.stringify(reminderResult), { headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });'''
new_case = '''    case "reminder": {
      // PHASE23_REMINDER_PROFILE — minutes OR timeText
      const message = body.message || body.text || body.reminder;
      const timeText = body.timeText || body.when || body.time || null;
      const minutesRaw = body.minutes != null ? body.minutes : body.inMinutes;
      if (!message) {
        return apiError("REMINDER_REQUIRED", "message required (and timeText or minutes)", 400);
      }
      if (!timeText && (minutesRaw === undefined || minutesRaw === null)) {
        return apiError("REMINDER_TIME_REQUIRED", "Provide timeText (e.g. 'in 10 minutes') or minutes", 400);
      }
      let reminderResult;
      if (timeText) {
        reminderResult = await setChatGPTReminder(env2, auth.userId, message, String(timeText));
      } else {
        reminderResult = await setQuantumReminder(env2, auth.userId, message, Number(minutesRaw) || 60);
      }
      return jsonResponse({ ...reminderResult, schemaVersion: 2 });
    }'''
if old_case in w:
    w = w.replace(old_case, new_case, 1)
    print("case ok")
else:
    print("MISS case"); sys.exit(1)
start = w.find("async function handleUserProfileAction(env2, auth) {")
end = w.find('__name(handleUserProfileAction, "handleUserProfileAction");', start)
if start < 0 or end < 0:
    print("MISS profile"); sys.exit(1)
new_prof = r'''async function handleUserProfileAction(env2, auth) {
  // PHASE23_REMINDER_PROFILE
  if (!auth.userId || auth.userId === "anonymous") {
    return apiError("USER_REQUIRED", "Valid X-User-ID required", 401);
  }
  let userData = null;
  let premiumStatus = { isPremium: false, plan: "free", premiumExpiry: null };
  try {
    if (auth.supabase && auth.supabase.getUser) {
      userData = await auth.supabase.getUser(auth.userId, auth.token);
    }
  } catch (_) {}
  try {
    if (auth.supabase && auth.supabase.getPremiumStatus) {
      premiumStatus = await auth.supabase.getPremiumStatus(auth.userId, auth.token);
    }
  } catch (_) {}
  let usage = null;
  try {
    if (typeof getUsageSnapshot2026 === "function") {
      const snap = await getUsageSnapshot2026(env2, auth.userId);
      usage = snap && snap.usage || null;
    }
  } catch (_) {}
  let localUser = {};
  try {
    localUser = await getUser(env2, auth.userId);
  } catch (_) {}
  return jsonResponse({
    success: true,
    profile: {
      id: auth.userId,
      email: auth.email || (userData && userData.email) || null,
      fullName: userData && userData.full_name || null,
      avatarUrl: userData && userData.avatar_url || null,
      isPremium: !!(premiumStatus && premiumStatus.isPremium) || !!(localUser && localUser.isPremium),
      plan: (premiumStatus && premiumStatus.plan) || (localUser && localUser.plan) || "free",
      premiumExpiry: (premiumStatus && premiumStatus.premiumExpiry) || (localUser && localUser.premiumExpiry) || null,
      createdAt: userData && userData.created_at || null,
      lastLogin: userData && userData.last_login || null
    },
    usageToday: usage,
    schemaVersion: 2
  });
}
'''
w = w[:start] + new_prof + w[end:]
if "phase23_reminder_profile" not in w:
    for m in ["phase22_qr_shop: true", "phase21_translate_dx: true", "phase20_agents_dx: true"]:
        if m in w:
            w = w.replace(m, m + ",\n    phase23_reminder_profile: true", 1)
            break
Path("worker.ts").write_text(w, encoding="utf-8")
print("DONE")
assert "PHASE23_REMINDER_PROFILE" in Path("worker.ts").read_text()
