import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft, Check, ChevronDown, Copy, Crown, Link2, LogOut,
  MessageSquarePlus, Pencil, RefreshCw, Send, Settings2, Sparkles,
  Trash2, UserMinus, Users, X
} from "lucide-react";
import { api, copyText, loadCredentials } from "../lib/api";
import { requestConfirm } from "../lib/confirm";
import { Markdown } from "./Markdown";
import type { ToastFn } from "../lib/types";

export interface GroupChatRecord {
  projectId: string;
  projectName: string;
  threadId: string | null;
  threadTitle: string;
  title?: string;
  role?: string;
  memberCount?: number;
  updatedAt?: string;
}

interface GroupMessage {
  id: string;
  user_id?: string;
  userId?: string;
  sender_name?: string;
  senderName?: string;
  avatarUrl?: string;
  role: "user" | "assistant";
  content: string;
  model?: string;
  created_at?: string;
  createdAt?: string;
  streaming?: boolean;
}

interface GroupMember {
  user_id?: string;
  userId?: string;
  role: string;
  joined_at?: string;
  joinedAt?: string;
  displayName?: string;
  nickname?: string;
  email?: string;
  avatarUrl?: string;
}

interface GroupThreadItem {
  id: string;
  title: string;
  updated_at?: string;
  updatedAt?: string;
}

interface Props {
  group: GroupChatRecord;
  currentUserName: string;
  currentUserId?: string;
  toast: ToastFn;
  onBack: () => void;
  onThreadCreated?: (group: GroupChatRecord) => void;
  onGroupUpdated?: (patch: { projectId: string; projectName?: string; deleted?: boolean }) => void;
}

const AVATAR_PALETTE = [
  "#0d9488", "#2563eb", "#d97706", "#e11d48", "#059669", "#7c3aed", "#0284c7", "#ea580c"
];

function avatarColor(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return AVATAR_PALETTE[h % AVATAR_PALETTE.length];
}

function getInitials(name: string): string {
  const parts = String(name || "U").trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return (parts[0] || "U").slice(0, 2).toUpperCase();
}

function cleanDisplayName(rawName?: string, uid?: string, fallback = "Member"): string {
  const n = String(rawName || "").trim();
  const id = String(uid || "").trim();
  if (n && n !== id && !/^usr_[a-z0-9_-]{8,}$/i.test(n) && !/^anon_/i.test(n)) return n;
  if (id && id.includes("@")) return id.split("@")[0];
  if (id && /^usr_/i.test(id)) return `Member ${id.slice(-4).toUpperCase()}`;
  return n || fallback;
}

function formatTime(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function askConfirm(title: string, description: string, confirmLabel: string, danger = true): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    requestConfirm({
      title,
      description,
      confirmLabel,
      danger,
      onConfirm: () => {
        if (!settled) {
          settled = true;
          resolve(true);
        }
      }
    });
  });
}

