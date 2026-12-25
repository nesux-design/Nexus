import { useCallback, useEffect, useState } from "react";
import {
  Bot, Compass, EyeOff, FolderOpen, Headphones, MessageSquare,
  Moon, PanelLeft, Plug, Plus, Search, Settings, Sun, Trash2, Wrench
} from "lucide-react";
import {
  api, loadCredentials, loadLocalChats, loadSerifPref, loadTheme,
  saveLocalChats, saveSerifPref, saveTheme, uid
} from "./lib/api";
import type {
  ArtifactPayload, ChatMessage, NavSection, QuotaSummary, ToastFn
} from "./lib/types";
import { NexusMark } from "./components/Icons";
import { ArtifactPane } from "./components/ArtifactPane";
import { CommandPalette } from "./components/CommandPalette";
import { ChatView } from "./views/ChatView";
import { DiscoverView } from "./views/DiscoverView";
import { LibraryView } from "./views/LibraryView";
import { AutomateView } from "./views/AutomateView";
import { StudioView } from "./views/StudioView";
import { ApexLabView } from "./views/ApexLabView";
import { ConnectView } from "./views/ConnectView";
import { SettingsView } from "./views/SettingsView";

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
  { id: "lab", label: "Apex Lab", icon: Wrench },
  { id: "connect", label: "Connect", icon: Plug }
];

const TITLES: Record<NavSection, string> = {
  chat: "NEXUS",
  discover: "Discover",
  library: "Library",
  automate: "Automate",
  studio: "Voice & Studio",
  lab: "Apex Lab",
  connect: "Connect",
  settings: "Plans & Settings"
};

