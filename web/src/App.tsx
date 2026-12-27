import { useCallback, useEffect, useRef, useState } from "react";
import {
  Bot, Compass, Download, EyeOff, FolderOpen, Headphones, LogIn, LogOut, MessageSquare,
  Moon, PanelLeft, Plug, Plus, RefreshCw, Search, Settings, ShieldCheck, Sun, TerminalSquare, Trash2, UserCheck, Wrench
} from "lucide-react";
import { api, downloadTextFile, loadCredentials, loadLocalChats, saveLocalChats, uid } from "./lib/api";
import {
  type NexusPrefs, applyPrefsToDom, buildChatsMarkdown, loadPrefs,
  resolveEffectiveTheme, savePrefs
} from "./lib/prefs";
import type {
  ArtifactPayload, AuthConfig, AuthUser, ChatMessage, NavSection, QuotaSummary, ToastFn
} from "./lib/types";
import { deleteServerChat, mergeChatLists, pullServerChats, pushServerChat } from "./lib/sync";
import { NexusMark } from "./components/Icons";
import { AuthScreen } from "./components/AuthScreen";
import { ArtifactPane } from "./components/ArtifactPane";
import { CommandPalette } from "./components/CommandPalette";
import { ChatView } from "./views/ChatView";
import { DiscoverView } from "./views/DiscoverView";
import { LibraryView } from "./views/LibraryView";
import { AutomateView } from "./views/AutomateView";
import { StudioView } from "./views/StudioView";
import { ApexLabView } from "./views/ApexLabView";
import { TerminalView } from "./views/TerminalView";
import { ConnectView } from "./views/ConnectView";
import { SettingsView } from "./views/SettingsView";
import { attachIframeRuntimeBridge } from "./lib/terminalBridge";

const LS_GUEST = "nx_guest_mode";

interface LocalChatRecord {
  id: string;
  convId: string | null;
  title: string;
  updatedAt: string;
  messages: ChatMessage[];
}

const NAV_ITEMS: Array<{ id: NavSection; label: string; icon: any }> = [
  { id: "chat", label: "Chat", icon: MessageSquare },
  { id: "discover", label: "Discover", icon: Compass },
  { id: "library", label: "Library", icon: FolderOpen },
  { id: "automate", label: "Automate", icon: Bot },
  { id: "studio", label: "Voice & Studio", icon: Headphones },
  { id: "terminal", label: "Terminal", icon: TerminalSquare },
  { id: "lab", label: "Apex Lab", icon: Wrench },
  { id: "connect", label: "Connect", icon: Plug }
];

const TITLES: Record<NavSection, string> = {
  chat: "NEXUS",
  discover: "Discover",
  library: "Library",
  automate: "Automate",
  studio: "Voice & Studio",
  terminal: "Terminal",
  lab: "Apex Lab",
  connect: "Connect",
  settings: "Settings"
};

