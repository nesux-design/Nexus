export type ThemeId = "obsidian" | "oled" | "slate" | "parchment" | "paper" | "system";
export type AccentId = "teal" | "terracotta" | "emerald" | "sapphire" | "amber" | "rose" | "mono";
export type ProseFontId = "sans" | "serif" | "mono";
export type DensityId = "compact" | "comfortable" | "spacious";
export type ChatWidthId = "focused" | "wide" | "full";
export type MotionId = "normal" | "snappy" | "reduced";
export type SurfaceStyleId = "glass" | "crisp";
export type SearchModeId = "fusion" | "fast" | "deep";
export type SearchRegionId = "in" | "global";
export type TerminalRuntimeId = "auto" | "browser" | "cloud";
export type TerminalApprovalId = "auto_safe" | "always_ask" | "autonomous";
export type ResponseLengthId = "default" | "concise" | "detailed";
export type HeadersListsId = "default" | "structured" | "minimal";
export type BrowserUsePolicyId = "ask" | "always" | "never";
export type DefaultDeviceId = "cloud" | "browser" | "termux";
export type NotifChannelMode = "email" | "push" | "off";
export type KeyboardHintStyleId = "text" | "symbols";

export interface NotifChannelsPref {
  activity: NotifChannelMode;
  automations: NotifChannelMode;
  shared: NotifChannelMode;
  usage: NotifChannelMode;
  product: NotifChannelMode;
}

export interface NexusPrefs {
  // Appearance & Design
  theme: ThemeId;
  accent: AccentId;
  surfaceStyle: SurfaceStyleId;
  proseFont: ProseFontId;
  density: DensityId;
  chatWidth: ChatWidthId;
  motion: MotionId;
  codeWrap: boolean;
  codeLigatures: boolean;
  showTimestamps: boolean;
  showModelTier: boolean;
  keyboardHintStyle: KeyboardHintStyleId;
  // Chat & AI Behavior
  defaultLanguage: string;
  defaultStyle: "normal" | "concise" | "explanatory" | "formal" | "developer" | "study";
  defaultEffort: "low" | "medium" | "high" | "xhigh";
  defaultMode: "chat" | "big_brain" | "deeper_search" | "deep_research" | "council";
  searchMode: SearchModeId;
  searchRegion: SearchRegionId;
  enterToSend: boolean;
  autoOpenArtifacts: boolean;
  expandThinking: boolean;
  autoScrollStream: boolean;
  showFollowUps: boolean;
  autosuggest: boolean;
  extendedContext: boolean;
  queueMessages: boolean;
  defaultRag: boolean;
  defaultTempChat: boolean;
  useResponseCache: boolean;
  useSearchHistory: boolean;
  completionChime: boolean;
  // Voice & Speech
  voiceMode: "auto" | "device";
  voiceUri: string;
  voiceRate: number;
  voicePitch: number;
  voiceAutoRead: boolean;
  dictationLang: string;
  // Personalization & Privacy
  displayName: string;
  userRole: string;
  companyName: string;
  locationLabel: string;
  responseLength: ResponseLengthId;
  headersAndLists: HeadersListsId;
  customAbout: string;
  customStyleNote: string;
  trainingOptOut: boolean;
  adTrackingOptOut: boolean;
  // Notifications
  notifChannels: NotifChannelsPref;
  // Computer: Browser & Devices
  browserUsePolicy: BrowserUsePolicyId;
  browserAllowedSites: string[];
  defaultDevice: DefaultDeviceId;
  // Developer
  copyCodeFenced: boolean;
  artifactAutoRun: boolean;
  // Terminal & Code Execution
  terminalEnabled: boolean;
  terminalRuntime: TerminalRuntimeId;
  terminalApprovalPolicy: TerminalApprovalId;
  terminalTimeoutSec: number;
  terminalMaxSteps: number;
  terminalAutoPackages: boolean;
  terminalShowOutput: boolean;
}

const LS_PREFS = "nx_prefs_v1";

