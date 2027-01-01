import { useEffect, useRef, useState } from "react";
import { ArrowLeft, AtSign, Link2, Plus, Send, Settings2, Users, X } from "lucide-react";
import { api, copyText } from "../lib/api";
import type { ToastFn } from "../lib/types";
import { Markdown } from "./Markdown";

export interface GroupChatRecord {
  projectId: string;
  projectName: string;
  role: string;
  memberCount: number;
  threadId: string | null;
  threadTitle: string;
}

interface GroupMessage {
  id: string;
  role: string;
  content: string;
  sender_name?: string;
  senderName?: string;
  created_at?: string;
  createdAt?: string;
}

interface GroupMember {
  user_id?: string;
  userId?: string;
  role?: string;
  joined_at?: string;
}

interface GroupSettingsState {
  aiAutoReply: boolean;
  memoryEnabled: boolean;
}

interface Props {
  group: GroupChatRecord;
  currentUserName?: string;
  toast: ToastFn;
  onBack?: () => void;
  onThreadCreated: (group: GroupChatRecord) => void;
}

function mergeMessages(current: GroupMessage[], incoming: GroupMessage[]): GroupMessage[] {
  const byId = new Map(current.map((message) => [message.id, message]));
  for (const message of incoming) {
    if (message?.id) byId.set(message.id, message);
  }
  return [...byId.values()].sort((a, b) =>
    String(a.created_at || a.createdAt || "").localeCompare(String(b.created_at || b.createdAt || ""))
  );
}