export function GroupChatView({
  group,
  currentUserName,
  currentUserId,
  toast,
  onBack,
  onThreadCreated,
  onGroupUpdated
}: Props) {
  const creds = useMemo(() => loadCredentials(), []);
  const myUid = String(currentUserId || creds.userId || "").trim();
  const myDisplayName = cleanDisplayName(currentUserName, myUid, "You");

  const [activeProjectName, setActiveProjectName] = useState(group.projectName);
  const [activeThreadId, setActiveThreadId] = useState(group.threadId || "");
  const [activeThreadTitle, setActiveThreadTitle] = useState(group.threadTitle || group.title || group.projectName);
  const [threads, setThreads] = useState<GroupThreadItem[]>([]);
  const [messages, setMessages] = useState<GroupMessage[]>([]);
  const [members, setMembers] = useState<GroupMember[]>([]);
  const [myRole, setMyRole] = useState<string>(group.role || "editor");

  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [streamingAi, setStreamingAi] = useState(false);
  const [settings, setSettings] = useState({ aiAutoReply: true, memoryEnabled: true, defaultStyle: "normal" });
  const [inviteUrl, setInviteUrl] = useState("");
  const [inviting, setInviting] = useState(false);

  const [showManage, setShowManage] = useState(false);
  const [showThreadMenu, setShowThreadMenu] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState(group.projectName);
  const [busyAction, setBusyAction] = useState<string>("");

  const listEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setActiveProjectName(group.projectName);
    setRenameDraft(group.projectName);
    setActiveThreadId(group.threadId || "");
    setActiveThreadTitle(group.threadTitle || group.title || group.projectName);
    if (group.role) setMyRole(group.role);
  }, [group.projectId, group.projectName, group.threadId, group.title, group.role]);

  const memberNameById = useMemo(() => {
    const map = new Map<string, { name: string; avatarUrl: string }>();
    for (const m of members) {
      const uid = String(m.userId || m.user_id || "");
      if (!uid) continue;
      map.set(uid, {
        name: cleanDisplayName(m.displayName || m.nickname, uid, "Member"),
        avatarUrl: m.avatarUrl || ""
      });
    }
    if (myUid && !map.has(myUid)) {
      map.set(myUid, { name: myDisplayName, avatarUrl: "" });
    }
    return map;
  }, [members, myUid, myDisplayName]);

  const ensureThread = useCallback(async (projectId: string, existingThreadId?: string) => {
    const listRes = await api({ action: "group_thread_list", projectId });
    const list: GroupThreadItem[] = Array.isArray(listRes?.threads) ? listRes.threads : [];
    setThreads(list);
    if (existingThreadId && list.some((t) => t.id === existingThreadId)) {
      const found = list.find((t) => t.id === existingThreadId);
      if (found) setActiveThreadTitle(found.title || activeProjectName);
      return existingThreadId;
    }
    if (list[0]?.id) {
      setActiveThreadId(list[0].id);
      setActiveThreadTitle(list[0].title || activeProjectName);
      onThreadCreated?.({
        ...group,
        projectName: activeProjectName,
        threadId: list[0].id,
        threadTitle: list[0].title || activeProjectName,
        title: list[0].title || activeProjectName
      });
      return list[0].id;
    }
    const created = await api({ action: "group_thread_create", projectId, title: `${activeProjectName} Chat` });
    const nextId = String(created?.thread?.id || "");
    if (nextId) {
      const nextThread: GroupThreadItem = { id: nextId, title: created.thread.title || activeProjectName };
      setThreads([nextThread]);
      setActiveThreadId(nextId);
      setActiveThreadTitle(nextThread.title);
      onThreadCreated?.({
        ...group,
        projectName: activeProjectName,
        threadId: nextId,
        threadTitle: nextThread.title,
        title: nextThread.title
      });
    }
    return nextId;
  }, [activeProjectName, group, onThreadCreated]);

  const loadGroupData = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const threadId = await ensureThread(group.projectId, activeThreadId);
      const [msgRes, memRes, setRes] = await Promise.all([
        threadId ? api({ action: "group_thread_messages", projectId: group.projectId, threadId }) : Promise.resolve({ messages: [] }),
        api({ action: "project_members_list", projectId: group.projectId }),
        api({ action: "project_settings_get", projectId: group.projectId })
      ]);
      if (Array.isArray(msgRes?.messages)) setMessages(msgRes.messages);
      if (Array.isArray(memRes?.members)) setMembers(memRes.members);
      if (memRes?.myRole) setMyRole(String(memRes.myRole));
      if (setRes?.settings) {
        setSettings({
          aiAutoReply: setRes.settings.aiAutoReply !== false,
          memoryEnabled: setRes.settings.memoryEnabled !== false,
          defaultStyle: setRes.settings.defaultStyle || "normal"
        });
      }
    } catch {
      if (!silent) toast("Could not load group chat", "err");
    } finally {
      if (!silent) setLoading(false);
    }
  }, [activeThreadId, ensureThread, group.projectId, toast]);

  useEffect(() => {
    loadGroupData(false);
  }, [loadGroupData]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!sending && !streamingAi && document.visibilityState === "visible") {
        loadGroupData(true);
      }
    }, 9000);
    return () => window.clearInterval(timer);
  }, [loadGroupData, sending, streamingAi]);

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: streamingAi ? "auto" : "smooth" });
  }, [messages, streamingAi]);

  const send = async (forceInvokeAi?: boolean) => {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    setDraft("");

    const threadId = activeThreadId || await ensureThread(group.projectId);
    if (!threadId) {
      setSending(false);
      toast("Create a thread first", "err");
      return;
    }

    const tempUserId = `tmp_u_${Date.now()}`;
    const tempAiId = `tmp_ai_${Date.now()}`;
    const willInvokeAi = forceInvokeAi === true || settings.aiAutoReply || /@nexus\b/i.test(text);

    const optimisticUser: GroupMessage = {
      id: tempUserId,
      userId: myUid,
      user_id: myUid,
      senderName: myDisplayName,
      sender_name: myDisplayName,
      role: "user",
      content: text,
      createdAt: new Date().toISOString()
    };

    setMessages((prev) => {
      const next = [...prev, optimisticUser];
      if (willInvokeAi) {
        next.push({
          id: tempAiId,
          userId: "nexus-ai",
          user_id: "nexus-ai",
          senderName: "NEXUS",
          sender_name: "NEXUS",
          role: "assistant",
          content: "",
          createdAt: new Date().toISOString(),
          streaming: true
        });
      }
      return next;
    });

    if (willInvokeAi) setStreamingAi(true);

    try {
      const c = loadCredentials();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      const res = await fetch("/api", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-User-ID": c.userId,
          "X-API-Key": c.apiKey
        },
        body: JSON.stringify({
          action: "group_thread_send",
          projectId: group.projectId,
          threadId,
          message: text,
          senderName: myDisplayName,
          invokeAi: forceInvokeAi,
          stream: true
        }),
        signal: ctrl.signal
      });

      const ct = res.headers.get("content-type") || "";
      if (res.ok && ct.includes("text/event-stream") && res.body) {
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        let acc = "";

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          const parts = buf.split("\n\n");
          buf = parts.pop() || "";
          for (const block of parts) {
            const line = block.split("\n").find((l) => l.startsWith("data:"));
            if (!line) continue;
            const raw = line.slice(5).trim();
            if (!raw || raw === "[DONE]") continue;
            try {
              const evt = JSON.parse(raw);
              if (evt.type === "user_message" && evt.message) {
                setMessages((prev) => prev.map((m) => m.id === tempUserId ? evt.message : m));
              } else if (evt.type === "delta" && evt.text) {
                acc += String(evt.text);
                setMessages((prev) => prev.map((m) => m.id === tempAiId ? { ...m, content: acc, streaming: true } : m));
              } else if (evt.type === "done") {
                setMessages((prev) => {
                  const replaced = prev.map((m) => {
                    if (m.id === tempUserId && evt.userMessage) return evt.userMessage;
                    if (m.id === tempAiId) {
                      return evt.assistantMessage
                        ? { ...evt.assistantMessage, streaming: false }
                        : { ...m, content: acc, streaming: false };
                    }
                    return m;
                  });
                  return evt.aiTriggered === false ? replaced.filter((m) => m.id !== tempAiId) : replaced;
                });
              } else if (evt.type === "error") {
                toast(evt.error || "AI reply failed", "err");
                setMessages((prev) => prev.filter((m) => m.id !== tempAiId));
              }
            } catch {}
          }
        }
      } else {
        // JSON fallback
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data?.success === false) {
          throw new Error(data?.error?.message || data?.error || "Failed to send message");
        }
        setMessages((prev) => {
          const out = prev.filter((m) => m.id !== tempUserId && m.id !== tempAiId);
          if (data.userMessage) out.push(data.userMessage);
          if (data.assistantMessage) out.push(data.assistantMessage);
          return out;
        });
      }
    } catch (err: any) {
      if (err?.name !== "AbortError") {
        toast(err?.message || "Failed to send group message", "err");
        setMessages((prev) => prev.filter((m) => m.id !== tempAiId));
      }
    } finally {
      abortRef.current = null;
      setStreamingAi(false);
      setSending(false);
      inputRef.current?.focus();
    }
  };

  const toggleSetting = async (patch: Partial<typeof settings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    const res = await api({ action: "project_settings_update", projectId: group.projectId, ...next });
    if (res?.success) toast("Group settings updated", "ok");
    else toast(res?.error?.message || "Could not update settings", "err");
  };

  const createInvite = async () => {
    setInviting(true);
    try {
      const res = await api({ action: "project_invite_create", projectId: group.projectId, role: "editor", maxUses: 15, ttlHours: 168 });
      const token = res?.invite?.token;
      if (!token) {
        toast(res?.error?.message || "Only group owners can create invites", "err");
        return;
      }
      const url = `${window.location.origin}/?join=${encodeURIComponent(token)}`;
      setInviteUrl(url);
      await copyText(url);
      toast("Invite link copied — share with friends!", "ok");
    } finally {
      setInviting(false);
    }
  };

  const createNewThread = async () => {
    setBusyAction("new_thread");
    try {
      const title = `${activeProjectName} #${threads.length + 1}`;
      const res = await api({ action: "group_thread_create", projectId: group.projectId, title });
      if (res?.thread?.id) {
        const nextThread: GroupThreadItem = { id: res.thread.id, title: res.thread.title || title };
        setThreads((prev) => [nextThread, ...prev]);
        setActiveThreadId(nextThread.id);
        setActiveThreadTitle(nextThread.title);
        setMessages([]);
        setShowThreadMenu(false);
        onThreadCreated?.({ ...group, projectName: activeProjectName, threadId: nextThread.id, threadTitle: nextThread.title, title: nextThread.title });
        toast("New group thread started", "ok");
      } else {
        toast(res?.error?.message || "Could not create thread", "err");
      }
    } finally {
      setBusyAction("");
    }
  };

  const deleteThread = async (threadId: string) => {
    const ok = await askConfirm(
      "Delete this thread?",
      "All messages in this thread will be permanently deleted for everyone in the group.",
      "Delete thread"
    );
    if (!ok) return;
    setBusyAction(`del_thread_${threadId}`);
    try {
      const res = await api({ action: "group_thread_delete", projectId: group.projectId, threadId });
      if (res?.success) {
        const remaining = threads.filter((t) => t.id !== threadId);
        setThreads(remaining);
        toast("Thread deleted", "ok");
        if (threadId === activeThreadId) {
          if (remaining[0]?.id) {
            setActiveThreadId(remaining[0].id);
            setActiveThreadTitle(remaining[0].title);
          } else {
            setActiveThreadId("");
            setMessages([]);
            await loadGroupData(false);
          }
        }
      } else {
        toast(res?.error?.message || "Could not delete thread", "err");
      }
    } finally {
      setBusyAction("");
    }
  };

  const handleRenameGroup = async () => {
    const nextName = renameDraft.trim();
    if (!nextName || nextName === activeProjectName) {
      setRenaming(false);
      return;
    }
    setBusyAction("rename");
    try {
      const res = await api({ action: "group_project_rename", projectId: group.projectId, name: nextName });
      if (res?.success) {
        setActiveProjectName(nextName);
        setRenaming(false);
        onGroupUpdated?.({ projectId: group.projectId, projectName: nextName });
        toast("Group renamed", "ok");
      } else {
        toast(res?.error?.message || "Only owner can rename group", "err");
      }
    } finally {
      setBusyAction("");
    }
  };

  const handleRemoveMember = async (member: GroupMember) => {
    const uid = String(member.userId || member.user_id || "");
    const mName = cleanDisplayName(member.displayName || member.nickname, uid);
    const ok = await askConfirm(
      `Remove ${mName}?`,
      `${mName} will lose access to this group chat and its shared threads.`,
      "Remove member"
    );
    if (!ok) return;
    setBusyAction(`rm_${uid}`);
    try {
      const res = await api({ action: "project_member_remove", projectId: group.projectId, memberUserId: uid });
      if (res?.success) {
        setMembers((prev) => prev.filter((m) => String(m.userId || m.user_id) !== uid));
        toast(`${mName} removed from group`, "ok");
      } else {
        toast(res?.error?.message || "Could not remove member", "err");
      }
    } finally {
      setBusyAction("");
    }
  };

  const handleToggleRole = async (member: GroupMember) => {
    const uid = String(member.userId || member.user_id || "");
    const nextRole = member.role === "editor" ? "viewer" : "editor";
    setBusyAction(`role_${uid}`);
    try {
      const res = await api({ action: "project_member_role", projectId: group.projectId, memberUserId: uid, role: nextRole });
      if (res?.success) {
        setMembers((prev) => prev.map((m) => String(m.userId || m.user_id) === uid ? { ...m, role: nextRole } : m));
        toast(`Updated role to ${nextRole}`, "ok");
      } else {
        toast(res?.error?.message || "Could not change role", "err");
      }
    } finally {
      setBusyAction("");
    }
  };

  const handleLeaveGroup = async () => {
    const ok = await askConfirm(
      `Leave "${activeProjectName}"?`,
      "You will no longer see messages or threads in this group unless re-invited.",
      "Leave group"
    );
    if (!ok) return;
    setBusyAction("leave");
    try {
      const res = await api({ action: "project_member_remove", projectId: group.projectId, memberUserId: myUid });
      if (res?.success) {
        toast(`Left ${activeProjectName}`, "ok");
        onGroupUpdated?.({ projectId: group.projectId, deleted: true });
        onBack();
      } else {
        toast(res?.error?.message || "Could not leave group", "err");
      }
    } finally {
      setBusyAction("");
    }
  };

  const handleDeleteGroup = async () => {
    const ok = await askConfirm(
      `Delete "${activeProjectName}" permanently?`,
      "This deletes the entire group, all threads, all messages, and removes all members. Cannot be undone.",
      "Delete group"
    );
    if (!ok) return;
    setBusyAction("delete_group");
    try {
      const res = await api({ action: "group_project_delete", projectId: group.projectId });
      if (res?.success) {
        toast(`Deleted ${activeProjectName}`, "ok");
        onGroupUpdated?.({ projectId: group.projectId, deleted: true });
        onBack();
      } else {
        toast(res?.error?.message || "Only group owner can delete group", "err");
      }
    } finally {
      setBusyAction("");
    }
  };

  const isOwner = myRole === "owner";

  return (
    <div className="nx-group-shell">
      {/* ── Crisp Header ── */}
      <header className="nx-group-head">
        <div className="nx-group-head-left">
          <button className="nx-icon-btn" onClick={onBack} title="Back to chats">
            <ArrowLeft size={16} />
          </button>
          <div className="nx-group-avatar-badge" style={{ background: avatarColor(activeProjectName) }}>
            <Users size={15} />
          </div>
          <div className="nx-group-head-meta">
            <div className="nx-group-title-row">
              <strong>{activeProjectName}</strong>
              <span className="nx-group-count-pill">{members.length || group.memberCount || 1} members</span>
            </div>
            <div className="nx-group-sub-row">
              <button
                type="button"
                className="nx-group-thread-picker"
                onClick={() => setShowThreadMenu((v) => !v)}
              >
                <span>{activeThreadTitle}</span>
                <ChevronDown size={12} />
              </button>
              <span className="nx-group-ai-dot">
                {settings.aiAutoReply ? "NEXUS Auto-Reply On" : "Mention @nexus for AI"}
              </span>
            </div>
          </div>
        </div>

        <div className="nx-group-head-actions">
          <button className="nx-btn nx-btn-sm" onClick={createNewThread} disabled={busyAction === "new_thread"} title="New thread">
            <MessageSquarePlus size={14} />
            <span className="nx-hide-sm">New thread</span>
          </button>
          {isOwner && (
            <button className="nx-btn nx-btn-sm" onClick={createInvite} disabled={inviting} title="Copy invite link">
              <Link2 size={14} />
              <span className="nx-hide-sm">{inviting ? "Creating…" : "Invite"}</span>
            </button>
          )}
          <button
            className={`nx-btn nx-btn-sm${showManage ? " nx-btn-primary" : ""}`}
            onClick={() => setShowManage((v) => !v)}
            title="Members & group options"
          >
            <Settings2 size={14} />
            <span>Manage</span>
          </button>
          <button className="nx-icon-btn" onClick={() => loadGroupData(false)} title="Refresh">
            <RefreshCw size={14} />
          </button>
        </div>

        {/* Thread Switcher Dropdown */}
        {showThreadMenu && (
          <div className="nx-group-thread-menu" onMouseLeave={() => setShowThreadMenu(false)}>
            <div className="nx-group-thread-menu-hdr">
              <span>Threads ({threads.length})</span>
              <button className="nx-link-btn" onClick={createNewThread}>+ New</button>
            </div>
            {threads.map((t) => (
              <div key={t.id} className={`nx-group-thread-opt${t.id === activeThreadId ? " active" : ""}`}>
                <button
                  type="button"
                  className="nx-group-thread-opt-btn"
                  onClick={() => {
                    setActiveThreadId(t.id);
                    setActiveThreadTitle(t.title);
                    setShowThreadMenu(false);
                  }}
                >
                  <span>{t.title}</span>
                  {t.id === activeThreadId && <Check size={13} />}
                </button>
                {threads.length > 1 && (
                  <button
                    type="button"
                    className="nx-icon-btn"
                    title="Delete thread"
                    onClick={() => deleteThread(t.id)}
                  >
                    <Trash2 size={12} />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </header>

      {/* Invite Banner */}
      {inviteUrl && (
        <div className="nx-group-invite-banner">
          <span className="nx-muted">Invite link:</span>
          <code className="nx-group-invite-code">{inviteUrl}</code>
          <button className="nx-chip" onClick={() => { copyText(inviteUrl); toast("Copied!", "ok"); }}>
            <Copy size={12} /> Copy
          </button>
          <button className="nx-icon-btn" onClick={() => setInviteUrl("")}><X size={13} /></button>
        </div>
      )}

      {/* ── Main Body: Messages + Optional Manage Drawer ── */}
      <div className="nx-group-body">
        <div className="nx-group-feed">
          {loading ? (
            <div className="nx-group-empty">
              <div className="nx-thinking-dots"><span /><span /><span /></div>
              <p>Loading group conversation…</p>
            </div>
          ) : messages.length === 0 ? (
            <div className="nx-group-empty">
              <div className="nx-group-empty-icon"><Users size={24} /></div>
              <h3>Welcome to {activeProjectName}</h3>
              <p>
                Everyone in this group sees messages here in real time.
                {settings.aiAutoReply
                  ? " NEXUS replies automatically with live streaming."
                  : " Tag @nexus anytime to bring AI into the conversation."}
              </p>
            </div>
          ) : (
            <div className="nx-group-msg-list">
              {messages.map((m, idx) => {
                const isAi = m.role === "assistant" || m.userId === "nexus-ai" || m.user_id === "nexus-ai";
                const senderUid = String(m.userId || m.user_id || "");
                const isMine = !isAi && Boolean(myUid && senderUid === myUid);
                const prof = memberNameById.get(senderUid);
                const displaySender = isAi
                  ? "NEXUS"
                  : isMine
                    ? myDisplayName
                    : cleanDisplayName(m.senderName || m.sender_name || prof?.name, senderUid, "Teammate");
                const avatarUrl = m.avatarUrl || prof?.avatarUrl || "";
                const prev = idx > 0 ? messages[idx - 1] : null;
                const prevUid = prev ? String(prev.userId || prev.user_id || "") : "";
                const sameAuthorAsPrev = Boolean(prev && prev.role === m.role && prevUid === senderUid);

                if (isAi) {
                  return (
                    <div key={m.id} className="nx-gb-row nx-gb-ai">
                      <div className="nx-gb-avatar nx-gb-avatar-ai" title="NEXUS AI">
                        <Sparkles size={14} />
                      </div>
                      <div className="nx-gb-col">
                        <div className="nx-gb-meta">
                          <span className="nx-gb-sender">NEXUS</span>
                          {m.model && <span className="nx-gb-model">{m.model}</span>}
                          <span className="nx-gb-time">{formatTime(m.createdAt || m.created_at)}</span>
                        </div>
                        <div className="nx-gb-bubble nx-gb-bubble-ai">
                          {m.streaming && !m.content ? (
                            <div className="nx-gb-thinking">
                              <span className="nx-gb-pulse-dot" />
                              <span>NEXUS is thinking…</span>
                            </div>
                          ) : (
                            <div className="nx-gb-md">
                              <Markdown text={m.content} toast={toast} />
                              {m.streaming && <span className="nx-stream-caret" />}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                }

                return (
                  <div key={m.id} className={`nx-gb-row ${isMine ? "nx-gb-mine" : "nx-gb-peer"}${sameAuthorAsPrev ? " grouped" : ""}`}>
                    {!isMine && (
                      sameAuthorAsPrev ? (
                        <div className="nx-gb-avatar-spacer" />
                      ) : avatarUrl ? (
                        <img className="nx-gb-avatar-img" src={avatarUrl} alt={displaySender} />
                      ) : (
                        <div className="nx-gb-avatar" style={{ background: avatarColor(displaySender) }} title={displaySender}>
                          {getInitials(displaySender)}
                        </div>
                      )
                    )}
                    <div className="nx-gb-col">
                      {!sameAuthorAsPrev && (
                        <div className={`nx-gb-meta${isMine ? " mine" : ""}`}>
                          <span className="nx-gb-sender">{isMine ? `${displaySender} (You)` : displaySender}</span>
                          <span className="nx-gb-time">{formatTime(m.createdAt || m.created_at)}</span>
                        </div>
                      )}
                      <div className={`nx-gb-bubble ${isMine ? "nx-gb-bubble-mine" : "nx-gb-bubble-peer"}`}>
                        <div className="nx-gb-text">{m.content}</div>
                      </div>
                    </div>
                  </div>
                );
              })}
              <div ref={listEndRef} />
            </div>
          )}
        </div>

        {/* ── Manage Group Slide-Over Drawer ── */}
        {showManage && (
          <aside className="nx-group-drawer">
            <div className="nx-group-drawer-hdr">
              <strong>Group Settings & Members</strong>
              <button className="nx-icon-btn" onClick={() => setShowManage(false)}><X size={15} /></button>
            </div>

            <div className="nx-group-drawer-scroll">
              {/* Group Name */}
              <div className="nx-group-card">
                <div className="nx-group-card-lbl">Group name</div>
                {renaming ? (
                  <div className="nx-row-nowrap" style={{ gap: 6 }}>
                    <input
                      className="nx-input"
                      value={renameDraft}
                      onChange={(e) => setRenameDraft(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") handleRenameGroup(); if (e.key === "Escape") setRenaming(false); }}
                      autoFocus
                    />
                    <button className="nx-btn nx-btn-primary nx-btn-sm" onClick={handleRenameGroup} disabled={busyAction === "rename"}>
                      Save
                    </button>
                  </div>
                ) : (
                  <div className="nx-row-nowrap" style={{ justifyContent: "space-between", alignItems: "center" }}>
                    <strong style={{ fontSize: 14 }}>{activeProjectName}</strong>
                    {isOwner && (
                      <button className="nx-chip" onClick={() => { setRenameDraft(activeProjectName); setRenaming(true); }}>
                        <Pencil size={12} /> Rename
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* AI & Memory Toggles */}
              <div className="nx-group-card">
                <div className="nx-group-card-lbl">AI & Memory</div>
                <label className="nx-group-toggle-row">
                  <div>
                    <div className="nx-group-toggle-title">AI Auto-Reply</div>
                    <div className="nx-group-toggle-sub">Stream NEXUS replies automatically on every message</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.aiAutoReply}
                    onChange={(e) => toggleSetting({ aiAutoReply: e.target.checked })}
                  />
                </label>
                <label className="nx-group-toggle-row">
                  <div>
                    <div className="nx-group-toggle-title">Shared Thread Memory</div>
                    <div className="nx-group-toggle-sub">Remember multi-user conversation context</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.memoryEnabled}
                    onChange={(e) => toggleSetting({ memoryEnabled: e.target.checked })}
                  />
                </label>
              </div>

              {/* Members List */}
              <div className="nx-group-card">
                <div className="nx-row-nowrap" style={{ justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                  <div className="nx-group-card-lbl" style={{ marginBottom: 0 }}>Members ({members.length})</div>
                  {isOwner && (
                    <button className="nx-chip" onClick={createInvite} disabled={inviting}>
                      <Link2 size={11} /> Invite
                    </button>
                  )}
                </div>
                <div className="nx-group-members-list">
                  {members.map((m) => {
                    const uid = String(m.userId || m.user_id || "");
                    const mName = cleanDisplayName(m.displayName || m.nickname, uid, "Member");
                    const isMe = Boolean(myUid && uid === myUid);
                    const memberIsOwner = m.role === "owner";
                    return (
                      <div key={uid} className="nx-group-member-row">
                        {m.avatarUrl ? (
                          <img className="nx-gb-avatar-img sm" src={m.avatarUrl} alt={mName} />
                        ) : (
                          <div className="nx-gb-avatar sm" style={{ background: avatarColor(mName) }}>
                            {getInitials(mName)}
                          </div>
                        )}
                        <div className="nx-group-member-info">
                          <div className="nx-group-member-name">
                            <span>{mName}</span>
                            {isMe && <span className="nx-group-you-tag">You</span>}
                          </div>
                          <div className="nx-group-member-sub">
                            {memberIsOwner ? (
                              <span className="nx-group-role-owner"><Crown size={10} /> Owner</span>
                            ) : (
                              <span>{m.role}</span>
                            )}
                            {m.email ? ` · ${m.email}` : ""}
                          </div>
                        </div>
                        {isOwner && !memberIsOwner && (
                          <div className="nx-row-nowrap" style={{ gap: 4 }}>
                            <button
                              className="nx-chip"
                              title="Toggle editor/viewer role"
                              disabled={busyAction === `role_${uid}`}
                              onClick={() => handleToggleRole(m)}
                            >
                              {m.role === "editor" ? "Viewer" : "Editor"}
                            </button>
                            <button
                              className="nx-icon-btn danger"
                              title={`Remove ${mName}`}
                              disabled={busyAction === `rm_${uid}`}
                              onClick={() => handleRemoveMember(m)}
                            >
                              <UserMinus size={13} />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Threads List */}
              <div className="nx-group-card">
                <div className="nx-row-nowrap" style={{ justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                  <div className="nx-group-card-lbl" style={{ marginBottom: 0 }}>Threads ({threads.length})</div>
                  <button className="nx-chip" onClick={createNewThread}>+ New</button>
                </div>
                <div className="nx-group-members-list">
                  {threads.map((t) => (
                    <div key={t.id} className="nx-group-member-row">
                      <button
                        type="button"
                        className={`nx-group-thread-link${t.id === activeThreadId ? " active" : ""}`}
                        onClick={() => { setActiveThreadId(t.id); setActiveThreadTitle(t.title); }}
                      >
                        {t.title}
                      </button>
                      <button
                        className="nx-icon-btn danger"
                        title="Delete thread"
                        disabled={busyAction === `del_thread_${t.id}`}
                        onClick={() => deleteThread(t.id)}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* Danger Zone */}
              <div className="nx-group-card danger">
                <div className="nx-group-card-lbl">Danger zone</div>
                {isOwner ? (
                  <button
                    className="nx-btn nx-btn-danger"
                    style={{ width: "100%", justifyContent: "center" }}
                    disabled={busyAction === "delete_group"}
                    onClick={handleDeleteGroup}
                  >
                    <Trash2 size={14} /> Delete group permanently
                  </button>
                ) : (
                  <button
                    className="nx-btn nx-btn-danger"
                    style={{ width: "100%", justifyContent: "center" }}
                    disabled={busyAction === "leave"}
                    onClick={handleLeaveGroup}
                  >
                    <LogOut size={14} /> Leave group
                  </button>
                )}
              </div>
            </div>
          </aside>
        )}
      </div>

      {/* ── Composer ── */}
      <footer className="nx-group-composer-wrap">
        <div className="nx-group-composer">
          <textarea
            ref={inputRef}
            className="nx-group-textarea"
            rows={1}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
            placeholder={settings.aiAutoReply ? `Message ${activeProjectName}…` : `Message ${activeProjectName} (type @nexus for AI)…`}
          />
          <div className="nx-group-composer-actions">
            {!settings.aiAutoReply && (
              <button
                type="button"
                className="nx-chip"
                disabled={sending || !draft.trim()}
                onClick={() => send(true)}
                title="Send and ask NEXUS AI to reply"
              >
                <Sparkles size={12} /> Ask NEXUS
              </button>
            )}
            <button
              type="button"
              className="nx-group-send-btn"
              disabled={sending || !draft.trim()}
              onClick={() => send()}
              title="Send message"
            >
              <Send size={15} />
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
