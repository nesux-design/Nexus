import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowUpRight, Bell, Bot, Check, CheckSquare, ChevronDown, ChevronRight, Code2, Compass, Download,
  FolderOpen, GraduationCap, Headphones, HelpCircle, LogIn, LogOut, MessageSquare,
  Moon, MoreHorizontal, PanelLeft, Pencil, Pin, Plug, Plus, RefreshCw, Scale, Search, Settings,
  Shield, ShieldCheck, Sun, TerminalSquare, Trash2, TrendingUp, UserCheck, Users, Wrench, X, Zap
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
import { AgentComputerIcon, NexusMark, TempChatIcon } from "./components/Icons";
import { AuthScreen } from "./components/AuthScreen";
import { ArtifactPane } from "./components/ArtifactPane";
import { WorkspaceDrawer } from "./components/WorkspaceDrawer";
import { CommandPalette } from "./components/CommandPalette";
import { ConfirmDialog, type ConfirmState } from "./components/ConfirmDialog";
import { GroupChatView, type GroupChatRecord } from "./components/GroupChatView";
import { TeammateUpgradeModal } from "./components/UpgradeModals";
import { ChatView } from "./views/ChatView";
import { NexusAgentView } from "./views/NexusAgentView";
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
  pinned?: boolean;
}

const NAV_ITEMS: Array<{ id: NavSection; label: string; icon: any }> = [
  { id: "chat", label: "Chat", icon: MessageSquare },
  { id: "agent", label: "NEXUS Agent", icon: AgentComputerIcon },
  { id: "discover", label: "Discover", icon: Compass },
  { id: "library", label: "Artifacts", icon: FolderOpen },
  { id: "automate", label: "Automations", icon: Bot },
  { id: "studio", label: "Voice & Studio", icon: Headphones },
  { id: "terminal", label: "Terminal", icon: TerminalSquare },
  { id: "lab", label: "Apex Lab", icon: Wrench },
  { id: "connect", label: "Plugins", icon: Plug }
];

const PRIMARY_NAV: Array<{ id: NavSection; label: string; icon: any }> = [
  { id: "automate", label: "Automations", icon: Zap },
  { id: "library", label: "Artifacts", icon: FolderOpen },
  { id: "connect", label: "Plugins", icon: Plug }
];

const MORE_DOMAIN_ITEMS: Array<{ label: string; icon: any; prompt?: string; nav?: NavSection }> = [
  { label: "Discover", icon: Compass, nav: "discover" },
  { label: "Finance", icon: TrendingUp, prompt: "Give me today's key stock market, Nifty 50, and global finance briefing with verified sources." },
  { label: "Academic", icon: GraduationCap, prompt: "Search recent peer-reviewed research papers and summarize key findings on: " },
  { label: "Patents", icon: Scale, prompt: "Help me research patents and prior art for: " },
  { label: "Engineering", icon: Code2, prompt: "Help me architect and review production code for: " },
  { label: "Security", icon: Shield, prompt: "Audit security risks, OWASP concerns, and mitigations for: " }
];

const MORE_NAV: Array<{ id: NavSection; label: string; icon: any }> = [
  { id: "agent", label: "NEXUS Computer", icon: AgentComputerIcon },
  { id: "studio", label: "Voice & Studio", icon: Headphones },
  { id: "terminal", label: "Terminal", icon: TerminalSquare },
  { id: "lab", label: "Apex Lab", icon: Wrench }
];

