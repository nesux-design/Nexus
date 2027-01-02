import { useEffect, useMemo, useState } from "react";
import {
  Activity, ArrowUp, Bell, BookOpen, Brain, Check, Cloud, Code2, CreditCard, Download, Eye, EyeOff,
  Globe, Keyboard, KeyRound, Lock, MapPin, Monitor, Palette, Pause, Pencil, Pin, Play, Plug, Plus, RefreshCw, RotateCcw,
  Search, Shield, SlidersHorizontal, Smartphone, Sparkles, Square, TerminalSquare, Trash2, User, UserCheck, Volume2, X
} from "lucide-react";
import { api, copyText, downloadTextFile, getJson, loadCredentials, saveCredentials } from "../lib/api";
import {
  type AccentId, type BrowserUsePolicyId, type ChatWidthId, type DefaultDeviceId, type DensityId, type HeadersListsId,
  type KeyboardHintStyleId, type MotionId, type NexusPrefs, type NotifChannelMode, type NotifChannelsPref,
  type ProseFontId, type ResponseLengthId, type SearchModeId, type SearchRegionId,
  type SurfaceStyleId, type TerminalApprovalId, type TerminalRuntimeId, type ThemeId,
  buildChatsMarkdown, composePersonalizationInstructions, playCompletionChime, resetPrefs,
  speakWithPrefs, stripProfileHeader
} from "../lib/prefs";
import type { AuthConfig, AuthUser, ClientCredentials, NavSection, QuotaSummary, ToastFn } from "../lib/types";
import { AccountPanel } from "../components/AccountPanel";
import { CustomSelect } from "../components/CustomSelect";

type SettingsTab =
  | "account"
  | "preferences"
  | "personalization"
  | "memory"
  | "notifications"
  | "configuration"
  | "browser"
  | "devices"
  | "vault"
  | "plugins"
  | "skills"
  | "voice"
  | "privacy"
  | "plans"
  | "api_platform"
  | "diag"
  | "admin";

type SettingsGroup = "Account" | "Computer" | "Other";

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
  isModal?: boolean;
  onClose?: () => void;
  onNavigate?: (section: NavSection) => void;
}

const CATEGORIES: Array<{ id: SettingsTab; group: SettingsGroup; label: string; icon: any; keywords: string }> = [
  { id: "account", group: "Account", label: "Account", icon: UserCheck, keywords: "account login sign in sign out password email google github oauth profile devices sessions revoke delete" },
  { id: "preferences", group: "Account", label: "Preferences", icon: Palette, keywords: "theme dark light auto oled slate parchment paper accent teal color font serif sans mono density width motion glass surface language autosuggest follow up enter chime artifacts shortcuts tracking" },
  { id: "personalization", group: "Account", label: "Personalization", icon: User, keywords: "profile name occupation company role location share response length headers lists preset instructions persona hinglish coder designer" },
  { id: "memory", group: "Account", label: "Memory", icon: Brain, keywords: "memory vault list edit search dreaming review inbox auto save sensitive guard health politics religion export clear pin pause history" },
  { id: "notifications", group: "Account", label: "Notifications", icon: Bell, keywords: "pulse notifications briefing digest hour mute boost telegram scheduled search reminders email push" },
  { id: "configuration", group: "Computer", label: "Configuration", icon: SlidersHorizontal, keywords: "extended context window queue messages rag cache effort mode web search exa fusion deep fast region terminal bash shell python pyodide sandbox runner cloud linux approval policy timeout" },
  { id: "browser", group: "Computer", label: "Browser use", icon: Globe, keywords: "browser use local extension site permissions allow block ask computer control" },
  { id: "devices", group: "Computer", label: "Devices", icon: Smartphone, keywords: "devices remote control cloud termux runner cli install desktop download" },
  { id: "vault", group: "Computer", label: "Credential vault", icon: KeyRound, keywords: "credential vault byok api key gemini groq anthropic openai secrets shortcuts keyboard curl endpoint credentials user key admin token copy fenced" },
  { id: "plugins", group: "Computer", label: "Plugins", icon: Plug, keywords: "plugins connectors mcp oauth custom" },
  { id: "skills", group: "Computer", label: "Skills", icon: Sparkles, keywords: "skills packs prompts workflows automation" },
  { id: "voice", group: "Computer", label: "Voice & Speech", icon: Volume2, keywords: "voice speech tts speed pitch dictation auto read test audio" },
  { id: "privacy", group: "Computer", label: "Privacy & Data", icon: Lock, keywords: "privacy incognito temporary training opt out export backup clear session delete chats reset" },
  { id: "plans", group: "Other", label: "Plans & Billing", icon: CreditCard, keywords: "billing plans quota rolling 5h weekly credits pricing upgrade pro ultra" },
  { id: "api_platform", group: "Other", label: "API Platform", icon: Code2, keywords: "api platform endpoint cli sdk docs install curl" },
  { id: "diag", group: "Other", label: "Diagnostics", icon: Activity, keywords: "health self test diagnostics bindings latency json" },
  { id: "admin", group: "Other", label: "Admin", icon: Shield, keywords: "admin security audit events token issue revoke credits flags" }
];

const GROUPS: SettingsGroup[] = ["Account", "Computer", "Other"];

function mapInitialTab(raw?: string | null): SettingsTab {
  if (!raw) return "preferences";
  if (raw === "general" || raw === "appearance") return "preferences";
  if (raw === "developer") return "vault";
  if (raw === "terminal") return "configuration";
  if (CATEGORIES.some((c) => c.id === raw)) return raw as SettingsTab;
  return "preferences";
}

const THEMES: Array<{ id: ThemeId; name: string; desc: string; bg: string; surface: string; ink: string }> = [
  { id: "parchment", name: "Warm Parchment", desc: "Soft reading light", bg: "#faf9f6", surface: "#f0ede5", ink: "#18181b" },
  { id: "paper", name: "Studio Paper", desc: "Crisp white UI", bg: "#f8fafc", surface: "#ffffff", ink: "#0f172a" },
  { id: "obsidian", name: "Obsidian Dark", desc: "Calm neutral dark", bg: "#0c0c0e", surface: "#17171b", ink: "#f4f4f5" },
  { id: "oled", name: "Midnight OLED", desc: "Pure #000 contrast", bg: "#000000", surface: "#111115", ink: "#fafafa" },
  { id: "slate", name: "Slate Coder", desc: "Cool blue-grey", bg: "#0d121a", surface: "#182230", ink: "#eef2f6" },
  { id: "system", name: "Auto (System)", desc: "Matches OS theme", bg: "linear-gradient(135deg,#faf9f6 50%,#0c0c0e 50%)", surface: "#52525b", ink: "#ffffff" }
];

const ACCENTS: Array<{ id: AccentId; name: string; hex: string }> = [
  { id: "teal", name: "Studio Teal", hex: "#138287" },
  { id: "terracotta", name: "Terracotta", hex: "#d97757" },
  { id: "emerald", name: "Emerald", hex: "#10b981" },
  { id: "sapphire", name: "Sapphire", hex: "#3b82f6" },
  { id: "amber", name: "Amber", hex: "#f59e0b" },
  { id: "rose", name: "Rose", hex: "#f43f5e" },
  { id: "mono", name: "Mono", hex: "#a1a1aa" }
];

const ROLE_PRESETS: Array<{ label: string; role: string; about: string; style: string }> = [
  {
    label: "Staff Engineer",
    role: "Software Engineer",
    about: "Senior full-stack engineer focused on performance, security, and clean architecture.",
    style: "Lead with exact working code and trade-offs. Skip fluff, cite edge cases, and keep explanations crisp."
  },
  {
    label: "UI/UX Designer",
    role: "UI/UX Designer",
    about: "Product designer caring deeply about typography, spacing, motion, and accessibility.",
    style: "Think in visual hierarchy, micro-interactions, design tokens, and responsive ergonomics. Give concrete CSS values."
  },
  {
    label: "Startup Founder",
    role: "Startup Founder",
    about: "Building and shipping a lean consumer AI product in India.",
    style: "Focus on ROI, unit economics, shipping speed, distribution, and crisp bullet takeaways."
  },
  {
    label: "Hinglish Buddy",
    role: "Creator / Builder",
    about: "Prefer natural conversational Hinglish (Roman script).",
    style: "Reply in crisp, friendly Hinglish with structured bullets and practical examples."
  },
  {
    label: "Exam Tutor",
    role: "Student",
    about: "Preparing for technical interviews and competitive exams.",
    style: "Explain step by step from first principles, highlight common mistakes, and end with 2 quick practice checks."
  }
];

