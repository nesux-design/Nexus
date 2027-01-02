import { useEffect, useRef, useState } from "react";
import {
  BookOpen, Brain, Check, Copy, Database, FileCode2, FileText, FolderKanban, History, LayoutGrid, LayoutList,
  Link2, MessageSquare, Plus, RefreshCw, Search, Send, Settings, Share2, Shapes, Sparkles,
  Table2, Trash2, Upload, UserMinus, Users, X
} from "lucide-react";
import { api, copyText } from "../lib/api";
import { requestConfirm } from "../lib/confirm";
import type { ArtifactPayload, ToastFn } from "../lib/types";
import { Markdown } from "../components/Markdown";

interface Props {
  onOpenArtifact: (a: ArtifactPayload) => void;
  onUseProject?: (projectId: string, name: string) => void;
  toast: ToastFn;
}

export function LibraryView({ onOpenArtifact, onUseProject, toast }: Props) {
  const [tab, setTab] = useState<"artifacts" | "projects" | "wikis" | "rag" | "apps" | "memory">("artifacts");
  const [artSearch, setArtSearch] = useState("");
  const [artType, setArtType] = useState<"all" | "app" | "wiki" | "doc">("all");
  const [artView, setArtView] = useState<"grid" | "list">("grid");

  // Projects & Group Chats
  const [projects, setProjects] = useState<any[]>([]);
  const [projName, setProjName] = useState("");
  const [projDesc, setProjDesc] = useState("");
  const [inviteCode, setInviteCode] = useState("");

  // Invite URL Modal
  const [inviteProj, setInviteProj] = useState<any | null>(null);
  const [invRole, setInvRole] = useState<"editor" | "viewer">("editor");
  const [invMaxUses, setInvMaxUses] = useState(10);
  const [invTtlHours, setInvTtlHours] = useState(72);
  const [invList, setInvList] = useState<any[]>([]);
  const [invBusy, setInvBusy] = useState(false);
  const [lastInviteUrl, setLastInviteUrl] = useState("");
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);

  // Group Studio Modal (Members / Group Chat / Settings)
  const [groupProj, setGroupProj] = useState<any | null>(null);
  const [groupTab, setGroupTab] = useState<"chat" | "members" | "settings">("chat");
  const [members, setMembers] = useState<any[]>([]);
  const [threads, setThreads] = useState<any[]>([]);
  const [activeThread, setActiveThread] = useState<any | null>(null);
  const [newThreadTitle, setNewThreadTitle] = useState("");
  const [groupMsgs, setGroupMsgs] = useState<any[]>([]);
  const [groupDraft, setGroupDraft] = useState("");
  const [groupBusy, setGroupBusy] = useState(false);
  const [grpSettings, setGrpSettings] = useState<any>({
    name: "", description: "", instructions: "", defaultStyle: "normal",
    aiAutoReply: true, memoryEnabled: true, allowInviteEditors: true, maxMembers: 25
  });
  const [grpRole, setGrpRole] = useState<string>("owner");

  // Wikis
  const [wikis, setWikis] = useState<any[]>([]);
  const [wikiTopic, setWikiTopic] = useState("");
  const [wikiMd, setWikiMd] = useState("");

  // RAG
  const [ragDocs, setRagDocs] = useState<any[]>([]);
  const [ragTitle, setRagTitle] = useState("");
  const [ragContent, setRagContent] = useState("");
  const [ragQ, setRagQ] = useState("");
  const [ragHits, setRagHits] = useState<any[]>([]);
  const [ragTableOut, setRagTableOut] = useState("");
  const ragFileRef = useRef<HTMLInputElement | null>(null);

  // Live Apps & Artifact Studio
  const [apps, setApps] = useState<any[]>([]);
  const [tpl, setTpl] = useState("habit_tracker");
  const [appTitle, setAppTitle] = useState("");
  const [studioTpl, setStudioTpl] = useState("slides");
  const [studioTopic, setStudioTopic] = useState("");

  // Memory & Dreaming
  const [memories, setMemories] = useState<any[]>([]);
  const [memInput, setMemInput] = useState("");
  const [dreamSummary, setDreamSummary] = useState<any>(null);
  const [memExport, setMemExport] = useState("");

  const loadProjects = async () => {
    const [ownRes, sharedRes] = await Promise.all([
      api({ action: "project_list" }),
      api({ action: "project_shared_list" }).catch(() => ({ projects: [] }))
    ]);
    if (ownRes?.success === false) toast(ownRes.error || "Failed to load projects", "err");
    const map = new Map<string, any>();
    for (const p of (ownRes?.projects || ownRes?.items || [])) {
      if (p?.id) map.set(p.id, { ...p, role: p.role || "owner", memberCount: p.memberCount || 1 });
    }
    for (const p of (sharedRes?.projects || [])) {
      if (!p?.id) continue;
      const prev = map.get(p.id) || {};
      map.set(p.id, {
        ...prev,
        ...p,
        memberCount: Number(p.memberCount || prev.memberCount || 1),
        threadCount: Number(p.threadCount || 0)
      });
    }
    setProjects([...map.values()]);
  };

  const openInviteModal = async (p: any) => {
    setInviteProj(p);
    setLastInviteUrl("");
    setInvList([]);
    const d = await api({ action: "project_invite_list", projectId: p.id });
    if (d && d.success !== false) setInvList(Array.isArray(d.invites) ? d.invites : []);
  };

  const createInviteLink = async () => {
    if (!inviteProj || invBusy) return;
    setInvBusy(true);
    const d = await api({
      action: "project_invite_create",
      projectId: inviteProj.id,
      role: invRole,
      maxUses: invMaxUses,
      ttlHours: invTtlHours
    });
    setInvBusy(false);
    if (d && d.success !== false && d.invite?.token) {
      const url = d.invite.inviteUrl || d.invite.url || `${window.location.origin}/app?invite=${encodeURIComponent(d.invite.token)}`;
      setLastInviteUrl(url);
      toast("Invite URL ready — copy & share with friends!", "ok");
      const listRes = await api({ action: "project_invite_list", projectId: inviteProj.id });
      if (listRes && listRes.success !== false) setInvList(Array.isArray(listRes.invites) ? listRes.invites : []);
    } else {
      toast(d?.error || "Could not create invite link", "err");
    }
  };

  const revokeInvite = async (token: string) => {
    if (!inviteProj) return;
    const d = await api({ action: "project_invite_revoke", projectId: inviteProj.id, token });
    if (d && d.success !== false) {
      setInvList((prev) => prev.filter((x) => x.token !== token));
      if (lastInviteUrl.includes(token)) setLastInviteUrl("");
      toast("Invite link revoked", "info");
    } else {
      toast(d?.error || "Revoke failed", "err");
    }
  };

  const copyShareUrl = async (url: string, label = "Invite URL copied") => {
    await copyText(url);
    setCopiedUrl(url);
    toast(label, "ok");
    setTimeout(() => setCopiedUrl(null), 1600);
  };

  const openGroupStudio = async (p: any, initialTab: "chat" | "members" | "settings" = "chat") => {
    setGroupProj(p);
    setGroupTab(initialTab);
    setGroupMsgs([]);
    setActiveThread(null);
    const [setRes, memRes, thrRes] = await Promise.all([
      api({ action: "project_settings_get", projectId: p.id }),
      api({ action: "project_members_list", projectId: p.id }),
      api({ action: "group_thread_list", projectId: p.id })
    ]);
    if (setRes && setRes.success !== false) {
      setGrpRole(setRes.role || p.role || "owner");
      setGrpSettings({
        name: setRes.project?.name || p.name || "",
        description: setRes.project?.description || p.description || "",
        instructions: setRes.project?.instructions || p.instructions || "",
        defaultStyle: setRes.settings?.defaultStyle || setRes.project?.defaultStyle || "normal",
        aiAutoReply: setRes.settings?.aiAutoReply !== false,
        memoryEnabled: setRes.settings?.memoryEnabled !== false,
        allowInviteEditors: setRes.settings?.allowInviteEditors !== false,
        maxMembers: Number(setRes.settings?.maxMembers || 25)
      });
    }
    if (memRes && memRes.success !== false) setMembers(Array.isArray(memRes.members) ? memRes.members : []);
    const tList = Array.isArray(thrRes?.threads) ? thrRes.threads : [];
    setThreads(tList);
    if (tList[0]) {
      setActiveThread(tList[0]);
      const mRes = await api({ action: "group_thread_messages", projectId: p.id, threadId: tList[0].id });
      setGroupMsgs(Array.isArray(mRes?.messages) ? mRes.messages : []);
    }
  };

  const createGroupThread = async () => {
    if (!groupProj || !newThreadTitle.trim()) return;
    const d = await api({ action: "group_thread_create", projectId: groupProj.id, title: newThreadTitle.trim() });
    if (d && d.success !== false && d.thread) {
      setNewThreadTitle("");
      setThreads((prev) => [d.thread, ...prev]);
      setActiveThread(d.thread);
      setGroupMsgs([]);
      toast("Group thread created", "ok");
    } else {
      toast(d?.error || "Could not create thread", "err");
    }
  };

  const selectGroupThread = async (thr: any) => {
    if (!groupProj) return;
    setActiveThread(thr);
    const mRes = await api({ action: "group_thread_messages", projectId: groupProj.id, threadId: thr.id });
    setGroupMsgs(Array.isArray(mRes?.messages) ? mRes.messages : []);
  };

  const sendGroupMsg = async () => {
    if (!groupProj || !activeThread || !groupDraft.trim() || groupBusy) return;
    setGroupBusy(true);
    const text = groupDraft.trim();
    setGroupDraft("");
    const d = await api({ action: "group_thread_send", projectId: groupProj.id, threadId: activeThread.id, message: text });
    setGroupBusy(false);
    if (d && d.success !== false) {
      setGroupMsgs((prev) => [
        ...prev,
        ...(d.userMessage ? [d.userMessage] : []),
        ...(d.assistantMessage ? [d.assistantMessage] : [])
      ]);
    } else {
      setGroupDraft(text);
      toast(d?.error || "Send failed", "err");
    }
  };

  const saveGroupSettings = async () => {
    if (!groupProj) return;
    const d = await api({ action: "project_settings_update", projectId: groupProj.id, ...grpSettings });
    if (d && d.success !== false) {
      toast("Group settings saved", "ok");
      void loadProjects();
    } else {
      toast(d?.error || "Save failed", "err");
    }
  };

  const loadWikis = async () => {
    const d = await api({ action: "wiki_list" });
    if (d?.success === false) toast(d.error || "Failed to load wikis", "err");
    setWikis(d.wikis || []);
  };
  const loadRag = async () => {
    const d = await api({ action: "rag_list" });
    if (d?.success === false) toast(d.error || "Failed to load docs", "err");
    setRagDocs(d.docs || []);
  };
  const loadApps = async () => {
    const d = await api({ action: "artifact_live_list" });
    if (d?.success === false) toast(d.error || "Failed to load live apps", "err");
    setApps(d.artifacts || []);
  };
  const loadMemories = async () => {
    const d = await api({ action: "memory_list" });
    if (d?.success === false) toast(d.error || "Failed to load memories", "err");
    setMemories(d.memories || d.items || []);
  };

  useEffect(() => {
    void loadProjects();
    void loadApps();
    void loadWikis();
    void loadRag();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const unifiedArtifacts = [
    ...apps.map((a: any) => ({
      id: `app:${a.id || a.title}`,
      kind: "app" as const,
      title: a.title || a.name || "Untitled App",
      desc: a.description || "Interactive live web app",
      raw: a
    })),
    ...wikis.map((w: any) => ({
      id: `wiki:${w.id || w.topic}`,
      kind: "wiki" as const,
      title: w.topic || w.title || "Untitled Wiki",
      desc: String(w.content || w.markdown || "Living knowledge wiki").slice(0, 120),
      raw: w
    })),
    ...ragDocs.map((d: any) => ({
      id: `doc:${d.id || d.title}`,
      kind: "doc" as const,
      title: d.title || d.name || "Untitled Document",
      desc: String(d.content || "Indexed RAG document").slice(0, 120),
      raw: d
    }))
  ].filter((item) => {
    if (artType !== "all" && item.kind !== artType) return false;
    const q = artSearch.trim().toLowerCase();
    if (!q) return true;
    return `${item.title} ${item.desc}`.toLowerCase().includes(q);
  });

  return (
    <div className="nx-page">
      <div className="nx-page-inner">
        <div className="nx-page-header">
          <div>
            <h1 className="nx-page-title">Artifacts</h1>
            <p className="nx-page-desc">Files, live apps, wikis, and documents NEXUS creates for you.</p>
          </div>
        </div>

        <div className="nx-subtabs">
          <button className={`nx-subtab${tab === "artifacts" ? " active" : ""}`} onClick={() => setTab("artifacts")}>Artifacts ({unifiedArtifacts.length})</button>
          <button className={`nx-subtab${tab === "projects" ? " active" : ""}`} onClick={() => { setTab("projects"); void loadProjects(); }}>Projects &amp; Groups</button>
          <button className={`nx-subtab${tab === "wikis" ? " active" : ""}`} onClick={() => { setTab("wikis"); void loadWikis(); }}>Living Wikis</button>
          <button className={`nx-subtab${tab === "rag" ? " active" : ""}`} onClick={() => { setTab("rag"); void loadRag(); }}>RAG Docs</button>
          <button className={`nx-subtab${tab === "apps" ? " active" : ""}`} onClick={() => { setTab("apps"); void loadApps(); }}>Live Apps &amp; Studio</button>
          <button className={`nx-subtab${tab === "memory" ? " active" : ""}`} onClick={() => { setTab("memory"); void loadMemories(); }}>Memory &amp; Dreaming</button>
        </div>

        {tab === "artifacts" && (
          <div className="nx-art-page">
            <div className="nx-art-search">
              <Search size={15} />
              <input
                placeholder="Search artifacts"
                value={artSearch}
                onChange={(e) => setArtSearch(e.target.value)}
              />
            </div>
            <div className="nx-art-toolbar">
              <div className="nx-row-nowrap" style={{ gap: 8 }}>
                <select className="nx-art-sel" value={artType} onChange={(e) => setArtType(e.target.value as any)}>
                  <option value="all">All types</option>
                  <option value="app">Apps</option>
                  <option value="wiki">Wikis</option>
                  <option value="doc">Documents</option>
                </select>
              </div>
              <div className="nx-art-view-seg" role="group" aria-label="View layout">
                <button type="button" className={artView === "grid" ? "active" : ""} onClick={() => setArtView("grid")} title="Grid view">
                  <LayoutGrid size={14} />
                </button>
                <button type="button" className={artView === "list" ? "active" : ""} onClick={() => setArtView("list")} title="List view">
                  <LayoutList size={14} />
                </button>
              </div>
            </div>

            {unifiedArtifacts.length === 0 ? (
              <div className="nx-art-empty">
                <Shapes size={28} strokeWidth={1.6} />
                <h3>No artifacts</h3>
                <p>Reports, apps, images, presentations, and other artifacts you create or upload will appear here</p>
                <button type="button" className="nx-btn primary sm" onClick={() => setTab("apps")}>
                  Create an artifact
                </button>
              </div>
            ) : (
              <div className={artView === "grid" ? "nx-art-grid" : "nx-art-list"}>
                {unifiedArtifacts.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="nx-art-card"
                    onClick={() => {
                      if (item.kind === "app") {
                        onOpenArtifact({
                          id: item.id,
                          title: item.title,
                          kind: "html",
                          language: "html",
                          content: String(item.raw.html || item.raw.code || item.raw.content || "")
                        });
                      } else if (item.kind === "wiki") {
                        setTab("wikis");
                      } else {
                        setTab("rag");
                      }
                    }}
                  >
                    <span className="nx-art-card-ico">
                      {item.kind === "app" ? <FileCode2 size={16} /> : item.kind === "wiki" ? <BookOpen size={16} /> : <FileText size={16} />}
                    </span>
                    <div className="nx-art-card-copy">
                      <strong>{item.title}</strong>
                      <small>{item.desc}</small>
                    </div>
                    <span className="nx-art-kind-pill">{item.kind === "app" ? "App" : item.kind === "wiki" ? "Wiki" : "Doc"}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === "projects" && (
          <div className="nx-grid-2">
            <div className="nx-panel">
              <h3><FolderKanban size={15} color="var(--accent)" /> Create Project / Group Chat</h3>
              <input className="nx-input" placeholder="Group or project name" value={projName} onChange={(e) => setProjName(e.target.value)} />
              <textarea className="nx-textarea" placeholder="Shared AI instructions / goals" value={projDesc} onChange={(e) => setProjDesc(e.target.value)} />
              <button className="nx-btn primary" onClick={async () => {
                if (!projName.trim()) return toast("Name required", "err");
                const d = await api({ action: "project_create", name: projName.trim(), instructions: projDesc.trim() });
                if (d.success !== false) { setProjName(""); setProjDesc(""); toast("Group workspace created", "ok"); void loadProjects(); }
                else toast(d.error || "Failed", "err");
              }}><Plus size={14} /> Create</button>
              <div className="nx-row" style={{ marginTop: 8, gap: 8 }}>
                <input
                  className="nx-input"
                  style={{ flex: 1 }}
                  placeholder="Paste invite URL or code…"
                  value={inviteCode}
                  onChange={(e) => setInviteCode(e.target.value)}
                />
                <button className="nx-btn sm" onClick={async () => {
                  const raw = inviteCode.trim();
                  const tokenMatch = raw.match(/[?&]invite=([^&#]+)/);
                  const token = tokenMatch ? decodeURIComponent(tokenMatch[1]) : raw;
                  const d = await api({ action: "project_invite_join", token, code: token });
                  if (d.success !== false) {
                    setInviteCode("");
                    toast(`Joined ${d.projectName || "group chat"}!`, "ok");
                    void loadProjects();
                  } else {
                    toast(d.error || "Join failed", "err");
                  }
                }}>Join</button>
              </div>
            </div>
            <div className="nx-panel">
              <div className="nx-row" style={{ justifyContent: "space-between" }}>
                <h3>Your Groups &amp; Projects ({projects.length})</h3>
                <button className="nx-btn sm" onClick={() => void loadProjects()}><RefreshCw size={13} /> Refresh</button>
              </div>
              {projects.map((p) => (
                <div className="nx-item-card nx-grp-card" key={p.id}>
                  <div className="nx-row" style={{ justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div className="nx-row" style={{ gap: 6, flexWrap: "wrap" }}>
                        <strong>{p.name}</strong>
                        <span className="nx-badge ok"><Users size={10.5} /> {p.memberCount || 1}{p.settings?.maxMembers ? `/${p.settings.maxMembers}` : ""}</span>
                        {p.role && <span className="nx-badge">{p.role}</span>}
                      </div>
                      <div className="nx-muted" style={{ fontSize: 12, marginTop: 3 }}>
                        {p.instructions || p.description || "Shared memory & multi-user group chat"}
                      </div>
                    </div>
                  </div>
                  <div className="nx-row" style={{ gap: 6, flexWrap: "wrap", marginTop: 8 }}>
                    <button className="nx-btn sm primary" onClick={() => void openGroupStudio(p, "chat")}>
                      <MessageSquare size={12} /> Group Chat
                    </button>
                    <button className="nx-btn sm" onClick={() => void openInviteModal(p)}>
                      <Link2 size={12} /> Invite Link
                    </button>
                    <button className="nx-btn sm" onClick={() => void openGroupStudio(p, "members")}>
                      <Users size={12} /> Members
                    </button>
                    <button className="nx-btn sm" onClick={() => void openGroupStudio(p, "settings")}>
                      <Settings size={12} /> Settings
                    </button>
                    {onUseProject && (
                      <button className="nx-chip" onClick={() => onUseProject(p.id, p.name)}>Use in Chat</button>
                    )}
                    {p.role === "owner" && (
                      <button className="nx-icon-btn" title="Delete" onClick={() => requestConfirm({
                        title: "Delete project / group?",
                        description: `Permanently delete "${p.name || "this group"}" and its invite links?`,
                        confirmLabel: "Delete",
                        onConfirm: async () => {
                          await api({ action: "project_delete", projectId: p.id });
                          toast("Deleted", "info");
                          void loadProjects();
                        }
                      })}><Trash2 size={14} /></button>
                    )}
                  </div>
                </div>
              ))}
              {!projects.length && <div className="nx-empty">Create your first shared group workspace to invite friends via link with shared AI memory.</div>}
            </div>
          </div>
        )}

        {/* Invite Link Modal */}
        {inviteProj && (
          <div className="nx-modal-bg" onClick={() => setInviteProj(null)}>
            <div className="nx-modal nx-grp-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Invite friends">
              <div className="nx-tg-modal-head">
                <div className="nx-row-nowrap" style={{ gap: 10 }}>
                  <div className="nx-tg-logo-ring sm"><Link2 size={17} color="var(--accent)" /></div>
                  <div>
                    <strong style={{ fontSize: 15 }}>Invite Friends — {inviteProj.name}</strong>
                    <div className="nx-muted" style={{ fontSize: 12 }}>Generate a shareable group chat link</div>
                  </div>
                </div>
                <button className="nx-icon-btn" onClick={() => setInviteProj(null)}><X size={16} /></button>
              </div>
              <div className="nx-tg-modal-body">
                <div className="nx-grp-inv-controls">
                  <label className="nx-col" style={{ gap: 4, flex: 1 }}>
                    <span className="nx-muted" style={{ fontSize: 11.5 }}>Role</span>
                    <select className="nx-select" value={invRole} onChange={(e) => setInvRole(e.target.value as "editor" | "viewer")}>
                      <option value="editor">Editor (can chat)</option>
                      <option value="viewer">Viewer (read-only)</option>
                    </select>
                  </label>
                  <label className="nx-col" style={{ gap: 4, flex: 1 }}>
                    <span className="nx-muted" style={{ fontSize: 11.5 }}>Max uses</span>
                    <select className="nx-select" value={invMaxUses} onChange={(e) => setInvMaxUses(Number(e.target.value))}>
                      {[1, 5, 10, 25, 100].map((n) => <option key={n} value={n}>{n} {n === 1 ? "friend" : "friends"}</option>)}
                    </select>
                  </label>
                  <label className="nx-col" style={{ gap: 4, flex: 1 }}>
                    <span className="nx-muted" style={{ fontSize: 11.5 }}>Expires in</span>
                    <select className="nx-select" value={invTtlHours} onChange={(e) => setInvTtlHours(Number(e.target.value))}>
                      <option value={24}>24 hours</option>
                      <option value={72}>3 days</option>
                      <option value={168}>7 days</option>
                      <option value={720}>30 days</option>
                    </select>
                  </label>
                </div>

                <button className="nx-btn primary" disabled={invBusy} onClick={() => void createInviteLink()}>
                  <Plus size={14} /> {invBusy ? "Generating…" : "Generate Invite URL"}
                </button>

                {lastInviteUrl && (
                  <div className="nx-grp-url-box">
                    <div className="nx-grp-url-text">{lastInviteUrl}</div>
                    <div className="nx-row" style={{ gap: 6, flexWrap: "wrap" }}>
                      <button className="nx-btn sm primary" onClick={() => void copyShareUrl(lastInviteUrl)}>
                        {copiedUrl === lastInviteUrl ? <><Check size={12} /> Copied</> : <><Copy size={12} /> Copy URL</>}
                      </button>
                      {typeof navigator !== "undefined" && "share" in navigator && (
                        <button
                          className="nx-btn sm"
                          onClick={() => void navigator.share({ title: `Join ${inviteProj.name} on NEXUS`, text: `Join my NEXUS group chat "${inviteProj.name}"`, url: lastInviteUrl }).catch(() => {})}
                        >
                          <Share2 size={12} /> Share
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {invList.length > 0 && (
                  <div className="nx-col" style={{ gap: 7 }}>
                    <div className="nx-tg-section-label">Active Invite Links ({invList.filter((x) => !x.expired).length})</div>
                    <div className="nx-col" style={{ gap: 6, maxHeight: 190, overflowY: "auto" }}>
                      {invList.map((inv) => (
                        <div key={inv.token} className={`nx-grp-inv-row${inv.expired ? " expired" : ""}`}>
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div className="nx-row" style={{ gap: 6 }}>
                              <code style={{ fontSize: 11.2 }}>{inv.token.slice(0, 14)}…</code>
                              <span className="nx-badge">{inv.role}</span>
                              <span className={`nx-badge${inv.expired ? " err" : " ok"}`}>{inv.uses}/{inv.maxUses} used</span>
                            </div>
                            <div className="nx-muted" style={{ fontSize: 11 }}>
                              {inv.expired ? "Expired / full" : `Expires ${new Date(inv.expiresAt).toLocaleDateString()}`}
                            </div>
                          </div>
                          <div className="nx-row-nowrap" style={{ gap: 4 }}>
                            {!inv.expired && (
                              <button className="nx-icon-btn" title="Copy URL" onClick={() => void copyShareUrl(inv.inviteUrl)}>
                                <Copy size={13} />
                              </button>
                            )}
                            <button className="nx-icon-btn" title="Revoke" onClick={() => void revokeInvite(inv.token)}>
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Group Chat Studio Modal (Chat / Members / Settings) */}
        {groupProj && (
          <div className="nx-modal-bg" onClick={() => setGroupProj(null)}>
            <div className="nx-modal nx-grp-studio" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={groupProj.name}>
              <div className="nx-tg-modal-head">
                <div className="nx-row-nowrap" style={{ gap: 10 }}>
                  <div className="nx-tg-logo-ring sm"><Users size={17} color="var(--accent)" /></div>
                  <div>
                    <div className="nx-row" style={{ gap: 7 }}>
                      <strong style={{ fontSize: 15 }}>{grpSettings.name || groupProj.name}</strong>
                      <span className="nx-badge ok">{members.length || 1}/{grpSettings.maxMembers || 25} users</span>
                    </div>
                    <div className="nx-muted" style={{ fontSize: 11.8 }}>
                      {grpSettings.aiAutoReply ? "AI auto-replies to every turn" : "AI replies when @nexus is mentioned"}
                    </div>
                  </div>
                </div>
                <div className="nx-row-nowrap" style={{ gap: 6 }}>
                  <button className="nx-btn sm" onClick={() => void openInviteModal(groupProj)}><Link2 size={12} /> Invite</button>
                  <button className="nx-icon-btn" onClick={() => setGroupProj(null)}><X size={16} /></button>
                </div>
              </div>

              <div className="nx-subtabs" style={{ padding: "0 16px" }}>
                <button className={`nx-subtab${groupTab === "chat" ? " active" : ""}`} onClick={() => setGroupTab("chat")}>Group Chat ({threads.length})</button>
                <button className={`nx-subtab${groupTab === "members" ? " active" : ""}`} onClick={() => setGroupTab("members")}>Members ({members.length || 1})</button>
                <button className={`nx-subtab${groupTab === "settings" ? " active" : ""}`} onClick={() => setGroupTab("settings")}>Settings</button>
              </div>

              <div className="nx-grp-studio-body">
                {groupTab === "chat" && (
                  <div className="nx-col" style={{ gap: 10, height: "100%" }}>
                    <div className="nx-row" style={{ gap: 6, flexWrap: "wrap" }}>
                      {threads.map((t) => (
                        <button key={t.id} className={`nx-chip${activeThread?.id === t.id ? " active" : ""}`} onClick={() => void selectGroupThread(t)}>
                          {t.title}
                        </button>
                      ))}
                      <input
                        className="nx-input"
                        style={{ maxWidth: 170, height: 32, fontSize: 12 }}
                        placeholder="New thread title…"
                        value={newThreadTitle}
                        onChange={(e) => setNewThreadTitle(e.target.value)}
                        onKeyDown={(e) => { if (e.key === "Enter") void createGroupThread(); }}
                      />
                      <button className="nx-btn sm" onClick={() => void createGroupThread()}><Plus size={12} /> Thread</button>
                    </div>

                    {activeThread ? (
                      <>
                        <div className="nx-grp-msgs">
                          {groupMsgs.length === 0 && <div className="nx-muted" style={{ fontSize: 12.5, padding: 12 }}>Start chatting with your friends and NEXUS inside “{activeThread.title}”.</div>}
                          {groupMsgs.map((m: any) => {
                            const isAi = m.role === "assistant";
                            return (
                              <div key={m.id} className={`nx-grp-msg${isAi ? " ai" : ""}`}>
                                <div className="nx-grp-msg-head">
                                  <strong>{isAi ? "NEXUS" : (m.sender_name || m.senderName || m.user_id || "Member")}</strong>
                                  <span>{m.created_at || m.createdAt ? new Date(m.created_at || m.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : ""}</span>
                                </div>
                                <div className="nx-grp-msg-body">
                                  {isAi ? <Markdown text={m.content} toast={toast} /> : m.content}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                        <div className="nx-row-nowrap" style={{ gap: 8 }}>
                          <button type="button" className="nx-chip" onClick={() => setGroupDraft((d) => `${d ? d + " " : ""}@nexus `)}>@nexus</button>
                          <input
                            className="nx-input"
                            style={{ flex: 1, height: 38 }}
                            placeholder={grpSettings.aiAutoReply ? "Message group & NEXUS…" : "Message group (mention @nexus for AI)…"}
                            value={groupDraft}
                            onChange={(e) => setGroupDraft(e.target.value)}
                            onKeyDown={(e) => { if (e.key === "Enter") void sendGroupMsg(); }}
                          />
                          <button className="nx-btn sm primary" disabled={groupBusy || !groupDraft.trim()} onClick={() => void sendGroupMsg()}>
                            <Send size={13} /> {groupBusy ? "…" : "Send"}
                          </button>
                        </div>
                      </>
                    ) : (
                      <div className="nx-empty">Create your first group thread above to start chatting together!</div>
                    )}
                  </div>
                )}

                {groupTab === "members" && (
                  <div className="nx-col" style={{ gap: 9 }}>
                    {members.map((mem: any) => {
                      const mid = mem.user_id || mem.userId;
                      const mRole = mem.role || "editor";
                      return (
                        <div key={mid} className="nx-grp-mem-row">
                          <div className="nx-tg-avatar sm">{String(mid || "U").slice(0, 1).toUpperCase()}</div>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontWeight: 600, fontSize: 13, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{mid}</div>
                            <div className="nx-muted" style={{ fontSize: 11.2 }}>
                              {mem.joined_at || mem.joinedAt ? `Joined ${new Date(mem.joined_at || mem.joinedAt).toLocaleDateString()}` : "Active member"}
                            </div>
                          </div>
                          {grpRole === "owner" && mRole !== "owner" ? (
                            <div className="nx-row-nowrap" style={{ gap: 6 }}>
                              <select
                                className="nx-select"
                                style={{ height: 30, fontSize: 11.5 }}
                                value={mRole}
                                onChange={async (e) => {
                                  const nextRole = e.target.value;
                                  const d = await api({ action: "project_member_role", projectId: groupProj.id, memberUserId: mid, role: nextRole });
                                  if (d?.success !== false) {
                                    setMembers((prev) => prev.map((x) => ((x.user_id || x.userId) === mid ? { ...x, role: nextRole } : x)));
                                    toast(`Updated role to ${nextRole}`, "ok");
                                  }
                                }}
                              >
                                <option value="editor">editor</option>
                                <option value="viewer">viewer</option>
                              </select>
                              <button
                                className="nx-icon-btn"
                                title="Remove member"
                                onClick={async () => {
                                  const d = await api({ action: "project_member_remove", projectId: groupProj.id, memberUserId: mid });
                                  if (d?.success !== false) {
                                    setMembers((prev) => prev.filter((x) => (x.user_id || x.userId) !== mid));
                                    toast("Member removed", "info");
                                    void loadProjects();
                                  }
                                }}
                              >
                                <UserMinus size={14} />
                              </button>
                            </div>
                          ) : (
                            <span className={`nx-badge${mRole === "owner" ? " accent" : ""}`}>{mRole}</span>
                          )}
                        </div>
                      );
                    })}
                    {!members.length && <div className="nx-empty">Only you are in this group so far — click <strong>Invite</strong> to share a link!</div>}
                  </div>
                )}

                {groupTab === "settings" && (
                  <div className="nx-col" style={{ gap: 11 }}>
                    <label className="nx-col" style={{ gap: 4 }}>
                      <span className="nx-muted" style={{ fontSize: 12 }}>Group Name</span>
                      <input className="nx-input" value={grpSettings.name} onChange={(e) => setGrpSettings((s: any) => ({ ...s, name: e.target.value }))} />
                    </label>
                    <label className="nx-col" style={{ gap: 4 }}>
                      <span className="nx-muted" style={{ fontSize: 12 }}>Description</span>
                      <input className="nx-input" value={grpSettings.description} onChange={(e) => setGrpSettings((s: any) => ({ ...s, description: e.target.value }))} />
                    </label>
                    <label className="nx-col" style={{ gap: 4 }}>
                      <span className="nx-muted" style={{ fontSize: 12 }}>Shared AI Instructions</span>
                      <textarea className="nx-textarea" rows={3} value={grpSettings.instructions} onChange={(e) => setGrpSettings((s: any) => ({ ...s, instructions: e.target.value }))} />
                    </label>
                    <div className="nx-grp-inv-controls">
                      <label className="nx-col" style={{ gap: 4, flex: 1 }}>
                        <span className="nx-muted" style={{ fontSize: 12 }}>Default AI Style</span>
                        <select className="nx-select" value={grpSettings.defaultStyle} onChange={(e) => setGrpSettings((s: any) => ({ ...s, defaultStyle: e.target.value }))}>
                          <option value="normal">Normal</option>
                          <option value="concise">Concise</option>
                          <option value="developer">Developer</option>
                          <option value="study">Study</option>
                          <option value="formal">Formal</option>
                        </select>
                      </label>
                      <label className="nx-col" style={{ gap: 4, flex: 1 }}>
                        <span className="nx-muted" style={{ fontSize: 12 }}>Max Members ({grpSettings.maxMembers})</span>
                        <input
                          type="number"
                          className="nx-input"
                          min={2}
                          max={100}
                          disabled={grpRole !== "owner"}
                          value={grpSettings.maxMembers}
                          onChange={(e) => setGrpSettings((s: any) => ({ ...s, maxMembers: Number(e.target.value) || 25 }))}
                        />
                      </label>
                    </div>
                    <div className="nx-tg-toggles">
                      <button type="button" className="nx-tg-toggle-row" onClick={() => setGrpSettings((s: any) => ({ ...s, aiAutoReply: !s.aiAutoReply }))}>
                        <div>
                          <div className="nx-tg-toggle-title">AI Auto-Reply</div>
                          <div className="nx-tg-toggle-desc">When off, NEXUS only replies when someone writes @nexus.</div>
                        </div>
                        <span className={`nx-tg-switch${grpSettings.aiAutoReply ? " on" : ""}`}><span /></span>
                      </button>
                      <button type="button" className="nx-tg-toggle-row" onClick={() => setGrpSettings((s: any) => ({ ...s, memoryEnabled: !s.memoryEnabled }))}>
                        <div>
                          <div className="nx-tg-toggle-title">Shared Group Memory</div>
                          <div className="nx-tg-toggle-desc">Remember the multi-user conversation context across turns.</div>
                        </div>
                        <span className={`nx-tg-switch${grpSettings.memoryEnabled ? " on" : ""}`}><span /></span>
                      </button>
                      <button
                        type="button"
                        className="nx-tg-toggle-row"
                        disabled={grpRole !== "owner"}
                        onClick={() => setGrpSettings((s: any) => ({ ...s, allowInviteEditors: !s.allowInviteEditors }))}
                      >
                        <div>
                          <div className="nx-tg-toggle-title">Allow Editors to Invite</div>
                          <div className="nx-tg-toggle-desc">When off, only the group owner can create invite URLs.</div>
                        </div>
                        <span className={`nx-tg-switch${grpSettings.allowInviteEditors ? " on" : ""}`}><span /></span>
                      </button>
                    </div>
                    <div className="nx-row" style={{ justifyContent: "flex-end" }}>
                      <button className="nx-btn primary" onClick={() => void saveGroupSettings()}>Save Group Settings</button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {tab === "wikis" && (
          <div className="nx-col" style={{ gap: 14 }}>
            <div className="nx-panel">
              <h3><BookOpen size={15} color="var(--accent)" /> Build Living Wiki</h3>
              <div className="nx-row">
                <input className="nx-input" style={{ flex: 1 }} placeholder="Topic (e.g. HTTP/3 & QUIC architecture)" value={wikiTopic} onChange={(e) => setWikiTopic(e.target.value)} />
                <button className="nx-btn primary" onClick={async () => {
                  if (!wikiTopic.trim()) return toast("Topic required", "err");
                  toast("Researching & building wiki…");
                  const d = await api({ action: "wiki_create", topic: wikiTopic.trim() });
                  if (d.wiki || d.response) { setWikiMd(d.response || d.wiki?.content || ""); toast("Wiki created", "ok"); void loadWikis(); }
                  else toast(d.error || "Failed", "err");
                }}>Build Wiki</button>
                <button className="nx-btn" onClick={() => void loadWikis()}>List</button>
              </div>
              {wikis.length > 0 && (
                <div className="nx-grid-2">
                  {wikis.map((w) => (
                    <div className="nx-item-card" key={w.id}>
                      <strong>{w.title || w.topic}</strong>
                      <div className="nx-row" style={{ gap: 6 }}>
                        <button className="nx-chip" onClick={() => api({ action: "wiki_get", wikiId: w.id, id: w.id }).then((d) => setWikiMd(d.wiki?.content || d.response || ""))}>Open</button>
                        <button className="nx-chip" onClick={() => api({ action: "wiki_refresh", wikiId: w.id, id: w.id }).then((d) => { if (d?.success !== false) { setWikiMd(d.wiki?.content || d.response || ""); toast("Wiki refreshed", "ok"); } else toast(d.error || "Refresh failed", "err"); })}><RefreshCw size={11} /> Refresh</button>
                        <button className="nx-chip" onClick={() => api({ action: "wiki_rollback", wikiId: w.id, id: w.id }).then((d) => toast(d?.success !== false ? "Rolled back" : d?.error || "Rollback failed", d?.success !== false ? "ok" : "err"))}><History size={11} /> Rollback</button>
                        <button className="nx-chip" onClick={() => api({ action: "wiki_share", wikiId: w.id, id: w.id }).then((d) => toast(d.shareUrl ? `Public: ${d.shareUrl}` : d.error || "Shared", d.success !== false ? "ok" : "err"))}>Share</button>
                        <button className="nx-chip" onClick={() => requestConfirm({
                          title: "Delete wiki?",
                          description: `Permanently delete "${w.topic || w.title || "this wiki"}"?`,
                          confirmLabel: "Delete",
                          onConfirm: async () => {
                            await api({ action: "wiki_delete", wikiId: w.id, id: w.id });
                            toast("Wiki deleted", "info");
                            void loadWikis();
                          }
                        })}>Delete</button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {wikiMd && <Markdown text={wikiMd} toast={toast} />}
            </div>
          </div>
        )}

        {tab === "rag" && (
          <div className="nx-grid-2">
            <div className="nx-panel">
              <div className="nx-row" style={{ justifyContent: "space-between" }}>
                <h3><Database size={15} color="var(--accent)" /> Index Document / CSV Table</h3>
                <input ref={ragFileRef} type="file" hidden accept=".txt,.md,.csv,.json,.js,.ts,.py,.sql,.html" onChange={async (e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (!f) return;
                  setRagTitle(f.name);
                  setRagContent((await f.text()).slice(0, 100000));
                  toast(`Loaded ${f.name}`, "ok");
                }} />
                <button className="nx-btn sm" onClick={() => ragFileRef.current?.click()}><Upload size={13} /> Pick File</button>
              </div>
              <input className="nx-input" placeholder="Title (e.g. Q4 Expenses)" value={ragTitle} onChange={(e) => setRagTitle(e.target.value)} />
              <textarea className="nx-textarea" rows={5} placeholder="Paste prose, Markdown table, or CSV rows…" value={ragContent} onChange={(e) => setRagContent(e.target.value)} />
              <button className="nx-btn primary" onClick={async () => {
                if (!ragContent.trim()) return toast("Content required", "err");
                const d = await api({ action: "rag_index", title: ragTitle || "Untitled", filename: `${(ragTitle || "doc").toLowerCase().replace(/\s+/g, "-")}.txt`, content: ragContent });
                toast(d.success !== false ? "Indexed into Vector + KV RAG" : d.error || "Failed", d.success !== false ? "ok" : "err");
                if (d.success !== false) { setRagContent(""); void loadRag(); }
              }}>Index Doc</button>
            </div>
            <div className="nx-panel">
              <h3>Search &amp; Table Query ({ragDocs.length})</h3>
              <div className="nx-row">
                <input className="nx-input" style={{ flex: 1 }} placeholder="Semantic search or table question…" value={ragQ} onChange={(e) => setRagQ(e.target.value)} />
                <button className="nx-btn sm primary" onClick={async () => {
                  const d = await api({ action: "rag_search", query: ragQ });
                  if (d?.success === false) return toast(d.error || "Search failed", "err");
                  setRagHits(d.matches || d.results || []);
                  setRagTableOut("");
                }}>Search</button>
                <button className="nx-btn sm" onClick={async () => {
                  const d = await api({ action: "rag_query_table", query: ragQ, docId: ragDocs[0]?.id });
                  if (d?.success === false) return toast(d.error || "Table query failed", "err");
                  setRagHits([]);
                  setRagTableOut(d.response || JSON.stringify(d.rows || d, null, 2));
                }}><Table2 size={13} /> Table</button>
                <button className="nx-btn sm" onClick={() => void loadRag()}>List</button>
              </div>
              {ragDocs.map((d) => (
                <div className="nx-item-card" key={d.id}>
                  <div className="nx-row" style={{ justifyContent: "space-between" }}>
                    <strong>{d.title || d.filename}</strong>
                    <button className="nx-icon-btn" title="Delete document" onClick={() => requestConfirm({
                      title: "Delete indexed document?",
                      description: `Remove "${d.title || d.name || d.id}" from your RAG knowledge base?`,
                      confirmLabel: "Delete",
                      onConfirm: async () => {
                        await api({ action: "rag_delete", docId: d.id, id: d.id });
                        toast("Document removed", "info");
                        void loadRag();
                      }
                    })}><Trash2 size={14} /></button>
                  </div>
                  <div className="nx-muted">{d.chunks ?? 1} chunks</div>
                </div>
              ))}
              {ragHits.map((h, i) => (
                <div className="nx-item-card" key={i}>
                  <div className="nx-row" style={{ justifyContent: "space-between" }}>
                    <strong>{h.citation || h.title || `Match ${i + 1}`}</strong>
                    {typeof h.score === "number" && <span className="nx-badge ok">{(h.score * 100).toFixed(0)}%</span>}
                  </div>
                  <div className="nx-muted" style={{ fontSize: 12 }}>{String(h.text || h.snippet || "").slice(0, 260)}</div>
                </div>
              ))}
              {ragTableOut && <Markdown text={ragTableOut} toast={toast} />}
            </div>
          </div>
        )}

        {tab === "apps" && (
          <div className="nx-grid-2">
            <div className="nx-panel">
              <h3><LayoutGrid size={15} color="var(--accent)" /> Live Stateful Apps</h3>
              <div className="nx-row">
                {(["habit_tracker", "budget_sheet", "kanban", "scoreboard", "checklist"] as const).map((t) => (
                  <button key={t} className={`nx-chip${tpl === t ? " active" : ""}`} onClick={() => setTpl(t)}>{t.replace(/_/g, " ")}</button>
                ))}
              </div>
              <div className="nx-row">
                <input className="nx-input" style={{ flex: 1 }} placeholder="App title" value={appTitle} onChange={(e) => setAppTitle(e.target.value)} />
                <button className="nx-btn primary" onClick={async () => {
                  const d = await api({ action: "artifact_live_create", template: tpl, title: appTitle || `My ${tpl.replace(/_/g, " ")}` });
                  if (d.artifact?.url) {
                    onOpenArtifact({ title: d.artifact.title || tpl, kind: "html", content: "", url: d.artifact.url });
                    toast("Live App launched!", "ok");
                    void loadApps();
                  } else toast(d.error || "Failed", "err");
                }}>Launch</button>
              </div>
              {apps.map((a) => (
                <div className="nx-item-card" key={a.id}>
                  <div className="nx-row" style={{ justifyContent: "space-between" }}>
                    <strong>{a.title}</strong>
                    <div className="nx-row" style={{ gap: 4 }}>
                      {a.url && <button className="nx-chip" onClick={() => onOpenArtifact({ title: a.title, kind: "html", content: "", url: a.url })}>Open</button>}
                      <button className="nx-icon-btn" title="Delete live app" onClick={() => requestConfirm({
                        title: "Delete live app?",
                        description: `Delete "${a.title || a.id}" permanently?`,
                        confirmLabel: "Delete",
                        onConfirm: async () => {
                          await api({ action: "artifact_live_delete", id: a.id });
                          toast("App deleted", "info");
                          void loadApps();
                        }
                      })}><Trash2 size={14} /></button>
                    </div>
                  </div>
                  <div className="nx-muted">{a.template}</div>
                </div>
              ))}
            </div>

            <div className="nx-panel">
              <h3><Sparkles size={15} color="var(--accent)" /> Interactive Artifact Studio</h3>
              <div className="nx-row">
                {(["slides", "dashboard", "sheet", "three3d"] as const).map((t) => (
                  <button key={t} className={`nx-chip${studioTpl === t ? " active" : ""}`} onClick={() => setStudioTpl(t)}>{t}</button>
                ))}
              </div>
              <input className="nx-input" placeholder="Topic (e.g. AI Startup Pitch Deck)" value={studioTopic} onChange={(e) => setStudioTopic(e.target.value)} />
              <button className="nx-btn primary" onClick={async () => {
                if (!studioTopic.trim()) return toast("Topic required", "err");
                toast("Generating zero-CDN interactive artifact…");
                const d = await api({ action: "artifact_studio", template: studioTpl, topic: studioTopic.trim() });
                const html = d.html || d.artifact?.html || d.artifact?.content || d.content || "";
                if (html) onOpenArtifact({ title: d.title || studioTopic, kind: "html", content: html, url: d.url });
                else toast(d.error || "Artifact failed", "err");
              }}>Generate &amp; Preview</button>
            </div>
          </div>
        )}

        {tab === "memory" && (
          <div className="nx-panel">
            <div className="nx-row" style={{ justifyContent: "space-between" }}>
              <h3><Brain size={15} color="var(--accent)" /> Memory Control &amp; Dreaming</h3>
              <div className="nx-row">
                <button className="nx-btn sm" onClick={() => void loadMemories()}>Refresh</button>
                <button className="nx-btn sm accent" onClick={async () => {
                  toast("Running Dreaming synthesis…");
                  const d = await api({ action: "dream_run", mode: "review" });
                  if (d?.success === false) return toast(d.error || "Dreaming failed", "err");
                  setDreamSummary(d);
                  toast("Dreaming complete", "ok");
                }}>Run Dreaming</button>
                <button className="nx-btn sm" onClick={() => api({ action: "memory_export" }).then((d) => setMemExport(JSON.stringify(d, null, 2)))}>Export</button>
              </div>
            </div>
            <div className="nx-row">
              <input className="nx-input" style={{ flex: 1 }} placeholder="Save a persistent memory (e.g. Prefer Hinglish concise replies)" value={memInput} onChange={(e) => setMemInput(e.target.value)} />
              <button className="nx-btn primary" onClick={async () => {
                if (!memInput.trim()) return;
                const d = await api({ action: "memory_save", fact: memInput.trim() });
                if (d?.success !== false) { setMemInput(""); toast("Memory saved", "ok"); void loadMemories(); }
                else toast(d?.error || "Failed to save memory", "err");
              }}>Save</button>
            </div>
            {dreamSummary && (
              <div className="nx-item-card">
                <strong>Dreaming Summary</strong>
                <div className="nx-muted">
                  Learned: <strong>{dreamSummary.added?.length ?? dreamSummary.learnedCount ?? 0}</strong> · Pending review: <strong>{dreamSummary.pending?.length ?? 0}</strong> · Merged: <strong>{dreamSummary.mergedCount ?? 0}</strong>
                </div>
              </div>
            )}
            <div className="nx-grid-2">
              {memories.map((m, i) => (
                <div className="nx-item-card" key={m.id || i}>
                  <div>{m.content || m.fact || m.value || m.key}</div>
                  {m.id && (
                    <div className="nx-row" style={{ gap: 6 }}>
                      <button className="nx-chip" onClick={() => api({ action: "memory_pin", memoryId: m.id, id: m.id, pinned: !m.pinned }).then(() => { toast(m.pinned ? "Unpinned" : "Pinned", "ok"); void loadMemories(); })}>{m.pinned ? "Unpin" : "Pin"}</button>
                      <button className="nx-chip" onClick={() => api({ action: "memory_forget", memoryId: m.id, id: m.id }).then((d) => { toast(d?.success !== false ? "Memory forgotten" : d?.error || "Failed", d?.success !== false ? "ok" : "err"); void loadMemories(); })}>Forget</button>
                    </div>
                  )}
                </div>
              ))}
            </div>
            {memExport && <pre className="nx-pre">{memExport}</pre>}
          </div>
        )}
      </div>
    </div>
  );
}
