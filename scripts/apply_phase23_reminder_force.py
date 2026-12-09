#!/usr/bin/env python3
from pathlib import Path
import sys
w = Path("worker.ts").read_text(encoding="utf-8")
if "PHASE23_REMINDER_DX" in w and "minutes OR timeText" in w:
    print("already"); sys.exit(0)
old = '''    case "reminder":
      const { message, timeText } = body;
      if (!message || !timeText) {
        return new Response(JSON.stringify({ error: "message and timeText required" }), { status: 400 });
      }
      const reminderResult = await setChatGPTReminder(env2, auth.userId, message, timeText);
      return new Response(JSON.stringify(reminderResult), { headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
'''
new = '''    case "reminder": {
      // PHASE23_REMINDER_DX -- minutes OR timeText; list support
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
if old not in w:
    print("MISS old block"); sys.exit(1)
w = w.replace(old, new, 1)
Path("worker.ts").write_text(w)
print("DONE")
assert "PHASE23_REMINDER_DX" in Path("worker.ts").read_text()