const SCHEDULED_TEMPLATES: Array<{ title: string; desc: string; prompt: string }> = [
  {
    title: "News Digest",
    desc: "Morning roundup of the most impactful world & India stories.",
    prompt: "Send me a daily morning digest of the top world and India headlines at 8:00 AM"
  },
  {
    title: "Market Forecast",
    desc: "Weekly portfolio & NIFTY/global stocks briefing.",
    prompt: "Send me a weekly market forecast covering NIFTY 50, US tech stocks, and key earnings every Monday"
  },
  {
    title: "Tech Insights",
    desc: "Weekly analysis of emerging AI, cloud & dev tools.",
    prompt: "Send me a weekly summary of the biggest AI model releases, MCP updates, and developer tools"
  },
  {
    title: "Science Explorer",
    desc: "Monthly digest of breakthroughs, research papers & space.",
    prompt: "Send me a monthly digest of major science breakthroughs, space missions, and top papers"
  },
  {
    title: "Sports Roundup",
    desc: "Daily summary of cricket, football scores & breaking news.",
    prompt: "Send me a daily sports roundup covering Indian cricket, IPL/ICC updates, and football scores"
  },
  {
    title: "Entertainment Weekly",
    desc: "Weekly roundup of new streaming releases & trending shows.",
    prompt: "Send me a weekly list of top new OTT movies, anime, and trending web series every Friday"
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
  authUser = null, authConfig = null, initialTab = null, clearInitialTab, onOpenAuth, onAuthUserUpdated, onSignOut, isModal = false, onClose, onNavigate
}: Props) {
  const [tab, setTab] = useState<SettingsTab>(() => mapInitialTab(initialTab));
  const [filter, setFilter] = useState("");
  const [siteDraft, setSiteDraft] = useState("");
  const [creds, setCreds] = useState<ClientCredentials>(loadCredentials());
  const [showKey, setShowKey] = useState(false);
  const [showAdm, setShowAdm] = useState(false);
  const [showMoreThemes, setShowMoreThemes] = useState(false);

  useEffect(() => {
    if (initialTab) {
      setTab(mapInitialTab(initialTab));
      clearInitialTab?.();
    }
  }, [initialTab, clearInitialTab]);

  // Personalization (backend synced)
  const [customInstr, setCustomInstr] = useState("");
  const [instrBusy, setInstrBusy] = useState(false);
  const [locBusy, setLocBusy] = useState(false);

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

  // Pulse & Scheduled Search (backend synced)
  const [pulseCfg, setPulseCfg] = useState({ enabled: true, deliveryHourIst: 7, maxCards: 4, muteTopics: "", boostTopics: "" });
  const [schedPrompt, setSchedPrompt] = useState("");
  const [schedBusy, setSchedBusy] = useState(false);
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

  // S-Tier Controls (BYOK Vault, Spend Cap, Banked Resets)
  const [sTier, setSTier] = useState<any>(null);
  const [spendCapDraft, setSpendCapDraft] = useState<number>(0);
  const [byokProvider, setByokProvider] = useState("gemini");
  const [byokKeyDraft, setByokKeyDraft] = useState("");
  const [byokBusy, setByokBusy] = useState(false);
  const [showAddCred, setShowAddCred] = useState(false);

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
        setCustomInstr(stripProfileHeader(val || ""));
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
    if (tab === "plans" || tab === "vault") void loadSTier();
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
    return CATEGORIES.filter((c) => `${c.label} ${c.group} ${c.keywords}`.toLowerCase().includes(q));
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

  const createScheduledSearch = async (rawPrompt?: string) => {
    const text = (rawPrompt ?? schedPrompt).trim();
    if (!text) return;
    setSchedBusy(true);
    const d = await api({ action: "reminder", message: text, text });
    setSchedBusy(false);
    if (d?.success !== false) {
      setSchedPrompt("");
      toast("Scheduled search created in Automate!", "ok");
    } else {
      toast(d?.error || "Could not create scheduled search", "err");
    }
  };

  const syncPersonalizationToCloud = async (nextPrefs?: NexusPrefs, overrideFreeform?: string) => {
    const p = nextPrefs || prefs;
    const freeform = overrideFreeform !== undefined ? overrideFreeform : customInstr;
    const payload = composePersonalizationInstructions(p, freeform);
    setInstrBusy(true);
    const d = await api({ action: "set_custom_instructions", instructions: payload });
    setInstrBusy(false);
    toast(d?.success !== false ? "Personalization synced to cloud" : d?.error || "Sync failed", d?.success !== false ? "ok" : "err");
  };

  const detectLocation = () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      toast("Geolocation not supported in this browser", "err");
      return;
    }
    setLocBusy(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude.toFixed(2);
        const lon = pos.coords.longitude.toFixed(2);
        const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
        const label = tz ? `${tz.replace(/_/g, " ")} (${lat}, ${lon})` : `${lat}, ${lon}`;
        const next = { ...prefs, locationLabel: label };
        updatePrefs({ locationLabel: label });
        setLocBusy(false);
        void syncPersonalizationToCloud(next);
      },
      (err) => {
        setLocBusy(false);
        toast(err?.message || "Location permission denied", "err");
      },
      { timeout: 8000 }
    );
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

  const isLightTheme = prefs.theme === "parchment" || prefs.theme === "paper";
  const isDarkTheme = prefs.theme === "obsidian" || prefs.theme === "oled" || prefs.theme === "slate";

  return (
    <div className={isModal ? "nx-ppx-settings-modal" : "nx-page"}>
      <div className={isModal ? "nx-ppx-settings-inner" : "nx-page-inner"} style={isModal ? undefined : { maxWidth: 1120 }}>
        {!isModal && (
          <div className="nx-page-header">
            <div>
              <h1 className="nx-page-title">Settings</h1>
              <p className="nx-page-desc">Organized workspace control center — preferences, cloud-synced personalization, memory, credential vault &amp; billing.</p>
            </div>
            <span className="nx-badge ok">Auto-saved</span>
          </div>
        )}
        {isModal && onClose && (
          <button type="button" className="nx-ppx-modal-close" onClick={onClose} aria-label="Close settings" title="Close (Esc)">
            <X size={16} />
          </button>
        )}

        <div className={isModal ? "nx-ppx-settings-grid" : "nx-settings-layout"}>
          {/* Left Grouped Category Rail */}
          <aside className={isModal ? "nx-ppx-set-rail" : "nx-settings-rail"}>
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
              {GROUPS.map((group) => {
                const items = visibleTabs.filter((c) => c.group === group);
                if (!items.length) return null;
                return (
                  <div key={group} className="nx-settings-group">
                    <div className="nx-settings-group-label">{group}</div>
                    {items.map(({ id, label, icon: Icon }) => (
                      <button
                        key={id}
                        className={`nx-settings-nav-btn${tab === id ? " active" : ""}`}
                        onClick={() => setTab(id)}
                      >
                        <Icon size={15} strokeWidth={1.75} />
                        <span>{label}</span>
                      </button>
                    ))}
                  </div>
                );
              })}
              {!visibleTabs.length && <div className="nx-muted" style={{ padding: "10px 8px", fontSize: 12 }}>No matching settings</div>}
            </nav>
          </aside>

          {/* Right Settings Content */}
          <div className={isModal ? "nx-ppx-set-pane" : "nx-settings-body"} key={tab}>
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

            {tab === "preferences" && (
              <div className="nx-col" style={{ gap: 18 }}>
                <div className="nx-set-section">
                  <div className="nx-set-section-head">
                    <h2>Preferences</h2>
                    <p className="nx-muted">Appearance, typography, language, and chat behavior.</p>
                  </div>

                  <div className="nx-set-card">
                    <div className="nx-set-card-block">
                      <div className="nx-set-title">Theme</div>
                      <div className="nx-set-desc">How NEXUS looks on your device</div>
                      <div className="nx-theme-visual-grid">
                        <button
                          type="button"
                          className={`nx-theme-visual-card${isLightTheme ? " active" : ""}`}
                          onClick={() => { updatePrefs({ theme: "parchment" }); toast("Theme: Light", "ok"); }}
                        >
                          <div className="nx-theme-thumb light">
                            <span className="t-rail" />
                            <span className="t-main"><i /><b /><em /></span>
                          </div>
                          <span className="nx-theme-visual-label">{isLightTheme && <Check size={12} />} Light</span>
                        </button>
                        <button
                          type="button"
                          className={`nx-theme-visual-card${isDarkTheme ? " active" : ""}`}
                          onClick={() => { updatePrefs({ theme: "obsidian" }); toast("Theme: Dark", "ok"); }}
                        >
                          <div className="nx-theme-thumb dark">
                            <span className="t-rail" />
                            <span className="t-main"><i /><b /><em /></span>
                          </div>
                          <span className="nx-theme-visual-label">{isDarkTheme && <Check size={12} />} Dark</span>
                        </button>
                        <button
                          type="button"
                          className={`nx-theme-visual-card${prefs.theme === "system" ? " active" : ""}`}
                          onClick={() => { updatePrefs({ theme: "system" }); toast("Theme: Auto", "ok"); }}
                        >
                          <div className="nx-theme-thumb auto">
                            <span className="t-half-l"><i /><b /></span>
                            <span className="t-half-r"><i /><b /></span>
                          </div>
                          <span className="nx-theme-visual-label">{prefs.theme === "system" && <Check size={12} />} Auto</span>
                        </button>
                      </div>
                      <div style={{ marginTop: 10 }}>
                        <button type="button" className="nx-chip" onClick={() => setShowMoreThemes((v) => !v)}>
                          {showMoreThemes ? "Hide studio palettes" : "More palettes (OLED, Slate, Paper)"}
                        </button>
                        {showMoreThemes && (
                          <div className="nx-theme-grid" style={{ marginTop: 10 }}>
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
                                <div style={{ fontWeight: 600, fontSize: 12.5 }}>{t.name}</div>
                                <div className="nx-muted" style={{ fontSize: 11 }}>{t.desc}</div>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="nx-set-divider" />

                    <div className="nx-set-card-block nx-font-row">
                      <div className="nx-set-meta">
                        <div className="nx-set-title">Answer font</div>
                        <div className="nx-set-desc">Font style for AI response text</div>
                      </div>
                      <div className="nx-font-card-grid">
                        {([
                          { id: "serif" as ProseFontId, label: "Serif", family: "var(--font-serif)" },
                          { id: "sans" as ProseFontId, label: "Sans-serif", family: "var(--font-sans)" },
                          { id: "mono" as ProseFontId, label: "Mono", family: "var(--font-mono)" }
                        ]).map((f) => (
                          <button
                            key={f.id}
                            type="button"
                            className={`nx-font-card${prefs.proseFont === f.id ? " active" : ""}`}
                            onClick={() => updatePrefs({ proseFont: f.id })}
                          >
                            <span className="nx-font-glyph" style={{ fontFamily: f.family }}>Aa</span>
                            <span className="nx-font-name">{prefs.proseFont === f.id && <Check size={11} />} {f.label}</span>
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="nx-set-divider" />

                    <div className="nx-set-card-block">
                      <div className="nx-set-title" style={{ marginBottom: 8 }}>Accent color &amp; surface</div>
                      <div className="nx-row" style={{ gap: 8, flexWrap: "wrap", justifyContent: "space-between", alignItems: "center" }}>
                        <div className="nx-row" style={{ gap: 8, flexWrap: "wrap" }}>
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
                        <div className="nx-seg">
                          {(["glass", "crisp"] as SurfaceStyleId[]).map((s) => (
                            <button key={s} className={`nx-seg-btn${prefs.surfaceStyle === s ? " active" : ""}`} onClick={() => updatePrefs({ surfaceStyle: s })}>
                              {s === "glass" ? "Glass" : "Crisp"}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="nx-set-section">
                  <div className="nx-set-subhead">Language &amp; Interaction</div>
                  <div className="nx-set-card">
                    <SettingRow title="Preferred response language" desc="The language used for AI responses across new chats">
                      <CustomSelect
                        value={prefs.defaultLanguage}
                        options={[
                          { value: "auto", label: "Automatic (detect input)" },
                          { value: "en", label: "English" },
                          { value: "hinglish", label: "Hinglish (Roman)" },
                          { value: "hi", label: "Hindi (हिन्दी)" },
                          { value: "ta", label: "Tamil" },
                          { value: "te", label: "Telugu" },
                          { value: "bn", label: "Bengali" },
                          { value: "mr", label: "Marathi" },
                          { value: "gu", label: "Gujarati" },
                          { value: "es", label: "Spanish" },
                          { value: "fr", label: "French" },
                          { value: "ja", label: "Japanese" }
                        ]}
                        onChange={(v) => { updatePrefs({ defaultLanguage: v }); toast("Response language updated", "ok"); }}
                        size="sm"
                        align="right"
                        ariaLabel="Preferred response language"
                      />
                    </SettingRow>
                    <SettingRow title="Autosuggest" desc="Show smart follow-up question suggestions under answers">
                      <Toggle checked={prefs.autosuggest !== false && prefs.showFollowUps} onChange={(v) => updatePrefs({ autosuggest: v, showFollowUps: v })} label="Autosuggest" />
                    </SettingRow>
                    <SettingRow title="Enter to Send" desc="Turn off for Ctrl/⌘+Enter send (great for multi-line coding prompts)">
                      <Toggle checked={prefs.enterToSend} onChange={(v) => updatePrefs({ enterToSend: v })} label="Enter to send" />
                    </SettingRow>
                    <SettingRow title="Auto-Open Artifacts" desc="Slide open HTML, slides &amp; SVG apps automatically in split view">
                      <Toggle checked={prefs.autoOpenArtifacts} onChange={(v) => updatePrefs({ autoOpenArtifacts: v })} label="Auto-open artifacts" />
                    </SettingRow>
                    <SettingRow title="Expand Thinking Steps by Default" desc="Always show reasoning progress timeline without clicking">
                      <Toggle checked={prefs.expandThinking} onChange={(v) => updatePrefs({ expandThinking: v })} label="Expand thinking steps" />
                    </SettingRow>
                    <SettingRow title="Auto-Scroll While Streaming" desc="Keep the newest streamed tokens in view">
                      <Toggle checked={prefs.autoScrollStream} onChange={(v) => updatePrefs({ autoScrollStream: v })} label="Auto-scroll" />
                    </SettingRow>
                    <SettingRow title="Completion Sound Chime" desc="Play a gentle harmonic tone when long replies finish">
                      <div className="nx-row-nowrap" style={{ gap: 8 }}>
                        <button className="nx-btn sm" onClick={() => { playCompletionChime(); toast("Played chime", "info"); }}>Test</button>
                        <Toggle checked={prefs.completionChime} onChange={(v) => updatePrefs({ completionChime: v })} label="Completion chime" />
                      </div>
                    </SettingRow>
                  </div>
                </div>

                <div className="nx-set-section">
                  <div className="nx-set-subhead">Layout, Code &amp; Motion</div>
                  <div className="nx-set-card">
                    <SettingRow title="UI Density &amp; Font Size" desc="Comfortable reading scale across chat &amp; panels">
                      <div className="nx-seg">
                        {(["compact", "comfortable", "spacious"] as DensityId[]).map((d) => (
                          <button key={d} className={`nx-seg-btn${prefs.density === d ? " active" : ""}`} onClick={() => updatePrefs({ density: d })}>{d}</button>
                        ))}
                      </div>
                    </SettingRow>
                    <SettingRow title="Chat Reading Width" desc="Wider canvas helps coders read tables &amp; diffs side-by-side">
                      <div className="nx-seg">
                        {(["focused", "wide", "full"] as ChatWidthId[]).map((w) => (
                          <button key={w} className={`nx-seg-btn${prefs.chatWidth === w ? " active" : ""}`} onClick={() => updatePrefs({ chatWidth: w })}>{w}</button>
                        ))}
                      </div>
                    </SettingRow>
                    <SettingRow title="Animation Feel" desc="Control transitions across views, drawers &amp; menus">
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
                    <SettingRow title="Keyboard shortcut hints" desc="Display shortcuts as symbols (⌘⇧) or full key names (Ctrl+Shift)">
                      <CustomSelect
                        value={prefs.keyboardHintStyle || "text"}
                        options={[
                          { value: "text", label: "Text" },
                          { value: "symbols", label: "Symbols" }
                        ]}
                        onChange={(v) => updatePrefs({ keyboardHintStyle: v as KeyboardHintStyleId })}
                        size="sm"
                        align="right"
                        ariaLabel="Keyboard shortcut hints"
                      />
                    </SettingRow>
                    <SettingRow title="Opt out of advertising tracking" desc="Save an advertising tracking opt-out preference for your account">
                      <Toggle checked={prefs.adTrackingOptOut !== false} onChange={(v) => updatePrefs({ adTrackingOptOut: v })} label="Opt out of advertising tracking" />
                    </SettingRow>
                  </div>
                </div>

                <div className="nx-set-section">
                  <div className="nx-set-subhead">Artificial Intelligence</div>
                  <div className="nx-set-card">
                    <SettingRow title="Image generation model" desc="Select high-speed or studio-quality visual synthesis">
                      <button type="button" className="nx-btn sm" onClick={() => setTab("plans")}>
                        {quota?.plan && quota.plan !== "free" ? "Active (Pro)" : "Upgrade to select"}
                      </button>
                    </SettingRow>
                    <SettingRow title="Video generation model" desc="Studio motion synthesis (coming to Max tier)">
                      <button type="button" className="nx-btn sm" onClick={() => setTab("plans")}>
                        Upgrade to Max
                      </button>
                    </SettingRow>
                    <SettingRow title="AI data retention" desc="Allow anonymized diagnostics to improve NEXUS routing. Turn off to opt out.">
                      <Toggle checked={!prefs.trainingOptOut} onChange={(v) => updatePrefs({ trainingOptOut: !v })} label="AI data retention" />
                    </SettingRow>
                  </div>
                </div>
              </div>
            )}

            {tab === "personalization" && (
              <div className="nx-col" style={{ gap: 18 }}>
                <div className="nx-set-section">
                  <div className="nx-set-section-head" style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
                    <div>
                      <h2>Personalization</h2>
                      <p className="nx-muted">All profile fields, location, and response preferences sync directly to your NEXUS cloud prompt across Web &amp; Android.</p>
                    </div>
                    <button
                      className="nx-btn primary sm"
                      disabled={instrBusy}
                      onClick={() => void syncPersonalizationToCloud()}
                    >
                      {instrBusy ? "Syncing…" : "Save & Sync"}
                    </button>
                  </div>

                  <div className="nx-set-card">
                    <SettingRow title="Display name" desc="How NEXUS addresses you in conversations">
                      <input
                        className="nx-input nx-set-field"
                        placeholder="e.g. Akhil"
                        value={prefs.displayName}
                        onChange={(e) => updatePrefs({ displayName: e.target.value })}
                      />
                    </SettingRow>
                    <SettingRow title="Your occupation" desc="Tailors technical depth and examples">
                      <input
                        className="nx-input nx-set-field"
                        placeholder="Engineer, student, designer, etc."
                        value={prefs.userRole}
                        onChange={(e) => updatePrefs({ userRole: e.target.value })}
                      />
                    </SettingRow>
                    <SettingRow title="Company name" desc="Optional workspace or project context">
                      <input
                        className="nx-input nx-set-field"
                        placeholder="NEXUS Labs, Acme Corp, etc."
                        value={prefs.companyName || ""}
                        onChange={(e) => updatePrefs({ companyName: e.target.value })}
                      />
                    </SettingRow>
                    <div className="nx-set-row" style={{ alignItems: "flex-start" }}>
                      <div className="nx-set-meta">
                        <div className="nx-set-title">Custom instructions</div>
                        <div className="nx-set-desc">Preferences, tone, interests &amp; rules ({customInstr.length} / 1600 chars)</div>
                      </div>
                      <div className="nx-set-control" style={{ flex: 1, maxWidth: 420 }}>
                        <textarea
                          className="nx-textarea"
                          style={{ width: "100%" }}
                          rows={4}
                          maxLength={1600}
                          placeholder="Preferences, interests and more about you…"
                          value={customInstr}
                          onChange={(e) => setCustomInstr(e.target.value)}
                        />
                      </div>
                    </div>
                  </div>
                </div>

                <div className="nx-set-section">
                  <div className="nx-set-subhead">Location</div>
                  <div className="nx-set-card">
                    <SettingRow
                      title="Share location"
                      desc={prefs.locationLabel ? `Active: ${prefs.locationLabel}` : "Share to use precise location for local news, weather &amp; results"}
                    >
                      <div className="nx-row-nowrap" style={{ gap: 6 }}>
                        <input
                          className="nx-input"
                          style={{ width: 170, fontSize: 12.5 }}
                          placeholder="City or region…"
                          value={prefs.locationLabel || ""}
                          onChange={(e) => updatePrefs({ locationLabel: e.target.value })}
                        />
                        <button type="button" className="nx-btn sm" disabled={locBusy} onClick={detectLocation}>
                          <MapPin size={13} /> {locBusy ? "Locating…" : "Share location"}
                        </button>
                      </div>
                    </SettingRow>
                  </div>
                </div>

                <div className="nx-set-section">
                  <div className="nx-set-subhead">Response preferences</div>
                  <p className="nx-muted" style={{ margin: "-6px 0 8px", fontSize: 12.2 }}>Set the style of how NEXUS responds to general queries. Automatically synced to chat.</p>
                  <div className="nx-set-card">
                    <SettingRow title="Response Length" desc="Control default verbosity of answers">
                      <CustomSelect
                        value={prefs.responseLength || "default"}
                        options={[
                          { value: "default", label: "Default" },
                          { value: "concise", label: "Concise & Direct" },
                          { value: "detailed", label: "Detailed & Thorough" }
                        ]}
                        onChange={(v) => {
                          const next = { ...prefs, responseLength: v as ResponseLengthId };
                          updatePrefs({ responseLength: v as ResponseLengthId });
                          void syncPersonalizationToCloud(next);
                        }}
                        size="sm"
                        align="right"
                        ariaLabel="Response length"
                      />
                    </SettingRow>
                    <SettingRow title="Headers and Lists" desc="Choose structured headings/bullets or flowing paragraphs">
                      <CustomSelect
                        value={prefs.headersAndLists || "default"}
                        options={[
                          { value: "default", label: "Default" },
                          { value: "structured", label: "Structured (Headings & Lists)" },
                          { value: "minimal", label: "Minimal (Flowing Prose)" }
                        ]}
                        onChange={(v) => {
                          const next = { ...prefs, headersAndLists: v as HeadersListsId };
                          updatePrefs({ headersAndLists: v as HeadersListsId });
                          void syncPersonalizationToCloud(next);
                        }}
                        size="sm"
                        align="right"
                        ariaLabel="Headers and lists"
                      />
                    </SettingRow>
                    <SettingRow title="Base Style &amp; Tone" desc="Applied automatically to every new message">
                      <CustomSelect
                        value={prefs.defaultStyle}
                        options={[
                          { value: "normal", label: "Balanced (Default)" },
                          { value: "concise", label: "Concise & Direct" },
                          { value: "explanatory", label: "Explanatory Tutor" },
                          { value: "formal", label: "Formal Executive" },
                          { value: "developer", label: "Developer / Staff Eng" },
                          { value: "study", label: "Study Notes Mode" }
                        ]}
                        onChange={(v) => { updatePrefs({ defaultStyle: v as any }); toast("Base style updated", "ok"); }}
                        size="sm"
                        align="right"
                        ariaLabel="Base style and tone"
                      />
                    </SettingRow>
                  </div>
                </div>

                <div className="nx-set-section">
                  <div className="nx-set-subhead">One-click Persona Presets</div>
                  <div className="nx-set-card">
                    <div className="nx-set-card-block">
                      <div className="nx-row" style={{ gap: 6, flexWrap: "wrap" }}>
                        {ROLE_PRESETS.map((p) => (
                          <button key={p.label} className="nx-chip" onClick={() => {
                            const merged = `About me: ${p.about}\nHow to respond: ${p.style}`;
                            setCustomInstr(merged);
                            const next = { ...prefs, userRole: p.role, customAbout: p.about, customStyleNote: p.style };
                            updatePrefs({ userRole: p.role, customAbout: p.about, customStyleNote: p.style });
                            void syncPersonalizationToCloud(next, merged);
                          }}>
                            <Sparkles size={11} color="var(--accent)" /> {p.label}
                          </button>
                        ))}
                        <button className="nx-chip" onClick={() => {
                          setCustomInstr("");
                          const next = { ...prefs, displayName: "", userRole: "", companyName: "", locationLabel: "", responseLength: "default" as ResponseLengthId, headersAndLists: "default" as HeadersListsId };
                          updatePrefs(next);
                          void syncPersonalizationToCloud(next, "");
                        }}>
                          Clear All
                        </button>
                      </div>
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
              <div className="nx-col" style={{ gap: 16 }}>
                <div className="nx-set-section">
                  <div className="nx-set-section-head">
                    <h2>Memory</h2>
                    <p className="nx-muted">Use previous chats and durable facts to answer future questions.</p>
                  </div>
                  <div className="nx-set-card">
                    <SettingRow title="Persistent Memory" desc="Remember personal facts, names &amp; preferences across chats">
                      <Toggle checked={memCfg.enabled} onChange={(v) => void saveMemCfg({ enabled: v })} label="Enable memory" />
                    </SettingRow>
                    <SettingRow title="Auto-Save Facts from Chat" desc="Automatically capture &amp; update facts you share naturally">
                      <Toggle checked={memCfg.autoSave} onChange={(v) => void saveMemCfg({ autoSave: v })} label="Auto-save facts" />
                    </SettingRow>
                    <SettingRow title="Background Dreaming" desc="Consolidate, merge &amp; resolve contradictions periodically">
                      <Toggle checked={memCfg.dreamingEnabled} onChange={(v) => void saveMemCfg({ dreamingEnabled: v })} label="Dreaming enabled" />
                    </SettingRow>
                    <SettingRow title="Dreaming Mode" desc="Auto-apply insights or queue them in the Review Inbox">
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
                </div>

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
                      placeholder="Add a durable fact (e.g. I live in Lucknow, prefer crisp Hinglish)…"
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
                        {memories.length ? "No memories match this filter." : "Your Memory Vault is empty. Tell NEXUS facts in chat or add one above."}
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
                            <button className="nx-icon-btn" title={m.pinned ? "Unpin memory" : "Pin memory"} onClick={() => void updateMemoryItem(m.id, { pinned: !m.pinned }, m.pinned ? "Unpinned" : "Pinned")}>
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
                  <h3>Sensitive-Topic Guard &amp; Actions</h3>
                  <div className="nx-item-card" style={{ borderColor: "var(--ok)", background: "var(--ok-soft)" }}>
                    <div className="nx-row" style={{ gap: 8 }}>
                      <Lock size={14} color="var(--ok)" />
                      <strong style={{ fontSize: 13 }}>Hard-blocked always (cannot be turned off)</strong>
                    </div>
                    <div className="nx-muted">Passwords, API keys, OAuth tokens, OTPs, 16-digit card numbers, CVVs &amp; PAN IDs are never stored in memory.</div>
                  </div>
                  <SettingRow title="Allow Optional Sensitive Categories" desc="If off, health, politics &amp; religion facts are skipped">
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
                  <div className="nx-row" style={{ gap: 8, marginTop: 6 }}>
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

            {tab === "notifications" && (
              <div className="nx-col" style={{ gap: 18 }}>
                <div className="nx-set-section">
                  <div className="nx-set-section-head">
                    <h2>Notifications</h2>
                    <p className="nx-muted">Manage browser alerts, daily Pulse briefings, and scheduled recurring searches.</p>
                  </div>
                  <div className="nx-set-card">
                    <SettingRow title="Browser notifications" desc={`Current permission: ${notifPerm}`}>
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
                    {([
                      { key: "activity", title: "Activity and updates", desc: "Get notified when your tasks need input or are completed" },
                      { key: "automations", title: "Automations", desc: "Get updates when your automations run or complete" },
                      { key: "shared", title: "Shared activity", desc: "Get notified when someone shares sessions or files with you" },
                      { key: "usage", title: "Usage and credits", desc: "Get notified about usage updates and remaining credits" },
                      { key: "product", title: "Product updates", desc: "Get notified about new features, tips, and occasional updates" }
                    ] as Array<{ key: keyof NotifChannelsPref; title: string; desc: string }>).map((row) => (
                      <SettingRow key={row.key} title={row.title} desc={row.desc}>
                        <CustomSelect
                          value={prefs.notifChannels?.[row.key] || "email"}
                          options={[
                            { value: "email", label: "Email" },
                            { value: "push", label: "Push" },
                            { value: "off", label: "Off" }
                          ]}
                          onChange={(nextMode) => {
                            updatePrefs({
                              notifChannels: {
                                ...(prefs.notifChannels || { activity: "email", automations: "email", shared: "email", usage: "email", product: "email" }),
                                [row.key]: nextMode as NotifChannelMode
                              }
                            });
                          }}
                          size="sm"
                          align="right"
                          ariaLabel={row.title}
                        />
                      </SettingRow>
                    ))}
                    <SettingRow title="Daily Pulse Digest" desc="Curate morning updates automatically from your interests &amp; projects">
                      <Toggle checked={pulseCfg.enabled} onChange={(v) => setPulseCfg((p) => ({ ...p, enabled: v }))} label="Enable Pulse" />
                    </SettingRow>
                    <SettingRow title={`Delivery Hour (${String(pulseCfg.deliveryHourIst).padStart(2, "0")}:00 IST)`} desc="When daily digest prepares cards">
                      <input className="nx-range" type="range" min={0} max={23} value={pulseCfg.deliveryHourIst} onChange={(e) => setPulseCfg((p) => ({ ...p, deliveryHourIst: Number(e.target.value) }))} />
                    </SettingRow>
                    <SettingRow title={`Max Cards (${pulseCfg.maxCards})`} desc="Number of cards per digest">
                      <input className="nx-range" type="range" min={1} max={6} value={pulseCfg.maxCards} onChange={(e) => setPulseCfg((p) => ({ ...p, maxCards: Number(e.target.value) }))} />
                    </SettingRow>
                    <SettingRow title="Telegram Bot Webhook" desc={tgStatus?.webhookSecretConfigured ? "Webhook secret configured" : "Configure in Connect → Telegram"}>
                      <span className={`nx-badge${tgStatus?.webhookSecretConfigured ? " ok" : ""}`}>{tgStatus?.webhookSecretConfigured ? "Ready" : "Unlinked"}</span>
                    </SettingRow>
                    <div className="nx-set-card-block" style={{ display: "grid", gap: 10 }}>
                      <div className="nx-grid-2">
                        <label className="nx-col" style={{ gap: 4 }}>
                          <span className="nx-muted" style={{ fontSize: 12 }}>Boost Topics (comma-separated)</span>
                          <input className="nx-input" placeholder="cloudflare, android, AI" value={pulseCfg.boostTopics} onChange={(e) => setPulseCfg((p) => ({ ...p, boostTopics: e.target.value }))} />
                        </label>
                        <label className="nx-col" style={{ gap: 4 }}>
                          <span className="nx-muted" style={{ fontSize: 12 }}>Mute Topics (comma-separated)</span>
                          <input className="nx-input" placeholder="crypto, celebrity news" value={pulseCfg.muteTopics} onChange={(e) => setPulseCfg((p) => ({ ...p, muteTopics: e.target.value }))} />
                        </label>
                      </div>
                      <button className="nx-btn primary sm" style={{ alignSelf: "flex-start" }} onClick={() => void savePulseCfg()}>Save Pulse Preferences</button>
                    </div>
                  </div>
                </div>

                <div className="nx-set-section">
                  <div className="nx-set-subhead">Create a Scheduled Search</div>
                  <p className="nx-muted" style={{ margin: "-6px 0 8px", fontSize: 12.2 }}>Schedule recurring updates on topics you care about — saved directly to Automate.</p>
                  <div className="nx-set-card">
                    <div className="nx-set-card-block">
                      <div className="nx-sched-box">
                        <textarea
                          className="nx-sched-input"
                          rows={2}
                          placeholder="Send me a daily summary of AI news every morning at 8 AM…"
                          value={schedPrompt}
                          onChange={(e) => setSchedPrompt(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && !e.shiftKey) {
                              e.preventDefault();
                              void createScheduledSearch();
                            }
                          }}
                        />
                        <button
                          type="button"
                          className="nx-sched-submit"
                          disabled={schedBusy || !schedPrompt.trim()}
                          onClick={() => void createScheduledSearch()}
                          title="Create scheduled search"
                        >
                          <ArrowUp size={15} />
                        </button>
                      </div>
                      <div className="nx-sched-grid">
                        {SCHEDULED_TEMPLATES.map((tpl) => (
                          <button
                            key={tpl.title}
                            type="button"
                            className="nx-sched-tpl"
                            onClick={() => setSchedPrompt(tpl.prompt)}
                          >
                            <div className="nx-sched-tpl-title">{tpl.title}</div>
                            <div className="nx-sched-tpl-desc">{tpl.desc}</div>
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {tab === "configuration" && (
              <div className="nx-col" style={{ gap: 18 }}>
                <div className="nx-set-section">
                  <div className="nx-set-section-head">
                    <h2>Configuration</h2>
                    <p className="nx-muted">Configure context window, AI defaults, search engine, and sandbox terminal execution.</p>
                  </div>

                  <div className="nx-set-card">
                    <SettingRow title="Extended context window" desc="Keep 48 messages visible to NEXUS before compaction (instead of 24). Helps accuracy in long threads.">
                      <Toggle checked={!!prefs.extendedContext} onChange={(v) => { updatePrefs({ extendedContext: v }); toast(v ? "Extended context (48 turns) enabled" : "Standard context (24 turns)", "ok"); }} label="Extended context window" />
                    </SettingRow>
                    <SettingRow title="Queue messages while working" desc="Hold follow-up drafts smoothly until NEXUS finishes streaming its current reply">
                      <Toggle checked={!!prefs.queueMessages} onChange={(v) => updatePrefs({ queueMessages: v })} label="Queue messages" />
                    </SettingRow>
                    <SettingRow title="Enable RAG Docs by Default" desc="Search your indexed files automatically in new chats">
                      <Toggle checked={prefs.defaultRag} onChange={(v) => updatePrefs({ defaultRag: v })} label="Default RAG" />
                    </SettingRow>
                    <SettingRow title="Smart Response Cache" desc="Speed up repeated non-personal queries">
                      <Toggle checked={prefs.useResponseCache} onChange={(v) => updatePrefs({ useResponseCache: v })} label="Response cache" />
                    </SettingRow>
                    <SettingRow title="Default Thinking Effort" desc="Higher effort adds deeper multi-step reasoning">
                      <div className="nx-seg">
                        {(["low", "medium", "high", "xhigh"] as const).map((lv) => (
                          <button key={lv} className={`nx-seg-btn${prefs.defaultEffort === lv ? " active" : ""}`} onClick={() => updatePrefs({ defaultEffort: lv })}>{lv}</button>
                        ))}
                      </div>
                    </SettingRow>
                    <SettingRow title="Default Chat Mode" desc="Starting mode when you open a fresh chat">
                      <CustomSelect
                        value={prefs.defaultMode}
                        options={[
                          { value: "chat", label: "Auto (Smart Router)" },
                          { value: "big_brain", label: "Think (Deep Verify)" },
                          { value: "deeper_search", label: "Deep Search (Web + Pulse)" },
                          { value: "deep_research", label: "Research Report" },
                          { value: "council", label: "4-Agent Council" }
                        ]}
                        onChange={(v) => updatePrefs({ defaultMode: v as any })}
                        size="sm"
                        align="right"
                        ariaLabel="Default chat mode"
                      />
                    </SettingRow>
                    <SettingRow title="Web Search Engine Mode" desc="Fusion runs multi-source parallel search; Deep also reads the top webpage in full">
                      <div className="nx-seg">
                        {(["fast", "fusion", "deep"] as SearchModeId[]).map((sm) => (
                          <button key={sm} className={`nx-seg-btn${prefs.searchMode === sm ? " active" : ""}`} onClick={() => { updatePrefs({ searchMode: sm }); toast(`Web search: ${sm}`, "ok"); }}>{sm}</button>
                        ))}
                      </div>
                    </SettingRow>
                    <SettingRow title="Search Region &amp; News Locale" desc="Prioritize India-first portals or global English sources">
                      <div className="nx-seg">
                        {(["in", "global"] as SearchRegionId[]).map((reg) => (
                          <button key={reg} className={`nx-seg-btn${prefs.searchRegion === reg ? " active" : ""}`} onClick={() => { updatePrefs({ searchRegion: reg }); toast(`Search region: ${reg === "in" ? "India" : "Global"}`, "ok"); }}>
                            {reg === "in" ? "India" : "Global"}
                          </button>
                        ))}
                      </div>
                    </SettingRow>
                  </div>
                </div>

                <div className="nx-set-section">
                  <div className="nx-set-subhead">Terminal &amp; Sandbox Execution</div>
                  <div className="nx-set-card">
                    <SettingRow title="Enable Terminal in Chat" desc="Run shell, Python 3.12, JS, and data plots directly inside chat replies">
                      <Toggle checked={prefs.terminalEnabled !== false} onChange={(v) => updatePrefs({ terminalEnabled: v })} label="Enable terminal in chat" />
                    </SettingRow>
                    <SettingRow title="Default Runtime" desc="Auto uses Cloud Linux when connected, otherwise Local Sandbox">
                      <div className="nx-seg">
                        {([
                          { id: "auto", label: "Auto" },
                          { id: "browser", label: "Local" },
                          { id: "cloud", label: "Cloud" }
                        ] as Array<{ id: TerminalRuntimeId; label: string }>).map((opt) => (
                          <button key={opt.id} className={`nx-seg-btn${(prefs.terminalRuntime || "auto") === opt.id ? " active" : ""}`} onClick={() => updatePrefs({ terminalRuntime: opt.id })}>
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </SettingRow>
                    <SettingRow title="Command Approval Policy" desc="Control when NEXUS asks confirmation before running terminal commands">
                      <div className="nx-seg">
                        {([
                          { id: "auto_safe", label: "Auto-safe" },
                          { id: "always_ask", label: "Ask" },
                          { id: "autonomous", label: "Auto" }
                        ] as Array<{ id: TerminalApprovalId; label: string }>).map((opt) => (
                          <button key={opt.id} className={`nx-seg-btn${(prefs.terminalApprovalPolicy || "auto_safe") === opt.id ? " active" : ""}`} onClick={() => updatePrefs({ terminalApprovalPolicy: opt.id })}>
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </SettingRow>
                    <SettingRow title={`Max Agent Steps (${prefs.terminalMaxSteps || 8})`} desc="Maximum iterative commands NEXUS can chain per turn">
                      <input className="nx-range" type="range" min={3} max={15} value={prefs.terminalMaxSteps || 8} onChange={(e) => updatePrefs({ terminalMaxSteps: Number(e.target.value) })} />
                    </SettingRow>
                    <SettingRow title={`Command Timeout (${prefs.terminalTimeoutSec || 30}s)`} desc="Hard time cap per executed shell or Python command">
                      <input className="nx-range" type="range" min={15} max={120} step={15} value={prefs.terminalTimeoutSec || 30} onChange={(e) => updatePrefs({ terminalTimeoutSec: Number(e.target.value) })} />
                    </SettingRow>
                    <SettingRow title="Auto-load Python Packages" desc="Auto-install numpy, pandas, matplotlib, scipy, sympy, scikit-learn &amp; pillow">
                      <Toggle checked={prefs.terminalAutoPackages !== false} onChange={(v) => updatePrefs({ terminalAutoPackages: v })} label="Auto-load packages" />
                    </SettingRow>
                    <SettingRow title="Expand Terminal Output" desc="Show stdout/stderr expanded inside the execution trace by default">
                      <Toggle checked={prefs.terminalShowOutput !== false} onChange={(v) => updatePrefs({ terminalShowOutput: v })} label="Expand terminal output" />
                    </SettingRow>
                    <SettingRow title="Local Sandbox" desc="Persistent IndexedDB /workspace · POSIX-lite shell · JS · Python 3.12 (Pyodide)">
                      <span className="nx-badge ok">Active</span>
                    </SettingRow>
                    <SettingRow
                      title="Cloud Linux Runner"
                      desc={termStatus?.cloudRuntime?.configured ? `Connected to ${termStatus.cloudRuntime.host}` : "Unlinked — configure SANDBOX_RUNNER_URL for native git, npm &amp; ffmpeg"}
                    >
                      <div className="nx-row-nowrap" style={{ gap: 6 }}>
                        <span className={`nx-badge${termStatus?.cloudRuntime?.configured ? " ok" : ""}`}>
                          {termStatus?.cloudRuntime?.configured ? "Connected" : "Unlinked"}
                        </span>
                        <button className="nx-icon-btn" title="Refresh runtime" onClick={() => { void loadTerminalStatus(); toast("Refreshed runtime status", "info"); }}>
                          <RefreshCw size={13} />
                        </button>
                      </div>
                    </SettingRow>
                  </div>
                </div>
              </div>
            )}

            {tab === "voice" && (
              <div className="nx-set-section">
                <div className="nx-set-section-head">
                  <h2>Voice &amp; Speech</h2>
                  <p className="nx-muted">Configure spoken responses, dictation language, and hands-free auto-read.</p>
                </div>
                <div className="nx-set-card">
                  <SettingRow title="Voice Engine Mode" desc="Use NEXUS Voice with automatic device fallback or instant zero-latency local voice">
                    <div className="nx-seg">
                      <button className={`nx-seg-btn${prefs.voiceMode === "auto" ? " active" : ""}`} onClick={() => updatePrefs({ voiceMode: "auto" })}>Auto Cloud</button>
                      <button className={`nx-seg-btn${prefs.voiceMode === "device" ? " active" : ""}`} onClick={() => updatePrefs({ voiceMode: "device" })}>Device Only</button>
                    </div>
                  </SettingRow>
                  <SettingRow title="Preferred Voice" desc="Used for instant playback &amp; offline fallback">
                    <div style={{ maxWidth: 260, minWidth: 180 }}>
                      <CustomSelect
                        value={prefs.voiceUri}
                        options={[
                          { value: "", label: "System Default (Auto HI/EN)" },
                          ...voices.slice(0, 40).map((v) => ({ value: v.voiceURI, label: `${v.name} (${v.lang})` }))
                        ]}
                        onChange={(v) => updatePrefs({ voiceUri: v })}
                        size="sm"
                        align="right"
                        ariaLabel="Preferred voice"
                      />
                    </div>
                  </SettingRow>
                  <SettingRow title={`Speaking Speed (${prefs.voiceRate.toFixed(2)}×)`} desc="Adjust reading pace">
                    <input className="nx-range" type="range" min={0.75} max={1.5} step={0.05} value={prefs.voiceRate} onChange={(e) => updatePrefs({ voiceRate: Number(e.target.value) })} />
                  </SettingRow>
                  <SettingRow title={`Pitch (${prefs.voicePitch.toFixed(2)})`} desc="Adjust tonal warmth">
                    <input className="nx-range" type="range" min={0.8} max={1.2} step={0.05} value={prefs.voicePitch} onChange={(e) => updatePrefs({ voicePitch: Number(e.target.value) })} />
                  </SettingRow>
                  <SettingRow title="Dictation Language" desc="Hint language for voice playback &amp; speech input">
                    <CustomSelect
                      value={prefs.dictationLang}
                      options={[
                        { value: "en-IN", label: "English (India)" },
                        { value: "hi-IN", label: "Hindi (India)" },
                        { value: "en-US", label: "English (US)" },
                        { value: "auto", label: "Auto" }
                      ]}
                      onChange={(v) => updatePrefs({ dictationLang: v })}
                      size="sm"
                      align="right"
                      ariaLabel="Dictation language"
                    />
                  </SettingRow>
                  <SettingRow title="Auto-Read AI Replies" desc="Hands-free mode — automatically speak each finished reply">
                    <Toggle checked={prefs.voiceAutoRead} onChange={(v) => updatePrefs({ voiceAutoRead: v })} label="Auto-read replies" />
                  </SettingRow>
                  <div className="nx-set-card-block">
                    <div className="nx-row" style={{ gap: 8 }}>
                      <button className="nx-btn primary sm" onClick={() => {
                        const ok = speakWithPrefs("Namaste! Main NEXUS hoon, aapka personal AI studio.", prefs);
                        toast(ok ? "Playing sample voice" : "Device speech unavailable", ok ? "ok" : "err");
                      }}><Play size={13} /> Test Voice</button>
                      <button className="nx-btn sm" onClick={() => { try { window.speechSynthesis?.cancel(); } catch {} }}><Square size={12} /> Stop</button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {tab === "vault" && (
              <div className="nx-col" style={{ gap: 18 }}>
                <div className="nx-set-section">
                  <div className="nx-set-section-head">
                    <h2>Credential vault</h2>
                    <p className="nx-muted">Store provider API keys securely. Secret values are AES-GCM encrypted and write-only after save.</p>
                  </div>

                  <div className="nx-set-card">
                    <SettingRow
                      title="Scope"
                      desc="Define BYOK API keys for external LLM providers. Only your account can use these credentials across sessions."
                    >
                      <span className={`nx-badge${sTier?.byok?.enabled ? " ok" : ""}`}>
                        {sTier?.byok?.enabled ? "Personal · Active" : "Personal (Go / Pro / Ultra)"}
                      </span>
                    </SettingRow>
                    <SettingRow title="Add credential" desc="Encrypt and store a new provider API key in your vault">
                      <button
                        type="button"
                        className="nx-btn primary sm"
                        onClick={() => setShowAddCred((v) => !v)}
                      >
                        <Plus size={13} /> Add credential
                      </button>
                    </SettingRow>

                    {showAddCred && (
                      <div className="nx-set-card-block" style={{ borderTop: "1px solid var(--border)" }}>
                        <div className="nx-row" style={{ gap: 8, flexWrap: "wrap" }}>
                          <div style={{ minWidth: 140, maxWidth: 180 }}>
                            <CustomSelect
                              value={byokProvider}
                              options={["gemini", "groq", "openrouter", "sambanova", "anthropic", "openai"].map((p) => ({
                                value: p,
                                label: p.charAt(0).toUpperCase() + p.slice(1)
                              }))}
                              onChange={(v) => setByokProvider(v)}
                              size="sm"
                              ariaLabel="Provider"
                            />
                          </div>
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
                                setShowAddCred(false);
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
                      </div>
                    )}
                  </div>
                </div>

                <div className="nx-set-section">
                  <div className="nx-set-subhead">Saved credentials</div>
                  <div className="nx-set-card">
                    {Array.isArray(sTier?.byok?.providers) && sTier.byok.providers.length > 0 ? (
                      sTier.byok.providers.map((p: any) => (
                        <SettingRow key={p.provider} title={p.provider.toUpperCase()} desc={`Write-only masked key: ${p.masked}`}>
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
                        </SettingRow>
                      ))
                    ) : (
                      <div className="nx-set-card-block nx-muted" style={{ fontSize: 12.8 }}>
                        No personal BYOK credentials saved yet.
                      </div>
                    )}
                  </div>
                </div>

                <div className="nx-set-section">
                  <div className="nx-set-subhead">Client API &amp; Developer Controls</div>
                  <div className="nx-set-card">
                    <SettingRow title="Copy Code with Markdown Fences" desc="Wrap copied code blocks in ```lang fences automatically">
                      <Toggle checked={prefs.copyCodeFenced} onChange={(v) => updatePrefs({ copyCodeFenced: v })} label="Copy fenced" />
                    </SettingRow>
                    <SettingRow title="Auto-Run Artifact Preview" desc="Render HTML &amp; SVG previews immediately inside sandboxed iframe">
                      <Toggle checked={prefs.artifactAutoRun} onChange={(v) => updatePrefs({ artifactAutoRun: v })} label="Auto-run artifacts" />
                    </SettingRow>
                    <div className="nx-set-card-block" style={{ display: "grid", gap: 8 }}>
                      <div className="nx-set-title">Browser Client Credentials (localStorage)</div>
                      <input className="nx-input" placeholder="X-User-ID" value={creds.userId} onChange={(e) => setCreds({ ...creds, userId: e.target.value })} />
                      <div className="nx-row-nowrap" style={{ gap: 6 }}>
                        <input className="nx-input" style={{ flex: 1 }} type={showKey ? "text" : "password"} placeholder="X-API-Key" value={creds.apiKey} onChange={(e) => setCreds({ ...creds, apiKey: e.target.value })} />
                        <button className="nx-icon-btn" title="Show/hide API key" onClick={() => setShowKey((v) => !v)}>{showKey ? <EyeOff size={15} /> : <Eye size={15} />}</button>
                      </div>
                      <div className="nx-row-nowrap" style={{ gap: 6 }}>
                        <input className="nx-input" style={{ flex: 1 }} type={showAdm ? "text" : "password"} placeholder="X-Admin-Token (optional)" value={creds.adminToken} onChange={(e) => setCreds({ ...creds, adminToken: e.target.value })} />
                        <button className="nx-icon-btn" title="Show/hide admin token" onClick={() => setShowAdm((v) => !v)}>{showAdm ? <EyeOff size={15} /> : <Eye size={15} />}</button>
                      </div>
                      <div className="nx-row" style={{ gap: 8, justifyContent: "space-between", flexWrap: "wrap" }}>
                        <button className="nx-btn primary sm" onClick={() => { saveCredentials(creds); onRefreshQuota(); toast("Credentials saved & synced", "ok"); }}>Save &amp; Sync</button>
                        <button className="nx-btn sm" onClick={async () => { await copyText(curlSnippet); toast("Copied cURL snippet!", "ok"); }}><Code2 size={13} /> Copy cURL</button>
                      </div>
                    </div>
                  </div>
                </div>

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
              </div>
            )}

            {tab === "privacy" && (
              <div className="nx-col" style={{ gap: 18 }}>
                <div className="nx-set-section">
                  <div className="nx-set-section-head">
                    <h2>Privacy &amp; Data</h2>
                    <p className="nx-muted">Control incognito defaults, training opt-out, backups, and local cleanup.</p>
                  </div>
                  <div className="nx-set-card">
                    <SettingRow title="Temporary Chat by Default" desc="Open every fresh chat in Incognito (skips history, memory &amp; vector recall)">
                      <Toggle checked={prefs.defaultTempChat} onChange={(v) => updatePrefs({ defaultTempChat: v })} label="Default incognito" />
                    </SettingRow>
                    <SettingRow title="Opt Out of Training &amp; Telemetry" desc="Keep your chats excluded from model improvement datasets">
                      <Toggle checked={prefs.trainingOptOut} onChange={(v) => updatePrefs({ trainingOptOut: v })} label="Training opt-out" />
                    </SettingRow>
                    <SettingRow title={`Export Local Chats (${chats.length})`} desc="Download all conversations as Markdown or JSON">
                      <div className="nx-row-nowrap" style={{ gap: 6 }}>
                        <button className="nx-btn sm primary" onClick={() => {
                          downloadTextFile(`nexus-chats-${Date.now()}.md`, buildChatsMarkdown(chats), "text/markdown");
                          toast("Exported chats as Markdown", "ok");
                        }}><Download size={13} /> Markdown</button>
                        <button className="nx-btn sm" onClick={() => {
                          downloadTextFile(`nexus-chats-${Date.now()}.json`, JSON.stringify({ exportedAt: new Date().toISOString(), chats }, null, 2), "application/json");
                          toast("Exported chats as JSON", "ok");
                        }}><Download size={13} /> JSON</button>
                      </div>
                    </SettingRow>
                  </div>
                </div>

                <div className="nx-set-section">
                  <div className="nx-set-subhead">Cleanup &amp; Reset</div>
                  <div className="nx-set-card">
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
                    <SettingRow title="Reset Appearance &amp; Preferences" desc="Restore factory defaults for themes, fonts &amp; chat behavior">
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
              </div>
            )}

            {tab === "plans" && (
              <div className="nx-col" style={{ gap: 18 }}>
                <div className="nx-set-section">
                  <div className="nx-row" style={{ justifyContent: "space-between", alignItems: "center" }}>
                    <div className="nx-set-section-head" style={{ marginBottom: 0 }}>
                      <h2>Plans &amp; Usage</h2>
                      <p className="nx-muted">Live rolling usage windows, instant resets, and plan comparison.</p>
                    </div>
                    <button className="nx-btn sm" onClick={() => { onRefreshQuota(); void loadSTier(); }}><RefreshCw size={13} /> Refresh</button>
                  </div>

                  <div className="nx-grid-3" style={{ marginTop: 12 }}>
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

                <div className="nx-plan-grid">
                  {(quota?.plans || sTier?.plans || []).map((p: any) => {
                    const isCurrent = (quota?.plan || "free") === p.id;
                    const isPopular = p.id === "pro";
                    return (
                      <div className={`nx-plan-card${isPopular ? " popular" : ""}${isCurrent ? " current" : ""}`} key={p.id}>
                        <div className="nx-row" style={{ justifyContent: "space-between", alignItems: "center" }}>
                          <div className="nx-row-nowrap" style={{ gap: 6, alignItems: "center" }}>
                            <strong style={{ fontSize: 16 }}>{p.name}</strong>
                            {isPopular && <span className="nx-badge ok">Popular</span>}
                            {isCurrent && <span className="nx-badge accent">Current</span>}
                          </div>
                          {p.savingsPercent ? <span className="nx-badge ok">Save {p.savingsPercent}%</span> : null}
                        </div>
                        <div className="nx-plan-price">
                          <span className="amt">₹{p.priceMonthlyInr}</span>
                          <span className="per">/ month</span>
                        </div>
                        <ul className="nx-plan-features">
                          <li><Check size={13} /> {p.rolling5hMessages} messages / 5h window</li>
                          <li><Check size={13} /> {p.weeklyMessages} weekly shared messages</li>
                          <li><Check size={13} /> {p.monthlyCredits} monthly pro credits</li>
                          {p.entitlements && (
                            <>
                              <li><Check size={13} /> Thinking: {(p.entitlements.thinkingLevels || ["low", "medium"]).join(" / ")}</li>
                              <li><Check size={13} /> Parallel tasks: {p.entitlements.parallelTasks ?? 1} · Resets: {p.entitlements.bankedResets ?? 0}/mo</li>
                            </>
                          )}
                        </ul>
                        <button
                          type="button"
                          className={`nx-plan-cta${isCurrent ? " active" : ""}`}
                          disabled={isCurrent}
                          onClick={() => toast(`Selected ${p.name} plan — contact billing or activate via voucher`, "info")}
                        >
                          {isCurrent ? "Current Plan" : `Choose ${p.name}`}
                        </button>
                      </div>
                    );
                  })}
                </div>

                <div className="nx-grid-2">
                  <div className="nx-panel">
                    <div className="nx-row" style={{ justifyContent: "space-between", alignItems: "center" }}>
                      <h3><RotateCcw size={14} color="var(--accent)" /> Banked 5h Resets</h3>
                      <span className="nx-badge ok">{sTier?.bankedResets?.remaining ?? 0} left</span>
                    </div>
                    <p className="nx-muted" style={{ margin: 0, fontSize: 12 }}>Instantly reset your rolling 5-hour window without waiting.</p>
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
                    <p className="nx-muted" style={{ margin: 0, fontSize: 12 }}>Hard monthly safety ceiling for extra credits &amp; automated agents.</p>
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

                <div className="nx-panel" style={{ overflowX: "auto" }}>
                  <h3>NEXUS Capabilities &amp; Tier Matrix</h3>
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

            {tab === "browser" && (
              <div className="nx-col" style={{ gap: 18 }}>
                <div className="nx-set-section">
                  <div className="nx-set-section-head">
                    <h2>Browser use</h2>
                    <p className="nx-muted">Control how NEXUS Computer uses your browsers and the sites you visit.</p>
                  </div>
                  <div className="nx-set-card">
                    <SettingRow
                      title="Let Computer use your local browsers"
                      desc="Via the local Browser Shell, connected CLI, or authorized runner."
                    >
                      <CustomSelect
                        value={prefs.browserUsePolicy || "ask"}
                        options={[
                          { value: "ask", label: "Ask for permission" },
                          { value: "always", label: "Always allow" },
                          { value: "never", label: "Never allow" }
                        ]}
                        onChange={(v) => {
                          updatePrefs({ browserUsePolicy: v as BrowserUsePolicyId });
                          toast("Browser policy updated", "ok");
                        }}
                        size="sm"
                        align="right"
                        ariaLabel="Browser use policy"
                      />
                    </SettingRow>
                    <SettingRow
                      title="Control this browser"
                      desc="Open NEXUS Browser Shell / preview pane for live interactive runs."
                    >
                      <button type="button" className="nx-btn sm" onClick={() => onNavigate?.("terminal")}>
                        Open Terminal
                      </button>
                    </SettingRow>
                  </div>
                </div>

                <div className="nx-set-section">
                  <div className="nx-set-subhead">Site permissions</div>
                  <p className="nx-muted" style={{ margin: "-6px 0 8px", fontSize: 12.2 }}>Choose which domains NEXUS Computer is permitted to inspect.</p>
                  <div className="nx-set-card">
                    <div className="nx-set-card-block" style={{ display: "grid", gap: 10 }}>
                      <div className="nx-row-nowrap" style={{ gap: 8 }}>
                        <input
                          className="nx-input"
                          style={{ flex: 1 }}
                          placeholder="example.com"
                          value={siteDraft}
                          onChange={(e) => setSiteDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              const d = siteDraft.trim().toLowerCase().replace(/^https?:\/\//, "").split("/")[0];
                              if (!d) return;
                              const cur = prefs.browserAllowedSites || [];
                              if (!cur.includes(d)) updatePrefs({ browserAllowedSites: [...cur, d] });
                              setSiteDraft("");
                              toast(`Added ${d}`, "ok");
                            }
                          }}
                        />
                        <button
                          type="button"
                          className="nx-btn sm"
                          onClick={() => {
                            const d = siteDraft.trim().toLowerCase().replace(/^https?:\/\//, "").split("/")[0];
                            if (!d) return;
                            const cur = prefs.browserAllowedSites || [];
                            if (!cur.includes(d)) updatePrefs({ browserAllowedSites: [...cur, d] });
                            setSiteDraft("");
                            toast(`Added ${d}`, "ok");
                          }}
                        >
                          Add
                        </button>
                      </div>
                      {(prefs.browserAllowedSites || []).length > 0 ? (
                        <div className="nx-col" style={{ gap: 6 }}>
                          {(prefs.browserAllowedSites || []).map((site) => (
                            <div key={site} className="nx-row-nowrap" style={{ justifyContent: "space-between", padding: "6px 10px", borderRadius: 9, border: "1px solid var(--border)" }}>
                              <span style={{ fontSize: 12.5 }}>{site}</span>
                              <button
                                type="button"
                                className="nx-icon-btn"
                                title={`Remove ${site}`}
                                onClick={() => updatePrefs({ browserAllowedSites: (prefs.browserAllowedSites || []).filter((x) => x !== site) })}
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="nx-muted" style={{ fontSize: 12 }}>No custom domains added yet. All domains follow your policy above.</div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {tab === "devices" && (
              <div className="nx-col" style={{ gap: 18 }}>
                <div className="nx-set-section">
                  <div className="nx-set-section-head">
                    <h2>Devices</h2>
                    <p className="nx-muted">Your connected devices available for remote control &amp; execution.</p>
                  </div>
                  <div className="nx-set-card">
                    <SettingRow
                      title="Default device"
                      desc="Where your new sessions run. You can choose another for each session."
                    >
                      <CustomSelect
                        value={prefs.defaultDevice || "cloud"}
                        options={[
                          { value: "cloud", label: "Cloud" },
                          { value: "browser", label: "Local Browser Shell" },
                          { value: "termux", label: "Termux / CLI Runner" }
                        ]}
                        onChange={(v) => {
                          const dev = v as DefaultDeviceId;
                          updatePrefs({
                            defaultDevice: dev,
                            terminalRuntime: dev === "browser" ? "browser" : dev === "termux" ? "cloud" : "auto"
                          });
                          toast(`Default device: ${dev}`, "ok");
                        }}
                        size="sm"
                        align="right"
                        ariaLabel="Default device"
                      />
                    </SettingRow>
                  </div>
                </div>

                <div className="nx-set-section">
                  <div className="nx-set-subhead">All devices</div>
                  <div className="nx-set-card">
                    <SettingRow
                      title="Connect your phone or desktop CLI"
                      desc="Install NEXUS CLI or start Termux sandbox-runner to link a live device to your account."
                    >
                      <button type="button" className="nx-btn sm" onClick={() => onNavigate?.("agent")}>
                        <Download size={13} /> Install NEXUS CLI
                      </button>
                    </SettingRow>
                  </div>
                </div>
              </div>
            )}

            {tab === "plugins" && (
              <div className="nx-col" style={{ gap: 18 }}>
                <div className="nx-set-section">
                  <div className="nx-set-section-head">
                    <h2>Plugins</h2>
                    <p className="nx-muted">Manage connected MCP servers, OAuth apps, custom endpoints, and granular tool permissions.</p>
                  </div>
                  <div className="nx-set-card">
                    <SettingRow
                      title="Open Plugins Directory"
                      desc="Connect GitHub, Cloudflare, Gmail, Notion, Telegram, or add any custom MCP server."
                    >
                      <button type="button" className="nx-btn sm primary" onClick={() => onNavigate?.("connect")}>
                        <Plug size={13} /> Open Plugins
                      </button>
                    </SettingRow>
                  </div>
                </div>
              </div>
            )}

            {tab === "skills" && (
              <div className="nx-col" style={{ gap: 18 }}>
                <div className="nx-set-section">
                  <div className="nx-set-section-head">
                    <h2>Skills</h2>
                    <p className="nx-muted">Reusable instructions, 100 built-in skill packs, and persistent specialist @Bots.</p>
                  </div>
                  <div className="nx-set-card">
                    <SettingRow
                      title="Open Skills &amp; Automations"
                      desc="Browse built-in engineering, research, design, and writing skills or upload custom skill packs."
                    >
                      <button type="button" className="nx-btn sm primary" onClick={() => onNavigate?.("automate")}>
                        <Sparkles size={13} /> Open Skills
                      </button>
                    </SettingRow>
                  </div>
                </div>
              </div>
            )}

            {tab === "api_platform" && (
              <div className="nx-col" style={{ gap: 18 }}>
                <div className="nx-set-section">
                  <div className="nx-set-section-head">
                    <h2>API Platform</h2>
                    <p className="nx-muted">Use NEXUS from your terminal, scripts, or CI workflows.</p>
                  </div>
                  <div className="nx-set-card">
                    <SettingRow title="API Endpoint" desc="Unified REST &amp; SSE streaming endpoint">
                      <button type="button" className="nx-btn sm" onClick={async () => { await copyText(`${window.location.origin}/api`); toast("API URL copied", "ok"); }}>
                        Copy /api URL
                      </button>
                    </SettingRow>
                    <SettingRow title="CLI Quick Install (Linux / macOS / Termux)" desc="Zero-dependency Node 18+ terminal agent">
                      <button
                        type="button"
                        className="nx-btn sm primary"
                        onClick={async () => {
                          await copyText(`curl -fsSL ${window.location.origin}/cli/install.sh | bash`);
                          toast("Install command copied", "ok");
                        }}
                      >
                        Copy install command
                      </button>
                    </SettingRow>
                    <SettingRow title="Credential Vault" desc="Manage personal API tokens and optional provider keys">
                      <button type="button" className="nx-btn sm" onClick={() => setTab("vault")}>
                        Open Vault
                      </button>
                    </SettingRow>
                  </div>
                </div>
              </div>
            )}

            {tab === "admin" && (
              <div className="nx-panel">
                <h3><Shield size={15} color="var(--accent)" /> Cryptographic Admin Console</h3>
                <p className="nx-muted" style={{ margin: 0 }}>Spoofed X-User-ID headers are always rejected with 403. Provide a valid X-Admin-Token in Credential vault.</p>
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
