import { api, uid } from "./api";
import type { ChatMessage } from "./types";

export interface SyncedChatRecord {
  id: string;
  convId: string | null;
  title: string;
  updatedAt: string;
  messages: ChatMessage[];
  pinned?: boolean;
}

export function compactMessagesForSync(msgs: ChatMessage[]): any[] {
  return (Array.isArray(msgs) ? msgs : []).slice(-60).map((m) => {
    const out: Record<string, any> = {
      id: m.id || uid("m"),
      role: m.role === "assistant" ? "assistant" : "user",
      content: String(m.content || ""),
      createdAt: m.createdAt || new Date().toISOString()
    };
    if (m.intent) out.intent = m.intent;
    if (m.model) out.model = m.model;
    if (m.latencyMs != null) out.latencyMs = m.latencyMs;
    if (m.searchPerformed) out.searchPerformed = m.searchPerformed;
    if (Array.isArray(m.sources) && m.sources.length) out.sources = m.sources.slice(0, 12);
    if (Array.isArray(m.relatedQuestions) && m.relatedQuestions.length) out.relatedQuestions = m.relatedQuestions.slice(0, 6);
    if (Array.isArray(m.enginesUsed) && m.enginesUsed.length) out.enginesUsed = m.enginesUsed.slice(0, 6);
    if (m.memoriesUsed) out.memoriesUsed = m.memoriesUsed;
    if (Array.isArray(m.memoryPreview) && m.memoryPreview.length) out.memoryPreview = m.memoryPreview.slice(0, 6);
    if (m.imageUrl && (!m.imageUrl.startsWith("data:") || m.imageUrl.length < 80000)) {
      out.imageUrl = m.imageUrl;
      if (m.imageMimeType) out.imageMimeType = m.imageMimeType;
      if (m.imageProvider) out.imageProvider = m.imageProvider;
    }
    if (m.downloadUrl && !m.downloadUrl.startsWith("blob:")) out.downloadUrl = m.downloadUrl;
    if (m.fileName) out.fileName = m.fileName;
    if (m.mediaUrl && !m.mediaUrl.startsWith("blob:")) out.mediaUrl = m.mediaUrl;
    if (m.card) out.card = m.card;
    if (Array.isArray(m.clarify) && m.clarify.length) out.clarify = m.clarify;
    if (Array.isArray(m.flashcards) && m.flashcards.length) out.flashcards = m.flashcards;
    if (Array.isArray(m.quiz) && m.quiz.length) out.quiz = m.quiz;
    if (m.diff) out.diff = m.diff.slice(0, 20000);
    if (m.diffStats) out.diffStats = m.diffStats;
    if (m.artifact && String(m.artifact.content || "").length < 60000) out.artifact = m.artifact;
    return out;
  });
}

export function normalizeServerConversation(raw: any): SyncedChatRecord | null {
  if (!raw || !raw.id) return null;
  const msgsRaw = Array.isArray(raw.messages) ? raw.messages : [];
  const updatedAt = String(raw.updated_at || raw.updatedAt || raw.created_at || raw.createdAt || new Date().toISOString());
  const messages: ChatMessage[] = msgsRaw.map((m: any, idx: number) => ({
    ...m,
    id: m?.id || `${raw.id}_m${idx}`,
    role: m?.role === "assistant" ? "assistant" : "user",
    content: String(m?.content || ""),
    createdAt: m?.createdAt || updatedAt
  }));
  const firstUser = messages.find((m) => m.role === "user")?.content || "";
  return {
    id: String(raw.id),
    convId: String(raw.id),
    title: String(raw.title || firstUser.slice(0, 50) || "New chat").trim() || "New chat",
    updatedAt,
    messages,
    pinned: raw.pinned === true
  };
}

export function mergeChatLists(local: SyncedChatRecord[], server: SyncedChatRecord[]): SyncedChatRecord[] {
  const byKey = new Map<string, SyncedChatRecord>();
  const put = (item: SyncedChatRecord) => {
    const key = item.convId || item.id;
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, item);
      return;
    }
    const pinned = Boolean(prev.pinned || item.pinned);
    const pTime = Date.parse(prev.updatedAt || "") || 0;
    const nTime = Date.parse(item.updatedAt || "") || 0;
    if (nTime > pTime || (nTime === pTime && (item.messages?.length || 0) >= (prev.messages?.length || 0))) {
      byKey.set(key, { ...item, pinned });
    } else if (pinned && !prev.pinned) {
      byKey.set(key, { ...prev, pinned });
    }
  };
  for (const c of server) put(c);
  for (const c of local) put(c);
  return Array.from(byKey.values())
    .sort((a, b) => (Date.parse(b.updatedAt || "") || 0) - (Date.parse(a.updatedAt || "") || 0))
    .slice(0, 60);
}

export async function pullServerChats(): Promise<{ ok: boolean; chats: SyncedChatRecord[] }> {
  const res = await api({ action: "conversations_list" });
  if (!res || res.success === false || !Array.isArray(res.conversations)) {
    return { ok: false, chats: [] };
  }
  const chats = res.conversations
    .map(normalizeServerConversation)
    .filter((c: SyncedChatRecord | null): c is SyncedChatRecord => !!c);
  return { ok: true, chats };
}

export async function pushServerChat(
  conversationId: string,
  title: string,
  messages: ChatMessage[]
): Promise<{ ok: boolean; conversationId?: string }> {
  const compact = compactMessagesForSync(messages);
  if (!compact.length) return { ok: false };
  const res = await api({
    action: "conversations_save",
    conversationId,
    title: title || "New chat",
    messages: compact
  });
  return { ok: !!res?.success, conversationId: res?.conversationId || conversationId };
}

export async function deleteServerChat(conversationId: string): Promise<boolean> {
  if (!conversationId) return false;
  const res = await api({ action: "conversations_delete", conversationId });
  return !!res?.success;
}
