#!/usr/bin/env python3
"""Phase 16 — conversations_search reads body.query; richer results + apiError."""
from pathlib import Path
import sys
w = Path("worker.ts").read_text(encoding="utf-8")
if "PHASE16_CONV_SEARCH" in w:
    print("already"); sys.exit(0)
if "PLACEHOLDER" in w[:300]:
    print("BAD"); sys.exit(1)
old_case = '''    case "conversations_search":
      return await handleConversationsSearchAction(env2, auth, params);'''
new_case = '''    case "conversations_search":
      return await handleConversationsSearchAction(env2, auth, body, params);'''
if old_case in w:
    w = w.replace(old_case, new_case, 1)
    print("case ok")
start = w.find("async function handleConversationsSearchAction(env2, auth, params) {")
end = w.find('__name(handleConversationsSearchAction, "handleConversationsSearchAction");', start)
if start < 0 or end < 0:
    print("MISS fn"); sys.exit(1)
new_fn = r'''async function handleConversationsSearchAction(env2, auth, body, params) {
  // PHASE16_CONV_SEARCH — body.query + params.query, ranked snippets
  if (!auth.userId || auth.userId === "anonymous") {
    return apiError("USER_REQUIRED", "Valid X-User-ID required", 401);
  }
  const query = String((body && (body.query || body.q || body.search)) || (params && params.query) || "").trim();
  if (!query) {
    return apiError("QUERY_REQUIRED", "Search query required (body.query)", 400);
  }
  const limit = Math.min(Number((body && body.limit) || (params && params.limit) || 20) || 20, 50);
  const memorySystem = new MemorySystem(env2, auth.userId, auth.supabase);
  let results = [];
  try {
    results = await memorySystem.searchChats(query);
  } catch (e) {
    try {
      const all = await memorySystem.getChatFromSupabase();
      const list = Array.isArray(all) ? all : [];
      const q = query.toLowerCase();
      results = list.filter((c) => {
        const title = String(c.title || "").toLowerCase();
        const msgs = Array.isArray(c.messages) ? c.messages : [];
        if (title.includes(q)) return true;
        return msgs.some((m) => String(m.content || "").toLowerCase().includes(q));
      });
    } catch (e2) {
      return apiError("SEARCH_FAILED", (e && e.message) || "search failed", 500);
    }
  }
  if (!Array.isArray(results)) results = [];
  const qLower = query.toLowerCase();
  const mapped = results.map((c) => {
    const msgs = Array.isArray(c.messages) ? c.messages : [];
    let snippet = "";
    for (const m of msgs) {
      const content = String(m.content || "");
      const idx = content.toLowerCase().indexOf(qLower);
      if (idx >= 0) {
        const start = Math.max(0, idx - 40);
        snippet = content.substring(start, start + 160);
        break;
      }
    }
    if (!snippet && msgs[0]) snippet = String(msgs[0].content || "").substring(0, 120);
    return {
      id: c.id || c.conversationId,
      title: c.title || "Untitled",
      updated_at: c.updated_at || c.created_at || null,
      messageCount: msgs.length,
      snippet,
      matchInTitle: String(c.title || "").toLowerCase().includes(qLower)
    };
  }).slice(0, limit);
  mapped.sort((a, b) => Number(b.matchInTitle) - Number(a.matchInTitle));
  return jsonResponse({
    success: true,
    query,
    results: mapped,
    total: mapped.length,
    schemaVersion: 2
  });
}
'''
w = w[:start] + new_fn + w[end:]
old_edit = '''async function handleMessageEditAction(env2, auth, body) {
  const { conversationId, messageIndex, newContent } = body;
  if (!conversationId || messageIndex === void 0 || !newContent) {
    return new Response(JSON.stringify({ error: "conversationId, messageIndex, and newContent are required" }), { status: 400, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
  }'''
new_edit = '''async function handleMessageEditAction(env2, auth, body) {
  // PHASE16_CONV_SEARCH
  const conversationId = body.conversationId || body.conversation_id;
  const messageIndex = body.messageIndex !== undefined ? body.messageIndex : body.message_index;
  const newContent = body.newContent || body.content || body.message;
  if (!conversationId || messageIndex === void 0 || messageIndex === null || !newContent) {
    return apiError("EDIT_REQUIRED", "conversationId, messageIndex, and newContent are required", 400);
  }'''
if old_edit in w:
    w = w.replace(old_edit, new_edit, 1)
    print("edit ok")
if "phase16_conv_search" not in w:
    for m in ["phase15_dx: true", "phase14_yt_file: true", "phase13_wiki: true"]:
        if m in w:
            w = w.replace(m, m + ",\n    phase16_conv_search: true", 1)
            break
Path("worker.ts").write_text(w, encoding="utf-8")
print("DONE")
assert "PHASE16_CONV_SEARCH" in Path("worker.ts").read_text()