export function GroupChatView({ group, currentUserName, toast, onBack, onThreadCreated }: Props) {
  const [thread, setThread] = useState(group.threadId ? { id: group.threadId, title: group.threadTitle } : null);
  const [messages, setMessages] = useState<GroupMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [members, setMembers] = useState<GroupMember[]>([]);
  const [settings, setSettings] = useState<GroupSettingsState>({ aiAutoReply: true, memoryEnabled: true });
  const [newChannelTitle, setNewChannelTitle] = useState("");
  const [savingSettings, setSavingSettings] = useState(false);
  const endRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const canWrite = group.role !== "viewer";
  const isOwner = group.role === "owner";

  useEffect(() => {
    setThread(group.threadId ? { id: group.threadId, title: group.threadTitle } : null);
    setMessages([]);
    setDraft("");
    setSettingsOpen(false);
  }, [group.projectId, group.threadId, group.threadTitle]);

  useEffect(() => {
    if (!thread?.id) return;
    let active = true;
    const loadMessages = async () => {
      const result = await api({ action: "group_thread_messages", projectId: group.projectId, threadId: thread.id });
      if (active && result?.success !== false && Array.isArray(result?.messages)) {
        setMessages((current) => mergeMessages(current, result.messages));
      }
    };
    void loadMessages();
    const timer = window.setInterval(() => void loadMessages(), 4000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [group.projectId, thread?.id]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length]);

  const loadGroupMeta = async () => {
    const [mRes, sRes] = await Promise.all([
      api({ action: "project_members_list", projectId: group.projectId }),
      api({ action: "project_settings_get", projectId: group.projectId })
    ]);
    if (mRes?.success !== false && Array.isArray(mRes?.members)) {
      setMembers(mRes.members);
    }
    if (sRes?.success !== false && sRes?.settings) {
      setSettings({
        aiAutoReply: sRes.settings.aiAutoReply !== false,
        memoryEnabled: sRes.settings.memoryEnabled !== false
      });
    }
  };

  const toggleSettings = () => {
    const next = !settingsOpen;
    setSettingsOpen(next);
    if (next) void loadGroupMeta();
  };

  const updateGroupSetting = async (patch: Partial<GroupSettingsState>) => {
    if (!isOwner || savingSettings) return;
    const next = { ...settings, ...patch };
    setSettings(next);
    setSavingSettings(true);
    const res = await api({
      action: "project_settings_update",
      projectId: group.projectId,
      aiAutoReply: next.aiAutoReply,
      memoryEnabled: next.memoryEnabled
    });
    setSavingSettings(false);
    if (res?.success === false) {
      toast(res?.error || "Could not update group settings", "err");
      void loadGroupMeta();
    } else {
      toast("Group settings saved", "ok");
    }
  };

  const createThread = async (customTitle?: string) => {
    if (!canWrite || busy) return;
    const title = (customTitle || "General").trim() || "General";
    setBusy(true);
    const result = await api({ action: "group_thread_create", projectId: group.projectId, title });
    setBusy(false);
    if (result?.success === false || !result?.thread?.id) {
      toast(result?.error || "Could not start the group chat", "err");
      return;
    }
    const nextGroup = { ...group, threadId: result.thread.id, threadTitle: result.thread.title || title };
    setThread({ id: nextGroup.threadId, title: nextGroup.threadTitle });
    setMessages([]);
    setNewChannelTitle("");
    setSettingsOpen(false);
    onThreadCreated(nextGroup);
    toast(`Opened #${nextGroup.threadTitle}`, "ok");
  };

  const inviteMembers = async () => {
    const result = await api({
      action: "project_invite_create",
      projectId: group.projectId,
      role: "editor",
      maxUses: 10,
      ttlHours: 168
    });
    if (result?.success === false || !result?.invite) {
      toast(result?.error || "Could not create an invite link", "err");
      return;
    }
    const url = result.invite.inviteUrl || result.invite.url ||
      `${window.location.origin}/app?invite=${encodeURIComponent(result.invite.token || "")}`;
    await copyText(url);
    toast("Group invite link copied", "ok");
  };

  const insertNexusMention = () => {
    setDraft((prev) => (prev.trimStart().toLowerCase().startsWith("@nexus") ? prev : `@nexus ${prev}`));
    inputRef.current?.focus();
  };

  const send = async () => {
    const text = draft.trim();
    if (!thread?.id || !text || busy || !canWrite) return;
    setBusy(true);
    setDraft("");
    const result = await api({
      action: "group_thread_send",
      projectId: group.projectId,
      threadId: thread.id,
      message: text,
      ...(currentUserName ? { senderName: currentUserName } : {})
    });
    setBusy(false);
    if (result?.success === false) {
      setDraft(text);
      toast(result?.error || "Message failed to send", "err");
      return;
    }
    const added = [result?.userMessage, result?.assistantMessage].filter(Boolean) as GroupMessage[];
    setMessages((current) => mergeMessages(current, added));
  };

  return (
    <section className="nx-group-chat-view" aria-label={`${group.projectName} group chat`}>
      <header className="nx-group-chat-head">
        <div className="nx-group-chat-identity">
          {onBack && (
            <button type="button" className="nx-icon-btn" title="Back to personal chat" aria-label="Back to personal chat" onClick={onBack}>
              <ArrowLeft size={16} />
            </button>
          )}
          <Users size={17} />
          <div className="nx-group-chat-title">
            <strong>{group.projectName}</strong>
            <span>{thread?.title || group.threadTitle || "Group chat"} · {members.length || group.memberCount} member{(members.length || group.memberCount) === 1 ? "" : "s"}</span>
          </div>
        </div>
        <div className="nx-row" style={{ gap: 6 }}>
          <button type="button" className="nx-btn sm" onClick={() => void inviteMembers()}>
            <Link2 size={13} /> Invite
          </button>
          <button type="button" className={`nx-btn sm${settingsOpen ? " primary" : ""}`} onClick={toggleSettings} title="Group members & settings">
            <Settings2 size={13} /> {settingsOpen ? "Close" : "Manage"}
          </button>
        </div>
      </header>

      {settingsOpen && (
        <div className="nx-panel" style={{ margin: "10px 14px 0", gap: 10, padding: 12 }}>
          <div className="nx-row" style={{ justifyContent: "space-between", alignItems: "center" }}>
            <strong style={{ fontSize: 13 }}>Group Settings &amp; Members</strong>
            <button type="button" className="nx-icon-btn" onClick={() => setSettingsOpen(false)} aria-label="Close group settings"><X size={14} /></button>
          </div>
          <div className="nx-row" style={{ gap: 12, flexWrap: "wrap" }}>
            <label className="nx-row" style={{ gap: 6, fontSize: 12.5, cursor: isOwner ? "pointer" : "default" }}>
              <input
                type="checkbox"
                checked={settings.aiAutoReply}
                disabled={!isOwner || savingSettings}
                onChange={(e) => void updateGroupSetting({ aiAutoReply: e.target.checked })}
              />
              <span>Auto-reply with NEXUS (off = reply only on <code>@nexus</code>)</span>
            </label>
            <label className="nx-row" style={{ gap: 6, fontSize: 12.5, cursor: isOwner ? "pointer" : "default" }}>
              <input
                type="checkbox"
                checked={settings.memoryEnabled}
                disabled={!isOwner || savingSettings}
                onChange={(e) => void updateGroupSetting({ memoryEnabled: e.target.checked })}
              />
              <span>Shared thread context</span>
            </label>
          </div>
          {canWrite && (
            <div className="nx-row" style={{ gap: 6 }}>
              <input
                className="nx-input"
                style={{ flex: 1, height: 32 }}
                placeholder="Start another topic thread (e.g. Planning, Design)…"
                value={newChannelTitle}
                onChange={(e) => setNewChannelTitle(e.target.value)}
              />
              <button
                type="button"
                className="nx-btn sm"
                disabled={busy || !newChannelTitle.trim()}
                onClick={() => void createThread(newChannelTitle)}
              >
                <Plus size={12} /> New Thread
              </button>
            </div>
          )}
          {members.length > 0 && (
            <div className="nx-row" style={{ gap: 6, flexWrap: "wrap" }}>
              {members.map((m, idx) => (
                <span key={m.user_id || m.userId || idx} className="nx-badge">
                  {m.user_id || m.userId || "Member"} · {m.role || "editor"}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {thread ? (
        <>
          <div className="nx-group-chat-messages" aria-live="polite">
            {messages.length === 0 && (
              <div className="nx-group-chat-empty">
                Start the conversation. Invite teammates via <strong>Invite</strong> — everyone sees messages and NEXUS replies (use <code>@nexus</code> anytime to summon NEXUS).
              </div>
            )}
            {messages.map((message) => {
              const isAssistant = message.role === "assistant";
              const sender = isAssistant ? "NEXUS" : (message.sender_name || message.senderName || "Member");
              const time = message.created_at || message.createdAt;
              return (
                <article key={message.id} className={`nx-grp-msg${isAssistant ? " ai" : ""}`}>
                  <div className="nx-grp-msg-head">
                    <strong>{sender}</strong>
                    <span>{time ? new Date(time).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : ""}</span>
                  </div>
                  <div className="nx-grp-msg-body">
                    {isAssistant ? <Markdown text={message.content} toast={toast} /> : message.content}
                  </div>
                </article>
              );
            })}
            <div ref={endRef} />
          </div>
          <form className="nx-group-chat-compose" onSubmit={(event) => { event.preventDefault(); void send(); }}>
            {!canWrite && <span className="nx-muted">Read-only access</span>}
            {canWrite && (
              <button
                type="button"
                className="nx-btn sm"
                onClick={insertNexusMention}
                disabled={busy}
                title="Mention @nexus in this message"
              >
                <AtSign size={13} /> nexus
              </button>
            )}
            <input
              ref={inputRef}
              className="nx-input"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder={canWrite ? "Message the group or type @nexus…" : "You can view this group chat"}
              disabled={!canWrite || busy}
              aria-label="Group message"
            />
            <button type="submit" className="nx-btn sm primary" disabled={!canWrite || busy || !draft.trim()} aria-label="Send group message">
              <Send size={14} /> {busy ? "…" : "Send"}
            </button>
          </form>
        </>
      ) : (
        <div className="nx-group-chat-empty-state">
          <p>This group does not have a conversation yet.</p>
          {canWrite
            ? <button className="nx-btn primary" disabled={busy} onClick={() => void createThread("General")}>{busy ? "Starting…" : "Start group chat"}</button>
            : <span className="nx-muted">Ask a group owner or editor to start the first conversation.</span>}
        </div>
      )}
    </section>
  );
}