export const DEFAULT_PREFS: NexusPrefs = {
  theme: "obsidian",
  accent: "teal",
  surfaceStyle: "glass",
  proseFont: "sans",
  density: "comfortable",
  chatWidth: "focused",
  motion: "normal",
  codeWrap: false,
  codeLigatures: true,
  showTimestamps: false,
  showModelTier: true,
  keyboardHintStyle: "text",

  defaultLanguage: "auto",
  defaultStyle: "normal",
  defaultEffort: "medium",
  defaultMode: "chat",
  searchMode: "fusion",
  searchRegion: "in",
  enterToSend: true,
  autoOpenArtifacts: true,
  expandThinking: false,
  autoScrollStream: true,
  showFollowUps: true,
  autosuggest: true,
  extendedContext: false,
  queueMessages: false,
  defaultRag: false,
  defaultTempChat: false,
  useResponseCache: true,
  useSearchHistory: true,
  completionChime: false,

  voiceMode: "auto",
  voiceUri: "",
  voiceRate: 1.0,
  voicePitch: 1.0,
  voiceAutoRead: false,
  dictationLang: "en-IN",

  displayName: "",
  userRole: "",
  companyName: "",
  locationLabel: "",
  responseLength: "default",
  headersAndLists: "default",
  customAbout: "",
  customStyleNote: "",
  trainingOptOut: true,
  adTrackingOptOut: true,

  notifChannels: {
    activity: "email",
    automations: "email",
    shared: "email",
    usage: "email",
    product: "email"
  },

  browserUsePolicy: "ask",
  browserAllowedSites: [],
  defaultDevice: "cloud",

  copyCodeFenced: false,
  artifactAutoRun: true,

  terminalEnabled: true,
  terminalRuntime: "auto",
  terminalApprovalPolicy: "auto_safe",
  terminalTimeoutSec: 30,
  terminalMaxSteps: 8,
  terminalAutoPackages: true,
  terminalShowOutput: true
};

const PROFILE_START = "[NEXUS_PROFILE]";
const PROFILE_END = "[/NEXUS_PROFILE]";

/**
 * Strips the auto-synced [NEXUS_PROFILE] header from cloud custom instructions
 * so the user's freeform Custom Instructions box stays clean and editable.
 */
export function stripProfileHeader(raw: string): string {
  const text = String(raw || "");
  const startIdx = text.indexOf(PROFILE_START);
  const endIdx = text.indexOf(PROFILE_END);
  if (startIdx !== -1 && endIdx > startIdx) {
    return (text.slice(0, startIdx) + text.slice(endIdx + PROFILE_END.length)).trim();
  }
  return text.trim();
}

/**
 * Composes structured personalization fields + freeform custom instructions
 * into a single cloud-synced payload (capped cleanly at 2,000 chars) so every
 * field in Personalization genuinely shapes AI replies across Web & Android.
 */
export function composePersonalizationInstructions(prefs: NexusPrefs, freeformInstructions: string): string {
  const lines: string[] = [];
  if (prefs.displayName?.trim()) lines.push(`Name: ${prefs.displayName.trim()}`);
  if (prefs.userRole?.trim()) lines.push(`Occupation: ${prefs.userRole.trim()}`);
  if (prefs.companyName?.trim()) lines.push(`Company: ${prefs.companyName.trim()}`);
  if (prefs.locationLabel?.trim()) lines.push(`Location: ${prefs.locationLabel.trim()}`);
  if (prefs.responseLength === "concise") lines.push("Response Length: Keep answers concise, crisp, and direct.");
  else if (prefs.responseLength === "detailed") lines.push("Response Length: Provide thorough, detailed explanations with examples.");
  if (prefs.headersAndLists === "structured") lines.push("Formatting: Use clear section headings, bullet points, and scannable lists.");
  else if (prefs.headersAndLists === "minimal") lines.push("Formatting: Prefer clean flowing paragraphs with minimal headings or bullet lists.");

  const body = stripProfileHeader(freeformInstructions);
  if (!lines.length) return body.slice(0, 2000);
  const header = `${PROFILE_START}\n${lines.join("\n")}\n${PROFILE_END}`;
  const combined = body ? `${header}\n\n${body}` : header;
  return combined.slice(0, 2000);
}