export function App() {
  const [section, setSection] = useState<NavSection>("chat");
  const [sidebarOpen, setSidebarOpen] = useState(() => window.innerWidth > 900);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [theme, setTheme] = useState<"dark" | "light">(loadTheme);
  const [serifProse, setSerifProseState] = useState<boolean>(loadSerifPref);

  const [chats, setChats] = useState<LocalChatRecord[]>(() => loadLocalChats<LocalChatRecord>());
  const [activeLocalId, setActiveLocalId] = useState<string>(() => uid("c"));
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [temporary, setTemporary] = useState(false);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [studioEditImage, setStudioEditImage] = useState<string | null>(null);
  const [pendingPrompt, setPendingPrompt] = useState<string | null>(null);
  const [artifact, setArtifact] = useState<ArtifactPayload | null>(null);
  const [quota, setQuota] = useState<QuotaSummary | null>(null);
  const [toasts, setToasts] = useState<Array<{ id: string; msg: string; kind: "info" | "ok" | "err" }>>([]);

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

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
  }, [theme]);

  useEffect(() => {
    void refreshQuota();
  }, [refreshQuota]);

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 900px)");
    const onResize = (e: MediaQueryListEvent) => setSidebarOpen(!e.matches);
    mq.addEventListener("change", onResize);
    return () => mq.removeEventListener("change", onResize);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
      if (e.key === "Escape") setPaletteOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const toggleTheme = () => {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    saveTheme(next);
  };

  const setSerifProse = (v: boolean) => {
    setSerifProseState(v);
    saveSerifPref(v);
  };

  const startNewChat = () => {
    setActiveLocalId(uid("c"));
    setMessages([]);
    setConversationId(null);
    setArtifact(null);
    setSection("chat");
    if (window.innerWidth <= 900) setSidebarOpen(false);
  };

  const handleChatSaved = useCallback((title: string, convId: string | null, msgs: ChatMessage[]) => {
    setChats((prev) => {
      const clean = prev.filter((c) => c.id !== activeLocalId);
      const next: LocalChatRecord[] = [
        { id: activeLocalId, convId, title: title || "New chat", updatedAt: new Date().toISOString(), messages: msgs.slice(-40) },
        ...clean
      ].slice(0, 30);
      saveLocalChats(next);
      return next;
    });
  }, [activeLocalId]);

  const openChat = (c: LocalChatRecord) => {
    setActiveLocalId(c.id);
    setConversationId(c.convId);
    setMessages(c.messages || []);
    setTemporary(false);
    setSection("chat");
    if (window.innerWidth <= 900) setSidebarOpen(false);
  };

  const deleteChat = (id: string) => {
    setChats((prev) => {
      const next = prev.filter((c) => c.id !== id);
      saveLocalChats(next);
      return next;
    });
    if (activeLocalId === id) startNewChat();
  };

  const navigate = (sec: NavSection) => {
    setSection(sec);
    if (window.innerWidth <= 900) setSidebarOpen(false);
  };

  const runInChat = (prompt: string) => {
    setSection("chat");
    setPendingPrompt(prompt);
    if (window.innerWidth <= 900) setSidebarOpen(false);
  };

  const creds = loadCredentials();
  const crUsed = quota?.credits?.used ?? 0;
  const crTotal = quota?.credits?.totalAvailable || quota?.credits?.monthlyAllowance || 60;
  const crPct = crTotal > 0 ? Math.min(100, Math.round((crUsed / crTotal) * 100)) : 0;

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
            <span className="nx-kbd">⌘K</span>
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

          {chats.length > 0 && (
            <div className="nx-nav-group">
              <div className="nx-nav-label">Recent</div>
              {chats.slice(0, 15).map((c) => (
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
          <div className="nx-quota-mini" onClick={() => navigate("settings")} title="View rolling 5h quota & plans">
            <div className="nx-quota-mini-top">
              <span>{quota?.credits?.remaining ?? crTotal} credits left</span>
              <span>{quota?.rolling5h ? `${quota.rolling5h.remaining} / 5h` : "20 / 5h"}</span>
            </div>
            <div className={`nx-progress${crPct > 80 ? " warn" : ""}`}>
              <i style={{ width: `${crPct}%` }} />
            </div>
          </div>

          <div className="nx-profile-row">
            <button className="nx-user-btn" onClick={() => navigate("settings")}>
              <div className="nx-avatar">{(creds.userId || "U").slice(0, 1).toUpperCase()}</div>
              <div className="nx-user-meta">
                <div className="nx-user-name">{creds.userId}</div>
                <div className="nx-user-plan">{quota?.plan || "free"} plan</div>
              </div>
            </button>
            <button className="nx-icon-btn" title="Toggle Dark / Light theme" onClick={toggleTheme}>
              {theme === "dark" ? <Sun size={15} /> : <Moon size={15} />}
            </button>
            <button className={`nx-icon-btn${section === "settings" ? " active" : ""}`} title="Settings & Diagnostics" onClick={() => navigate("settings")}>
              <Settings size={15} />
            </button>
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
            {section === "chat" && (
              <button
                className={`nx-chip${temporary ? " warn" : ""}`}
                onClick={() => setTemporary((t) => !t)}
                title="Temporary chat (skips history & memory)"
              >
                <EyeOff size={12} /> {temporary ? "Temp ON" : "Temp"}
              </button>
            )}
            <button className="nx-icon-btn" title="Search & 72 Superpowers (⌘K)" onClick={() => setPaletteOpen(true)}>
              <Search size={15} />
            </button>
            {!sidebarOpen && (
              <button className="nx-icon-btn" title="Toggle theme" onClick={toggleTheme}>
                {theme === "dark" ? <Sun size={15} /> : <Moon size={15} />}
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
                  serifProse={serifProse}
                  onOpenArtifact={setArtifact}
                  onChatSaved={handleChatSaved}
                  onRefreshQuota={refreshQuota}
                  pendingPrompt={pendingPrompt}
                  clearPendingPrompt={() => setPendingPrompt(null)}
                  toast={toast}
                />
              )}
              {section === "discover" && <DiscoverView toast={toast} />}
              {section === "library" && <LibraryView onOpenArtifact={setArtifact} onUseProject={(id, name) => { setProjectId(id); toast(`Active project: ${name}`, "ok"); navigate("chat"); }} toast={toast} />}
              {section === "automate" && <AutomateView toast={toast} />}
              {section === "studio" && <StudioView initialEditImage={studioEditImage} clearInitialEditImage={() => setStudioEditImage(null)} toast={toast} />}
              {section === "lab" && <ApexLabView onRunInChat={runInChat} toast={toast} />}
              {section === "connect" && <ConnectView toast={toast} />}
              {section === "settings" && (
                <SettingsView
                  quota={quota}
                  onRefreshQuota={refreshQuota}
                  serifProse={serifProse}
                  setSerifProse={setSerifProse}
                  theme={theme}
                  toggleTheme={toggleTheme}
                  toast={toast}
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
