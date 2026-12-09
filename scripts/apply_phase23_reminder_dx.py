#!/usr/bin/env python3
"""Phase 23 — reminder accepts minutes OR timeText; schemaVersion; list action."""
from pathlib import Path
import sys
w = Path("worker.ts").read_text(encoding="utf-8")
if "PHASE23_REMINDER_DX" in w:
    print("already"); sys.exit(0)
if "PLACEHOLDER" in w[:300]:
    print("BAD"); sys.exit(1)
idx = w.find('case "reminder":\n      const { message, timeText } = body;')
if idx < 0:
    idx = w.find('case "reminder":')
end = w.find('    case "canvas":', idx)
if end < 0:
    end = w.find('    case "translate":', idx)
if idx < 0 or end < 0:
    print("MISS", idx, end); sys.exit(1)
new_case = r'''case "reminder": {
      // PHASE23_REMINDER_DX — minutes OR timeText; list support
      if (!auth.userId || auth.userId === "anonymous") {
        return apiError("USER_REQUIRED", "Valid X-User-ID required", 401);
      }
      if (body.list === true || body.action === "reminders_list") {
        try {
          const list = await env2.KV.list({ prefix: "reminder:" });
          const items = [];
          for (const key of (list.keys || []).slice(0, 50)) {
            const raw = await env2.KV.get(key.name, { type: "json" });
            if (raw && raw.userId === auth.userId) items.push(raw);
          }
          items.sort((a, b) => (a.time || 0) - (b.time || 0));
          return jsonResponse({ success: true, reminders: items, total: items.length, schemaVersion: 2 });
        } catch (e) {
          return apiError("REMINDER_LIST_FAILED", e && e.message ? e.message : "list failed", 500);
        }
      }
      const message = body.message || body.text || body.reminder;
      const timeText = body.timeText || body.when || null;
      let minutes = body.minutes != null ? Number(body.minutes) : (body.time != null && !timeText ? Number(body.time) : null);
      if (!message) return apiError("MESSAGE_REQUIRED", "Reminder message required", 400);
      if (timeText && typeof setChatGPTReminder === "function") {
        const reminderResult = await setChatGPTReminder(env2, auth.userId, message, timeText);
        return jsonResponse({ ...reminderResult, schemaVersion: 2 });
      }
      if (minutes == null || isNaN(minutes)) minutes = 60;
      minutes = Math.max(1, Math.min(minutes, 60 * 24 * 30));
      const result = await setQuantumReminder(env2, auth.userId, message, minutes);
      return jsonResponse({ ...result, schemaVersion: 2 });
    }
    '''
w = w[:idx] + new_case + w[end:]
old_h = '''async function handleReminderAction(env2, auth, body) {
  const message = body.message;
  const minutes = body.minutes || body.time || 60;
  if (!message)
    return new Response(JSON.stringify({ error: "Reminder message required" }), { status: 400, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
  const result = await setQuantumReminder(env2, auth.userId, message, minutes);
  return new Response(JSON.stringify(result), { headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
}'''
new_h = '''async function handleReminderAction(env2, auth, body) {
  // PHASE23_REMINDER_DX
  const message = body.message || body.text || body.reminder;
  let minutes = body.minutes != null ? Number(body.minutes) : (body.time != null ? Number(body.time) : 60);
  if (!message) return apiError("MESSAGE_REQUIRED", "Reminder message required", 400);
  if (isNaN(minutes) || minutes < 1) minutes = 60;
  const result = await setQuantumReminder(env2, auth.userId, message, minutes);
  return jsonResponse({ ...result, schemaVersion: 2 });
}'''
if old_h in w:
    w = w.replace(old_h, new_h, 1)
    print("handler ok")
if "phase23_reminder_dx" not in w:
    for m in ["phase22_qr_shop: true", "phase21_translate_dx: true", "phase20_agents_dx: true"]:
        if m in w:
            w = w.replace(m, m + ",\n    phase23_reminder_dx: true", 1)
            break
Path("worker.ts").write_text(w, encoding="utf-8")
print("DONE")
assert "PHASE23_REMINDER_DX" in Path("worker.ts").read_text()