export function loadPrefs(): NexusPrefs {
  try {
    const raw = localStorage.getItem(LS_PREFS);
    const parsed = raw ? (JSON.parse(raw) as Partial<NexusPrefs>) : {};
    // Backward-compat migration from legacy nx_theme / nx_serif
    if (!parsed.theme) {
      const legacyTheme = localStorage.getItem("nx_theme");
      if (legacyTheme === "light") parsed.theme = "parchment";
      else if (legacyTheme === "dark") parsed.theme = "obsidian";
    }
    if (!parsed.proseFont && localStorage.getItem("nx_serif") === "1") {
      parsed.proseFont = "serif";
    }
    return { ...DEFAULT_PREFS, ...parsed };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function savePrefs(next: NexusPrefs) {
  try {
    localStorage.setItem(LS_PREFS, JSON.stringify(next));
    // Keep legacy keys in sync
    const isLight = resolveEffectiveTheme(next.theme) === "parchment" || resolveEffectiveTheme(next.theme) === "paper";
    localStorage.setItem("nx_theme", isLight ? "light" : "dark");
    localStorage.setItem("nx_serif", next.proseFont === "serif" ? "1" : "0");
  } catch {}
  applyPrefsToDom(next);
}

export function resetPrefs(): NexusPrefs {
  savePrefs(DEFAULT_PREFS);
  return { ...DEFAULT_PREFS };
}

export function resolveEffectiveTheme(theme: ThemeId): Exclude<ThemeId, "system"> {
  if (theme !== "system") return theme;
  if (typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: light)").matches) {
    return "parchment";
  }
  return "obsidian";
}

export function applyPrefsToDom(prefs: NexusPrefs) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const effTheme = resolveEffectiveTheme(prefs.theme);
  root.setAttribute("data-theme", effTheme);
  root.setAttribute("data-accent", prefs.accent);
  root.setAttribute("data-surface", prefs.surfaceStyle || "glass");
  root.setAttribute("data-motion", prefs.motion);
  root.setAttribute("data-code-wrap", prefs.codeWrap ? "1" : "0");
  root.setAttribute("data-code-lig", prefs.codeLigatures ? "1" : "0");

  const sizeMap: Record<DensityId, string> = { compact: "13.5px", comfortable: "14.5px", spacious: "15.5px" };
  const widthMap: Record<ChatWidthId, string> = { focused: "780px", wide: "980px", full: "1260px" };
  const fontMap: Record<ProseFontId, string> = {
    sans: "var(--font-sans)",
    serif: "var(--font-serif)",
    mono: "var(--font-mono)"
  };
  root.style.setProperty("--chat-font-size", sizeMap[prefs.density] || "14.5px");
  root.style.setProperty("--chat-max-w", widthMap[prefs.chatWidth] || "780px");
  root.style.setProperty("--prose-font", fontMap[prefs.proseFont] || "var(--font-sans)");
}

export function playCompletionChime() {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const notes = [523.25, 659.25];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + i * 0.085);
      gain.gain.setValueAtTime(0.0001, now + i * 0.085);
      gain.gain.exponentialRampToValueAtTime(0.045, now + i * 0.085 + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.085 + 0.28);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.085);
      osc.stop(now + i * 0.085 + 0.3);
    });
    setTimeout(() => ctx.close().catch(() => {}), 700);
  } catch {}
}

export function speakWithPrefs(text: string, prefs?: Partial<NexusPrefs>): boolean {
  try {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return false;
    window.speechSynthesis.cancel();
    const p = prefs || loadPrefs();
    const u = new SpeechSynthesisUtterance(String(text || "").slice(0, 1400));
    u.rate = Math.min(1.6, Math.max(0.7, Number(p.voiceRate) || 1));
    u.pitch = Math.min(1.3, Math.max(0.7, Number(p.voicePitch) || 1));
    u.lang = /[\u0900-\u097F]/.test(text) ? "hi-IN" : (p.dictationLang && p.dictationLang !== "auto" ? p.dictationLang : "en-IN");
    if (p.voiceUri) {
      const found = window.speechSynthesis.getVoices().find((v) => v.voiceURI === p.voiceUri);
      if (found) u.voice = found;
    }
    window.speechSynthesis.speak(u);
    return true;
  } catch {
    return false;
  }
}

export function buildChatsMarkdown(chats: Array<{ title: string; updatedAt?: string; messages?: Array<{ role: string; content: string }> }>): string {
  const parts = ["# NEXUS AI Studio — Exported Chats", `_Exported: ${new Date().toISOString()}_`, ""];
  for (const c of chats) {
    parts.push(`---`, `## ${c.title || "Untitled Chat"}`, c.updatedAt ? `*Updated: ${c.updatedAt}*` : "", "");
    for (const m of c.messages || []) {
      parts.push(`**${m.role === "user" ? "You" : "NEXUS"}:**`, "", String(m.content || ""), "");
    }
  }
  return parts.join("\n");
}
