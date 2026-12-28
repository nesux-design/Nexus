import { useEffect, useMemo, useState } from "react";
import {
  Activity, Bell, Brain, Check, Code2, CreditCard, Download, Eye, EyeOff,
  Keyboard, Lock, Palette, Pause, Pencil, Pin, Play, Plus, RefreshCw, RotateCcw, Search, Shield,
  SlidersHorizontal, Sparkles, Square, TerminalSquare, Trash2, User, UserCheck, Volume2, X
} from "lucide-react";
import { api, copyText, downloadTextFile, getJson, loadCredentials, saveCredentials } from "../lib/api";
import {
  type AccentId, type ChatWidthId, type DensityId, type MotionId,
  type NexusPrefs, type ProseFontId, type SearchModeId, type SearchRegionId,
  type SurfaceStyleId, type TerminalApprovalId, type TerminalRuntimeId, type ThemeId,
  buildChatsMarkdown, playCompletionChime, resetPrefs, speakWithPrefs
} from "../lib/prefs";
import type { AuthConfig, AuthUser, ClientCredentials, QuotaSummary, ToastFn } from "../lib/types";
import { AccountPanel } from "../components/AccountPanel";

type SettingsTab =
  | "account"
  | "general"
  | "appearance"
  | "personalization"
  | "memory"
  | "voice"
  | "privacy"
  | "notifications"
  | "terminal"
  | "developer"
  | "plans"
  | "diag"
  | "admin";

interface Props {
  prefs: NexusPrefs;
  updatePrefs: (patch: Partial<NexusPrefs>) => void;
  quota: QuotaSummary | null;
  onRefreshQuota: () => void;
  chats: Array<{ id: string; title: string; updatedAt?: string; messages?: any[] }>;
  onClearLocalChats: () => void;
  sessionId: string;
  toast: ToastFn;
  authUser?: AuthUser | null;
  authConfig?: AuthConfig | null;
  initialTab?: string | null;
  clearInitialTab?: () => void;
  onOpenAuth?: () => void;
  onAuthUserUpdated?: (user: AuthUser) => void;
  onSignOut?: () => void;
}

const CATEGORIES: Array<{ id: SettingsTab; label: string; icon: any; keywords: string }> = [
  { id: "account", label: "Account & Security", icon: UserCheck, keywords: "account login sign in sign out password email google github oauth profile devices sessions revoke delete" },
  { id: "general", label: "General & Chat", icon: SlidersHorizontal, keywords: "language style effort mode enter scroll cache chime artifacts follow up rag web search exa fusion deep fast region india global" },
  { id: "appearance", label: "Appearance", icon: Palette, keywords: "theme dark light oled slate parchment paper accent color font serif mono density width motion glass glassmorphism surface crisp code wrap ligatures timestamps" },
  { id: "personalization", label: "Personalization", icon: User, keywords: "profile name role preset instructions persona hinglish coder designer" },
  { id: "memory", label: "Memory & Dreaming", icon: Brain, keywords: "memory vault list edit search dreaming review inbox auto save sensitive guard health politics religion export clear pin pause" },
  { id: "voice", label: "Voice & Speech", icon: Volume2, keywords: "voice speech tts speed pitch dictation auto read test audio" },
  { id: "privacy", label: "Data & Privacy", icon: Lock, keywords: "privacy incognito temporary training opt out export backup clear session delete chats reset" },
  { id: "notifications", label: "Notifications & Pulse", icon: Bell, keywords: "pulse notifications briefing digest hour mute boost telegram" },
  { id: "terminal", label: "Terminal & Execution", icon: TerminalSquare, keywords: "terminal bash shell python pyodide node packages numpy pandas matplotlib sandbox runner cloud linux approval policy timeout" },
  { id: "developer", label: "Developer & Shortcuts", icon: Code2, keywords: "shortcuts keyboard curl api endpoint credentials user key admin token copy fenced" },
  { id: "plans", label: "Plans & Usage", icon: CreditCard, keywords: "billing plans quota rolling 5h weekly credits pricing" },
  { id: "diag", label: "Live Diagnostics", icon: Activity, keywords: "health self test diagnostics bindings latency json" },
  { id: "admin", label: "Admin & Security", icon: Shield, keywords: "admin security audit events token issue revoke credits flags" }
];

const THEMES: Array<{ id: ThemeId; name: string; desc: string; bg: string; surface: string; ink: string }> = [
  { id: "obsidian", name: "Obsidian Dark", desc: "Calm neutral dark", bg: "#0c0c0e", surface: "#17171b", ink: "#f4f4f5" },
  { id: "oled", name: "Midnight OLED", desc: "Pure #000 contrast", bg: "#000000", surface: "#111115", ink: "#fafafa" },
  { id: "slate", name: "Slate Coder", desc: "Cool blue-grey", bg: "#0d121a", surface: "#182230", ink: "#eef2f6" },
  { id: "parchment", name: "Warm Parchment", desc: "Soft reading light", bg: "#faf9f6", surface: "#f0ede5", ink: "#18181b" },
  { id: "paper", name: "Studio Paper", desc: "Crisp white UI", bg: "#f8fafc", surface: "#ffffff", ink: "#0f172a" },
  { id: "system", name: "Follow System", desc: "Matches OS theme", bg: "linear-gradient(135deg,#0c0c0e 50%,#faf9f6 50%)", surface: "#52525b", ink: "#ffffff" }
];

const ACCENTS: Array<{ id: AccentId; name: string; hex: string }> = [
  { id: "terracotta", name: "Terracotta", hex: "#d97757" },
  { id: "emerald", name: "Emerald", hex: "#10b981" },
  { id: "sapphire", name: "Sapphire", hex: "#3b82f6" },
  { id: "amber", name: "Amber", hex: "#f59e0b" },
  { id: "rose", name: "Rose", hex: "#f43f5e" },
  { id: "mono", name: "Mono", hex: "#a1a1aa" }
];

const ROLE_PRESETS: Array<{ label: string; about: string; style: string }> = [
  {
    label: "Staff Engineer",
    about: "Senior full-stack engineer focused on performance, security, and clean architecture.",
    style: "Lead with exact working code and trade-offs. Skip fluff, cite edge cases, and keep explanations crisp."
  },
  {
    label: "UI/UX Designer",
    about: "Product designer caring deeply about typography, spacing, motion, and accessibility.",
    style: "Think in visual hierarchy, micro-interactions, design tokens, and responsive ergonomics. Give concrete CSS values."
  },
  {
    label: "Startup Founder",
    about: "Building and shipping a lean consumer AI product in India.",
    style: "Focus on ROI, unit economics, shipping speed, distribution, and crisp bullet takeaways."
  },
  {
    label: "Hinglish Buddy",
    about: "Prefer natural conversational Hinglish (Roman script).",
    style: "Reply in crisp, friendly Hinglish with structured bullets and practical examples."
  },
  {
    label: "Exam Tutor",
    about: "Preparing for technical interviews and competitive exams.",
    style: "Explain step by step from first principles, highlight common mistakes, and end with 2 quick practice checks."
  }
];

const SHORTCUTS = [
  { keys: ["⌘ / Ctrl", "K"], desc: "Open Command Palette & 72+ Tools" },
  { keys: ["⌘ / Ctrl", ","], desc: "Open Settings Control Center" },
  { keys: ["⌘ / Ctrl", "B"], desc: "Toggle Sidebar" },
  { keys: ["Alt", "N"], desc: "Start a New Chat" },
  { keys: ["⌘ / Ctrl", "/"], desc: "Focus Message Composer" },
  { keys: ["Esc"], desc: "Close Palette or Artifact Pane" },
  { keys: ["Shift", "Enter"], desc: "Insert Newline in Composer" }
];

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label || "Toggle setting"}
      className={`nx-switch${checked ? " on" : ""}`}
      onClick={() => onChange(!checked)}
    >
      <span className="nx-switch-thumb" />
    </button>
  );
}

function SettingRow({ title, desc, children }: { title: string; desc?: string; children: React.ReactNode }) {
  return (
    <div className="nx-set-row">
      <div className="nx-set-meta">
        <div className="nx-set-title">{title}</div>
        {desc && <div className="nx-set-desc">{desc}</div>}
      </div>
      <div className="nx-set-control">{children}</div>
    </div>
  );
}