const TITLES: Record<NavSection, string> = {
  chat: "NEXUS",
  agent: "NEXUS Computer",
  discover: "Discover",
  library: "Artifacts",
  automate: "Automations",
  studio: "Voice & Studio",
  terminal: "Terminal",
  lab: "Apex Lab",
  connect: "Plugins",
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
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [plansModalOpen, setPlansModalOpen] = useState(false);
  const [teammateModalOpen, setTeammateModalOpen] = useState(false);
  const [planAudience, setPlanAudience] = useState<"personal" | "education" | "business">("personal");
  const [moreNavOpen, setMoreNavOpen] = useState(false);
  const moreAnchorRef = useRef<HTMLDivElement | null>(null);
  const [teammatesOpen, setTeammatesOpen] = useState(true);
  const [projectsOpen, setProjectsOpen] = useState(true);
  const [sessionsOpen, setSessionsOpen] = useState(true);
  const [sidebarOpen, setSidebarOpen] = useState(() => window.innerWidth > 900);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [chatSearch, setChatSearch] = useState("");

  useEffect(() => {
    if (!moreNavOpen) return;
    const onOutside = (e: MouseEvent | TouchEvent) => {
      if (moreAnchorRef.current && !moreAnchorRef.current.contains(e.target as Node)) {
        setMoreNavOpen(false);
      }
    };
    document.addEventListener("mousedown", onOutside);
    document.addEventListener("touchstart", onOutside);
    return () => {
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("touchstart", onOutside);
    };
  }, [moreNavOpen]);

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
  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const [wsRefresh, setWsRefresh] = useState(0);
  const [telemetry, setTelemetry] = useState({ agentMode: "ask", tokens: 0, turns: 0 });
  const [quota, setQuota] = useState<QuotaSummary | null>(null);
  const [chatMenuId, setChatMenuId] = useState<string | null>(null);
  const [renameTarget, setRenameTarget] = useState<LocalChatRecord | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<LocalChatRecord | null>(null);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedChatIds, setSelectedChatIds] = useState<string[]>([]);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [pendingInvite, setPendingInvite] = useState<any | null>(null);
  const [joiningInvite, setJoiningInvite] = useState(false);
  const [groupChats, setGroupChats] = useState<GroupChatRecord[]>([]);
  const [activeGroupChat, setActiveGroupChat] = useState<GroupChatRecord | null>(null);
  const [newGroupOpen, setNewGroupOpen] = useState(false);
  const [newGroupName, setNewGroupName] = useState("");
  const [newGroupInstructions, setNewGroupInstructions] = useState("");
  const [creatingGroup, setCreatingGroup] = useState(false);

  useEffect(() => {
    try {
      const qs = new URLSearchParams(window.location.search);
      const token = (qs.get("invite") || "").trim();
      if (!token) return;
      void api({ action: "project_invite_preview", token }).then((d) => {
        if (d) setPendingInvite({ ...d, token });
        try {
          qs.delete("invite");
          const next = window.location.pathname + (qs.toString() ? `?${qs.toString()}` : "");
          window.history.replaceState({}, "", next);
        } catch {}
      });
    } catch {}
  }, []);
  const [showAllChats, setShowAllChats] = useState(false);
  const chatHoldTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [toasts, setToasts] = useState<Array<{ id: string; msg: string; kind: "info" | "ok" | "err" }>>([]);
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);
  useEffect(() => {
    const onConfirm = (e: Event) => {
      const detail = (e as CustomEvent<ConfirmState>).detail;
      if (detail && typeof detail.onConfirm === "function") setConfirmState(detail);
    };
    window.addEventListener("nx-confirm", onConfirm);
    return () => window.removeEventListener("nx-confirm", onConfirm);
  }, []);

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
        let tombstones: string[] = [];
        try {
          const rawT = localStorage.getItem(`nx_del_chats:${userId}`);
          tombstones = rawT ? JSON.parse(rawT) : [];
        } catch {}
        const deadSet = new Set(Array.isArray(tombstones) ? tombstones : []);
        const filteredServer = serverChats.filter((c) => !deadSet.has(c.id) && !(c.convId && deadSet.has(c.convId)));
        const merged = mergeChatLists(localBase, filteredServer);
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

  const refreshGroupChats = useCallback(async () => {
    const userId = authUserRef.current?.id;
    if (!userId) {
      setGroupChats([]);
      return [];
    }
    const shared = await api({ action: "project_shared_list" });
    if (shared?.success === false || !Array.isArray(shared?.projects)) {
      console.error("Could not load group chats", shared?.error || "invalid group list response");
      return [];
    }
    const records = await Promise.all(shared.projects.map(async (project: any) => {
      const result = await api({ action: "group_thread_list", projectId: project.id });
      if (result?.success === false || !Array.isArray(result?.threads)) {
        console.error("Could not load group threads", project.id, result?.error || "invalid thread list response");
        return [];
      }
      const threads = result.threads;
      if (!threads.length) {
        return [{
          projectId: project.id,
          projectName: project.name || "Group chat",
          role: project.role || "viewer",
          memberCount: Number(project.memberCount || 1),
          threadId: null,
          threadTitle: "Start a conversation"
        } satisfies GroupChatRecord];
      }
      return threads.map((thread: any) => ({
        projectId: project.id,
        projectName: project.name || "Group chat",
        role: project.role || "viewer",
        memberCount: Number(project.memberCount || 1),
        threadId: thread.id,
        threadTitle: thread.title || "Group chat"
      } satisfies GroupChatRecord));
    }));
    const groups = records.flat();
    setGroupChats(groups);
    return groups;
  }, []);

  useEffect(() => {
    if (authUser?.id) void refreshGroupChats();
    else {
      setGroupChats([]);
      setActiveGroupChat(null);
    }
  }, [authUser?.id, refreshGroupChats]);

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
    if (!acctMenuOpen && !chatMenuId && !selectMode && !bulkDeleteOpen) return;
    const onDocClick = (e: MouseEvent) => {
      const el = e.target as HTMLElement | null;
      if (profileWrapRef.current && !profileWrapRef.current.contains(e.target as Node)) {
        setAcctMenuOpen(false);
      }
      if (chatMenuId && !el?.closest?.(".nx-chat-menu-pop, .nx-chat-row-more")) {
        setChatMenuId(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (chatMenuId) setChatMenuId(null);
      else if (acctMenuOpen) setAcctMenuOpen(false);
      else if (bulkDeleteOpen) setBulkDeleteOpen(false);
      else if (selectMode) exitSelectMode();
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [acctMenuOpen, chatMenuId, selectMode, bulkDeleteOpen]);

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
    setActiveGroupChat(null);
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
        setSettingsInitTab("preferences");
        setSettingsModalOpen(true);
      } else if (mod && e.altKey && e.key.toLowerCase() === "i") {
        e.preventDefault();
        setTemporary((t) => !t);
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
        setMoreNavOpen(false);
        setSettingsModalOpen(false);
        setPlansModalOpen(false);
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
      const existing = prev.find((c) => c.id === activeLocalId || c.convId === finalConvId);
      const clean = prev.filter((c) => c.id !== activeLocalId && c.convId !== finalConvId);
      const next: LocalChatRecord[] = [
        { id: activeLocalId, convId: finalConvId, title: safeTitle, updatedAt, messages: msgs.slice(-60), pinned: existing?.pinned },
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
    setActiveGroupChat(null);
    setActiveLocalId(c.id);
    setConversationId(c.convId);
    setMessages(c.messages || []);
    setTemporary(false);
    setSection("chat");
    if (window.innerWidth <= 900) setSidebarOpen(false);
  };

  const openGroupChat = (group: GroupChatRecord) => {
    setActiveGroupChat(group);
    setTemporary(false);
    setSection("chat");
    if (window.innerWidth <= 900) setSidebarOpen(false);
  };

  const createGroupChat = async () => {
    const name = newGroupName.trim();
    if (!name || creatingGroup) return;
    if (!authUser) {
      setNewGroupOpen(false);
      setShowAuthModal(true);
      return;
    }
    setCreatingGroup(true);
    const projectResult = await api({
      action: "project_create",
      name,
      description: "Shared group conversation",
      instructions: newGroupInstructions.trim()
    });
    const project = projectResult?.project;
    if (projectResult?.success === false || !project?.id) {
      setCreatingGroup(false);
      toast(projectResult?.error || "Could not create the group", "err");
      return;
    }
    setNewGroupOpen(false);
    setNewGroupName("");
    setNewGroupInstructions("");
    const threadResult = await api({
      action: "group_thread_create",
      projectId: project.id,
      title: "General"
    });
    setCreatingGroup(false);
    if (threadResult?.success === false || !threadResult?.thread?.id) {
      toast(threadResult?.error || "Group created, but its chat could not be started", "err");
      void refreshGroupChats();
      return;
    }
    const group: GroupChatRecord = {
      projectId: project.id,
      projectName: project.name || name,
      role: "owner",
      memberCount: 1,
      threadId: threadResult.thread.id,
      threadTitle: threadResult.thread.title || "General"
    };
    setGroupChats((current) => [group, ...current.filter((item) =>
      item.projectId !== group.projectId || item.threadId !== group.threadId
    )]);
    setActiveGroupChat(group);
    setTemporary(false);
    setSection("chat");
    setNewGroupOpen(false);
    setNewGroupName("");
    setNewGroupInstructions("");
    toast("Group chat created", "ok");
  };

  const enterSelectMode = (initialId?: string) => {
    setChatMenuId(null);
    setSelectMode(true);
    setSelectedChatIds(initialId ? [initialId] : []);
  };

  const exitSelectMode = () => {
    setSelectMode(false);
    setSelectedChatIds([]);
    setBulkDeleteOpen(false);
  };

  const toggleSelectChat = (id: string) => {
    setSelectedChatIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const deleteSelectedChats = (ids: string[]) => {
    if (!ids.length) return;
    const idSet = new Set(ids);
    const targets = chats.filter((c) => idSet.has(c.id));
    if (authUserRef.current && targets.length) {
      try {
        const tKey = `nx_del_chats:${authUserRef.current.id}`;
        const cur: string[] = JSON.parse(localStorage.getItem(tKey) || "[]");
        const deadIds = targets.flatMap((t) => [t.id, ...(t.convId ? [t.convId] : [])]);
        const nextT = [...new Set([...deadIds, ...(Array.isArray(cur) ? cur : [])])].slice(0, 200);
        localStorage.setItem(tKey, JSON.stringify(nextT));
      } catch {}
    }
    setChats((prev) => {
      const next = prev.filter((c) => !idSet.has(c.id));
      saveLocalChats(next, chatScope);
      return next;
    });
    if (authUserRef.current && targets.length) {
      void Promise.allSettled(targets.map((t) => deleteServerChat(t.convId || t.id)));
    }
    if (idSet.has(activeLocalId)) startNewChat();
    exitSelectMode();
    toast(`Deleted ${targets.length} chat${targets.length === 1 ? "" : "s"}`, "info");
  };

  const deleteChat = (id: string) => {
    const target = chats.find((c) => c.id === id);
    if (authUserRef.current && target) {
      try {
        const tKey = `nx_del_chats:${authUserRef.current.id}`;
        const cur: string[] = JSON.parse(localStorage.getItem(tKey) || "[]");
        const nextT = [...new Set([target.id, ...(target.convId ? [target.convId] : []), ...(Array.isArray(cur) ? cur : [])])].slice(0, 200);
        localStorage.setItem(tKey, JSON.stringify(nextT));
      } catch {}
    }
    setChats((prev) => {
      const next = prev.filter((c) => c.id !== id);
      saveLocalChats(next, chatScope);
      return next;
    });
    if (authUserRef.current && target) {
      void deleteServerChat(target.convId || target.id);
    }
    if (activeLocalId === id) startNewChat();
    toast("Chat deleted", "info");
  };

  const togglePinChat = (id: string) => {
    setChats((prev) => {
      const next = prev.map((c) => (c.id === id ? { ...c, pinned: !c.pinned } : c));
      saveLocalChats(next, chatScope);
      return next;
    });
    setChatMenuId(null);
  };

  const submitRenameChat = () => {
    if (!renameTarget) return;
    const clean = renameDraft.trim().slice(0, 90);
    if (!clean) return;
    setChats((prev) => {
      const next = prev.map((c) => (c.id === renameTarget.id ? { ...c, title: clean } : c));
      saveLocalChats(next, chatScope);
      return next;
    });
    if (authUserRef.current && renameTarget.messages?.length) {
      void pushServerChat(renameTarget.convId || renameTarget.id, clean, renameTarget.messages);
    }
    setRenameTarget(null);
    toast("Chat renamed", "ok");
  };

  const exportChatRecord = (c: LocalChatRecord) => {
    downloadTextFile(
      `${c.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 32) || "chat"}.md`,
      buildChatsMarkdown([{ title: c.title, updatedAt: c.updatedAt, messages: c.messages || [] }]),
      "text/markdown"
    );
    setChatMenuId(null);
    toast("Exported chat as Markdown", "ok");
  };

  const clearLocalChats = () => {
    setChats([]);
    saveLocalChats([], chatScope);
    startNewChat();
  };

  const openSettingsModal = (tab?: string) => {
    if (tab) setSettingsInitTab(tab);
    setSettingsModalOpen(true);
    setAcctMenuOpen(false);
    if (window.innerWidth <= 900) setSidebarOpen(false);
  };

  const navigate = (sec: NavSection) => {
    if (sec === "settings") {
      openSettingsModal();
      return;
    }
    if (sec !== "chat") setActiveGroupChat(null);
    if (MORE_NAV.some((item) => item.id === sec)) setMoreNavOpen(true);
    setSection(sec);
    if (window.innerWidth <= 900) setSidebarOpen(false);
  };

  const openAccountSettings = () => {
    setAcctMenuOpen(false);
    setSettingsInitTab("account");
    navigate("settings");
  };

  const runInChat = (prompt: string) => {
    setActiveGroupChat(null);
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

  const filteredChats = (chatSearch.trim()
    ? chats.filter((c) => c.title.toLowerCase().includes(chatSearch.trim().toLowerCase()))
    : chats
  ).slice().sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0));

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
        <div className="nx-sidebar-head nx-ppx-sb-head">
          <button className="nx-brand" onClick={startNewChat}>
            <NexusMark size={22} />
            <span>NEXUS</span>
          </button>
          <div className="nx-row-nowrap" style={{ gap: 2 }}>
            <button className="nx-icon-btn" title="Notifications & Scheduled Search" onClick={() => openSettingsModal("notifications")}>
              <Bell size={15} />
            </button>
            <button className="nx-icon-btn" title="Search & Command Palette (⌘K)" onClick={() => setPaletteOpen(true)}>
              <Search size={15} />
            </button>
            <button className="nx-icon-btn" title="Collapse sidebar" onClick={() => setSidebarOpen(false)}>
              <PanelLeft size={15} />
            </button>
          </div>
        </div>

        <div className="nx-sidebar-scroll">
          <div className="nx-nav-group nx-ppx-nav">
            <button
              className={`nx-nav-item nx-ppx-nav-item${section === "chat" && !activeGroupChat && messages.length === 0 ? " active" : ""}`}
              onClick={startNewChat}
            >
              <Plus size={16} strokeWidth={1.9} />
              <span>New session</span>
            </button>
            {PRIMARY_NAV.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                className={`nx-nav-item nx-ppx-nav-item${section === id ? " active" : ""}`}
                onClick={() => { setMoreNavOpen(false); navigate(id); }}
              >
                <Icon size={15} strokeWidth={1.75} />
                <span>{label}</span>
              </button>
            ))}
            <div className="nx-more-anchor" ref={moreAnchorRef}>
              <button
                type="button"
                className={`nx-nav-item nx-ppx-nav-item nx-ppx-more-btn${moreNavOpen ? " open" : ""}`}
                onClick={() => setMoreNavOpen((v) => !v)}
                aria-expanded={moreNavOpen}
              >
                <MoreHorizontal size={15} strokeWidth={1.75} />
                <span>More</span>
              </button>
              {moreNavOpen && (
                <div className="nx-more-popover" role="menu" aria-label="More destinations">
                  {MORE_DOMAIN_ITEMS.map(({ label, icon: Icon, nav, prompt }) => (
                    <button
                      key={label}
                      type="button"
                      role="menuitem"
                      className="nx-more-pop-item"
                      onClick={() => {
                        setMoreNavOpen(false);
                        if (nav) navigate(nav);
                        else if (prompt) runInChat(prompt);
                      }}
                    >
                      <Icon size={14} strokeWidth={1.75} />
                      <span>{label}</span>
                    </button>
                  ))}
                  <div className="nx-more-pop-sep" />
                  {MORE_NAV.map(({ id, label, icon: Icon }) => (
                    <button
                      key={id}
                      type="button"
                      role="menuitem"
                      className={`nx-more-pop-item${section === id ? " active" : ""}`}
                      onClick={() => { setMoreNavOpen(false); navigate(id); }}
                    >
                      <Icon size={14} strokeWidth={1.7} />
                      <span>{label}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="nx-sb-sec">
            <div className="nx-sb-sec-head">
              <button type="button" className="nx-sb-sec-toggle" onClick={() => setTeammatesOpen((v) => !v)}>
                <span>Teammates</span>
                {teammatesOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
              </button>
              <span className="nx-row-nowrap" style={{ gap: 2 }}>
                <button type="button" className="nx-sb-sec-ico" title="Open Teammates" onClick={() => navigate("automate")}>
                  <ArrowUpRight size={12} />
                </button>
                <button
                  type="button"
                  className="nx-sb-sec-ico"
                  title="Create new teammate"
                  onClick={() => {
                    const isPaid = Boolean(quota?.isVerifiedAdmin || quota?.unlimited || (quota?.plan && quota.plan !== "free"));
                    if (isPaid) navigate("automate");
                    else setTeammateModalOpen(true);
                  }}
                >
                  <Plus size={12} />
                </button>
              </span>
            </div>
            {teammatesOpen && (
              <div
                className="nx-teammate-card"
                onClick={() => {
                  const isPaid = Boolean(quota?.isVerifiedAdmin || quota?.unlimited || (quota?.plan && quota.plan !== "free"));
                  if (isPaid) navigate("automate");
                  else setTeammateModalOpen(true);
                }}
              >
                <div className="nx-teammate-card-art" aria-hidden="true">
                  <span className="nx-tm-petal p1" />
                  <span className="nx-tm-petal p2" />
                  <span className="nx-tm-petal p3" />
                  <span className="nx-tm-flower">✦</span>
                </div>
                <div className="nx-teammate-card-copy">
                  <strong>Create your first teammate</strong>
                  <p>Persistent agents that work for you.</p>
                </div>
                <button
                  type="button"
                  className="nx-teammate-card-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    const isPaid = Boolean(quota?.isVerifiedAdmin || quota?.unlimited || (quota?.plan && quota.plan !== "free"));
                    if (isPaid) navigate("automate");
                    else setTeammateModalOpen(true);
                  }}
                >
                  Create new teammate
                </button>
              </div>
            )}
          </div>

          <div className="nx-sb-sec">
            <div className="nx-sb-sec-head">
              <button type="button" className="nx-sb-sec-toggle" onClick={() => setProjectsOpen((v) => !v)}>
                <span>Projects</span>
                {projectsOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
              </button>
              <span className="nx-row-nowrap" style={{ gap: 2 }}>
                <button type="button" className="nx-sb-sec-ico" title="Open Projects & Artifacts" onClick={() => navigate("library")}>
                  <ArrowUpRight size={12} />
                </button>
                <button
                  type="button"
                  className="nx-sb-sec-ico"
                  title="New project or group chat"
                  onClick={() => {
                    if (!authUser) setShowAuthModal(true);
                    else setNewGroupOpen(true);
                  }}
                >
                  <Plus size={12} />
                </button>
              </span>
            </div>
            {projectsOpen && (
              <>
                {groupChats.slice(0, 12).map((group) => {
                  const isActive = section === "chat" &&
                    activeGroupChat?.projectId === group.projectId &&
                    activeGroupChat?.threadId === group.threadId;
                  return (
                    <button
                      type="button"
                      className={`nx-group-chat-row${isActive ? " active" : ""}`}
                      key={`${group.projectId}:${group.threadId || "empty"}`}
                      onClick={() => openGroupChat(group)}
                    >
                      <Users size={13} />
                      <span className="nx-group-chat-row-label">
                        <strong>{group.projectName}</strong>
                        <small>{group.threadTitle}</small>
                      </span>
                    </button>
                  );
                })}
                {!groupChats.length && (
                  <button
                    type="button"
                    className="nx-sb-empty-line"
                    onClick={() => {
                      if (!authUser) setShowAuthModal(true);
                      else setNewGroupOpen(true);
                    }}
                  >
                    No projects
                  </button>
                )}
              </>
            )}
          </div>

          {(chats.length > 0 || authUser) && (
            <div className="nx-sb-sec">
              <div className="nx-sb-sec-head">
                <button type="button" className="nx-sb-sec-toggle" onClick={() => setSessionsOpen((v) => !v)}>
                  <span>Sessions</span>
                  {sessionsOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                </button>
                <span className="nx-row-nowrap" style={{ gap: 2 }}>
                  {chats.length > 0 && (
                    <button
                      className="nx-sb-sec-ico"
                      style={{ color: selectMode ? "var(--accent)" : undefined }}
                      title={selectMode ? "Exit selection" : "Select multiple sessions"}
                      aria-label={selectMode ? "Exit selection" : "Select multiple sessions"}
                      onClick={() => (selectMode ? exitSelectMode() : enterSelectMode())}
                    >
                      {selectMode ? <X size={12} /> : <CheckSquare size={12} />}
                    </button>
                  )}
                  {authUser && (
                    <button
                      className="nx-sb-sec-ico"
                      title="Sync sessions across devices"
                      onClick={() => void syncServerChats(authUser.id)}
                    >
                      <RefreshCw size={12} className={syncingChats ? "nx-spin" : ""} />
                    </button>
                  )}
                </span>
              </div>
              {sessionsOpen && (
                <>
                  {selectMode && (
                    <div className="nx-bulk-bar" role="toolbar" aria-label="Bulk chat actions">
                      <span className="nx-muted" style={{ fontWeight: 560, fontVariantNumeric: "tabular-nums" }}>
                        {selectedChatIds.length} selected
                      </span>
                      <div className="nx-bulk-bar-actions">
                        <button
                          type="button"
                          className="nx-bulk-btn"
                          onClick={() => {
                            const visibleIds = filteredChats.map((c) => c.id);
                            const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedChatIds.includes(id));
                            setSelectedChatIds(allSelected ? [] : visibleIds);
                          }}
                        >
                          {filteredChats.length > 0 && filteredChats.every((c) => selectedChatIds.includes(c.id)) ? "None" : "All"}
                        </button>
                        <button
                          type="button"
                          className="nx-bulk-btn danger"
                          disabled={selectedChatIds.length === 0}
                          onClick={() => setBulkDeleteOpen(true)}
                        >
                          <Trash2 size={11} /> Delete
                        </button>
                        <button type="button" className="nx-bulk-btn" onClick={exitSelectMode}>
                          Done
                        </button>
                      </div>
                    </div>
                  )}
                  {chats.length === 0 && authUser && (
                    <div className="nx-sb-empty-line">
                      {syncingChats ? "Syncing cloud sessions…" : "No synced sessions yet"}
                    </div>
                  )}
                  {chats.length >= 6 && (
                    <div style={{ padding: "0 4px 6px" }}>
                      <input
                        className="nx-input"
                        style={{ padding: "5px 9px", fontSize: 12, borderRadius: 8 }}
                        placeholder="Filter sessions…"
                        value={chatSearch}
                        onChange={(e) => setChatSearch(e.target.value)}
                      />
                    </div>
                  )}
                  {(showAllChats || selectMode ? filteredChats : filteredChats.slice(0, 12)).map((c) => {
                    const isChecked = selectedChatIds.includes(c.id);
                    return (
                    <div
                      className={`nx-chat-row${section === "chat" && activeLocalId === c.id ? " active" : ""}${selectMode && isChecked ? " selected" : ""}`}
                      key={c.id}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        if (!selectMode) setChatMenuId(c.id);
                      }}
                      onTouchStart={() => {
                        if (selectMode) return;
                        if (chatHoldTimer.current) clearTimeout(chatHoldTimer.current);
                        chatHoldTimer.current = setTimeout(() => setChatMenuId(c.id), 450);
                      }}
                      onTouchEnd={() => { if (chatHoldTimer.current) { clearTimeout(chatHoldTimer.current); chatHoldTimer.current = null; } }}
                      onTouchMove={() => { if (chatHoldTimer.current) { clearTimeout(chatHoldTimer.current); chatHoldTimer.current = null; } }}
                    >
                      <button
                        className="nx-chat-row-btn"
                        onClick={() => (selectMode ? toggleSelectChat(c.id) : openChat(c))}
                        aria-pressed={selectMode ? isChecked : undefined}
                      >
                        {selectMode && (
                          <span className={`nx-chat-check${isChecked ? " checked" : ""}`} aria-hidden="true">
                            {isChecked ? <Check size={10} strokeWidth={3} /> : null}
                          </span>
                        )}
                        {!selectMode && c.pinned && <Pin size={11} className="nx-chat-row-pin" />}
                        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.title}</span>
                      </button>
                      {!selectMode && (
                        <button
                          type="button"
                          className={`nx-chat-row-more${chatMenuId === c.id ? " open" : ""}`}
                          title="Session options"
                          aria-label="Session options"
                          onClick={(e) => {
                            e.stopPropagation();
                            setChatMenuId((cur) => (cur === c.id ? null : c.id));
                          }}
                        >
                          <MoreHorizontal size={14} />
                        </button>
                      )}
                      {!selectMode && chatMenuId === c.id && (
                        <div className="nx-chat-menu-pop" role="menu" onClick={(e) => e.stopPropagation()}>
                          <button type="button" role="menuitem" onClick={() => togglePinChat(c.id)}>
                            <Pin size={13} /> {c.pinned ? "Unpin session" : "Pin session"}
                          </button>
                          <button type="button" role="menuitem" onClick={() => { setChatMenuId(null); setRenameTarget(c); setRenameDraft(c.title); }}>
                            <Pencil size={13} /> Rename
                          </button>
                          <button type="button" role="menuitem" onClick={() => exportChatRecord(c)}>
                            <Download size={13} /> Export Markdown
                          </button>
                          <button type="button" role="menuitem" onClick={() => enterSelectMode(c.id)}>
                            <CheckSquare size={13} /> Select multiple
                          </button>
                          <button type="button" role="menuitem" className="danger" onClick={() => { setChatMenuId(null); setDeleteTarget(c); }}>
                            <Trash2 size={13} /> Delete
                          </button>
                        </div>
                      )}
                    </div>
                    );
                  })}
                  {!selectMode && filteredChats.length > 12 && (
                    <button type="button" className="nx-chat-show-more" onClick={() => setShowAllChats((v) => !v)}>
                      {showAllChats ? "Show fewer" : "See all sessions"}
                    </button>
                  )}
                </>
              )}
            </div>
          )}
        </div>

        <div className="nx-sidebar-foot nx-ppx-foot">
          <div className="nx-profile-wrap" ref={profileWrapRef}>
            {acctMenuOpen && (
              <div className="nx-acct-menu nx-acct-pop-ref" role="menu">
                <button
                  type="button"
                  className="nx-acct-pop-head"
                  role="menuitem"
                  onClick={() => openSettingsModal("account")}
                >
                  <div className="nx-avatar sm">
                    {authUser?.avatarUrl ? (
                      <img className="nx-avatar-img" src={authUser.avatarUrl} alt={displayName} />
                    ) : (
                      (displayName || "U").slice(0, 1).toUpperCase()
                    )}
                  </div>
                  <div className="nx-acct-pop-id">
                    <div className="nx-acct-menu-name">{displayName}</div>
                    <div className="nx-acct-menu-email">{authUser ? (authUser.email || authUser.id) : "Guest mode · Local only"}</div>
                  </div>
                  <ChevronRight size={14} className="nx-muted" />
                </button>
                <div className="nx-acct-pop-sep" />
                <button className="nx-acct-menu-item" role="menuitem" onClick={() => openSettingsModal("preferences")}>
                  <Settings size={14} /> <span>All settings</span>
                  <kbd className="nx-acct-kbd">{prefs.keyboardHintStyle === "symbols" ? "⇧⌘," : "Shift+Ctrl+,"}</kbd>
                </button>
                <button className="nx-acct-menu-item" role="menuitem" onClick={() => { setAcctMenuOpen(false); setPlansModalOpen(true); }}>
                  <ArrowUpRight size={14} /> <span>Upgrade plan</span>
                </button>
                <button
                  type="button"
                  className="nx-acct-menu-item"
                  role="menuitemcheckbox"
                  aria-checked={temporary}
                  onClick={() => setTemporary((t) => !t)}
                >
                  <TempChatIcon size={14} active={temporary} /> <span>Incognito</span>
                  <span className={`nx-mini-switch${temporary ? " on" : ""}`} aria-hidden="true"><span /></span>
                </button>
                <button className="nx-acct-menu-item" role="menuitem" onClick={() => openSettingsModal("preferences")}>
                  {isLight ? <Sun size={14} /> : <Moon size={14} />}
                  <span className="nx-acct-two-line">
                    <span>Appearance</span>
                    <small>{prefs.theme === "system" ? `System (${isLight ? "Light" : "Dark"})` : prefs.theme}</small>
                  </span>
                  <ChevronRight size={13} className="nx-muted" />
                </button>
                <button className="nx-acct-menu-item" role="menuitem" onClick={() => openSettingsModal("preferences")}>
                  <UserCheck size={14} />
                  <span className="nx-acct-two-line">
                    <span>Language</span>
                    <small>{prefs.defaultLanguage === "auto" ? "Default" : prefs.defaultLanguage.toUpperCase()}</small>
                  </span>
                  <ChevronRight size={13} className="nx-muted" />
                </button>
                <div className="nx-acct-pop-sep" />
                <button className="nx-acct-menu-item" role="menuitem" onClick={() => openSettingsModal("diag")}>
                  <HelpCircle size={14} /> <span>Help</span>
                  <ChevronRight size={13} className="nx-muted" style={{ marginLeft: "auto" }} />
                </button>
                <button className="nx-acct-menu-item" role="menuitem" onClick={() => openSettingsModal("devices")}>
                  <Download size={14} /> <span>Install apps</span>
                </button>
                {authUser ? (
                  <button className="nx-acct-menu-item danger" role="menuitem" onClick={() => void handleSignOut()}>
                    <LogOut size={14} /> <span>Sign out</span>
                  </button>
                ) : (
                  <button className="nx-acct-menu-item" role="menuitem" onClick={() => { setAcctMenuOpen(false); setShowAuthModal(true); }}>
                    <LogIn size={14} /> <span>Sign in / Create account</span>
                  </button>
                )}
              </div>
            )}
            <div className="nx-ppx-user-bar">
              <button className="nx-user-btn" onClick={() => setAcctMenuOpen((v) => !v)} aria-expanded={acctMenuOpen}>
                <div className="nx-avatar sm">
                  {authUser?.avatarUrl ? (
                    <img className="nx-avatar-img" src={authUser.avatarUrl} alt={displayName} />
                  ) : (
                    (displayName || "U").slice(0, 1).toUpperCase()
                  )}
                </div>
                <span className="nx-user-name">{displayName}</span>
              </button>
              <button
                type="button"
                className="nx-ppx-upgrade-pill"
                onClick={() => setPlansModalOpen(true)}
                title="Compare plans & credits"
              >
                Upgrade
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
            {section === "chat" && !activeGroupChat && messages.length === 0 ? (
              <button
                type="button"
                className="nx-plan-top-pill"
                onClick={() => setPlansModalOpen(true)}
                title="Compare plans & credits"
              >
                <span className="nx-plan-top-tier">
                  {String(quota?.plan || authUser?.plan || "free").replace(/^./, (c) => c.toUpperCase())} plan
                </span>
                <span className="nx-plan-top-dot">·</span>
                <span className="nx-plan-top-cta">Upgrade</span>
              </button>
            ) : (
              <span className="nx-view-title">
                {section === "chat" && activeGroupChat
                  ? `${activeGroupChat.projectName} · ${activeGroupChat.threadTitle}`
                  : TITLES[section]}
              </span>
            )}
            {section === "chat" && temporary && (
              <span className="nx-badge warn">Incognito</span>
            )}
          </div>
          <div className="nx-topbar-right">
            {!authUser && authChecked && (
              <button className="nx-chip" onClick={() => setShowAuthModal(true)} title="Sign in to sync your workspace">
                <ShieldCheck size={12} /> <span className="nx-hide-xs">Sign in</span>
              </button>
            )}
            {section === "chat" && messages.length > 0 && (
              <button className="nx-icon-btn" title="Export chat as Markdown" onClick={exportCurrentChat}>
                <Download size={15} />
              </button>
            )}
            {section === "chat" && !activeGroupChat && (
              <button
                type="button"
                className="nx-chip"
                onClick={() => {
                  if (!authUser) setShowAuthModal(true);
                  else setNewGroupOpen(true);
                }}
                title="Start a shared group chat"
                aria-label="Start a group chat"
              >
                <Users size={12} /> <span className="nx-hide-xs">Group chat</span>
              </button>
            )}
            {section === "chat" && (
              <button
                className={`nx-temp-btn${temporary ? " active" : ""}`}
                onClick={() => setTemporary((t) => !t)}
                title={temporary ? "Temporary chat is ON (skips history & memory)" : "Start temporary chat (skips history & memory)"}
                aria-label="Toggle temporary chat"
                aria-pressed={temporary}
              >
                <TempChatIcon size={17} active={temporary} />
              </button>
            )}
            <button
              className={`nx-chip${workspaceOpen ? " active" : ""}`}
              onClick={() => setWorkspaceOpen((v) => !v)}
              title="Toggle /workspace File Explorer (⌘⇧F)"
            >
              <FolderOpen size={12} /> <span className="nx-hide-xs">Files</span>
            </button>
            <button className="nx-icon-btn" title="Command Palette (⌘K)" onClick={() => setPaletteOpen(true)}>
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
            <div
              className="nx-view-enter"
              style={{ display: section === "chat" ? "flex" : "none", flexDirection: "column", flex: 1, minHeight: 0 }}
            >
              {activeGroupChat ? (
                <GroupChatView
                  group={activeGroupChat}
                  currentUserName={displayName}
                  currentUserId={authUser?.id || creds.userId}
                  toast={toast}
                  onBack={() => setActiveGroupChat(null)}
                  onThreadCreated={(group) => {
                    setActiveGroupChat(group);
                    setGroupChats((current) => current.map((item) =>
                      item.projectId === group.projectId && !item.threadId ? group : item
                    ));
                    void refreshGroupChats();
                  }}
                  onGroupUpdated={(patch) => {
                    if (patch.deleted) {
                      setGroupChats((cur) => cur.filter((g) => g.projectId !== patch.projectId));
                      setActiveGroupChat(null);
                    } else if (patch.projectName) {
                      setGroupChats((cur) => cur.map((g) => g.projectId === patch.projectId ? { ...g, projectName: patch.projectName! } : g));
                      setActiveGroupChat((cur) => cur && cur.projectId === patch.projectId ? { ...cur, projectName: patch.projectName! } : cur);
                    }
                    void refreshGroupChats();
                  }}
                />
              ) : <ChatView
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
                quota={quota}
                onRefreshQuota={refreshQuota}
                pendingPrompt={pendingPrompt}
                clearPendingPrompt={() => setPendingPrompt(null)}
                onOpenConnect={() => navigate("connect")}
                onOpenAuth={() => setShowAuthModal(true)}
                isAuthenticated={Boolean(authUser)}
                onOpenPlans={() => setPlansModalOpen(true)}
                mcpRefresh={mcpRefresh}
                onWorkspaceChanged={() => setWsRefresh((n) => n + 1)}
                onBranchChat={(branchedMsgs, title) => {
                  const newId = uid("chat");
                  setActiveLocalId(newId);
                  setConversationId(null);
                  setMessages(branchedMsgs);
                  handleChatSaved(title, null, branchedMsgs);
                  toast(`Created branch: ${title}`, "ok");
                }}
                onTelemetry={setTelemetry}
                toast={toast}
              />}
            </div>
            {section !== "chat" && (
              <div key={section} className="nx-view-enter">
                {section === "agent" && (
                  <NexusAgentView
                    quota={quota}
                    onOpenPlans={() => setPlansModalOpen(true)}
                    onOpenArtifact={setArtifact}
                    onRunInChat={runInChat}
                    toast={toast}
                  />
                )}
                {section === "discover" && <DiscoverView onRunInChat={runInChat} toast={toast} />}
                {section === "library" && <LibraryView onOpenArtifact={setArtifact} onUseProject={(id, name) => { setProjectId(id); toast(`Active project: ${name}`, "ok"); navigate("chat"); }} toast={toast} />}
                {section === "automate" && <AutomateView onRunInChat={runInChat} toast={toast} />}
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
            )}
          </main>

          {workspaceOpen && (
            <WorkspaceDrawer
              open={workspaceOpen}
              onClose={() => setWorkspaceOpen(false)}
              onOpenArtifact={setArtifact}
              onInjectFileToChat={(filePath, content) => {
                runInChat(`Analyze and work with \`${filePath}\`:\n\n\`\`\`\n${content.slice(0, 8000)}\n\`\`\``);
              }}
              refreshSignal={wsRefresh}
              toast={toast}
            />
          )}

          {artifact && (
            <ArtifactPane
              artifact={artifact}
              onClose={() => setArtifact(null)}
              onFixInChat={(prompt) => runInChat(prompt)}
              onWorkspaceChanged={() => setWsRefresh((n) => n + 1)}
              toast={toast}
            />
          )}
        </div>

        <footer className="nx-ide-statusbar" aria-label="Workspace telemetry">
          <div className="nx-row-nowrap" style={{ gap: 10 }}>
            <span className="nx-status-item">
              <span className="nx-status-dot" /> Sandbox Ready (Py3.12 · Node)
            </span>
            {section === "chat" && (
              <span className="nx-status-item">
                Mode: <strong>{telemetry.agentMode.toUpperCase()}</strong>
              </span>
            )}
            {section === "chat" && telemetry.tokens > 0 && (
              <span className="nx-status-item">
                Context: ~{telemetry.tokens >= 1000 ? `${(telemetry.tokens / 1000).toFixed(1)}k` : telemetry.tokens} / 128k tok
              </span>
            )}
          </div>
          <div className="nx-row-nowrap" style={{ gap: 10 }}>
            <button className="nx-status-btn" onClick={() => setWorkspaceOpen((v) => !v)}>⌘⇧F Files</button>
            <button className="nx-status-btn" onClick={() => setPaletteOpen(true)}>⌘K Palette</button>
            <button className="nx-status-btn" onClick={() => navigate("terminal")}>Terminal</button>
          </div>
        </footer>
      </div>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onNavigate={navigate}
        onPrompt={runInChat}
        onToggleWorkspace={() => setWorkspaceOpen((v) => !v)}
        onToggleTheme={toggleTheme}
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

      {newGroupOpen && (
        <div className="nx-confirm-backdrop" onClick={() => setNewGroupOpen(false)} role="presentation">
          <form
            className="nx-confirm-card"
            onClick={(event) => event.stopPropagation()}
            onSubmit={(event) => { event.preventDefault(); void createGroupChat(); }}
            role="dialog"
            aria-modal="true"
            aria-label="Create group chat"
          >
            <strong style={{ fontSize: 15 }}>Create a group chat</strong>
            <div className="nx-muted" style={{ fontSize: 13, lineHeight: 1.45 }}>
              Invite people into one shared conversation. Messages and the group&apos;s AI context are shared with its members.
            </div>
            <input
              className="nx-input"
              autoFocus
              value={newGroupName}
              onChange={(event) => setNewGroupName(event.target.value)}
              placeholder="Group name"
              maxLength={80}
              required
            />
            <textarea
              className="nx-textarea"
              value={newGroupInstructions}
              onChange={(event) => setNewGroupInstructions(event.target.value)}
              placeholder="Optional shared context or instructions for NEXUS"
              maxLength={2000}
              rows={3}
            />
            <div className="nx-row" style={{ justifyContent: "flex-end", gap: 8 }}>
              <button type="button" className="nx-btn sm" disabled={creatingGroup} onClick={() => setNewGroupOpen(false)}>Cancel</button>
              <button type="submit" className="nx-btn sm primary" disabled={creatingGroup || !newGroupName.trim()}>
                {creatingGroup ? "Creating…" : "Create group"}
              </button>
            </div>
          </form>
        </div>
      )}

      {renameTarget && (
        <div className="nx-confirm-backdrop" onClick={() => setRenameTarget(null)} role="dialog" aria-label="Rename chat">
          <div className="nx-confirm-card" onClick={(e) => e.stopPropagation()}>
            <strong style={{ fontSize: 15 }}>Rename chat</strong>
            <input
              className="nx-input"
              autoFocus
              value={renameDraft}
              onChange={(e) => setRenameDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") submitRenameChat();
                if (e.key === "Escape") setRenameTarget(null);
              }}
              placeholder="Enter chat title…"
              maxLength={90}
            />
            <div className="nx-row" style={{ justifyContent: "flex-end", gap: 8 }}>
              <button type="button" className="nx-btn sm" onClick={() => setRenameTarget(null)}>Cancel</button>
              <button type="button" className="nx-btn sm primary" onClick={submitRenameChat}>Save</button>
            </div>
          </div>
        </div>
      )}

      {deleteTarget && (
        <div className="nx-confirm-backdrop" onClick={() => setDeleteTarget(null)} role="dialog" aria-label="Delete chat confirmation">
          <div className="nx-confirm-card" onClick={(e) => e.stopPropagation()}>
            <strong style={{ fontSize: 15 }}>Delete this chat?</strong>
            <div className="nx-muted" style={{ fontSize: 13, lineHeight: 1.45 }}>
              &ldquo;{deleteTarget.title}&rdquo; will be removed from this device and your synced history.
            </div>
            <div className="nx-row" style={{ justifyContent: "flex-end", gap: 8 }}>
              <button type="button" className="nx-btn sm" onClick={() => setDeleteTarget(null)}>Cancel</button>
              <button
                type="button"
                className="nx-btn sm"
                style={{ background: "var(--err)", color: "#fff", borderColor: "var(--err)" }}
                onClick={() => {
                  const id = deleteTarget.id;
                  setDeleteTarget(null);
                  deleteChat(id);
                }}
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {bulkDeleteOpen && selectedChatIds.length > 0 && (
        <div className="nx-confirm-backdrop" onClick={() => setBulkDeleteOpen(false)} role="dialog" aria-label="Bulk delete chats confirmation">
          <div className="nx-confirm-card" onClick={(e) => e.stopPropagation()}>
            <strong style={{ fontSize: 15 }}>
              Delete {selectedChatIds.length} selected chat{selectedChatIds.length === 1 ? "" : "s"}?
            </strong>
            <div className="nx-muted" style={{ fontSize: 13, lineHeight: 1.45 }}>
              These conversations will be removed from this device and your synced cloud history. This cannot be undone.
            </div>
            <div className="nx-row" style={{ justifyContent: "flex-end", gap: 8 }}>
              <button type="button" className="nx-btn sm" onClick={() => setBulkDeleteOpen(false)}>Cancel</button>
              <button
                type="button"
                className="nx-btn sm"
                style={{ background: "var(--err)", color: "#fff", borderColor: "var(--err)" }}
                onClick={() => deleteSelectedChats(selectedChatIds)}
              >
                Delete {selectedChatIds.length}
              </button>
            </div>
          </div>
        </div>
      )}

      {pendingInvite && (
        <div className="nx-modal-bg" onClick={() => setPendingInvite(null)}>
          <div className="nx-modal nx-grp-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Join group chat">
            <div className="nx-tg-modal-head">
              <div>
                <strong style={{ fontSize: 15 }}>
                  {pendingInvite.valid ? `Join “${pendingInvite.projectName}”` : "Invite Link Unavailable"}
                </strong>
                <div className="nx-muted" style={{ fontSize: 12 }}>
                  Shared NEXUS group chat with memory
                </div>
              </div>
              <button className="nx-icon-btn" onClick={() => setPendingInvite(null)} aria-label="Close"><X size={16} /></button>
            </div>
            <div className="nx-tg-modal-body">
              {pendingInvite.valid ? (
                <>
                  {pendingInvite.description && (
                    <p className="nx-tg-modal-lead">{pendingInvite.description}</p>
                  )}
                  <div className="nx-row" style={{ gap: 7, flexWrap: "wrap" }}>
                    <span className="nx-badge ok">{pendingInvite.memberCount}/{pendingInvite.maxMembers} members</span>
                    <span className="nx-badge">Role: {pendingInvite.role}</span>
                    {typeof pendingInvite.usesLeft === "number" && (
                      <span className="nx-badge">{pendingInvite.usesLeft} spots left</span>
                    )}
                  </div>
                  <div className="nx-tg-modal-foot">
                    <button className="nx-btn sm" onClick={() => setPendingInvite(null)}>Not now</button>
                    <button
                      className="nx-btn sm primary"
                      disabled={joiningInvite}
                      onClick={async () => {
                        setJoiningInvite(true);
                        const d = await api({ action: "project_invite_join", token: pendingInvite.token, code: pendingInvite.token });
                        setJoiningInvite(false);
                        if (d && d.success !== false) {
                          setPendingInvite(null);
                          toast(`Joined ${d.projectName || pendingInvite.projectName}!`, "ok");
                          const groups = await refreshGroupChats();
                          const joinedGroup = groups.find((group) => group.projectId === d.projectId && group.threadId);
                          if (joinedGroup) setActiveGroupChat(joinedGroup);
                          navigate("chat");
                        } else {
                          toast(d?.error || "Could not join group", "err");
                        }
                      }}
                    >
                      {joiningInvite ? "Joining…" : "Join Group Chat"}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <p className="nx-tg-modal-lead">{pendingInvite.reason || "This invite link is expired or invalid."}</p>
                  <div className="nx-tg-modal-foot">
                    <button className="nx-btn sm primary" onClick={() => setPendingInvite(null)}>Close</button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {settingsModalOpen && (
        <div
          className="nx-ppx-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Settings"
          onClick={() => setSettingsModalOpen(false)}
        >
          <div className="nx-ppx-modal-frame" onClick={(e) => e.stopPropagation()}>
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
              onOpenAuth={() => { setSettingsModalOpen(false); setShowAuthModal(true); }}
              onAuthUserUpdated={(u) => setAuthUser(u)}
              onSignOut={() => { setSettingsModalOpen(false); void handleSignOut(); }}
              isModal={true}
              onClose={() => setSettingsModalOpen(false)}
              onNavigate={(s) => { setSettingsModalOpen(false); navigate(s); }}
            />
          </div>
        </div>
      )}

      {plansModalOpen && (
        <div
          className="nx-ppx-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Select your plan"
          onClick={() => setPlansModalOpen(false)}
        >
          <div className="nx-ppx-plans-modal" onClick={(e) => e.stopPropagation()}>
            <button type="button" className="nx-ppx-modal-close" onClick={() => setPlansModalOpen(false)} aria-label="Close">
              <X size={16} />
            </button>
            <div className="nx-ppx-plans-head">
              <h2>Select your plan</h2>
              <p>Upgrade for higher AI limits, faster reasoning models, and full NEXUS Agent power.</p>
              <div className="nx-ppx-plan-seg">
                <button
                  type="button"
                  className={planAudience === "personal" ? "active" : ""}
                  onClick={() => setPlanAudience("personal")}
                >
                  Personal
                </button>
                <button
                  type="button"
                  className={planAudience === "education" ? "active" : ""}
                  onClick={() => setPlanAudience("education")}
                >
                  Education
                </button>
                <button
                  type="button"
                  className={planAudience === "business" ? "active" : ""}
                  onClick={() => setPlanAudience("business")}
                >
                  Business
                </button>
              </div>
            </div>

            {planAudience === "education" ? (
              <div className="nx-edu-plan-wrap">
                <div className="nx-edu-plan-card">
                  <div className="nx-edu-plan-head">
                    <strong>education pro</strong>
                    <span className="nx-edu-off-badge">50% off</span>
                  </div>
                  <div className="nx-edu-plan-sub">Discounted Pro plan for verified students and educators</div>
                  <div className="nx-ppx-plan-price">
                    <span>₹249</span>
                    <small>per month<br />verified student / educator</small>
                  </div>
                  <div className="nx-ppx-plan-list-hdr">Everything in Free and:</div>
                  <ul className="nx-ppx-plan-list">
                    <li><Check size={14} /> Expanded NEXUS Agent &amp; sandbox runs</li>
                    <li><Check size={14} /> Deep multi-source research &amp; RAG</li>
                    <li><Check size={14} /> Unlimited custom MCP &amp; OAuth plugins</li>
                    <li><Check size={14} /> God-level long-term Memory Vault</li>
                    <li><Check size={14} /> Priority academic &amp; citation synthesis</li>
                  </ul>
                  <button
                    type="button"
                    className="nx-ppx-plan-cta nx-edu-cta-primary"
                    onClick={() => { setPlansModalOpen(false); openSettingsModal("plans"); toast("Select Education verification in Plans & Billing", "info"); }}
                  >
                    Verify as student
                  </button>
                  <button
                    type="button"
                    className="nx-edu-cta-subtle"
                    onClick={() => { setPlansModalOpen(false); openSettingsModal("plans"); toast("Select Educator verification in Plans & Billing", "info"); }}
                  >
                    Verify as educator
                  </button>
                </div>
              </div>
            ) : (
              <div className="nx-ppx-plan-grid">
                <div className="nx-ppx-plan-card featured">
                  <div className="nx-ppx-plan-ribbon">+500 bonus monthly credits</div>
                  <div className="nx-ppx-plan-body">
                    <div className="nx-ppx-plan-title-row">
                      <strong>NEXUS Pro</strong>
                      <span className="nx-ppx-popular">Popular</span>
                    </div>
                    <div className="nx-ppx-plan-sub">Advanced answers, live MCP apps &amp; top AI models</div>
                    <div className="nx-ppx-plan-price">
                      <span>{planAudience === "personal" ? "₹499" : "₹999"}</span>
                      <small>per month<br />{planAudience === "personal" ? "billed monthly" : "per seat / month"}</small>
                    </div>
                    <div className="nx-ppx-plan-list-hdr">Everything in Free and:</div>
                    <ul className="nx-ppx-plan-list">
                      <li><Check size={14} /> Expanded NEXUS Agent &amp; sandbox runs</li>
                      <li><Check size={14} /> Deep multi-source research &amp; RAG</li>
                      <li><Check size={14} /> Unlimited custom MCP &amp; OAuth plugins</li>
                      <li><Check size={14} /> God-level long-term Memory Vault</li>
                      <li><Check size={14} /> Group chats with live AI streaming</li>
                    </ul>
                    <button
                      type="button"
                      className="nx-ppx-plan-cta"
                      onClick={() => { setPlansModalOpen(false); openSettingsModal("plans"); }}
                    >
                      Get Pro
                    </button>
                  </div>
                </div>

                <div className="nx-ppx-plan-card">
                  <div className="nx-ppx-plan-ribbon subtle">+2,500 bonus monthly credits</div>
                  <div className="nx-ppx-plan-body">
                    <div className="nx-ppx-plan-title-row">
                      <strong>NEXUS Ultra</strong>
                    </div>
                    <div className="nx-ppx-plan-sub">Maximum usage, priority routing &amp; frontier models</div>
                    <div className="nx-ppx-plan-price">
                      <span>{planAudience === "personal" ? "₹1,999" : "₹3,499"}</span>
                      <small>per month<br />{planAudience === "personal" ? "highest limits" : "team workspace"}</small>
                    </div>
                    <div className="nx-ppx-plan-list-hdr">Everything in Pro and:</div>
                    <ul className="nx-ppx-plan-list">
                      <li><Check size={14} /> Maximum rolling 5h &amp; weekly quotas</li>
                      <li><Check size={14} /> Priority frontier reasoning &amp; Council</li>
                      <li><Check size={14} /> Unlimited Automations &amp; Pulse briefings</li>
                      <li><Check size={14} /> Dedicated cloud sandbox &amp; terminal</li>
                      <li><Check size={14} /> Priority access to new NEXUS features</li>
                    </ul>
                    <button
                      type="button"
                      className="nx-ppx-plan-cta"
                      onClick={() => { setPlansModalOpen(false); openSettingsModal("plans"); }}
                    >
                      Get Ultra
                    </button>
                  </div>
                </div>
              </div>
            )}
            <div className="nx-ppx-plans-foot">
              Current plan: <strong>{quota?.plan || authUser?.plan || "free"}</strong> · {quota?.credits?.remaining ?? crTotal} credits remaining
            </div>
          </div>
        </div>
      )}

      <TeammateUpgradeModal
        open={teammateModalOpen}
        onClose={() => setTeammateModalOpen(false)}
        onUpgrade={() => openSettingsModal("plans")}
        onComparePlans={() => setPlansModalOpen(true)}
      />

      <ConfirmDialog state={confirmState} onClose={() => setConfirmState(null)} />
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
