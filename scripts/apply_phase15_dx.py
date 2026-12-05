#!/usr/bin/env python3
"""Phase 15 — regenerate + feedback DX: apiError envelope, optional conversationId, schemaVersion."""
from pathlib import Path
import sys
w = Path("worker.ts").read_text(encoding="utf-8")
if "PHASE15_DX" in w:
    print("already"); sys.exit(0)
if "PLACEHOLDER" in w[:300]:
    print("BAD"); sys.exit(1)
start = w.find("async function handleRegenerateAction(env2, auth, body) {")
end = w.find('__name(handleRegenerateAction, "handleRegenerateAction");', start)
if start < 0 or end < 0:
    print("MISS regen"); sys.exit(1)
new_regen = r'''async function handleRegenerateAction(env2, auth, body) {
  // PHASE15_DX — consistent errors + auto-pick latest conversation when id omitted
  if (!auth.userId || auth.userId === "anonymous") {
    return apiError("USER_REQUIRED", "Valid X-User-ID required", 401);
  }
  let conversationId = body.conversationId || body.conversation_id || null;
  let messageIndex = body.messageIndex !== undefined ? body.messageIndex : body.message_index;
  const memorySystem = new MemorySystem(env2, auth.userId, auth.supabase);
  if (!conversationId) {
    try {
      const all = await memorySystem.getChatFromSupabase();
      const list = Array.isArray(all) ? all : [];
      if (list.length) {
        list.sort((a, b) => String(b.updated_at || b.created_at || "").localeCompare(String(a.updated_at || a.created_at || "")));
        conversationId = list[0].id || list[0].conversationId;
      }
    } catch (_) {}
  }
  if (!conversationId) {
    return apiError("CONVERSATION_REQUIRED", "conversationId is required (or have at least one saved chat)", 400);
  }
  const convo = await memorySystem.getChatFromSupabase(conversationId);
  if (!convo) {
    return apiError("CONVERSATION_NOT_FOUND", "Conversation not found", 404, { conversationId });
  }
  const messages = Array.isArray(convo.messages) ? convo.messages : [];
  if (messageIndex === void 0 || messageIndex === null) {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i]?.role === "assistant") {
        messageIndex = i;
        break;
      }
    }
  }
  if (messageIndex === void 0 || messages[messageIndex]?.role !== "assistant") {
    return apiError("NO_ASSISTANT_MESSAGE", "No assistant message found to regenerate", 400, { conversationId });
  }
  const priorUser = messages.slice(0, messageIndex).reverse().find((m) => m.role === "user");
  if (!priorUser) {
    return apiError("NO_USER_MESSAGE", "No prior user message found", 400, { conversationId });
  }
  const truncated = messages.slice(0, messageIndex - 1 >= 0 && messages[messageIndex - 1]?.role === "user" ? messageIndex - 1 : messageIndex);
  const context = contextFromConversationMessages(truncated, 10);
  const aiResponse = await quantumResponse(env2, priorUser.content, context, {}, { isPremium: auth.isPremium, userId: auth.userId });
  const finalMessages = [...truncated, priorUser, { role: "assistant", content: aiResponse.response, regenerated: true }];
  const savedId = await memorySystem.saveChatToSupabase(conversationId, finalMessages, convo.title);
  return jsonResponse({
    success: true,
    conversationId: savedId || conversationId,
    response: aiResponse.response,
    thinking: aiResponse.thinking || null,
    model: aiResponse.model || null,
    regenerated: true,
    messageIndex,
    schemaVersion: 2,
    requestId: typeof newRequestId === "function" ? newRequestId() : null
  });
}
'''
w = w[:start] + new_regen + w[end:]
start2 = w.find("async function handleMessageFeedbackAction(env2, auth, body) {")
end2 = w.find('__name(handleMessageFeedbackAction, "handleMessageFeedbackAction");', start2)
if start2 < 0 or end2 < 0:
    print("MISS fb"); sys.exit(1)
new_fb = r'''async function handleMessageFeedbackAction(env2, auth, body) {
  // PHASE15_DX
  if (!auth.userId || auth.userId === "anonymous") {
    return apiError("USER_REQUIRED", "Valid X-User-ID required", 401);
  }
  const conversationId = body.conversationId || body.conversation_id || null;
  const messageIndex = body.messageIndex !== undefined ? body.messageIndex : body.message_index;
  const rating = body.rating || body.feedback;
  const comment = body.comment || body.note || null;
  if (!conversationId || messageIndex === void 0 || messageIndex === null || !rating) {
    return apiError("FEEDBACK_REQUIRED", "conversationId, messageIndex, and rating ('up'|'down') are required", 400);
  }
  const normalized = String(rating).toLowerCase();
  if (normalized !== "up" && normalized !== "down" && normalized !== "good" && normalized !== "bad") {
    return apiError("INVALID_RATING", "rating must be 'up' or 'down'", 400);
  }
  const ratingStore = (normalized === "good" || normalized === "up") ? "up" : "down";
  try {
    await env2.DB.prepare(
      "INSERT INTO message_feedback (id, user_id, conversation_id, message_index, rating, comment, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
    ).bind(generateId(), auth.userId, conversationId, Number(messageIndex), ratingStore, comment, Date.now()).run();
    return jsonResponse({
      success: true,
      conversationId,
      messageIndex: Number(messageIndex),
      rating: ratingStore,
      schemaVersion: 2
    });
  } catch (e) {
    return apiError("FEEDBACK_SAVE_FAILED", e && e.message ? e.message : "Failed to save feedback", 500);
  }
}
'''
w = w[:start2] + new_fb + w[end2:]
if 'case "regenerate":' not in w:
    w = w.replace(
        'case "regenerate_response":\n      return await handleRegenerateAction(env2, auth, body);',
        'case "regenerate_response":\n    case "regenerate":\n      return await handleRegenerateAction(env2, auth, body);',
        1
    )
    print("alias ok")
if "phase15_dx" not in w:
    for m in ["phase14_yt_file: true", "phase13_wiki: true", "phase12_selftest: true"]:
        if m in w:
            w = w.replace(m, m + ",\n    phase15_dx: true", 1)
            break
Path("worker.ts").write_text(w, encoding="utf-8")
print("DONE")
assert "PHASE15_DX" in Path("worker.ts").read_text()