export function SettingsView({
  prefs, updatePrefs, quota, onRefreshQuota, chats, onClearLocalChats, sessionId, toast,
  authUser = null, authConfig = null, initialTab = null, clearInitialTab, onOpenAuth, onAuthUserUpdated, onSignOut
}: Props) {
  const [tab, setTab] = useState<SettingsTab>(
    initialTab === "account" ? "account" : "general"
  );
  const [filter, setFilter] = useState("");
  const [creds, setCreds] = useState<ClientCredentials>(loadCredentials());
  const [showKey, setShowKey] = useState(false);
  const [showAdm, setShowAdm] = useState(false);

  useEffect(() => {
    if (initialTab && CATEGORIES.some((c) => c.id === initialTab)) {
      setTab(initialTab as SettingsTab);
      clearInitialTab?.();
    }
  }, [initialTab, clearInitialTab]);

  // Personalization (backend synced)
  const [customInstr, setCustomInstr] = useState("");
  const [instrBusy, setInstrBusy] = useState(false);

  // Memory Settings (backend synced)
  const [memCfg, setMemCfg] = useState({
    enabled: true,
    autoSave: true,
    dreamingEnabled: true,
    dreamingMode: "auto",
    dreamIntervalHours: 12,
    allowSensitive: false,
    blockedCategories: ["credentials", "financial_secret", "govt_id", "health", "politics", "religion"]
  });
  const [memBusy, setMemBusy] = useState(false);
  const [memories, setMemories] = useState<Array<{ id: string; fact: string; category?: string; pinned?: boolean; paused?: boolean; source?: string; previousFact?: string; updatedAt?: string; savedAt?: string }>>([]);
  const [memLimit, setMemLimit] = useState<number>(50);
  const [memSearch, setMemSearch] = useState("");
  const [memCatFilter, setMemCatFilter] = useState("all");
  const [newMemText, setNewMemText] = useState("");
  const [editingMemId, setEditingMemId] = useState<string | null>(null);
  const [editingMemText, setEditingMemText] = useState("");
  const [vaultLoading, setVaultLoading] = useState(false);
  const [dreamStatus, setDreamStatus] = useState<{ lastRunAt?: string | null; pending?: any[]; latestReport?: any } | null>(null);
  const [confirmClearMem, setConfirmClearMem] = useState(false);
  const [confirmClearChats, setConfirmClearChats] = useState(false);
  const [confirmResetPrefs, setConfirmResetPrefs] = useState(false);

  // Voice
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);

  // Pulse Settings (backend synced)
  const [pulseCfg, setPulseCfg] = useState({ enabled: true, deliveryHourIst: 7, maxCards: 4, muteTopics: "", boostTopics: "" });
  const [tgStatus, setTgStatus] = useState<any>(null);
  const [termStatus, setTermStatus] = useState<any>(null);
  const [notifPerm, setNotifPerm] = useState<string>(() => (typeof Notification !== "undefined" ? Notification.permission : "unsupported"));

  // Diagnostics & Admin
  const [selfTest, setSelfTest] = useState<any>(null);
  const [health, setHealth] = useState<any>(null);
  const [adminOut, setAdminOut] = useState("");
  const [targetUser, setTargetUser] = useState("");
  const [grantAmt, setGrantAmt] = useState("100");
  const [revokeJti, setRevokeJti] = useState("");
  const [busy, setBusy] = useState(false);

  // S-Tier Controls (BYOK, Spend Cap, Banked Resets)
  const [sTier, setSTier] = useState<any>(null);
  const [spendCapDraft, setSpendCapDraft] = useState<number>(0);
  const [byokProvider, setByokProvider] = useState("gemini");
  const [byokKeyDraft, setByokKeyDraft] = useState("");
  const [byokBusy, setByokBusy] = useState(false);

  const loadSTier = async () => {
    try {
      const d = await api({ action: "s_tier_status" });
      if (d?.success) {
        setSTier(d);
        setSpendCapDraft(Number(d.spendCapInr || 0));
      }
    } catch {}
  };

  const loadTerminalStatus = async () => {
    try {
      const d = await api({ action: "terminal_status" });
      if (d?.success) setTermStatus(d);
    } catch {}
  };

  const loadMemoryVault = async () => {
    setVaultLoading(true);
    const [mRes, dRes] = await Promise.all([
      api({ action: "memory_list" }),
      api({ action: "dream_status" })
    ]);
    if (Array.isArray(mRes?.memories)) setMemories(mRes.memories);
    if (mRes?.limit != null) setMemLimit(mRes.limit === Infinity || mRes.limit === null ? 9999 : Number(mRes.limit) || 50);
    if (dRes && dRes.success !== false) setDreamStatus(dRes);
    setVaultLoading(false);
  };

  useEffect(() => {
    setCustomInstr("");
    void loadTerminalStatus();
    void loadSTier();
    api({ action: "get_custom_instructions" })
      .then((d) => {
        const val = typeof d.customInstructions === "string" ? d.customInstructions : (typeof d.instructions === "string" ? d.instructions : "");
        setCustomInstr(val || "");
      })
      .catch(() => {});
    api({ action: "memory_settings_get" })
      .then((d) => {
        if (d?.settings && typeof d.settings === "object") setMemCfg((prev) => ({ ...prev, ...d.settings }));
      })
      .catch(() => {});
    api({ action: "telegram_bot_status" })
      .then((d) => setTgStatus(d))
      .catch(() => {});
    if (tab === "memory") void loadMemoryVault();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authUser?.id]);

  useEffect(() => {
    if (tab === "memory") void loadMemoryVault();
    if (tab === "plans" || tab === "developer") void loadSTier();
  }, [tab]);

  useEffect(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const loadV = () => setVoices(window.speechSynthesis.getVoices() || []);
    loadV();
    window.speechSynthesis.onvoiceschanged = loadV;
    return () => { window.speechSynthesis.onvoiceschanged = null; };
  }, []);

  const visibleTabs = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return CATEGORIES;
    return CATEGORIES.filter((c) => `${c.label} ${c.keywords}`.toLowerCase().includes(q));
  }, [filter]);

  useEffect(() => {
    if (visibleTabs.length && !visibleTabs.some((t) => t.id === tab)) {
      setTab(visibleTabs[0].id);
    }
  }, [visibleTabs, tab]);

  const saveMemCfg = async (patch: Partial<typeof memCfg>) => {
    const next = { ...memCfg, ...patch };
    setMemCfg(next);
    setMemBusy(true);
    const d = await api({ action: "memory_settings_update", ...next });
    setMemBusy(false);
    if (d?.success !== false) toast("Memory preference saved", "ok");
    else toast(d?.error || "Could not update memory settings", "err");
  };

  const toggleBlockedCat = (cat: string) => {
    const set = new Set(memCfg.blockedCategories || []);
    if (set.has(cat)) set.delete(cat); else set.add(cat);
    void saveMemCfg({ blockedCategories: Array.from(set) });
  };

  const savePulseCfg = async () => {
    const d = await api({
      action: "pulse_settings",
      enabled: pulseCfg.enabled,
      deliveryHourIst: Number(pulseCfg.deliveryHourIst) || 7,
      maxCards: Number(pulseCfg.maxCards) || 4,
      muteTopics: pulseCfg.muteTopics.split(",").map((x) => x.trim()).filter(Boolean),
      boostTopics: pulseCfg.boostTopics.split(",").map((x) => x.trim()).filter(Boolean)
    });
    toast(d?.success !== false ? "Pulse preferences saved" : d?.error || "Failed", d?.success !== false ? "ok" : "err");
  };

  const saveInstructions = async (overrideText?: string) => {
    const text = (overrideText ?? customInstr).trim();
    setInstrBusy(true);
    const d = await api({ action: "set_custom_instructions", instructions: text });
    setInstrBusy(false);
    toast(d?.success !== false ? "Custom instructions saved" : d?.error || "Save failed", d?.success !== false ? "ok" : "err");
  };

  const runSelfTest = async () => {
    setBusy(true);
    const [h, st] = await Promise.all([
      getJson("/health").catch((e) => ({ success: false, error: e?.message || "Health check failed" })),
      api({ action: "self_test" })
    ]);
    setHealth(h);
    setSelfTest(st);
    setBusy(false);
    toast(st?.success === false ? (st.error || "Self-test failed") : "Live diagnostics complete", st?.success === false ? "err" : "ok");
  };

  const meterPct = (used = 0, limit = 1) => (limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0);
  const rawTests = selfTest?.tests || selfTest?.checks || selfTest?.results;
  const checks: Array<{ name: string; ok: boolean; detail?: string }> = Array.isArray(rawTests)
    ? rawTests.map((c: any) => ({ name: c.name || c.id || "probe", ok: !!c.ok, detail: c.detail || c.error || undefined }))
    : [];
  const passedCount = selfTest?.summary?.passed ?? selfTest?.passed ?? checks.filter((c) => c.ok).length;
  const totalCount = selfTest?.summary?.total ?? selfTest?.total ?? checks.length;
  const curlSnippet = `curl -X POST https://nexus-a1.apikeyakhilka.workers.dev/api \\\n  -H "Content-Type: application/json" \\\n  -H "X-API-Key: ${creds.apiKey || "YOUR_KEY"}" \\\n  -H "X-User-ID: ${creds.userId || "studio-user"}" \\\n  -H "X-Session-ID: dev-1" \\\n  -d '{"action":"chat","message":"Hello NEXUS!"}'`;

  return (
    <div className="nx-page">
      <div className="nx-page-inner" style={{ maxWidth: 1120 }}>
        <div className="nx-page-header">
          <div>
            <h1 className="nx-page-title">Settings</h1>
            <p className="nx-page-desc">Full control center for designers, coders &amp; power users — appearance, AI behavior, memory, voice, privacy &amp; dev tools.</p>
          </div>
          <span className="nx-badge ok">Auto-saved</span>
        </div>

        <div className="nx-settings-layout">
          {/* Left Category Rail */}
          <aside className="nx-settings-rail">
            <div className="nx-row-nowrap" style={{ position: "relative" }}>
              <Search size={13} style={{ position: "absolute", left: 10, color: "var(--text-muted)", pointerEvents: "none" }} />
              <input
                className="nx-input"
                style={{ paddingLeft: 30, fontSize: 12.5, paddingBlock: 7 }}
                placeholder="Search settings…"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
            </div>
            <nav className="nx-settings-nav" aria-label="Settings categories">
              {visibleTabs.map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  className={`nx-settings-nav-btn${tab === id ? " active" : ""}`}
                  onClick={() => setTab(id)}
                >
                  <Icon size={15} strokeWidth={1.75} />
                  <span>{label}</span>
                </button>
              ))}
              {!visibleTabs.length && <div className="nx-muted" style={{ padding: "10px 8px", fontSize: 12 }}>No matching settings</div>}
            </nav>
          </aside>

          {/* Right Settings Content */}
          <div className="nx-settings-body" key={tab}>
            {tab === "account" && (
              <AccountPanel
                authUser={authUser}
                authConfig={authConfig}
                onOpenAuth={() => onOpenAuth?.()}
                onUserUpdated={(u) => onAuthUserUpdated?.(u)}
                onSignOut={() => onSignOut?.()}
                toast={toast}
              />
            )}
            {tab === "general" && (
              <div className="nx-col" style={{ gap: 14 }}>
                <div className="nx-panel">
                  <h3><SlidersHorizontal size={15} color="var(--accent)" /> AI Defaults</h3>
                  <SettingRow title="Default Language" desc="Preferred reply language across new chats">
                    <select className="nx-select" value={prefs.defaultLanguage} onChange={(e) => { updatePrefs({ defaultLanguage: e.target.value }); toast("Default language updated", "ok"); }}>
                      <option value="auto">Auto Detect</option>
                      <option value="en">English</option>
                      <option value="hinglish">Hinglish (Roman)</option>
                      <option value="hi">Hindi (हिन्दी)</option>
                      <option value="ta">Tamil</option>
                      <option value="te">Telugu</option>
                      <option value="bn">Bengali</option>
                      <option value="mr">Marathi</option>
                      <option value="gu">Gujarati</option>
                      <option value="es">Spanish</option>
                      <option value="fr">French</option>
                      <option value="ja">Japanese</option>
                    </select>
                  </SettingRow>
                  <SettingRow title="Base Style & Tone" desc="Applied automatically to every new message">
                    <select className="nx-select" value={prefs.defaultStyle} onChange={(e) => { updatePrefs({ defaultStyle: e.target.value as any }); toast("Base style updated", "ok"); }}>
                      <option value="normal">Balanced (Default)</option>
                      <option value="concise">Concise &amp; Direct</option>
                      <option value="explanatory">Explanatory Tutor</option>
                      <option value="formal">Formal Executive</option>
                      <option value="developer">Developer / Staff Eng</option>
                      <option value="study">Study Notes Mode</option>
                    </select>
                  </SettingRow>
                  <SettingRow title="Default Thinking Effort" desc="Higher effort adds deeper multi-step reasoning">
                    <div className="nx-seg">
                      {(["low", "medium", "high", "xhigh"] as const).map((lv) => (
                        <button key={lv} className={`nx-seg-btn${prefs.defaultEffort === lv ? " active" : ""}`} onClick={() => updatePrefs({ defaultEffort: lv })}>{lv}</button>
                      ))}
                    </div>
                  </SettingRow>
                  <SettingRow title="Default Chat Mode" desc="Starting mode when you open a fresh chat">
                    <select className="nx-select" value={prefs.defaultMode} onChange={(e) => updatePrefs({ defaultMode: e.target.value as any })}>
                      <option value="chat">Auto (Smart Router)</option>
                      <option value="big_brain">Think (Deep Verify)</option>
                      <option value="deeper_search">Deep Search (Web + Pulse)</option>
                      <option value="deep_research">Research Report</option>
                      <option value="council">4-Agent Council</option>
                    </select>
                  </SettingRow>
                  <SettingRow title="Web Search Engine Mode" desc="Fusion runs multi-source parallel search; Deep also reads the top webpage in full">
                    <div className="nx-seg">
                      {(["fast", "fusion", "deep"] as SearchModeId[]).map((sm) => (
                        <button key={sm} className={`nx-seg-btn${prefs.searchMode === sm ? " active" : ""}`} onClick={() => { updatePrefs({ searchMode: sm }); toast(`Web search: ${sm}`, "ok"); }}>{sm}</button>
                      ))}
                    </div>
                  </SettingRow>
                  <SettingRow title="Search Region & News Locale" desc="Prioritize India-first news & education portals or global English sources">
                    <div className="nx-seg">
                      {(["in", "global"] as SearchRegionId[]).map((reg) => (
                        <button key={reg} className={`nx-seg-btn${prefs.searchRegion === reg ? " active" : ""}`} onClick={() => { updatePrefs({ searchRegion: reg }); toast(`Search region: ${reg === "in" ? "India" : "Global"}`, "ok"); }}>
                          {reg === "in" ? "India" : "Global"}
                        </button>
                      ))}
                    </div>
                  </SettingRow>
                </div>

                <div className="nx-panel">
                  <h3>Chat Experience</h3>
                  <SettingRow title="Enter to Send" desc="Turn off for Ctrl/⌘+Enter send (great for multi-line coding prompts)">
                    <Toggle checked={prefs.enterToSend} onChange={(v) => updatePrefs({ enterToSend: v })} label="Enter to send" />
                  </SettingRow>
                  <SettingRow title="Auto-Open Artifacts" desc="Slide open HTML, slides & SVG apps automatically in split view">
                    <Toggle checked={prefs.autoOpenArtifacts} onChange={(v) => updatePrefs({ autoOpenArtifacts: v })} label="Auto-open artifacts" />
                  </SettingRow>
                  <SettingRow title="Expand Thinking Steps by Default" desc="Always show reasoning progress timeline without clicking">
                    <Toggle checked={prefs.expandThinking} onChange={(v) => updatePrefs({ expandThinking: v })} label="Expand thinking steps" />
                  </SettingRow>
                  <SettingRow title="Auto-Scroll While Streaming" desc="Keep the newest streamed tokens in view">
                    <Toggle checked={prefs.autoScrollStream} onChange={(v) => updatePrefs({ autoScrollStream: v })} label="Auto-scroll" />
                  </SettingRow>
                  <SettingRow title="Show Follow-Up Chips" desc="Display smart next-question chips under answers">
                    <Toggle checked={prefs.showFollowUps} onChange={(v) => updatePrefs({ showFollowUps: v })} label="Show follow-up chips" />
                  </SettingRow>
                  <SettingRow title="Enable RAG Docs by Default" desc="Search your indexed files automatically in new chats">
                    <Toggle checked={prefs.defaultRag} onChange={(v) => updatePrefs({ defaultRag: v })} label="Default RAG" />
                  </SettingRow>
                  <SettingRow title="Smart Response Cache" desc="Speed up repeated non-personal queries">
                    <Toggle checked={prefs.useResponseCache} onChange={(v) => updatePrefs({ useResponseCache: v })} label="Response cache" />
                  </SettingRow>
                  <SettingRow title="Completion Sound Chime" desc="Play a gentle harmonic tone when long replies finish">
                    <div className="nx-row-nowrap" style={{ gap: 8 }}>
                      <button className="nx-btn sm" onClick={() => { playCompletionChime(); toast("Played chime", "info"); }}>Test</button>
                      <Toggle checked={prefs.completionChime} onChange={(v) => updatePrefs({ completionChime: v })} label="Completion chime" />
                    </div>
                  </SettingRow>
                </div>
              </div>
            )}

            {tab === "appearance" && (
              <div className="nx-col" style={{ gap: 14 }}>
                <div className="nx-panel">
                  <h3><Palette size={15} color="var(--accent)" /> Theme</h3>
                  <div className="nx-theme-grid">
                    {THEMES.map((t) => (
                      <button
                        key={t.id}
                        className={`nx-theme-card${prefs.theme === t.id ? " active" : ""}`}
                        onClick={() => { updatePrefs({ theme: t.id }); toast(`Theme: ${t.name}`, "ok"); }}
                      >
                        <div className="nx-theme-preview" style={{ background: t.bg }}>
                          <span style={{ background: t.surface, borderColor: "rgba(128,128,128,0.28)" }} />
                          <i style={{ background: t.ink }} />
                        </div>
                        <div style={{ fontWeight: 600, fontSize: 12.8 }}>{t.name}</div>
                        <div className="nx-muted" style={{ fontSize: 11 }}>{t.desc}</div>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="nx-panel">
                  <h3>Accent Color</h3>
                  <div className="nx-row" style={{ gap: 10 }}>
                    {ACCENTS.map((a) => (
                      <button
                        key={a.id}
                        className={`nx-swatch${prefs.accent === a.id ? " active" : ""}`}
                        onClick={() => { updatePrefs({ accent: a.id }); toast(`Accent: ${a.name}`, "ok"); }}
                        title={a.name}
                      >
                        <span style={{ background: a.hex }} />
                        <em>{a.name}</em>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="nx-panel">
                  <h3>Surface Style &amp; Glassmorphism</h3>
                  <p className="nx-muted" style={{ margin: 0, fontSize: 12.5 }}>Translucent frosted chrome applies only to floating bars, menus &amp; overlays — message text stays 100% crisp and high-contrast.</p>
                  <div className="nx-surface-preview">
                    {([
                      { id: "glass" as SurfaceStyleId, name: "Subtle Glass", desc: "Frosted translucent chrome + hairline sheen" },
                      { id: "crisp" as SurfaceStyleId, name: "Crisp Solid", desc: "Ultra-clean opaque flat surfaces" }
                    ]).map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        className={`nx-surface-card${prefs.surfaceStyle === s.id ? " active" : ""}`}
                        onClick={() => { updatePrefs({ surfaceStyle: s.id }); toast(`Surface: ${s.name}`, "ok"); }}
                      >
                        <div className="nx-surface-demo">
                          <div className={`nx-surface-demo-bar ${s.id}`}><i /><b /></div>
                        </div>
                        <div style={{ fontWeight: 600, fontSize: 12.8 }}>{s.name}</div>
                        <div className="nx-muted" style={{ fontSize: 11 }}>{s.desc}</div>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="nx-panel">
                  <h3>Typography, Layout &amp; Motion</h3>
                  <SettingRow title="Response Font" desc="Choose your ideal reading voice across prose replies">
                    <div className="nx-seg">
                      {(["sans", "serif", "mono"] as ProseFontId[]).map((f) => (
                        <button key={f} className={`nx-seg-btn${prefs.proseFont === f ? " active" : ""}`} onClick={() => updatePrefs({ proseFont: f })}>
                          {f === "sans" ? "Sans" : f === "serif" ? "Serif" : "Mono"}
                        </button>
                      ))}
                    </div>
                  </SettingRow>
                  <SettingRow title="UI Density & Font Size" desc="Adjust comfortable reading scale across chat & panels">
                    <div className="nx-seg">
                      {(["compact", "comfortable", "spacious"] as DensityId[]).map((d) => (
                        <button key={d} className={`nx-seg-btn${prefs.density === d ? " active" : ""}`} onClick={() => updatePrefs({ density: d })}>{d}</button>
                      ))}
                    </div>
                  </SettingRow>
                  <SettingRow title="Chat Reading Width" desc="Wider canvas helps coders read tables & diffs side-by-side">
                    <div className="nx-seg">
                      {(["focused", "wide", "full"] as ChatWidthId[]).map((w) => (
                        <button key={w} className={`nx-seg-btn${prefs.chatWidth === w ? " active" : ""}`} onClick={() => updatePrefs({ chatWidth: w })}>{w}</button>
                      ))}
                    </div>
                  </SettingRow>
                  <SettingRow title="Animation Feel" desc="Control transitions across views, drawers & menus">
                    <div className="nx-seg">
                      {(["normal", "snappy", "reduced"] as MotionId[]).map((m) => (
                        <button key={m} className={`nx-seg-btn${prefs.motion === m ? " active" : ""}`} onClick={() => updatePrefs({ motion: m })}>{m}</button>
                      ))}
                    </div>
                  </SettingRow>
                  <SettingRow title="Wrap Long Code Lines" desc="Prevent horizontal scrolling in code blocks">
                    <Toggle checked={prefs.codeWrap} onChange={(v) => updatePrefs({ codeWrap: v })} label="Wrap code lines" />
                  </SettingRow>
                  <SettingRow title="Code Font Ligatures" desc="Render clean =>, !==, >= programming ligatures">
                    <Toggle checked={prefs.codeLigatures} onChange={(v) => updatePrefs({ codeLigatures: v })} label="Code ligatures" />
                  </SettingRow>
                  <SettingRow title="Show Message Timestamps" desc="Display time beside assistant replies">
                    <Toggle checked={prefs.showTimestamps} onChange={(v) => updatePrefs({ showTimestamps: v })} label="Show timestamps" />
                  </SettingRow>
                  <SettingRow title="Show NEXUS Tier Badge" desc="Show NEXUS Core / Fast / Pro indicator above replies">
                    <Toggle checked={prefs.showModelTier} onChange={(v) => updatePrefs({ showModelTier: v })} label="Show tier badge" />
                  </SettingRow>
                  <div className="nx-item-card" style={{ fontFamily: "var(--prose-font)", lineHeight: 1.65 }}>
                    <div className="nx-muted" style={{ fontFamily: "var(--font-sans)", fontSize: 11, textTransform: "uppercase", letterSpacing: "0.06em" }}>Live Preview</div>
                    <div>Good typography, crisp contrast, and calm motion make every answer effortless to read — whether designing interfaces or shipping TypeScript.</div>
                  </div>
                </div>
              </div>
            )}

            {tab === "personalization" && (
              <div className="nx-col" style={{ gap: 14 }}>
                <div className="nx-panel">
                  <h3><User size={15} color="var(--accent)" /> Profile &amp; Quick Presets</h3>
                  <div className="nx-grid-2">
                    <label className="nx-col" style={{ gap: 4 }}>
                      <span className="nx-muted">Display Name</span>
                      <input className="nx-input" placeholder="e.g. Akhil" value={prefs.displayName} onChange={(e) => updatePrefs({ displayName: e.target.value })} />
                    </label>
                    <label className="nx-col" style={{ gap: 4 }}>
                      <span className="nx-muted">What do you do?</span>
                      <select className="nx-select" style={{ width: "100%" }} value={prefs.userRole} onChange={(e) => updatePrefs({ userRole: e.target.value })}>
                        <option value="">Select role…</option>
                        <option value="Software Engineer">Software Engineer</option>
                        <option value="UI/UX Designer">UI/UX Designer</option>
                        <option value="Startup Founder">Startup Founder</option>
                        <option value="Student">Student</option>
                        <option value="Researcher">Researcher</option>
                        <option value="Creator / Writer">Creator / Writer</option>
                      </select>
                    </label>
                  </div>
                  <div className="nx-col" style={{ gap: 6 }}>
                    <span className="nx-muted">One-click persona presets</span>
                    <div className="nx-row" style={{ gap: 6 }}>
                      {ROLE_PRESETS.map((p) => (
                        <button key={p.label} className="nx-chip" onClick={() => {
                          const merged = `About me: ${p.about}\nHow to respond: ${p.style}`;
                          setCustomInstr(merged);
                          updatePrefs({ customAbout: p.about, customStyleNote: p.style });
                          toast(`Loaded ${p.label} preset — click Save`, "info");
                        }}>
                          <Sparkles size={11} color="var(--accent)" /> {p.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="nx-panel">
                  <h3>Custom Instructions (Synced to Cloud)</h3>
                  <p className="nx-muted" style={{ margin: 0 }}>Applies globally across your account on Web &amp; Android (up to 2,000 characters).</p>
                  <textarea
                    className="nx-textarea"
                    rows={6}
                    maxLength={2000}
                    placeholder="e.g. I am a designer and coder building NEXUS AI. Reply in crisp Hinglish, prefer working code over theory, and suggest edge cases."
                    value={customInstr}
                    onChange={(e) => setCustomInstr(e.target.value)}
                  />
                  <div className="nx-row" style={{ justifyContent: "space-between" }}>
                    <span className="nx-muted">{customInstr.length} / 2000 chars</span>
                    <div className="nx-row" style={{ gap: 8 }}>
                      <button className="nx-btn sm" onClick={() => { setCustomInstr(""); void saveInstructions(""); }}>Clear</button>
                      <button className="nx-btn primary sm" disabled={instrBusy} onClick={() => void saveInstructions()}>
                        {instrBusy ? "Saving…" : "Save Instructions"}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {tab === "memory" && (() => {
              const filteredMems = memories
                .filter((m) => memCatFilter === "all" || String(m.category || "fact").toLowerCase() === memCatFilter)
                .filter((m) => !memSearch.trim() || `${m.fact} ${m.category || ""} ${m.source || ""}`.toLowerCase().includes(memSearch.trim().toLowerCase()))
                .slice()
                .sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || String(b.updatedAt || b.savedAt || "").localeCompare(String(a.updatedAt || a.savedAt || "")));
              const pendingDream = Array.isArray(dreamStatus?.pending) ? dreamStatus!.pending! : [];
              const latestReport = dreamStatus?.latestReport;
              const usedPct = memLimit >= 9000 ? 0 : Math.min(100, Math.round((memories.length / Math.max(memLimit, 1)) * 100));

              const addMemoryItem = async () => {
                const fact = newMemText.trim();
                if (!fact) return;
                setMemBusy(true);
                const d = await api({ action: "memory_save", fact });
                setMemBusy(false);
                if (d?.success) {
                  setNewMemText("");
                  toast(d.updated ? `Updated memory (replaced old fact)` : (d.deduplicated ? "Already remembered" : "Saved to Memory Vault"), "ok");
                  void loadMemoryVault();
                } else {
                  toast(d?.error || "Could not save memory", "err");
                }
              };

              const updateMemoryItem = async (id: string, patch: Record<string, any>, msg: string) => {
                setMemBusy(true);
                const d = await api({ action: "memory_update", memoryId: id, ...patch });
                setMemBusy(false);
                if (d?.success !== false) {
                  if (patch.fact !== undefined) setEditingMemId(null);
                  toast(msg, "ok");
                  void loadMemoryVault();
                } else {
                  toast(d?.error || "Update failed", "err");
                }
              };

              const deleteMemoryItem = async (id: string) => {
                setMemBusy(true);
                const d = await api({ action: "memory_forget", memoryId: id });
                setMemBusy(false);
                if (d?.success !== false) {
                  toast("Memory forgotten", "ok");
                  void loadMemoryVault();
                } else {
                  toast(d?.error || "Delete failed", "err");
                }
              };

              const reviewDream = async (candidateId: string, decision: "approve" | "dismiss") => {
                setMemBusy(true);
                const d = await api({ action: "dream_review", candidateId, decision });
                setMemBusy(false);
                if (d?.success !== false) {
                  toast(decision === "approve" ? "Added to Memory Vault" : "Candidate dismissed", "ok");
                  void loadMemoryVault();
                } else {
                  toast(d?.error || "Review failed", "err");
                }
              };

              return (
              <div className="nx-col" style={{ gap: 14 }}>
                <div className="nx-panel">
                  <div className="nx-row" style={{ justifyContent: "space-between", alignItems: "center" }}>
                    <h3><Brain size={15} color="var(--accent)" /> Live Memory Vault</h3>
                    <div className="nx-row-nowrap" style={{ gap: 6 }}>
                      <span className="nx-badge">{memories.length}{memLimit < 9000 ? ` / ${memLimit}` : ""} saved</span>
                      <button className="nx-icon-btn" title="Refresh vault" onClick={() => void loadMemoryVault()} disabled={vaultLoading}>
                        <RefreshCw size={13} />
                      </button>
                    </div>
                  </div>
                  {memLimit < 9000 && (
                    <div className="nx-meter" aria-label="Memory capacity"><span style={{ width: `${usedPct}%` }} /></div>
                  )}
                  <div className="nx-mem-add-row">
                    <input
                      className="nx-input"
                      placeholder="Add a durable fact (e.g. I live in Bangalore, prefer crisp Hinglish)…"
                      value={newMemText}
                      onChange={(e) => setNewMemText(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") void addMemoryItem(); }}
                    />
                    <button className="nx-btn primary sm" disabled={memBusy || !newMemText.trim()} onClick={() => void addMemoryItem()}>
                      <Plus size={13} /> Add
                    </button>
                  </div>
                  <div className="nx-row" style={{ justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                    <div className="nx-row" style={{ gap: 5, flexWrap: "wrap" }}>
                      {(["all", "profile", "preference", "project", "goal", "fact"] as const).map((cat) => (
                        <button key={cat} type="button" className={`nx-chip${memCatFilter === cat ? " active" : ""}`} style={{ textTransform: "capitalize" }} onClick={() => setMemCatFilter(cat)}>
                          {cat}
                        </button>
                      ))}
                    </div>
                    <input
                      className="nx-input nx-mem-filter-input"
                      style={{ maxWidth: 190, fontSize: 12.2, paddingBlock: 5 }}
                      placeholder="Filter memories…"
                      value={memSearch}
                      onChange={(e) => setMemSearch(e.target.value)}
                    />
                  </div>
                  <div className="nx-mem-list">
                    {vaultLoading && !memories.length && (
                      <div className="nx-muted" style={{ fontSize: 12.5, padding: "10px 2px" }}>Loading Memory Vault…</div>
                    )}
                    {!vaultLoading && !filteredMems.length && (
                      <div className="nx-item-card nx-muted" style={{ fontSize: 12.5 }}>
                        {memories.length ? "No memories match this filter." : "Your Memory Vault is empty. Tell NEXUS facts in chat or add one above — contradictory updates (like moving cities) automatically update in place."}
                      </div>
                    )}
                    {filteredMems.map((m) => (
                      <div key={m.id} className={`nx-mem-card${m.pinned ? " pinned" : ""}${m.paused ? " paused" : ""}`}>
                        {editingMemId === m.id ? (
                          <div className="nx-row-nowrap" style={{ gap: 6 }}>
                            <input
                              className="nx-input"
                              style={{ flex: 1, fontSize: 13 }}
                              value={editingMemText}
                              onChange={(e) => setEditingMemText(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") void updateMemoryItem(m.id, { fact: editingMemText.trim() }, "Memory updated");
                                if (e.key === "Escape") setEditingMemId(null);
                              }}
                              autoFocus
                            />
                            <button className="nx-btn sm primary" onClick={() => void updateMemoryItem(m.id, { fact: editingMemText.trim() }, "Memory updated")}><Check size={12} /> Save</button>
                            <button className="nx-icon-btn" onClick={() => setEditingMemId(null)} title="Cancel"><X size={13} /></button>
                          </div>
                        ) : (
                          <div className="nx-mem-card-text">{m.fact}</div>
                        )}
                        <div className="nx-mem-card-foot">
                          <div className="nx-row" style={{ gap: 5 }}>
                            <span className="nx-badge" style={{ textTransform: "capitalize" }}>{m.category || "fact"}</span>
                            {m.source && <span className="nx-badge">{m.source}</span>}
                            {m.pinned && <span className="nx-badge accent">pinned</span>}
                            {m.paused && <span className="nx-badge">paused</span>}
                            {m.previousFact && (
                              <span className="nx-badge ok" title={`Previously: ${m.previousFact}`}>updated</span>
                            )}
                          </div>
                          <div className="nx-mem-actions">
                            <button className="nx-icon-btn" title={m.pinned ? "Unpin memory" : "Pin memory (always active)"} onClick={() => void updateMemoryItem(m.id, { pinned: !m.pinned }, m.pinned ? "Unpinned" : "Pinned")}>
                              <Pin size={12} color={m.pinned ? "var(--accent)" : undefined} />
                            </button>
                            <button className="nx-icon-btn" title={m.paused ? "Resume memory" : "Pause memory"} onClick={() => void updateMemoryItem(m.id, { paused: !m.paused }, m.paused ? "Resumed" : "Paused")}>
                              <Pause size={12} color={m.paused ? "var(--warn)" : undefined} />
                            </button>
                            <button className="nx-icon-btn" title="Edit memory" onClick={() => { setEditingMemId(m.id); setEditingMemText(m.fact); }}>
                              <Pencil size={12} />
                            </button>
                            <button className="nx-icon-btn" title="Forget memory" onClick={() => void deleteMemoryItem(m.id)}>
                              <Trash2 size={12} color="var(--err)" />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {(pendingDream.length > 0 || latestReport) && (
                  <div className="nx-panel">
                    <div className="nx-row" style={{ justifyContent: "space-between" }}>
                      <h3><Sparkles size={15} color="var(--accent)" /> Dreaming Review Inbox</h3>
                      {dreamStatus?.lastRunAt && <span className="nx-muted" style={{ fontSize: 11.5 }}>Last run: {new Date(dreamStatus.lastRunAt).toLocaleString()}</span>}
                    </div>
                    {pendingDream.length > 0 && (
                      <div className="nx-col" style={{ gap: 8 }}>
                        {pendingDream.map((p: any) => (
                          <div key={p.id} className="nx-mem-card">
                            <div className="nx-mem-card-text">{p.fact}</div>
                            <div className="nx-mem-card-foot">
                              <span className="nx-badge">{p.category || "fact"}</span>
                              <div className="nx-row-nowrap" style={{ gap: 6 }}>
                                <button className="nx-btn sm primary" onClick={() => void reviewDream(p.id, "approve")}><Check size={12} /> Approve</button>
                                <button className="nx-btn sm" onClick={() => void reviewDream(p.id, "dismiss")}><X size={12} /> Dismiss</button>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                    {latestReport && (
                      <div className="nx-item-card" style={{ fontSize: 12.4 }}>
                        <div className="nx-row" style={{ gap: 6 }}>
                          <span className="nx-badge ok">+{latestReport.addedCount ?? 0} learned</span>
                          <span className="nx-badge">{latestReport.updatedCount ?? 0} updated</span>
                          <span className="nx-badge">{latestReport.mergedCount ?? 0} merged</span>
                        </div>
                        {Array.isArray(latestReport.patterns) && latestReport.patterns.length > 0 && (
                          <div className="nx-muted" style={{ marginTop: 4 }}>Patterns: {latestReport.patterns.slice(0, 2).join(" · ")}</div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                <div className="nx-panel">
                  <div className="nx-row" style={{ justifyContent: "space-between" }}>
                    <h3>Memory &amp; Dreaming Controls</h3>
                    {memBusy && <span className="nx-badge">Syncing…</span>}
                  </div>
                  <SettingRow title="Persistent Memory" desc="Remember personal facts, names & preferences across chats">
                    <Toggle checked={memCfg.enabled} onChange={(v) => void saveMemCfg({ enabled: v })} label="Enable memory" />
                  </SettingRow>
                  <SettingRow title="Auto-Save Facts from Chat" desc="Automatically capture & update facts you share naturally">
                    <Toggle checked={memCfg.autoSave} onChange={(v) => void saveMemCfg({ autoSave: v })} label="Auto-save facts" />
                  </SettingRow>
                  <SettingRow title="Background Dreaming" desc="Consolidate, merge & resolve contradictions periodically">
                    <Toggle checked={memCfg.dreamingEnabled} onChange={(v) => void saveMemCfg({ dreamingEnabled: v })} label="Dreaming enabled" />
                  </SettingRow>
                  <SettingRow title="Dreaming Mode" desc="Auto-apply insights or queue them in the Review Inbox above">
                    <div className="nx-seg">
                      {(["auto", "review"] as const).map((m) => (
                        <button key={m} className={`nx-seg-btn${memCfg.dreamingMode === m ? " active" : ""}`} onClick={() => void saveMemCfg({ dreamingMode: m })}>{m}</button>
                      ))}
                    </div>
                  </SettingRow>
                  <SettingRow title={`Dream Interval (${memCfg.dreamIntervalHours}h)`} desc="Hours between automatic memory consolidation cycles">
                    <input className="nx-range" type="range" min={1} max={168} value={memCfg.dreamIntervalHours} onChange={(e) => setMemCfg((p) => ({ ...p, dreamIntervalHours: Number(e.target.value) }))} onMouseUp={() => void saveMemCfg({})} onTouchEnd={() => void saveMemCfg({})} />
                  </SettingRow>
                </div>

                <div className="nx-panel">
                  <h3>Sensitive-Topic Guard</h3>
                  <div className="nx-item-card" style={{ borderColor: "var(--ok)", background: "var(--ok-soft)" }}>
                    <div className="nx-row" style={{ gap: 8 }}>
                      <Lock size={14} color="var(--ok)" />
                      <strong style={{ fontSize: 13 }}>Hard-blocked always (cannot be turned off)</strong>
                    </div>
                    <div className="nx-muted">Passwords, API keys, OAuth tokens, OTPs, 16-digit card numbers, CVVs &amp; PAN IDs are never stored in memory.</div>
                  </div>
                  <SettingRow title="Allow Optional Sensitive Categories" desc="If off, health, politics & religion facts are skipped">
                    <Toggle checked={memCfg.allowSensitive} onChange={(v) => void saveMemCfg({ allowSensitive: v })} label="Allow sensitive memory" />
                  </SettingRow>
                  <div className="nx-row" style={{ gap: 6 }}>
                    {(["health", "politics", "religion"] as const).map((cat) => {
                      const blocked = (memCfg.blockedCategories || []).includes(cat);
                      return (
                        <button key={cat} className={`nx-chip${blocked ? " active" : ""}`} onClick={() => toggleBlockedCat(cat)}>
                          {blocked ? `Blocking: ${cat}` : `Allowed: ${cat}`}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="nx-panel">
                  <h3>Memory Actions</h3>
                  <div className="nx-row" style={{ gap: 8 }}>
                    <button className="nx-btn sm primary" onClick={async () => {
                      toast("Running Dreaming synthesis…");
                      const d = await api({ action: "dream_run", mode: memCfg.dreamingMode });
                      toast(d?.success !== false ? "Dreaming complete" : d?.error || "Failed", d?.success !== false ? "ok" : "err");
                      void loadMemoryVault();
                    }}><Sparkles size={13} /> Run Dreaming Now</button>
                    <button className="nx-btn sm" onClick={async () => {
                      const d = await api({ action: "memory_export" });
                      downloadTextFile(`nexus-memories-${Date.now()}.json`, JSON.stringify(d, null, 2), "application/json");
                      toast("Memories exported as JSON", "ok");
                    }}><Download size={13} /> Export JSON</button>
                    {!confirmClearMem ? (
                      <button className="nx-btn sm danger" onClick={() => setConfirmClearMem(true)}><Trash2 size={13} /> Clear Unpinned</button>
                    ) : (
                      <div className="nx-row-nowrap" style={{ gap: 6 }}>
                        <button className="nx-btn sm danger" onClick={async () => {
                          const d = await api({ action: "memory_clear", confirm: true, keepPinned: true });
                          setConfirmClearMem(false);
                          toast(d?.success !== false ? `Cleared ${d.removed ?? 0} memories` : d?.error || "Failed", d?.success !== false ? "ok" : "err");
                          void loadMemoryVault();
                        }}>Confirm Clear</button>
                        <button className="nx-btn sm" onClick={() => setConfirmClearMem(false)}>Cancel</button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
              );
            })()}

            {tab === "voice" && (
              <div className="nx-panel">
                <h3><Volume2 size={15} color="var(--accent)" /> Voice &amp; Speech Studio</h3>
                <SettingRow title="Voice Engine Mode" desc="Use NEXUS Voice with automatic device fallback or instant zero-latency local voice">
                  <div className="nx-seg">
                    <button className={`nx-seg-btn${prefs.voiceMode === "auto" ? " active" : ""}`} onClick={() => updatePrefs({ voiceMode: "auto" })}>Auto Cloud</button>
                    <button className={`nx-seg-btn${prefs.voiceMode === "device" ? " active" : ""}`} onClick={() => updatePrefs({ voiceMode: "device" })}>Device Only</button>
                  </div>
                </SettingRow>
                <SettingRow title="Preferred Voice" desc="Used for instant playback & offline fallback">
                  <select className="nx-select" style={{ maxWidth: 260 }} value={prefs.voiceUri} onChange={(e) => updatePrefs({ voiceUri: e.target.value })}>
                    <option value="">System Default (Auto HI/EN)</option>
                    {voices.slice(0, 40).map((v) => (
                      <option key={v.voiceURI} value={v.voiceURI}>{v.name} ({v.lang})</option>
                    ))}
                  </select>
                </SettingRow>
                <SettingRow title={`Speaking Speed (${prefs.voiceRate.toFixed(2)}×)`} desc="Adjust reading pace">
                  <input className="nx-range" type="range" min={0.75} max={1.5} step={0.05} value={prefs.voiceRate} onChange={(e) => updatePrefs({ voiceRate: Number(e.target.value) })} />
                </SettingRow>
                <SettingRow title={`Pitch (${prefs.voicePitch.toFixed(2)})`} desc="Adjust tonal warmth">
                  <input className="nx-range" type="range" min={0.8} max={1.2} step={0.05} value={prefs.voicePitch} onChange={(e) => updatePrefs({ voicePitch: Number(e.target.value) })} />
                </SettingRow>
                <SettingRow title="Dictation Language" desc="Hint language for voice playback & speech input">
                  <select className="nx-select" value={prefs.dictationLang} onChange={(e) => updatePrefs({ dictationLang: e.target.value })}>
                    <option value="en-IN">English (India)</option>
                    <option value="hi-IN">Hindi (India)</option>
                    <option value="en-US">English (US)</option>
                    <option value="auto">Auto</option>
                  </select>
                </SettingRow>
                <SettingRow title="Auto-Read AI Replies" desc="Hands-free mode — automatically speak each finished reply">
                  <Toggle checked={prefs.voiceAutoRead} onChange={(v) => updatePrefs({ voiceAutoRead: v })} label="Auto-read replies" />
                </SettingRow>
                <div className="nx-row" style={{ gap: 8, marginTop: 4 }}>
                  <button className="nx-btn primary sm" onClick={() => {
                    const ok = speakWithPrefs("Namaste! Main NEXUS hoon, aapka personal AI studio.", prefs);
                    toast(ok ? "Playing sample voice" : "Device speech unavailable", ok ? "ok" : "err");
                  }}><Play size={13} /> Test Voice</button>
                  <button className="nx-btn sm" onClick={() => { try { window.speechSynthesis?.cancel(); } catch {} }}><Square size={12} /> Stop</button>
                </div>
              </div>
            )}

            {tab === "privacy" && (
              <div className="nx-col" style={{ gap: 14 }}>
                <div className="nx-panel">
                  <h3><Lock size={15} color="var(--accent)" /> Privacy Defaults</h3>
                  <SettingRow title="Temporary Chat by Default" desc="Open every fresh chat in Incognito (skips history, memory & vector recall)">
                    <Toggle checked={prefs.defaultTempChat} onChange={(v) => updatePrefs({ defaultTempChat: v })} label="Default incognito" />
                  </SettingRow>
                  <SettingRow title="Opt Out of Training & Telemetry" desc="Keep your chats excluded from model improvement datasets">
                    <Toggle checked={prefs.trainingOptOut} onChange={(v) => updatePrefs({ trainingOptOut: v })} label="Training opt-out" />
                  </SettingRow>
                </div>

                <div className="nx-panel">
                  <h3>Data Export &amp; Backup ({chats.length} local chats)</h3>
                  <div className="nx-row" style={{ gap: 8 }}>
                    <button className="nx-btn sm primary" onClick={() => {
                      downloadTextFile(`nexus-chats-${Date.now()}.md`, buildChatsMarkdown(chats), "text/markdown");
                      toast("Exported chats as Markdown", "ok");
                    }}><Download size={13} /> Export Markdown</button>
                    <button className="nx-btn sm" onClick={() => {
                      downloadTextFile(`nexus-chats-${Date.now()}.json`, JSON.stringify({ exportedAt: new Date().toISOString(), chats }, null, 2), "application/json");
                      toast("Exported chats as JSON", "ok");
                    }}><Download size={13} /> Export JSON</button>
                  </div>
                </div>

                <div className="nx-panel">
                  <h3>Cleanup &amp; Reset</h3>
                  <SettingRow title="Clear Active Server Session" desc={`Wipe KV scratch memory for session ${sessionId.slice(0, 12)}`}>
                    <button className="nx-btn sm" onClick={async () => {
                      const d = await api({ action: "clear_session", sessionId });
                      toast(d?.success !== false ? "Active session cleared" : d?.error || "Failed", d?.success !== false ? "ok" : "err");
                    }}>Clear Session</button>
                  </SettingRow>
                  <SettingRow title="Delete All Local Chat History" desc="Removes saved chats from this browser's sidebar">
                    {!confirmClearChats ? (
                      <button className="nx-btn sm danger" onClick={() => setConfirmClearChats(true)}>Delete Chats</button>
                    ) : (
                      <div className="nx-row-nowrap" style={{ gap: 6 }}>
                        <button className="nx-btn sm danger" onClick={() => { onClearLocalChats(); setConfirmClearChats(false); toast("Local chats deleted", "ok"); }}>Confirm</button>
                        <button className="nx-btn sm" onClick={() => setConfirmClearChats(false)}>Cancel</button>
                      </div>
                    )}
                  </SettingRow>
                  <SettingRow title="Reset Appearance & Preferences" desc="Restore factory defaults for themes, fonts & chat behavior">
                    {!confirmResetPrefs ? (
                      <button className="nx-btn sm" onClick={() => setConfirmResetPrefs(true)}><RotateCcw size={13} /> Reset</button>
                    ) : (
                      <div className="nx-row-nowrap" style={{ gap: 6 }}>
                        <button className="nx-btn sm danger" onClick={() => { const def = resetPrefs(); updatePrefs(def); setConfirmResetPrefs(false); toast("Preferences reset", "ok"); }}>Confirm</button>
                        <button className="nx-btn sm" onClick={() => setConfirmResetPrefs(false)}>Cancel</button>
                      </div>
                    )}
                  </SettingRow>
                </div>
              </div>
            )}

            {tab === "notifications" && (
              <div className="nx-col" style={{ gap: 14 }}>
                <div className="nx-panel">
                  <h3><Bell size={15} color="var(--accent)" /> Proactive Pulse Digest</h3>
                  <SettingRow title="Daily Pulse Enabled" desc="Curate morning updates automatically from your interests & projects">
                    <Toggle checked={pulseCfg.enabled} onChange={(v) => setPulseCfg((p) => ({ ...p, enabled: v }))} label="Enable Pulse" />
                  </SettingRow>
                  <SettingRow title={`Delivery Hour (${String(pulseCfg.deliveryHourIst).padStart(2, "0")}:00 IST)`} desc="When daily digest prepares cards">
                    <input className="nx-range" type="range" min={0} max={23} value={pulseCfg.deliveryHourIst} onChange={(e) => setPulseCfg((p) => ({ ...p, deliveryHourIst: Number(e.target.value) }))} />
                  </SettingRow>
                  <SettingRow title={`Max Cards (${pulseCfg.maxCards})`} desc="Number of cards per digest">
                    <input className="nx-range" type="range" min={1} max={6} value={pulseCfg.maxCards} onChange={(e) => setPulseCfg((p) => ({ ...p, maxCards: Number(e.target.value) }))} />
                  </SettingRow>
                  <label className="nx-col" style={{ gap: 4 }}>
                    <span className="nx-muted">Boost Topics (comma-separated)</span>
                    <input className="nx-input" placeholder="e.g. cloudflare, android, design systems" value={pulseCfg.boostTopics} onChange={(e) => setPulseCfg((p) => ({ ...p, boostTopics: e.target.value }))} />
                  </label>
                  <label className="nx-col" style={{ gap: 4 }}>
                    <span className="nx-muted">Mute Topics (comma-separated)</span>
                    <input className="nx-input" placeholder="e.g. crypto, celebrity news" value={pulseCfg.muteTopics} onChange={(e) => setPulseCfg((p) => ({ ...p, muteTopics: e.target.value }))} />
                  </label>
                  <button className="nx-btn primary sm" style={{ alignSelf: "flex-start" }} onClick={() => void savePulseCfg()}>Save Pulse Settings</button>
                </div>

                <div className="nx-panel">
                  <h3>Browser &amp; Telegram Alerts</h3>
                  <SettingRow title="Browser Notifications" desc={`Current permission: ${notifPerm}`}>
                    <div className="nx-row-nowrap" style={{ gap: 6 }}>
                      {notifPerm !== "granted" && notifPerm !== "unsupported" && (
                        <button className="nx-btn sm primary" onClick={async () => {
                          const p = await Notification.requestPermission();
                          setNotifPerm(p);
                          toast(`Permission: ${p}`, p === "granted" ? "ok" : "info");
                        }}>Enable</button>
                      )}
                      {notifPerm === "granted" && (
                        <button className="nx-btn sm" onClick={() => {
                          try { new Notification("NEXUS AI Studio", { body: "Notifications are working smoothly!" }); } catch {}
                        }}>Test Alert</button>
                      )}
                    </div>
                  </SettingRow>
                  <SettingRow title="Telegram Bot Webhook" desc={tgStatus?.webhookSecretConfigured ? "Webhook secret configured" : "Configure in Connect → Telegram Bot"}>
                    <span className={`nx-badge${tgStatus?.webhookSecretConfigured ? " ok" : ""}`}>{tgStatus?.webhookSecretConfigured ? "Ready" : "Unlinked"}</span>
                  </SettingRow>
                </div>
              </div>
            )}

            {tab === "terminal" && (
              <div className="nx-col" style={{ gap: 14 }}>
                <div className="nx-panel">
                  <h3><TerminalSquare size={15} color="var(--accent)" /> Terminal &amp; Code Execution</h3>
                  <SettingRow title="Enable Terminal in Chat" desc="Automatically run shell, Python 3.12, JS, and data plots directly inside chat replies">
                    <Toggle checked={prefs.terminalEnabled !== false} onChange={(v) => updatePrefs({ terminalEnabled: v })} label="Enable terminal in chat" />
                  </SettingRow>
                  <SettingRow title="Default Runtime" desc="Auto uses Cloud Linux when SANDBOX_RUNNER_URL is connected, otherwise Local Sandbox">
                    <div className="nx-row" style={{ gap: 6 }}>
                      {([
                        { id: "auto", label: "Auto" },
                        { id: "browser", label: "Local Sandbox" },
                        { id: "cloud", label: "Cloud Linux" }
                      ] as Array<{ id: TerminalRuntimeId; label: string }>).map((opt) => (
                        <button
                          key={opt.id}
                          className={`nx-chip${(prefs.terminalRuntime || "auto") === opt.id ? " active" : ""}`}
                          onClick={() => updatePrefs({ terminalRuntime: opt.id })}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </SettingRow>
                  <SettingRow title="Command Approval Policy" desc="Control when NEXUS asks confirmation before running terminal commands">
                    <div className="nx-row" style={{ gap: 6 }}>
                      {([
                        { id: "auto_safe", label: "Auto-run safe" },
                        { id: "always_ask", label: "Always ask" },
                        { id: "autonomous", label: "Autonomous" }
                      ] as Array<{ id: TerminalApprovalId; label: string }>).map((opt) => (
                        <button
                          key={opt.id}
                          className={`nx-chip${(prefs.terminalApprovalPolicy || "auto_safe") === opt.id ? " active" : ""}`}
                          onClick={() => updatePrefs({ terminalApprovalPolicy: opt.id })}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </SettingRow>
                  <SettingRow title={`Max Agent Steps (${prefs.terminalMaxSteps || 8})`} desc="Maximum iterative commands NEXUS can chain per chat turn">
                    <input className="nx-range" type="range" min={3} max={15} value={prefs.terminalMaxSteps || 8} onChange={(e) => updatePrefs({ terminalMaxSteps: Number(e.target.value) })} />
                  </SettingRow>
                  <SettingRow title={`Command Timeout (${prefs.terminalTimeoutSec || 30}s)`} desc="Hard time cap per executed shell or Python command">
                    <input className="nx-range" type="range" min={15} max={120} step={15} value={prefs.terminalTimeoutSec || 30} onChange={(e) => updatePrefs({ terminalTimeoutSec: Number(e.target.value) })} />
                  </SettingRow>
                  <SettingRow title="Auto-load Python Packages" desc="Automatically install imported scientific packages (numpy, pandas, matplotlib, scipy, sympy, scikit-learn, pillow) in Local Sandbox">
                    <Toggle checked={prefs.terminalAutoPackages !== false} onChange={(v) => updatePrefs({ terminalAutoPackages: v })} label="Auto-load packages" />
                  </SettingRow>
                  <SettingRow title="Expand Terminal Output in Thinking" desc="Show command stdout/stderr expanded inside the execution trace by default">
                    <Toggle checked={prefs.terminalShowOutput !== false} onChange={(v) => updatePrefs({ terminalShowOutput: v })} label="Expand terminal output" />
                  </SettingRow>
                </div>

                <div className="nx-panel">
                  <div className="nx-row" style={{ justifyContent: "space-between" }}>
                    <h3>Runtime Status &amp; Cloud Linux Runner</h3>
                    <button className="nx-btn sm" onClick={() => { void loadTerminalStatus(); toast("Refreshed terminal status", "info"); }}>
                      <RefreshCw size={13} /> Refresh
                    </button>
                  </div>
                  <SettingRow title="Local Sandbox" desc="Persistent IndexedDB /workspace · POSIX-lite shell · JS · Python 3.12 (Pyodide WASM)">
                    <span className="nx-badge ok">Active</span>
                  </SettingRow>
                  <SettingRow
                    title="Cloud Linux Runner"
                    desc={termStatus?.cloudRuntime?.configured ? `Connected to ${termStatus.cloudRuntime.host}` : "Not connected — set SANDBOX_RUNNER_URL & SANDBOX_RUNNER_TOKEN worker secrets for native git, npm, ffmpeg, gcc & raw networking"}
                  >
                    <span className={`nx-badge${termStatus?.cloudRuntime?.configured ? " ok" : ""}`}>
                      {termStatus?.cloudRuntime?.configured ? "Connected" : "Unlinked"}
                    </span>
                  </SettingRow>
                  <div className="nx-col" style={{ gap: 8, marginTop: 6 }}>
                    <pre className="nx-pre" style={{ fontSize: 11.4 }}>{`# Modal ($30/mo compute credits, persistent Volume + full data/dev stack)\npip install modal && modal setup\nmodal secret create nexus-sandbox SANDBOX_RUNNER_TOKEN="$(openssl rand -hex 24)"\nmodal deploy sandbox-runner/modal_app.py\n\n# Docker / Oracle Always Free 12GB ARM VM\ndocker build -t nexus-runner sandbox-runner/\ndocker run -d -p 8787:8787 -e SANDBOX_RUNNER_TOKEN="<token>" -v nexus_data:/data nexus-runner`}</pre>
                  </div>
                </div>

                <div className="nx-panel">
                  <h3>Installed Package Catalog</h3>
                  <div className="nx-grid-2" style={{ gap: 10 }}>
                    <div className="nx-item-card" style={{ gap: 6 }}>
                      <strong>Local Sandbox (Browser)</strong>
                      <div className="nx-muted" style={{ fontSize: 11.8, lineHeight: 1.5 }}>
                        <div><b>Shell:</b> {(termStatus?.packageCatalog?.localSandbox?.shell || ["ls", "cat", "grep", "find", "sed", "awk", "jq", "diff", "sha256sum"]).slice(0, 14).join(", ")}…</div>
                        <div><b>Python Auto:</b> {(termStatus?.packageCatalog?.localSandbox?.pythonAutoPackages || ["numpy", "pandas", "matplotlib", "scipy", "sympy", "scikit-learn", "pillow", "beautifulsoup4", "sqlite3"]).join(", ")}</div>
                        <div><b>JS:</b> ES2022 async/await + virtual <code>fs</code>/<code>path</code></div>
                      </div>
                    </div>
                    <div className="nx-item-card" style={{ gap: 6 }}>
                      <strong>Cloud Linux Container</strong>
                      <div className="nx-muted" style={{ fontSize: 11.8, lineHeight: 1.5 }}>
                        <div><b>CLI:</b> {(termStatus?.packageCatalog?.cloudLinux?.systemCli || ["bash", "git", "curl", "jq", "ripgrep", "fd", "sqlite3", "ffmpeg", "imagemagick", "gcc", "g++", "make"]).join(", ")}</div>
                        <div><b>Node/TS:</b> {(termStatus?.packageCatalog?.cloudLinux?.nodeDev || ["node 22", "npm", "pnpm", "typescript", "tsx", "esbuild"]).join(", ")}</div>
                        <div><b>Python:</b> {(termStatus?.packageCatalog?.cloudLinux?.pythonDataAndDocs || ["numpy", "pandas", "scipy", "matplotlib", "seaborn", "scikit-learn", "opencv", "pypdf", "python-docx", "openpyxl", "python-pptx", "reportlab", "requests", "pytest"]).join(", ")}</div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {tab === "developer" && (
              <div className="nx-col" style={{ gap: 14 }}>
                <div className="nx-panel">
                  <h3><Keyboard size={15} color="var(--accent)" /> Keyboard Shortcuts</h3>
                  <div className="nx-shortcut-grid">
                    {SHORTCUTS.map((sc) => (
                      <div className="nx-shortcut-row" key={sc.desc}>
                        <span className="nx-muted" style={{ color: "var(--text-primary)", fontSize: 13 }}>{sc.desc}</span>
                        <div className="nx-row-nowrap" style={{ gap: 4 }}>
                          {sc.keys.map((k) => <span className="nx-kbd" key={k}>{k}</span>)}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="nx-panel">
                  <h3><Code2 size={15} color="var(--accent)" /> Coder Controls</h3>
                  <SettingRow title="Copy Code with Markdown Fences" desc="Wrap copied code blocks in ```lang fences automatically">
                    <Toggle checked={prefs.copyCodeFenced} onChange={(v) => updatePrefs({ copyCodeFenced: v })} label="Copy fenced" />
                  </SettingRow>
                  <SettingRow title="Auto-Run Artifact Preview" desc="Render HTML & SVG previews immediately inside sandboxed iframe">
                    <Toggle checked={prefs.artifactAutoRun} onChange={(v) => updatePrefs({ artifactAutoRun: v })} label="Auto-run artifacts" />
                  </SettingRow>
                  <div className="nx-row" style={{ justifyContent: "space-between", marginTop: 4 }}>
                    <span className="nx-muted">Live API Endpoint: <code>https://nexus-a1.apikeyakhilka.workers.dev/api</code></span>
                    <button className="nx-btn sm" onClick={async () => { await copyText(curlSnippet); toast("Copied cURL snippet!", "ok"); }}>Copy cURL</button>
                  </div>
                  <pre className="nx-pre" style={{ fontSize: 11.8 }}>{curlSnippet}</pre>
                </div>

                <div className="nx-panel">
                  <h3>Client Credentials</h3>
                  <p className="nx-muted" style={{ margin: 0 }}>Stored only in browser localStorage. Admin routes strictly require cryptographic X-Admin-Token.</p>
                  <input className="nx-input" placeholder="X-User-ID" value={creds.userId} onChange={(e) => setCreds({ ...creds, userId: e.target.value })} />
                  <div className="nx-row-nowrap">
                    <input className="nx-input" style={{ flex: 1 }} type={showKey ? "text" : "password"} placeholder="X-API-Key" value={creds.apiKey} onChange={(e) => setCreds({ ...creds, apiKey: e.target.value })} />
                    <button className="nx-icon-btn" title="Show/hide API key" onClick={() => setShowKey((v) => !v)}>{showKey ? <EyeOff size={15} /> : <Eye size={15} />}</button>
                  </div>
                  <div className="nx-row-nowrap">
                    <input className="nx-input" style={{ flex: 1 }} type={showAdm ? "text" : "password"} placeholder="X-Admin-Token (optional)" value={creds.adminToken} onChange={(e) => setCreds({ ...creds, adminToken: e.target.value })} />
                    <button className="nx-icon-btn" title="Show/hide admin token" onClick={() => setShowAdm((v) => !v)}>{showAdm ? <EyeOff size={15} /> : <Eye size={15} />}</button>
                  </div>
                  <button className="nx-btn primary sm" style={{ alignSelf: "flex-start" }} onClick={() => { saveCredentials(creds); onRefreshQuota(); toast("Credentials saved & synced", "ok"); }}>Save &amp; Sync</button>
                </div>

                <div className="nx-panel">
                  <div className="nx-row" style={{ justifyContent: "space-between", alignItems: "center" }}>
                    <h3><Lock size={14} color="var(--accent)" /> BYOK — Bring Your Own API Key</h3>
                    <span className={`nx-badge${sTier?.byok?.enabled ? " ok" : ""}`}>
                      {sTier?.byok?.enabled ? "Unlocked" : "Go / Pro / Ultra"}
                    </span>
                  </div>
                  <p className="nx-muted" style={{ margin: 0, fontSize: 12.2 }}>
                    Keys are AES-GCM encrypted server-side and never returned raw (masked only). Works like Antigravity 2.0 BYOK mode.
                  </p>
                  <div className="nx-row" style={{ gap: 8, flexWrap: "wrap" }}>
                    <select className="nx-select" style={{ maxWidth: 160 }} value={byokProvider} onChange={(e) => setByokProvider(e.target.value)}>
                      {["gemini", "groq", "openrouter", "sambanova", "anthropic", "openai"].map((p) => (
                        <option key={p} value={p}>{p.charAt(0).toUpperCase() + p.slice(1)}</option>
                      ))}
                    </select>
                    <input
                      className="nx-input"
                      style={{ flex: 1, minWidth: 180 }}
                      type="password"
                      placeholder="Paste provider API key…"
                      value={byokKeyDraft}
                      onChange={(e) => setByokKeyDraft(e.target.value)}
                    />
                    <button
                      className="nx-btn primary sm"
                      disabled={byokBusy || !byokKeyDraft.trim()}
                      onClick={async () => {
                        setByokBusy(true);
                        const d = await api({ action: "byok_save", provider: byokProvider, apiKey: byokKeyDraft.trim() });
                        setByokBusy(false);
                        if (d?.success) {
                          setByokKeyDraft("");
                          toast(`Saved encrypted ${byokProvider} key (${d.masked})`, "ok");
                          void loadSTier();
                        } else {
                          toast(d?.error || "Upgrade to Go/Pro/Ultra for BYOK", "err");
                        }
                      }}
                    >
                      Save Key
                    </button>
                  </div>
                  {Array.isArray(sTier?.byok?.providers) && sTier.byok.providers.length > 0 && (
                    <div className="nx-col" style={{ gap: 6 }}>
                      {sTier.byok.providers.map((p: any) => (
                        <div key={p.provider} className="nx-item-card nx-row-nowrap" style={{ justifyContent: "space-between", alignItems: "center" }}>
                          <span style={{ fontSize: 12.5 }}><strong>{p.provider}</strong> · <code style={{ fontSize: 11.5 }}>{p.masked}</code></span>
                          <button
                            className="nx-btn sm danger"
                            onClick={async () => {
                              await api({ action: "byok_delete", provider: p.provider });
                              toast(`Removed ${p.provider} key`, "info");
                              void loadSTier();
                            }}
                          >
                            Remove
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {tab === "plans" && (
              <div className="nx-col" style={{ gap: 14 }}>
                <div className="nx-panel">
                  <div className="nx-row" style={{ justifyContent: "space-between" }}>
                    <h3><CreditCard size={15} color="var(--accent)" /> Live Usage Windows &amp; Shared Pool</h3>
                    <button className="nx-btn sm" onClick={() => { onRefreshQuota(); void loadSTier(); }}><RefreshCw size={13} /> Refresh</button>
                  </div>
                  <div className="nx-grid-3">
                    <div className="nx-item-card">
                      <div className="nx-row" style={{ justifyContent: "space-between" }}>
                        <span className="nx-muted">Rolling 5h Window</span>
                        <strong>{quota?.rolling5h?.unlimited ? "Unlimited" : `${quota?.rolling5h?.used ?? 0} / ${quota?.rolling5h?.limit ?? 20}`}</strong>
                      </div>
                      <div className={`nx-progress${meterPct(quota?.rolling5h?.used, quota?.rolling5h?.limit) > 80 ? " warn" : ""}`}>
                        <i style={{ width: `${quota?.rolling5h?.unlimited ? 12 : meterPct(quota?.rolling5h?.used, quota?.rolling5h?.limit)}%` }} />
                      </div>
                    </div>
                    <div className="nx-item-card">
                      <div className="nx-row" style={{ justifyContent: "space-between" }}>
                        <span className="nx-muted">Weekly Shared Pool</span>
                        <strong>{quota?.weekly?.unlimited ? "Unlimited" : `${quota?.weekly?.used ?? 0} / ${quota?.weekly?.limit ?? 200}`}</strong>
                      </div>
                      <div className="nx-progress ok">
                        <i style={{ width: `${quota?.weekly?.unlimited ? 12 : meterPct(quota?.weekly?.used, quota?.weekly?.limit)}%` }} />
                      </div>
                    </div>
                    <div className="nx-item-card">
                      <div className="nx-row" style={{ justifyContent: "space-between" }}>
                        <span className="nx-muted">Monthly Credits</span>
                        <strong>{quota?.credits?.unlimited ? "Unlimited" : `${quota?.credits?.used ?? 0} / ${quota?.credits?.totalAvailable ?? quota?.credits?.monthlyAllowance ?? 60}`}</strong>
                      </div>
                      <div className="nx-progress">
                        <i style={{ width: `${quota?.credits?.unlimited ? 12 : meterPct(quota?.credits?.used, quota?.credits?.totalAvailable || quota?.credits?.monthlyAllowance || 60)}%` }} />
                      </div>
                    </div>
                  </div>
                </div>

                <div className="nx-grid-2">
                  <div className="nx-panel">
                    <div className="nx-row" style={{ justifyContent: "space-between", alignItems: "center" }}>
                      <h3><RotateCcw size={14} color="var(--accent)" /> Banked 5h Resets</h3>
                      <span className="nx-badge ok">{sTier?.bankedResets?.remaining ?? 0} left</span>
                    </div>
                    <p className="nx-muted" style={{ margin: 0, fontSize: 12 }}>Instantly reset your rolling 5-hour window without waiting — Codex Pro style.</p>
                    <button
                      className="nx-btn sm primary"
                      style={{ alignSelf: "flex-start" }}
                      onClick={async () => {
                        const d = await api({ action: "quota_banked_reset" });
                        if (d?.success) {
                          toast("5-hour message window cleared!", "ok");
                          onRefreshQuota();
                          void loadSTier();
                        } else {
                          toast(d?.error || "Upgrade to Go/Pro/Ultra for banked resets", "err");
                        }
                      }}
                    >
                      Use 1 Instant Reset
                    </button>
                  </div>
                  <div className="nx-panel">
                    <div className="nx-row" style={{ justifyContent: "space-between", alignItems: "center" }}>
                      <h3><Shield size={14} color="var(--accent)" /> Top-Up Spend Cap</h3>
                      <span className="nx-badge">₹{spendCapDraft.toLocaleString("en-IN")}/mo</span>
                    </div>
                    <p className="nx-muted" style={{ margin: 0, fontSize: 12 }}>Hard monthly safety ceiling for extra credits — Grok Bot style.</p>
                    <div className="nx-row-nowrap" style={{ gap: 8, alignItems: "center" }}>
                      <input
                        className="nx-range"
                        type="range"
                        min={0}
                        max={Math.max(1000, Number(sTier?.maxSpendCapInr || 0))}
                        step={100}
                        value={spendCapDraft}
                        disabled={!sTier?.maxSpendCapInr}
                        onChange={(e) => setSpendCapDraft(Number(e.target.value))}
                      />
                      <button
                        className="nx-btn sm"
                        onClick={async () => {
                          const d = await api({ action: "quota_spend_cap", capInr: spendCapDraft });
                          if (d?.success) {
                            toast(`Spend cap saved: ₹${d.capInr.toLocaleString("en-IN")}`, "ok");
                            void loadSTier();
                          } else {
                            toast(d?.error || "Upgrade to Go/Pro/Ultra to configure cap", "err");
                          }
                        }}
                      >
                        Save
                      </button>
                    </div>
                  </div>
                </div>

                <div className="nx-grid-2">
                  {(quota?.plans || sTier?.plans || []).map((p: any) => {
                    const isCurrent = (quota?.plan || "free") === p.id;
                    return (
                      <div className="nx-panel" key={p.id} style={isCurrent ? { borderColor: "var(--accent)" } : undefined}>
                        <div className="nx-row" style={{ justifyContent: "space-between" }}>
                          <h3>{p.name} {isCurrent ? <span className="nx-badge accent" style={{ marginLeft: 4 }}>Current</span> : null}</h3>
                          {p.savingsPercent ? <span className="nx-badge ok">Save {p.savingsPercent}%</span> : null}
                        </div>
                        <div style={{ fontSize: 22, fontWeight: 650 }}>₹{p.priceMonthlyInr}<span className="nx-muted">/mo</span></div>
                        <div className="nx-muted" style={{ fontSize: 12.2 }}>
                          {p.rolling5hMessages} msgs / 5h · {p.weeklyMessages} weekly · {p.monthlyCredits} credits/mo
                          {p.marketBenchmark ? ` · vs ${p.marketBenchmark}` : ""}
                        </div>
                        {p.entitlements && (
                          <div className="nx-muted" style={{ fontSize: 11.4, lineHeight: 1.55 }}>
                            Speed: {(p.entitlements.speedModes || ["standard"]).join(" / ")} · Thinking: {(p.entitlements.thinkingLevels || ["low", "medium"]).join("/")} · Parallel: {p.entitlements.parallelTasks ?? 1} · Resets: {p.entitlements.bankedResets ?? 0}/mo
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                <div className="nx-panel" style={{ overflowX: "auto" }}>
                  <h3>NEXUS S-Tier Feature Matrix (vs Claude Code · Codex · Antigravity · Grok Bot)</h3>
                  <table className="nx-table" style={{ width: "100%", fontSize: 12.2 }}>
                    <thead>
                      <tr>
                        <th style={{ textAlign: "left" }}>Capability</th>
                        <th>Free</th>
                        <th>Go (₹319)</th>
                        <th>Pro (₹1,599)</th>
                        <th>Ultra (₹4,999)</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr><td>Speed Tiers</td><td>1× Std</td><td>1× / 2× Fast</td><td>1× / 2× / 4×</td><td>1× / 2× / 4×</td></tr>
                      <tr><td>Thinking Levels</td><td>Low / Med</td><td>+ High</td><td>+ Extra (xhigh)</td><td>+ Extra (xhigh)</td></tr>
                      <tr><td>Orchestrator Mode</td><td>—</td><td>Included</td><td>Included</td><td>Included</td></tr>
                      <tr><td>App Auto-Verify</td><td>Static view</td><td>Full + Fix</td><td>Full + Fix</td><td>Full + Fix</td></tr>
                      <tr><td>Cross-Project Context</td><td>—</td><td>—</td><td>Included</td><td>Included</td></tr>
                      <tr><td>BYOK Encrypted Keys</td><td>—</td><td>Included</td><td>Included</td><td>Included</td></tr>
                      <tr><td>Banked 5h Resets / mo</td><td>0</td><td>1</td><td>2</td><td>5</td></tr>
                      <tr><td>Top-Up Spend Cap</td><td>—</td><td>₹1,000</td><td>₹5,000</td><td>₹25,000</td></tr>
                      <tr><td>Parallel Tasks</td><td>1</td><td>2</td><td>5</td><td>12</td></tr>
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {tab === "diag" && (
              <div className="nx-panel">
                <div className="nx-row" style={{ justifyContent: "space-between" }}>
                  <h3><Activity size={15} color="var(--accent)" /> Live Backend Health &amp; Self-Test</h3>
                  <button className="nx-btn primary sm" disabled={busy} onClick={() => void runSelfTest()}>
                    {busy ? "Running…" : "Run 14/14 Self-Test"}
                  </button>
                </div>
                {health && (
                  <div className="nx-row" style={{ gap: 8 }}>
                    <span className={`nx-badge${health.status === "active" || health.status === "healthy" || health.ok ? " ok" : " warn"}`}>/health: {health.status || (health.ok ? "active" : "error")}</span>
                    {totalCount > 0 && (
                      <span className={`nx-badge${passedCount === totalCount ? " ok" : " warn"}`}>Self-Test: {passedCount} / {totalCount}{selfTest?.summary?.latencyMs ? ` (${(selfTest.summary.latencyMs / 1000).toFixed(1)}s)` : ""}</span>
                    )}
                  </div>
                )}
                {checks.length > 0 && (
                  <div className="nx-grid-3">
                    {checks.map((c) => (
                      <div className="nx-item-card" key={c.name}>
                        <div className="nx-row" style={{ justifyContent: "space-between" }}>
                          <strong>{c.name}</strong>
                          <span className={`nx-badge${c.ok ? " ok" : " warn"}`}>{c.ok ? "PASS" : "WARN"}</span>
                        </div>
                        {c.detail && <div className="nx-muted" style={{ fontSize: 11.5 }}>{c.detail}</div>}
                      </div>
                    ))}
                  </div>
                )}
                {(health || selfTest) && (
                  <details>
                    <summary className="nx-muted" style={{ cursor: "pointer", fontSize: 12 }}>Raw Diagnostics JSON</summary>
                    {health && <pre className="nx-pre">{JSON.stringify(health, null, 2)}</pre>}
                    {selfTest && <pre className="nx-pre">{JSON.stringify(selfTest, null, 2)}</pre>}
                  </details>
                )}
                {!health && !selfTest && <div className="nx-empty">Run live self-test to verify LLMs, KV, D1, Vectorize, photo search, and bindings right from the UI.</div>}
              </div>
            )}

            {tab === "admin" && (
              <div className="nx-panel">
                <h3><Shield size={15} color="var(--accent)" /> Cryptographic Admin Console</h3>
                <p className="nx-muted" style={{ margin: 0 }}>Spoofed X-User-ID headers are always rejected with 403. Provide a valid X-Admin-Token in Developer &amp; Shortcuts.</p>
                <div className="nx-row">
                  <button className="nx-btn sm" onClick={() => api({ action: "admin_security_events" }).then((d) => setAdminOut(JSON.stringify(d, null, 2)))}>Security Events</button>
                  <button className="nx-btn sm" onClick={() => api({ action: "admin_audit_list" }).then((d) => setAdminOut(JSON.stringify(d, null, 2)))}>Audit Log</button>
                  <button className="nx-btn sm" onClick={() => api({ action: "feature_flags" }).then((d) => setAdminOut(JSON.stringify(d, null, 2)))}>Feature Flags</button>
                  <button className="nx-btn sm primary" onClick={() => api({ action: "admin_token_issue" }).then((d) => setAdminOut(JSON.stringify(d, null, 2)))}>Issue Token</button>
                </div>
                <div className="nx-row">
                  <input className="nx-input" style={{ flex: 1 }} placeholder="Target User ID for bonus credits" value={targetUser} onChange={(e) => setTargetUser(e.target.value)} />
                  <input className="nx-input" style={{ width: 100 }} type="number" value={grantAmt} onChange={(e) => setGrantAmt(e.target.value)} />
                  <button className="nx-btn sm" onClick={() => api({ action: "admin_grant_credits", targetUserId: targetUser.trim(), amount: Number(grantAmt) || 0 }).then((d) => setAdminOut(JSON.stringify(d, null, 2)))}>Grant Credits</button>
                </div>
                <div className="nx-row">
                  <input className="nx-input" style={{ flex: 1 }} placeholder="Admin token jti to revoke" value={revokeJti} onChange={(e) => setRevokeJti(e.target.value)} />
                  <button className="nx-btn sm danger" onClick={() => api({ action: "admin_token_revoke", jti: revokeJti.trim() }).then((d) => setAdminOut(JSON.stringify(d, null, 2)))}>Revoke Token</button>
                </div>
                {adminOut && <pre className="nx-pre">{adminOut}</pre>}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