export function App() {
  const [prefs, setPrefs] = useState<NexusPrefs>(() => {
    const p = loadPrefs();
    applyPrefsToDom(p);
    return p;
  });
  const [section, setSection] = useState<NavSection>("chat");
  const [settingsInitTab, setSettingsInitTab] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(() => window.innerWidth > 900);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [chatSearch, setChatSearch] = useState("");

  // Auth & MCP OAuth return state
  const urlInit = (() => {
    try {
      const sp = new URLSearchParams(window.location.search);
      return {
        authStatus: sp.get("auth"),
        provider: sp.get("provider"),
        reason: sp.get("reason"),
        resetToken: sp.get("reset"),
        verifyToken: sp.get("verify"),
        mcpConnected: sp.get("mcp_connected"),
        mcpError: sp.get("mcp_error"),
        mcpName: sp.get("name"),
        mcpStatus: sp.get("status")
      };
    } catch {
      return { authStatus: null, provider: null, reason: null, resetToken: null, verifyToken: null, mcpConnected: null, mcpError: null, mcpName: null, mcpStatus: null };
    }
  })();

  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [authConfig, setAuthConfig] = useState<AuthConfig | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [guestMode, setGuestMode] = useState<boolean>(() => {
    try { return localStorage.getItem(LS_GUEST) === "1"; } catch { return false; }
  });
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [resetToken] = useState<string | null>(urlInit.resetToken);
  const [verifyToken, setVerifyToken] = useState<string | null>(urlInit.verifyToken);
  const [oauthError, setOauthError] = useState<string | null>(urlInit.authStatus === "error" ? (urlInit.reason || "oauth_error") : null);
  const [acctMenuOpen, setAcctMenuOpen] = useState(false);
  const [mcpRefresh, setMcpRefresh] = useState(0);
  const profileWrapRef = useRef<HTMLDivElement | null>(null);
  const authUserRef = useRef<AuthUser | null>(null);
  authUserRef.current = authUser;
  const termIframeRef = useRef<HTMLIFrameElement | null>(null);
  const prefsSyncTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [syncingChats, setSyncingChats] = useState(false);

  useEffect(() => {
    return attachIframeRuntimeBridge(termIframeRef, undefined, prefs.terminalTimeoutSec || 60);
  }, [prefs.terminalTimeoutSec]);

  const chatScope = authUser?.id || "guest";
  const [chats, setChats] = useState<LocalChatRecord[]>(() => loadLocalChats<LocalChatRecord>("guest"));
  const [activeLocalId, setActiveLocalId] = useState<string>(() => uid("c"));
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [temporary, setTemporary] = useState<boolean>(() => loadPrefs().defaultTempChat);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [studioEditImage, setStudioEditImage] = useState<string | null>(null);
  const [pendingPrompt, setPendingPrompt] = useState<string | null>(null);
  const [artifact, setArtifact] = useState<ArtifactPayload | null>(null);
  const [quota, setQuota] = useState<QuotaSummary | null>(null);
  const [toasts, setToasts] = useState<Array<{ id: string; msg: string; kind: "info" | "ok" | "err" }>>([]);

  const updatePrefs = useCallback((patch: Partial<NexusPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      savePrefs(next);
      if (authUserRef.current) {
        if (prefsSyncTimer.current) clearTimeout(prefsSyncTimer.current);
        prefsSyncTimer.current = setTimeout(() => {
          void api({ action: "auth_prefs_save", prefs: next });
        }, 700);
      }
      return next;
    });
  }, []);

  const syncServerChats = useCallback(async (userId: string, localSeed?: LocalChatRecord[], migrateGuest = false) => {
    setSyncingChats(true);
    try {
      const localBase = localSeed ?? loadLocalChats<LocalChatRecord>(userId);
      const { ok, chats: serverChats } = await pullServerChats();
      if (ok) {
        const merged = mergeChatLists(localBase, serverChats);
        saveLocalChats(merged, userId);
        if (authUserRef.current?.id === userId) {
          setChats(merged);
        }
        // One-time upload of guest chats when newly signed-in account has no cloud chats yet
        if (migrateGuest && serverChats.length === 0 && localBase.length > 0) {
          for (const gChat of localBase.slice(0, 10)) {
            if (gChat.messages?.length) {
              const cid = gChat.convId || gChat.id;
              void pushServerChat(cid, gChat.title, gChat.messages);
            }
          }
        }
      }
    } catch {}
    setSyncingChats(false);
  }, []);

  const syncServerPrefs = useCallback(async () => {
    try {
      const d = await api({ action: "auth_prefs_get" });
      if (d?.success && d.prefs && typeof d.prefs === "object" && Object.keys(d.prefs).length > 0) {
        setPrefs((prev) => {
          const next = { ...prev, ...d.prefs };
          savePrefs(next);
          applyPrefsToDom(next);
          return next;
        });
      }
    } catch {}
  }, []);

  const toast: ToastFn = useCallback((msg, kind = "info") => {
    const id = uid("t");
    setToasts((prev) => [...prev.slice(-3), { id, msg, kind }]);
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 3000);
  }, []);

  const refreshQuota = useCallback(async () => {
    try {
      const d = await api({ action: "credits_balance" });
      if (d && (d.credits || d.rolling5h || d.plans)) setQuota(d);
    } catch {}
  }, []);

  // Check session + handle OAuth/reset/verify URL params on boot
  useEffect(() => {
    let active = true;
    api({ action: "auth_me" })
      .then((d) => {
        if (!active) return;
        if (d?.config) setAuthConfig(d.config);
        if (d?.authenticated && d.user) {
          setAuthUser(d.user);
          setGuestMode(false);
          try { localStorage.removeItem(LS_GUEST); } catch {}
          const cachedUserChats = loadLocalChats<LocalChatRecord>(d.user.id);
          setChats(cachedUserChats);
          void syncServerChats(d.user.id, cachedUserChats, urlInit.authStatus === "success");
          void syncServerPrefs();
          if (urlInit.authStatus === "success") {
            const prov = urlInit.provider ? urlInit.provider[0].toUpperCase() + urlInit.provider.slice(1) : "account";
            toast(`Signed in with ${prov}`, "ok");
          }
          void refreshQuota();
        }
        setAuthChecked(true);
        if (urlInit.mcpConnected) {
          const appName = urlInit.mcpName || urlInit.mcpConnected.replace(/^custom:/, "").replace(/([a-z])([A-Z])/g, "$1 $2");
          toast(`${appName} connected! Ready to use in chat.`, "ok");
          setMcpRefresh((n) => n + 1);
          setSection("connect");
        } else if (urlInit.mcpError) {
          const appName = urlInit.mcpError.replace(/^custom:/, "").replace(/([a-z])([A-Z])/g, "$1 $2");
          toast(`${appName} connection failed: ${urlInit.reason || "Try again"}`, "err");
          setMcpRefresh((n) => n + 1);
          setSection("connect");
        }
        if (urlInit.authStatus || urlInit.resetToken || urlInit.verifyToken || urlInit.mcpConnected || urlInit.mcpError) {
          try {
            const cleanUrl = window.location.pathname;
            window.history.replaceState({}, "", cleanUrl);
          } catch {}
        }
      })
      .catch(() => {
        if (active) setAuthChecked(true);
      });
    return () => { active = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!acctMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (profileWrapRef.current && !profileWrapRef.current.contains(e.target as Node)) {
        setAcctMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [acctMenuOpen]);

  useEffect(() => {
    applyPrefsToDom(prefs);
  }, [prefs]);

  useEffect(() => {
    if (prefs.theme !== "system") return;
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (!mq) return;
    const onSys = () => applyPrefsToDom(prefs);
    mq.addEventListener("change", onSys);
    return () => mq.removeEventListener("change", onSys);
  }, [prefs]);

  useEffect(() => {
    void refreshQuota();
  }, [refreshQuota]);

  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === "visible" && authUserRef.current) {
        void syncServerChats(authUserRef.current.id);
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [syncServerChats]);

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 900px)");
    const onResize = (e: MediaQueryListEvent) => setSidebarOpen(!e.matches);
    mq.addEventListener("change", onResize);
    return () => mq.removeEventListener("change", onResize);
  }, []);

  const startNewChat = useCallback(() => {
    setActiveLocalId(uid("c"));
    setMessages([]);
    setConversationId(null);
    setTemporary(prefs.defaultTempChat);
    setArtifact(null);
    setSection("chat");
    if (window.innerWidth <= 900) setSidebarOpen(false);
  }, [prefs.defaultTempChat]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      } else if (mod && e.key === ",") {
        e.preventDefault();
        setSection("settings");
      } else if (mod && e.key.toLowerCase() === "b") {
        e.preventDefault();
        setSidebarOpen((o) => !o);
      } else if (mod && e.key === "/") {
        e.preventDefault();
        const ta = document.querySelector<HTMLTextAreaElement>(".nx-composer textarea");
        ta?.focus();
      } else if (e.altKey && e.key.toLowerCase() === "n") {
        e.preventDefault();
        startNewChat();
      } else if (e.key === "Escape") {
        setPaletteOpen(false);
        setArtifact(null);
        setAcctMenuOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [startNewChat]);

  const handleAuthSuccess = (user: AuthUser, provider: string) => {
    const guestChats = !authUser ? loadLocalChats<LocalChatRecord>("guest") : [];
    const userChats = loadLocalChats<LocalChatRecord>(user.id);
    // Merge guest local chats once if user account has no local chats yet
    const merged = userChats.length ? userChats : guestChats;
    if (!userChats.length && guestChats.length) saveLocalChats(merged, user.id);
    authUserRef.current = user;
    setAuthUser(user);
    setChats(merged);
    setGuestMode(false);
    setShowAuthModal(false);
    setOauthError(null);
    setVerifyToken(null);
    try { localStorage.removeItem(LS_GUEST); } catch {}
    toast(provider === "email" ? `Welcome, ${user.displayName}` : `Signed in with ${provider}`, "ok");
    void syncServerChats(user.id, merged, !userChats.length && guestChats.length > 0);
    void syncServerPrefs();
    void refreshQuota();
  };

  const handleContinueGuest = () => {
    setGuestMode(true);
    setShowAuthModal(false);
    setOauthError(null);
    try { localStorage.setItem(LS_GUEST, "1"); } catch {}
  };

  const handleSignOut = async () => {
    setAcctMenuOpen(false);
    if (prefsSyncTimer.current) {
      clearTimeout(prefsSyncTimer.current);
      prefsSyncTimer.current = null;
    }
    authUserRef.current = null;
    await api({ action: "auth_logout" }).catch(() => {});
    setAuthUser(null);
    setGuestMode(false);
    try { localStorage.removeItem(LS_GUEST); } catch {}
    setChats(loadLocalChats<LocalChatRecord>("guest"));
    startNewChat();
    toast("Signed out", "ok");
    void refreshQuota();
  };

  const effTheme = resolveEffectiveTheme(prefs.theme);
  const isLight = effTheme === "parchment" || effTheme === "paper";
  const toggleTheme = () => {
    updatePrefs({ theme: isLight ? "obsidian" : "parchment" });
  };

  const handleChatSaved = useCallback((title: string, convId: string | null, msgs: ChatMessage[]) => {
    const finalConvId = convId || activeLocalId;
    if (!convId) setConversationId(finalConvId);
    const updatedAt = new Date().toISOString();
    const safeTitle = title || "New chat";
    setChats((prev) => {
      const clean = prev.filter((c) => c.id !== activeLocalId && c.convId !== finalConvId);
      const next: LocalChatRecord[] = [
        { id: activeLocalId, convId: finalConvId, title: safeTitle, updatedAt, messages: msgs.slice(-60) },
        ...clean
      ].slice(0, 60);
      saveLocalChats(next, chatScope);
      return next;
    });
    if (authUserRef.current && msgs.length && !msgs.some((m) => m.streaming)) {
      void pushServerChat(finalConvId, safeTitle, msgs);
    }
  }, [activeLocalId, chatScope]);

  const openChat = (c: LocalChatRecord) => {
    setActiveLocalId(c.id);
    setConversationId(c.convId);
    setMessages(c.messages || []);
    setTemporary(false);
    setSection("chat");
    if (window.innerWidth <= 900) setSidebarOpen(false);
  };

  const deleteChat = (id: string) => {
    const target = chats.find((c) => c.id === id);
    setChats((prev) => {
      const next = prev.filter((c) => c.id !== id);
      saveLocalChats(next, chatScope);
      return next;
    });
    if (authUserRef.current && target) {
      void deleteServerChat(target.convId || target.id);
    }
    if (activeLocalId === id) startNewChat();
  };

  const clearLocalChats = () => {
    setChats([]);
    saveLocalChats([], chatScope);
    startNewChat();
  };

  const navigate = (sec: NavSection) => {
    setSection(sec);
    if (window.innerWidth <= 900) setSidebarOpen(false);
  };

  const openAccountSettings = () => {
    setAcctMenuOpen(false);
    setSettingsInitTab("account");
    navigate("settings");
  };

  const runInChat = (prompt: string) => {
    setSection("chat");
    setPendingPrompt(prompt);
    if (window.innerWidth <= 900) setSidebarOpen(false);
  };

  const exportCurrentChat = () => {
    if (!messages.length) return;
    const title = chats.find((c) => c.id === activeLocalId)?.title || messages[0]?.content.slice(0, 40) || "NEXUS Chat";
    downloadTextFile(`${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 32) || "chat"}.md`, buildChatsMarkdown([{ title, updatedAt: new Date().toISOString(), messages }]), "text/markdown");
    toast("Exported chat as Markdown", "ok");
  };

  const filteredChats = chatSearch.trim()
    ? chats.filter((c) => c.title.toLowerCase().includes(chatSearch.trim().toLowerCase()))
    : chats;

  const creds = loadCredentials();
  const displayName = authUser?.displayName || prefs.displayName.trim() || (guestMode ? "Guest" : creds.userId);
  const subLabel = authUser
    ? (authUser.email || `${authUser.plan || quota?.plan || "free"} plan`)
    : (guestMode ? "Sign in to sync" : (prefs.userRole || `${quota?.plan || "free"} plan`));
  const crUsed = quota?.credits?.used ?? 0;
  const crTotal = quota?.credits?.totalAvailable || quota?.credits?.monthlyAllowance || 60;
  const crPct = crTotal > 0 ? Math.min(100, Math.round((crUsed / crTotal) * 100)) : 0;

  const showGate = !authUser && (!!resetToken || !!verifyToken || !!oauthError || (authChecked && !guestMode));

  return (
    <div className="nx-shell">
      <div className={`nx-mobile-backdrop${sidebarOpen ? " open" : ""}`} onClick={() => setSidebarOpen(false)} />

      <aside className={`nx-sidebar${sidebarOpen ? "" : " collapsed"}`}>
        <div className="nx-sidebar-head">
          <button className="nx-brand" onClick={startNewChat}>
            <NexusMark size={20} />
            <span>NEXUS</span>
            <span className="nx-brand-dot">Apex</span>
          </button>
          <button className="nx-icon-btn" title="Collapse sidebar" onClick={() => setSidebarOpen(false)}>
            <PanelLeft size={16} />
          </button>
        </div>

        <div className="nx-sidebar-actions">
          <button className="nx-new-btn" onClick={startNewChat}>
            <Plus size={15} />
            <span>New chat</span>
          </button>
          <button className="nx-kbd-btn" onClick={() => setPaletteOpen(true)}>
            <span className="nx-row-nowrap" style={{ gap: 8 }}>
              <Search size={14} /> Search &amp; Tools
            </span>
            <span className="nx-kbd">Ctrl K</span>
          </button>
        </div>

        <div className="nx-sidebar-scroll">
          <div className="nx-nav-group">
            <div className="nx-nav-label">Workspace</div>
            {NAV_ITEMS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                className={`nx-nav-item${section === id ? " active" : ""}`}
                onClick={() => navigate(id)}
              >
                <Icon size={16} strokeWidth={1.7} />
                <span>{label}</span>
              </button>
            ))}
          </div>

          {(chats.length > 0 || authUser) && (
            <div className="nx-nav-group">
              <div className="nx-nav-label" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span>Recent ({filteredChats.length})</span>
                {authUser && (
                  <button
                    className="nx-icon-btn"
                    style={{ width: 22, height: 22, padding: 0 }}
                    title="Sync chats across devices"
                    onClick={() => void syncServerChats(authUser.id)}
                  >
                    <RefreshCw size={12} className={syncingChats ? "nx-spin" : ""} />
                  </button>
                )}
              </div>
              {chats.length === 0 && authUser && (
                <div className="nx-muted" style={{ padding: "4px 8px", fontSize: 11.8 }}>
                  {syncingChats ? "Syncing cloud chats…" : "No synced chats yet"}
                </div>
              )}
              {chats.length >= 4 && (
                <div style={{ padding: "0 4px 6px" }}>
                  <input
                    className="nx-input"
                    style={{ padding: "5px 9px", fontSize: 12, borderRadius: 8 }}
                    placeholder="Filter chats…"
                    value={chatSearch}
                    onChange={(e) => setChatSearch(e.target.value)}
                  />
                </div>
              )}
              {filteredChats.slice(0, 18).map((c) => (
                <div className={`nx-chat-row${section === "chat" && activeLocalId === c.id ? " active" : ""}`} key={c.id}>
                  <button className="nx-chat-row-btn" onClick={() => openChat(c)}>
                    {c.title}
                  </button>
                  <button className="nx-chat-del" title="Delete chat" onClick={() => deleteChat(c.id)}>
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="nx-sidebar-foot">
          <div className="nx-quota-mini" onClick={() => navigate("settings")} title="View usage & settings (⌘,)">
            <div className="nx-quota-mini-top">
              <span>{quota?.credits?.remaining ?? crTotal} credits left</span>
              <span>{quota?.rolling5h ? `${quota.rolling5h.remaining} / 5h` : "20 / 5h"}</span>
            </div>
            <div className={`nx-progress${crPct > 80 ? " warn" : ""}`}>
              <i style={{ width: `${crPct}%` }} />
            </div>
          </div>

          <div className="nx-profile-wrap" ref={profileWrapRef}>
            {acctMenuOpen && (
              <div className="nx-acct-menu" role="menu">
                <div className="nx-acct-menu-head">
                  <div className="nx-acct-menu-name">{displayName}</div>
                  <div className="nx-acct-menu-email">{authUser ? (authUser.email || authUser.id) : "Guest mode · Local only"}</div>
                </div>
                {authUser ? (
                  <>
                    <button className="nx-acct-menu-item" role="menuitem" onClick={openAccountSettings}>
                      <UserCheck size={14} /> Account &amp; Security
                    </button>
                    <button className="nx-acct-menu-item" role="menuitem" onClick={() => { setAcctMenuOpen(false); navigate("settings"); }}>
                      <Settings size={14} /> Settings
                    </button>
                    <button className="nx-acct-menu-item danger" role="menuitem" onClick={() => void handleSignOut()}>
                      <LogOut size={14} /> Sign out
                    </button>
                  </>
                ) : (
                  <>
                    <button className="nx-acct-menu-item" role="menuitem" onClick={() => { setAcctMenuOpen(false); setShowAuthModal(true); }}>
                      <LogIn size={14} /> Sign in / Create account
                    </button>
                    <button className="nx-acct-menu-item" role="menuitem" onClick={() => { setAcctMenuOpen(false); navigate("settings"); }}>
                      <Settings size={14} /> Settings
                    </button>
                  </>
                )}
              </div>
            )}
            <div className="nx-profile-row">
              <button className="nx-user-btn" onClick={() => setAcctMenuOpen((v) => !v)} aria-expanded={acctMenuOpen}>
                <div className="nx-avatar">
                  {authUser?.avatarUrl ? (
                    <img className="nx-avatar-img" src={authUser.avatarUrl} alt={displayName} />
                  ) : (
                    (displayName || "U").slice(0, 1).toUpperCase()
                  )}
                </div>
                <div className="nx-user-meta">
                  <div className="nx-user-name">{displayName}</div>
                  <div className="nx-user-plan">{subLabel}</div>
                </div>
              </button>
              <button className="nx-icon-btn" title="Quick toggle Dark / Light theme" onClick={toggleTheme}>
                {isLight ? <Moon size={15} /> : <Sun size={15} />}
              </button>
              <button className={`nx-icon-btn${section === "settings" ? " active" : ""}`} title="Settings" onClick={() => navigate("settings")}>
                <Settings size={15} />
              </button>
            </div>
          </div>
        </div>
      </aside>

      <div className="nx-main-wrap">
        <header className="nx-topbar">
          <div className="nx-topbar-left">
            {!sidebarOpen && (
              <button className="nx-icon-btn" title="Open sidebar" onClick={() => setSidebarOpen(true)}>
                <PanelLeft size={17} />
              </button>
            )}
            <span className="nx-view-title">{TITLES[section]}</span>
            {section === "chat" && temporary && (
              <span className="nx-badge warn">Incognito</span>
            )}
          </div>
          <div className="nx-topbar-right">
            {!authUser && authChecked && (
              <button className="nx-chip" onClick={() => setShowAuthModal(true)} title="Sign in to sync your workspace">
                <ShieldCheck size={12} /> Sign in
              </button>
            )}
            {section === "chat" && messages.length > 0 && (
              <button className="nx-icon-btn" title="Export chat as Markdown" onClick={exportCurrentChat}>
                <Download size={15} />
              </button>
            )}
            {section === "chat" && (
              <button
                className={`nx-chip${temporary ? " warn" : ""}`}
                onClick={() => setTemporary((t) => !t)}
                title="Temporary chat (skips history & memory)"
              >
                <EyeOff size={12} /> {temporary ? "Temp ON" : "Temp"}
              </button>
            )}
            <button className="nx-icon-btn" title="Search & Tools" onClick={() => setPaletteOpen(true)}>
              <Search size={15} />
            </button>
            {!sidebarOpen && (
              <button className="nx-icon-btn" title="Settings" onClick={() => navigate("settings")}>
                <Settings size={15} />
              </button>
            )}
          </div>
        </header>

        <div className="nx-workspace">
          <main className="nx-stage">
            <div key={section} className="nx-view-enter">
              {section === "chat" && (
                <ChatView
                  messages={messages}
                  setMessages={setMessages}
                  sessionId={activeLocalId}
                  conversationId={conversationId}
                  setConversationId={setConversationId}
                  temporary={temporary}
                  setTemporary={setTemporary}
                  projectId={projectId}
                  onClearProject={() => setProjectId(null)}
                  onSendToStudio={(imgUrl) => { setStudioEditImage(imgUrl); navigate("studio"); }}
                  prefs={prefs}
                  onOpenArtifact={setArtifact}
                  onChatSaved={handleChatSaved}
                  onRefreshQuota={refreshQuota}
                  pendingPrompt={pendingPrompt}
                  clearPendingPrompt={() => setPendingPrompt(null)}
                  onOpenConnect={() => navigate("connect")}
                  onOpenPlans={() => { setSettingsInitTab("plans"); navigate("settings"); }}
                  mcpRefresh={mcpRefresh}
                  toast={toast}
                />
              )}
              {section === "discover" && <DiscoverView toast={toast} />}
              {section === "library" && <LibraryView onOpenArtifact={setArtifact} onUseProject={(id, name) => { setProjectId(id); toast(`Active project: ${name}`, "ok"); navigate("chat"); }} toast={toast} />}
              {section === "automate" && <AutomateView toast={toast} />}
              {section === "studio" && <StudioView initialEditImage={studioEditImage} clearInitialEditImage={() => setStudioEditImage(null)} toast={toast} />}
              {section === "terminal" && <TerminalView sessionId={activeLocalId} toast={toast} />}
              {section === "lab" && <ApexLabView onRunInChat={runInChat} toast={toast} />}
              {section === "connect" && <ConnectView onRunInChat={runInChat} refreshSignal={mcpRefresh} toast={toast} />}
              {section === "settings" && (
                <SettingsView
                  prefs={prefs}
                  updatePrefs={updatePrefs}
                  quota={quota}
                  onRefreshQuota={refreshQuota}
                  chats={chats}
                  onClearLocalChats={clearLocalChats}
                  sessionId={activeLocalId}
                  toast={toast}
                  authUser={authUser}
                  authConfig={authConfig}
                  initialTab={settingsInitTab}
                  clearInitialTab={() => setSettingsInitTab(null)}
                  onOpenAuth={() => setShowAuthModal(true)}
                  onAuthUserUpdated={(u) => setAuthUser(u)}
                  onSignOut={() => void handleSignOut()}
                />
              )}
            </div>
          </main>

          {artifact && <ArtifactPane artifact={artifact} onClose={() => setArtifact(null)} toast={toast} />}
        </div>
      </div>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onNavigate={navigate}
        onPrompt={runInChat}
      />

      {(showGate || showAuthModal) && (
        <AuthScreen
          mode={showAuthModal ? "modal" : "gate"}
          resetToken={resetToken}
          verifyToken={verifyToken}
          oauthError={oauthError}
          config={authConfig}
          onSuccess={handleAuthSuccess}
          onContinueGuest={handleContinueGuest}
          onClose={() => { setShowAuthModal(false); setOauthError(null); }}
        />
      )}

      <iframe
        ref={termIframeRef}
        src="/terminal-runtime"
        sandbox="allow-scripts"
        title="NEXUS isolated terminal runtime"
        style={{ display: "none" }}
      />

      <div className="nx-toast-stack" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`nx-toast${t.kind === "err" ? " err" : t.kind === "ok" ? " ok" : ""}`}>
            {t.msg}
          </div>
        ))}
      </div>
    </div>
  );
}
