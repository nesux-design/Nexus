import { useEffect, useState } from "react";
import { Link2, Send, Users } from "lucide-react";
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

interface Props {
  group: GroupChatRecord;
  toast: ToastFn;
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

export function GroupChatView({ group, toast, onThreadCreated }: Props) {
  const [thread, setThread] = useState(group.threadId ? { id: group.threadId, title: group.threadTitle } : null);
  const [messages, setMessages] = useState<GroupMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const canWrite = group.role !== "viewer";

  useEffect(() => {
    setThread(group.threadId ? { id: group.threadId, title: group.threadTitle } : null);
    setMessages([]);
    setDraft("");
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

  const createFirstThread = async () => {
    if (!canWrite || busy) return;
    setBusy(true);
    const result = await api({ action: "group_thread_create", projectId: group.projectId, title: "General" });
    setBusy(false);
    if (result?.success === false || !result?.thread?.id) {
      toast(result?.error || "Could not start the group chat", "err");
      return;
    }
    const nextGroup = { ...group, threadId: result.thread.id, threadTitle: result.thread.title || "General" };
    setThread({ id: nextGroup.threadId, title: nextGroup.threadTitle });
    onThreadCreated(nextGroup);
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

  const send = async () => {
    const text = draft.trim();
    if (!thread?.id || !text || busy || !canWrite) return;
    setBusy(true);
    setDraft("");
    const result = await api({
      action: "group_thread_send",
      projectId: group.projectId,
      threadId: thread.id,
      message: text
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
          <Users size={17} />
          <div className="nx-group-chat-title">
            <strong>{group.projectName}</strong>
            <span>{thread?.title || group.threadTitle || "Group chat"} · {group.memberCount} members</span>
          </div>
        </div>
        <button type="button" className="nx-btn sm" onClick={() => void inviteMembers()}>
          <Link2 size={13} /> Invite
        </button>
      </header>

      {thread ? (
        <>
          <div className="nx-group-chat-messages" aria-live="polite">
            {messages.length === 0 && (
              <div className="nx-group-chat-empty">Start the conversation. Everyone in this group will see the messages and NEXUS replies.</div>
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
          </div>
          <form className="nx-group-chat-compose" onSubmit={(event) => { event.preventDefault(); void send(); }}>
            {!canWrite && <span className="nx-muted">Read-only access</span>}
            <input
              className="nx-input"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder={canWrite ? "Message the group…" : "You can view this group chat"}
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
            ? <button className="nx-btn primary" disabled={busy} onClick={() => void createFirstThread()}>{busy ? "Starting…" : "Start group chat"}</button>
            : <span className="nx-muted">Ask a group owner or editor to start the first conversation.</span>}
        </div>
      )}
    </section>
  );
}
