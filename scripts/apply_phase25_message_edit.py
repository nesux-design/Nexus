#!/usr/bin/env python3
"""Phase 25 — message_edit full DX: apiError, schemaVersion, optional regenerate."""
from pathlib import Path
import sys
w = Path("worker.ts").read_text(encoding="utf-8")
if "PHASE25_MESSAGE_EDIT" in w:
    print("already"); sys.exit(0)
if "PLACEHOLDER" in w[:300]:
    print("BAD"); sys.exit(1)
start = w.find("async function handleMessageEditAction(env2, auth, body) {")
end = w.find('__name(handleMessageEditAction, "handleMessageEditAction");', start)
if start < 0 or end < 0:
    print("MISS"); sys.exit(1)
new_fn = r'''async function handleMessageEditAction(env2, auth, body) {
  // PHASE25_MESSAGE_EDIT
  if (!auth.userId || auth.userId === "anonymous") {
    return apiError("USER_REQUIRED", "Valid X-User-ID required", 401);
  }
  const conversationId = body.conversationId || body.conversation_id;
  const messageIndex = body.messageIndex !== undefined ? body.messageIndex : body.message_index;
  const newContent = body.newContent || body.content || body.message;
  const doRegen = body.regenerate !== false && body.regen !== false;
  if (!conversationId || messageIndex === void 0 || messageIndex === null || !newContent) {
    return apiError("EDIT_REQUIRED", "conversationId, messageIndex, and newContent are required", 400);
  }
  const memorySystem = new MemorySystem(env2, auth.userId, auth.supabase);
  const convo = await memorySystem.getChatFromSupabase(conversationId);
  if (!convo) {
    return apiError("CONVERSATION_NOT_FOUND", "Conversation not found", 404, { conversationId });
  }
  const messages = Array.isArray(convo.messages) ? convo.messages : [];
  const idx = Number(messageIndex);
  if (idx < 0 || idx >= messages.length || messages[idx]?.role !== "user") {
    return apiError("INVALID_MESSAGE_INDEX", "messageIndex must point to a user message", 400, { messageCount: messages.length });
  }
  const truncated = messages.slice(0, idx);
  const editedMessage = { ...messages[idx], content: newContent, edited: true, editedAt: Date.now() };
  let aiResponse = null;
  let finalMessages;
  if (doRegen) {
    const context = contextFromConversationMessages(truncated, 10);
    aiResponse = await quantumResponse(env2, newContent, context, {}, { isPremium: auth.isPremium, userId: auth.userId });
    finalMessages = [...truncated, editedMessage, { role: "assistant", content: aiResponse.response, regenerated: true, fromEdit: true }];
  } else {
    finalMessages = [...truncated, editedMessage, ...messages.slice(idx + 1)];
  }
  const savedId = await memorySystem.saveChatToSupabase(conversationId, finalMessages, convo.title);
  return jsonResponse({
    success: true,
    conversationId: savedId || conversationId,
    response: aiResponse ? aiResponse.response : null,
    thinking: aiResponse ? aiResponse.thinking : null,
    model: aiResponse ? aiResponse.model : null,
    edited: true,
    regenerated: !!doRegen,
    messageIndex: idx,
    messages: finalMessages,
    schemaVersion: 2
  });
}
'''
w = w[:start] + new_fn + w[end:]
if "phase25_message_edit" not in w:
    for m in ["phase24_profile_dx: true", "phase23_reminder_dx: true", "phase22_qr_shop: true"]:
        if m in w:
            w = w.replace(m, m + ",\n    phase25_message_edit: true", 1)
            break
Path("worker.ts").write_text(w, encoding="utf-8")
print("DONE")
assert "PHASE25_MESSAGE_EDIT" in Path("worker.ts").read_text()
