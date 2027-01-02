import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown, ArrowUp, AudioLines, BookOpen, Check, ChevronDown, ChevronRight, Cloud, Copy, Database, Download, ExternalLink, Pencil,
  Eye, EyeOff, FileSpreadsheet, FileText, FolderKanban, Globe, GraduationCap, Headphones, Image as ImageIcon,
  Layers, Lock, Mic, Monitor, Paperclip, PanelRightOpen, Plug, Plus, QrCode, RefreshCw, Scale, Search,
  ShieldCheck, SlidersHorizontal, Sparkles, Square, TerminalSquare, ThumbsDown, ThumbsUp, Trash2,
  Volume2, Wand2, X, Zap, Brain, CornerDownRight, MoreHorizontal, Code2, GitBranch, RotateCcw, ListTree, Minimize2, Cpu, ClipboardList
} from "lucide-react";
import {
  api, copyText, downloadMediaUrl, downloadTextFile, extractArtifactFromCode, extractImageFromPayload,
  fileToBase64, formatBytes, formatNexusModel, NexusApiError, streamChatSSE, uid
} from "../lib/api";
import { type NexusPrefs, playCompletionChime, speakWithPrefs } from "../lib/prefs";
import type {
  ArtifactPayload, ChatMessage, ChatMode, EffortLevel,
  QuotaSummary, ResponseStyle, SpeedMode, ThinkingStep, ToastFn
} from "../lib/types";
import {
  execTerminalCommand, resolvePreferredTerminalRuntime,
  sharedBrowserShell, shouldAutoRunTerminalInChat
} from "../lib/terminalBridge";
import { Markdown } from "../components/Markdown";
import { ConnectorLogo } from "../components/ConnectorLogo";
import { parseTelegramChatIntent } from "../../../features/telegram-contacts.js";
import { AgentComputerIcon, NexusMark, TempChatIcon } from "../components/Icons";
import { DeviceSpeechBar, InlineAudioBar } from "../components/InlineAudioBar";
import { VoiceChatModal } from "../components/VoiceChatModal";
import { ComputerUpgradeModal } from "../components/UpgradeModals";
import {
  ActionCardWidget, ClarifyWidget, ConnectorVisualCard, CouncilGrid, DiffBlock,
  FileDownloadCard, FlashcardsWidget, McpAuthCard, McpConfirmCard, PremiumUpgradeCard, QuizWidget, RealPhotoGrid, SourcesStrip, TelegramActionCard,
  TerminalApprovalCard, ThinkingTimeline
} from "../components/ChatWidgets";

interface Props {
  messages: ChatMessage[];
  setMessages: React.Dispatch<React.SetStateAction<ChatMessage[]>>;
  sessionId: string;
  conversationId: string | null;
  setConversationId: (id: string | null) => void;
  temporary: boolean;
  setTemporary: (v: boolean) => void;
  projectId: string | null;
  onClearProject?: () => void;
  onSendToStudio?: (imgSrc: string) => void;
  prefs: NexusPrefs;
  onOpenArtifact: (a: ArtifactPayload) => void;
  onChatSaved: (title: string, convId: string | null, msgs: ChatMessage[]) => void;
  quota?: QuotaSummary | null;
  onRefreshQuota: () => void;
  pendingPrompt: string | null;
  clearPendingPrompt: () => void;
  onOpenConnect?: () => void;
  onOpenAuth?: () => void;
  isAuthenticated?: boolean;
  mcpRefresh?: number;
  onOpenPlans?: () => void;
  onWorkspaceChanged?: () => void;
  onBranchChat?: (msgs: ChatMessage[], title: string) => void;
  onTelemetry?: (info: { agentMode: string; tokens: number; turns: number }) => void;
  toast: ToastFn;
}

interface PendingAttachment {
  kind: "image" | "file";
  name: string;
  mime: string;
  dataUrl?: string;
  text?: string;
  base64?: string;
  originalFile?: File;
  size: number;
}

const SLASH_CMDS = [
  { cmd: "/plan ", label: "Plan Mode (Spec First)", desc: "Architecture, files, ordered steps, risks & verification before coding" },
  { cmd: "/review ", label: "Principal Code Review", desc: "Multi-axis audit: correctness, security, performance & maintainability" },
  { cmd: "/debug ", label: "Root-Cause Debug", desc: "Reproduce -> isolate root cause -> minimal fix -> verification" },
  { cmd: "/tdd ", label: "TDD Red-Green-Refactor", desc: "Write failing test first, then minimal passing implementation" },
  { cmd: "/security ", label: "Security & OWASP Audit", desc: "Check auth, injection, XSS, secrets & edge cases" },
  { cmd: "/refactor ", label: "Simplify & Refactor", desc: "Reduce complexity and nesting while preserving exact behavior" },
  { cmd: "/diff ", label: "Unified Git Diff Patch", desc: "Output a clean unified diff patch ready to apply" },
  { cmd: "/compact", label: "Compact Thread Context", desc: "Compress long conversation into a dense context summary" },
  { cmd: "/image ", label: "Generate AI Image", desc: "Photorealistic art & logos directly in chat" },
  { cmd: "Create a QR code for ", label: "Generate QR Code", desc: "Auto-routed PNG QR right inside chat" },
  { cmd: "/council ", label: "4-Agent Council", desc: "Debate with 3 specialists + consensus" },
  { cmd: "/brain ", label: "Big Brain (xhigh)", desc: "Draft → Critique → Refine deep reasoning" },
  { cmd: "/deeper ", label: "Deeper Search", desc: "Web + Hacker News + StackOverflow pulse" },
  { cmd: "/research ", label: "Deep Research", desc: "Executive multi-source cited report" },
  { cmd: "/terminal ", label: "Terminal & Code Run", desc: "Execute shell, Python 3.12 (numpy/pandas/matplotlib), or JS right in chat" },
  { cmd: "Mere monthly budget ke liye downloadable excel file bana do: Rent 18000, Food 7000, Travel 3000", label: "Excel Budget (.xlsx)", desc: "Auto-builds numeric spreadsheet with =SUM" },
  { cmd: "Is topic pe 2-host hinglish podcast bana do: ", label: "2-Host Podcast", desc: "Aarav & Meera NEXUS Voice audio overview" },
  { cmd: "Create flashcards for ", label: "Interactive Flashcards", desc: "Flip cards + optional SM-2 save" },
  { cmd: "Create a 5 question quiz on ", label: "Interactive Quiz", desc: "Graded MCQ with explanations" },
  { cmd: "Plan my SaaS launch (ask clarifying questions first)", label: "Clarify Card", desc: "Interactive options before planning" },
  { cmd: "Build a living wiki on ", label: "Living Wiki", desc: "Versioned, shareable knowledge page" },
  { cmd: "10 lakh loan 8.5% 10 years EMI kitni hogi?", label: "EMI Calculator", desc: "Exact deterministic India finance math" }
];

const AT_MENTIONS = [
  { cmd: "web search karke batao: ", label: "@web", desc: "Live web search with verified sources" },
  { cmd: "/deeper ", label: "@deep", desc: "Web + Hacker News + StackOverflow pulse" },
  { cmd: "/research ", label: "@research", desc: "Multi-source executive research report" },
  { cmd: "/terminal ", label: "@terminal", desc: "Run shell, Python 3.12, plots & Node commands" },
  { cmd: "/brain ", label: "@think", desc: "Draft → Critique → Refine deep reasoning" },
  { cmd: "/council ", label: "@council", desc: "4-Agent Specialist debate + consensus" },
  { cmd: "/image ", label: "@img", desc: "Generate AI artwork directly in chat" },
  { cmd: "Create a QR code for ", label: "@qr", desc: "Instant PNG QR code right inside chat" },
  { cmd: "Create a 5 question quiz on ", label: "@quiz", desc: "Interactive graded MCQ quiz" },
  { cmd: "Create flashcards for ", label: "@cards", desc: "Interactive flip flashcards + SM-2" },
  { cmd: "Build interactive slides on ", label: "@slides", desc: "Zero-CDN live presentation deck" },
  { cmd: "Yaad rakhna: ", label: "@memory", desc: "Save a durable personal fact" }
];

const REFINE_OPTIONS = [
  { label: "Simple (ELI5)", prompt: "Is pichhle jawab ko bilkul simple aasan language (ELI5) mein ek real-life example ke saath samjhao." },
  { label: "Shorter (TL;DR)", prompt: "Is pichhle jawab ko sirf 4–5 crisp bullet points mein TL;DR bana do." },
  { label: "Deeper + Examples", prompt: "Is topic ko aur deep dive karke concrete examples, edge cases aur comparison table ke saath samjhao." },
  { label: "Roman Hinglish", prompt: "Is pichhle jawab ko natural Roman Hinglish (Latin script, no Devanagari) mein rewrite karo." },
  { label: "Hindi (हिंदी)", prompt: "इस पिछले जवाब को साफ़ और सरल हिंदी (देवनागरी लिपि) में लिखो।" },
  { label: "English", prompt: "Rewrite the previous answer in crisp, polished English." }
];

const SUGGESTIONS = [
  {
    kind: "code",
    label: "Architect & debug",
    desc: "Compare Cloudflare Workers vs AWS Lambda with trade-offs",
    prompt: "Cloudflare Workers vs AWS Lambda for an Indian AI startup?",
    mode: "council" as ChatMode
  },
  {
    kind: "research",
    label: "Deep research",
    desc: "Live web synthesis with inline citations & sources",
    prompt: "Summarize the latest breakthroughs in open-weight AI models in 2026 with a comparison table",
    mode: "deep_research" as ChatMode
  },
  {
    kind: "sheet",
    label: "Build a spreadsheet",
    desc: "Generate a real .xlsx monthly budget with =SUM formulas",
    prompt: "Mere monthly budget ke liye downloadable excel file bana do: Rent 18000, Food 7000, Travel 3000"
  },
  {
    kind: "create",
    label: "Create a visual",
    desc: "Generate studio artwork or instant QR codes in chat",
    prompt: "Create an image of a sleek matte black electric supercar parked on a wet neon-lit Tokyo street at night"
  }
];

function timeGreeting(): string {
  const h = new Date().getHours();
  if (h < 12) return "Good morning. What shall we build?";
  if (h < 17) return "Good afternoon. What's on your mind?";
  return "Good evening. What shall we build?";
}

function deriveSmartTitle(userPrompt: string, aiReply: string): string {
  const cleanedAi = String(aiReply || "")
    .split("\n")
    .map((l) => l.trim())
    .find((l) => /^(?:#{1,3}\s+|\*\*[^*]{4,68}\*\*)/.test(l));
  if (cleanedAi) {
    const t = cleanedAi
      .replace(/^#{1,3}\s+/, "")
      .replace(/^\*\*|\*\*$/g, "")
      .replace(/[*`[\]]+/g, "")
      .replace(/\s*\((?:roman\s+hinglish|hindi|english|web-sourced summary|concise[^)]*)\)\s*/gi, "")
      .replace(/\s+/g, " ")
      .trim();
    if (t.length >= 6 && t.length <= 56 && !/^i am nexus|^here is|^sure/i.test(t)) return t;
  }
  const u = String(userPrompt || "")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/^\/(?:image|img|draw|council|brain|deeper|research)\s+/i, "")
    .replace(/\b(?:aree?|are|yaar|bhai|please|pls|karke\s+do|karo|batao|do|de|na|ka\s+summary|web\s+search|google\s+search)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (u.length >= 4) return u.slice(0, 48);
  return String(userPrompt || "New chat").replace(/https?:\/\/([^/\s]+)\S*/g, "$1").slice(0, 48);
}

function extractAuthUrl(d: any): string | undefined {
  if (typeof d?.authorize_url === "string" && d.authorize_url.startsWith("http")) return d.authorize_url;
  if (typeof d?.mcp?.authorize_url === "string" && d.mcp.authorize_url.startsWith("http")) return d.mcp.authorize_url;
  if (typeof d?.mcp?.result?.authorize_url === "string" && d.mcp.result.authorize_url.startsWith("http")) return d.mcp.result.authorize_url;
  return undefined;
}

function parseThinkingStep(raw: string): { title: string; detail: string; status?: string } {
  const s = String(raw || "").trim();
  const idx = s.indexOf(":");
  if (idx > 2 && idx < 38) {
    const title = s.slice(0, idx).trim();
    const detail = s.slice(idx + 1).trim();
    const status = /required|needed|blocked/i.test(title) ? "blocked" : /failed|error/i.test(title) ? "error" : undefined;
    return { title, detail, status };
  }
  if (/^checking\s+/i.test(s)) return { title: "Checking connection", detail: s.replace(/^checking\s+/i, "") };
  if (/^calling\s+/i.test(s)) return { title: "Running app tool", detail: s.replace(/^calling\s+/i, "") };
  if (/^auto-routing|^auto-used/i.test(s)) return { title: s.split(":")[0], detail: s.split(":").slice(1).join(":").trim() || s };
  return { title: s.length <= 42 ? s : "Processing", detail: s.length <= 42 ? "" : s };
}

function sanitizeAuthText(text: string, hasAuthCard: boolean): string {
  if (!hasAuthCard) return text;
  const cleaned = String(text || "")
    .replace(/Open this link \(valid ~15 min\):\s*/gi, "")
    .replace(/After you finish, ask the same question again\.?/gi, "")
    .replace(/\[Authorize[^\]]*\]\(https?:\/\/[^\s)]+\)\s*(?:\*\(valid[^)]*\)\*)?/gi, "")
    .replace(/https?:\/\/\S{80,}/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return cleaned || "Authorize this app to continue.";
}

function premiumOfferFrom(data: any): { reason: string; limitType?: string } | undefined {
  const code = String(data?.code || "").toUpperCase();
  if (!new Set(["USAGE_LIMIT", "CREDITS_EXHAUSTED", "IMAGE_LIMIT", "VOICE_LIMIT", "PREMIUM_REQUIRED", "RESETS_EXHAUSTED"]).has(code)) return undefined;
  return {
    reason: String(data?.premiumOffer?.reason || data?.error || data?.message || "Upgrade your plan to unlock this feature."),
    limitType: typeof data?.limitType === "string" ? data.limitType : (typeof data?.premiumOffer?.limitType === "string" ? data.premiumOffer.limitType : undefined)
  };
}

async function listCloudWorkspacePaths(runSessionId: string): Promise<string[]> {
  try {
    const data = await api({ action: "terminal_files", op: "list", path: "/workspace", sessionId: runSessionId });
    return Array.isArray(data?.files)
      ? data.files.map((file: any) => String(file?.path || "")).filter(Boolean).slice(0, 250)
      : [];
  } catch {
    return [];
  }
}

async function readCloudHtmlArtifacts(runSessionId: string): Promise<Array<{ name: string; path: string; size: number; content: string }>> {
  const paths = (await listCloudWorkspacePaths(runSessionId)).filter((path) => /\.html?$/i.test(path)).slice(0, 8);
  const files = await Promise.all(paths.map(async (path) => {
    try {
      const data = await api({ action: "terminal_files", op: "read", path, sessionId: runSessionId });
      if (typeof data?.content !== "string" || data.content.length > 512 * 1024) return null;
      return { name: path.split("/").pop() || path, path, size: Number(data.size) || data.content.length, content: data.content };
    } catch {
      return null;
    }
  }));
  return files.filter((file): file is { name: string; path: string; size: number; content: string } => Boolean(file));
}


type AgentWorkflow = "ask" | "plan" | "agent" | "review";

const WORKFLOW_PREFIXES: Record<AgentWorkflow, string> = {
  ask: "",
  plan: "[PLAN MODE — Do NOT jump straight into huge code dumps. First deliver a crisp architecture & implementation plan with exact files/components, `- [ ]` step-by-step checklist, key trade-offs/risks, and verification checks.]\n\n",
  agent: "[AGENT MODE — Execute autonomously step-by-step with concrete runnable code, shell commands, edge-case handling, and explicit verification commands.]\n\n",
  review: "[PRINCIPAL CODE REVIEW MODE — Audit systematically across Correctness, Security (OWASP), Performance, and Maintainability. Cite exact lines/symbols, severity (Critical/High/Medium/Low), and minimal concrete fixes.]\n\n"
};

function detectPrimaryArtifact(content: string): ArtifactPayload | null {
  if (!content) return null;
  const re = /```([\w.+-]*)\n([\s\S]*?)```/g;
  let best: { lang: string; code: string } | null = null;
  let m: RegExpExecArray | null;
  while ((m = re.exec(content)) !== null) {
    const lang = (m[1] || "").toLowerCase();
    const code = m[2] || "";
    const lines = code.split("\n").length;
    const isRich = lang === "html" || lang === "svg" || lang === "jsx" || lang === "tsx";
    const isPlainTree = (!lang || lang === "text" || lang === "txt" || lang === "plaintext" || lang === "ascii") && (lines < 32 || /[├└│]/.test(code));
    if (isPlainTree) continue;
    if ((isRich && lines >= 8) || lines >= 16) {
      if (!best || code.length > best.code.length) {
        best = { lang, code };
      }
    }
  }
  if (!best) return null;
  return extractArtifactFromCode(best.code, best.lang);
}

function estimateContextTokens(msgs: ChatMessage[]): number {
  let chars = 0;
  for (const m of msgs) chars += (m.content?.length || 0) + 40;
  return Math.round(chars / 3.8);
}

const MODE_LABELS: Record<ChatMode, string> = {
  chat: "Auto",
  big_brain: "Think",
  deeper_search: "Deeper Search",
  deep_research: "Research",
  council: "Council",
  terminal: "Terminal"
};

const MODE_ICONS: Record<ChatMode, typeof Sparkles> = {
  chat: Sparkles,
  big_brain: Brain,
  deeper_search: Search,
  deep_research: Globe,
  council: Scale,
  terminal: TerminalSquare
};

const MODE_PLACEHOLDERS: Record<ChatMode, string> = {
  chat: "Ask anything…",
  big_brain: "Ask a hard question for Draft → Critique → Refine reasoning…",
  deeper_search: "Search live web + developer forums (HN, Reddit, news)…",
  deep_research: "Enter a topic for a multi-source cited research report…",
  council: "Pose a decision or debate for the 4-Agent Specialist Council…",
  terminal: "Describe a shell, Python 3.12, plot, or code task to run…"
};

type QuickToolKind = "image" | "qr" | "cards";
const QUICK_TOOL_META: Record<QuickToolKind, { label: string; placeholder: string; prefix: string; Icon: typeof ImageIcon }> = {
  image: { label: "Image", placeholder: "Describe the image, style, lighting & scene to generate…", prefix: "/image ", Icon: ImageIcon },
  qr: { label: "QR Code", placeholder: "Paste a URL, UPI link, Wi-Fi string, or text for your QR code…", prefix: "Create a QR code for ", Icon: QrCode },
  cards: { label: "Flashcards", placeholder: "Enter a topic or chapter to generate interactive flashcards…", prefix: "Create flashcards for ", Icon: BookOpen }
};
const CONNECTOR_COMPOSER_HINTS: Record<string, string> = {
  cloudflare: "inspect Workers, deployments, DNS, or account settings",
  github: "search repositories, inspect issues, or manage pull requests",
  googleDrive: "find files, read documents, or search Drive",
  googleCalendar: "check events, find availability, or manage your calendar",
  gmail: "find emails, summarize a thread, or draft a reply",
  notion: "search pages, summarize workspace notes, or update a page",
  linear: "find issues, review project status, or update a ticket",
  slack: "search messages, summarize a channel, or draft a reply",
  telegram: "message a contact, send an attachment, or read recent chats",
  figma: "inspect files, search designs, or review a project",
  vercel: "inspect deployments, projects, or build status",
  netlify: "inspect sites, deployments, or build status",
  perplexity: "search the live web, research a topic, or reason with citations",
  firecrawl: "scrape a URL, crawl a site, or extract structured web data",
  twentyFirst: "search UI components, generate modern React blocks, or browse 21st.dev",
  higgsfield: "generate cinematic AI images or video clips",
  context7: "fetch up-to-date library docs and SDK code examples",
  deepwiki: "explore any public GitHub repo's architecture and docs",
  exa: "run neural web search, fetch clean page content, or research a topic",
  huggingface: "search models, datasets, papers, or Spaces on Hugging Face",
  cloudflareDocs: "search official Cloudflare Workers, KV, D1, R2, and Pages docs",
  supabase: "query tables, inspect schema, or manage Edge Functions",
  stripe: "check customers, payments, subscriptions, or invoices",
  sentry: "inspect recent errors, stack traces, or release health",
  atlassian: "search Jira issues, Confluence pages, or sprint updates",
  airtable: "list bases, query records, or update tables",
  zapier: "trigger automations or inspect connected Zaps",
  hubspot: "search contacts, deals, or CRM activity"
};

function buildLiveAutosuggestions(
  raw: string,
  connectedApps: Array<{ id: string; name: string }>,
  savedSkills: Array<{ id: string; name: string }>
): Array<{ text: string; tag?: string }> {
  const q = raw.trim();
  if (q.length < 2 || q.startsWith("/") || q.startsWith("@") || q.includes("\n")) return [];
  const low = q.toLowerCase();
  const isHinglish = /\b(kya|kaise|mera|meri|mere|batao|banao|karo|bhai|hindi|hinglish|kyu|kyon|kahan|kab|kaun|wala|hai|hain|chahiye)\b/i.test(low);
  const out: Array<{ text: string; tag?: string }> = [];
  const add = (text: string, tag?: string) => {
    const clean = text.trim();
    if (!clean || clean.toLowerCase() === low) return;
    if (!out.some((x) => x.text.toLowerCase() === clean.toLowerCase())) out.push({ text: clean, tag });
  };

  // Match connected MCP apps
  for (const app of connectedApps) {
    if (app.name.toLowerCase().includes(low) || low.includes(app.name.toLowerCase())) {
      add(isHinglish ? `${app.name} me mere latest items dikhao` : `Show my latest items in ${app.name}`, app.name);
    }
  }
  // Match saved skills
  for (const sk of savedSkills) {
    if (sk.name.toLowerCase().includes(low)) {
      add(`Use ${sk.name} skill for ${q}`, "Skill");
    }
  }

  if (isHinglish) {
    if (!low.endsWith("?")) {
      add(`${q} — step by step detail me batao`);
      add(`${q} ka best aur fastest tarika kya hai?`);
      add(`${q} ke pros, cons aur real examples batao`);
      add(`${q} latest 2027 update ke saath samjhao`);
    } else {
      add(`${q.replace(/\?+$/, "")} — simple Hinglish me samjhao`);
      add(`${q.replace(/\?+$/, "")} with practical examples`);
    }
  } else {
    const wordCount = q.split(/\s+/).length;
    if (wordCount <= 3) {
      add(`${q} explained simply with examples`);
      add(`${q} latest updates and news`);
      add(`Best alternatives and comparison for ${q}`);
      add(`How to build or use ${q} step by step`);
    } else {
      add(`${q} — give a concise breakdown with key trade-offs`);
      add(`${q} with real-world code and examples`);
      add(`${q} — latest 2027 best practices`);
    }
  }
  return out.slice(0, 5);
}

export function ChatView({
  messages, setMessages, sessionId, conversationId, setConversationId,
  temporary, setTemporary, projectId, onClearProject, onSendToStudio,
  prefs, onOpenArtifact, onChatSaved, quota = null, onRefreshQuota,
  pendingPrompt, clearPendingPrompt, onOpenConnect, onOpenAuth, isAuthenticated = false,
  onOpenPlans, mcpRefresh = 0, onWorkspaceChanged, onBranchChat, onTelemetry, toast
}: Props) {
  const [input, setInput] = useState("");
  const [mode, setMode] = useState<ChatMode>(prefs.defaultMode || "chat");
  const [style, setStyle] = useState<ResponseStyle>(prefs.defaultStyle || "normal");
  const [effort, setEffort] = useState<EffortLevel>(prefs.defaultEffort || "medium");
  const [speedMode, setSpeedMode] = useState<SpeedMode>("standard");
  const [orchestrator, setOrchestrator] = useState(false);
  const [rag, setRag] = useState<boolean>(!!prefs.defaultRag);
  const isAdminTier = Boolean(quota?.isVerifiedAdmin || quota?.unlimited);
  const allowedSpeeds = isAdminTier ? ["standard", "fast", "ultrafast"] : (quota?.entitlements?.speedModes || ["standard"]);
  const allowedThinking = isAdminTier ? ["low", "medium", "high", "xhigh"] : (quota?.entitlements?.thinkingLevels || ["low", "medium"]);
  const orchestratorUnlocked = isAdminTier || Boolean(quota?.entitlements?.orchestrator);
  const estSessionTokens = estimateContextTokens(messages);
  const [optsOpen, setOptsOpen] = useState(false);
  const [plusMenuOpen, setPlusMenuOpen] = useState(false);
  const [plusPaneTab, setPlusPaneTab] = useState<"files" | "cloud" | "plugins" | "projects">("files");
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [mcpPickerQuery, setMcpPickerQuery] = useState("");
  const [toolsPopUp, setToolsPopUp] = useState(true);
  const [toolsPopMaxH, setToolsPopMaxH] = useState<number>(420);
  const [connectedApps, setConnectedApps] = useState<any[]>([]);
  const [selectedApp, setSelectedApp] = useState<{ id: string; name: string; mcpUrl?: string; logoUrl?: string | null } | null>(null);
  const [selectedQuickTool, setSelectedQuickTool] = useState<QuickToolKind | null>(null);
  const [savedSkills, setSavedSkills] = useState<Array<{ id: string; name: string; description?: string; slashCommand?: string }>>([]);
  const [activeSkillId, setActiveSkillId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [recording, setRecording] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [refineOpenId, setRefineOpenId] = useState<string | null>(null);
  const [moreOpenId, setMoreOpenId] = useState<string | null>(null);
  const [agentWorkflow, setAgentWorkflow] = useState<AgentWorkflow>("ask");
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [holdMsg, setHoldMsg] = useState<ChatMessage | null>(null);
  const [lightboxImg, setLightboxImg] = useState<{ src: string; name?: string } | null>(null);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [compUpgradeOpen, setCompUpgradeOpen] = useState(false);
  const [answerTabById, setAnswerTabById] = useState<Record<string, "answer" | "links" | "images">>({});
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const [speechPaused, setSpeechPaused] = useState(false);
  const composerRootRef = useRef<HTMLDivElement | null>(null);
  const compPillOffset = useMemo(() => Math.floor(Math.random() * 5), []);
  useEffect(() => {
    if (!plusMenuOpen && !modelMenuOpen && !outlineOpen && !refineOpenId && !moreOpenId) return;
    const onDocDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      const el = target as HTMLElement | null;
      if ((plusMenuOpen || modelMenuOpen) && composerRootRef.current && !composerRootRef.current.contains(target)) {
        setPlusMenuOpen(false);
        setModelMenuOpen(false);
      }
      if (outlineOpen && !el?.closest?.(".nx-outline-wrap")) setOutlineOpen(false);
      if (refineOpenId && !el?.closest?.(".nx-refine-wrap")) setRefineOpenId(null);
      if (moreOpenId && !el?.closest?.(".nx-more-wrap")) setMoreOpenId(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setPlusMenuOpen(false);
      setModelMenuOpen(false);
      setOutlineOpen(false);
      setRefineOpenId(null);
      setMoreOpenId(null);
    };
    document.addEventListener("mousedown", onDocDown);
    document.addEventListener("touchstart", onDocDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      document.removeEventListener("touchstart", onDocDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [plusMenuOpen, modelMenuOpen, outlineOpen, refineOpenId, moreOpenId]);
  useEffect(() => {
    if (!lightboxImg) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setLightboxImg(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lightboxImg]);
  const msgHoldTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [menuIdx, setMenuIdx] = useState(0);
  const [suggestIdx, setSuggestIdx] = useState(-1);
  const [suggestDismissed, setSuggestDismissed] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [showScrollPill, setShowScrollPill] = useState(false);
  const [attachment, setAttachment] = useState<PendingAttachment | null>(null);
  const [loginRequiredOpen, setLoginRequiredOpen] = useState(false);
  const [ragBusy, setRagBusy] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const taRef = useRef<HTMLTextAreaElement | null>(null);
  const toolsPopRef = useRef<HTMLDivElement | null>(null);
  const streamStartRef = useRef<Record<string, number>>({});
  const nearBottomRef = useRef(true);
  const [thinkToggle, setThinkToggle] = useState<{ open: boolean; epoch: number }>({ open: false, epoch: 0 });

  useEffect(() => {
    const onToggleAll = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "o") {
        const el = e.target as HTMLElement | null;
        if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA")) return;
        e.preventDefault();
        setThinkToggle((cur) => ({ open: !cur.open, epoch: cur.epoch + 1 }));
      }
    };
    window.addEventListener("keydown", onToggleAll);
    return () => window.removeEventListener("keydown", onToggleAll);
  }, []);

  useEffect(() => {
    let active = true;
    api({ action: "mcp_connectors" })
      .then((d) => {
        if (!active || !Array.isArray(d?.connectors)) return;
        setConnectedApps(d.connectors.filter((c: any) => c && c.connected && c.connectionSource !== "bridge" && !c.usePlugin));
      })
      .catch(() => {});
    api({ action: "skill_list" })
      .then((d) => {
        if (!active || !Array.isArray(d?.skills)) return;
        setSavedSkills(d.skills);
      })
      .catch(() => {});
    return () => { active = false; };
  }, [mcpRefresh]);

  useEffect(() => {
    if (!optsOpen) return;
    api({ action: "skill_list" })
      .then((d) => {
        if (Array.isArray(d?.skills)) setSavedSkills(d.skills);
      })
      .catch(() => {});
  }, [optsOpen]);

  useEffect(() => {
    if (!optsOpen) return;
    const onDown = (e: MouseEvent) => {
      if (toolsPopRef.current && !toolsPopRef.current.contains(e.target as Node)) {
        setOptsOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [optsOpen]);

  useEffect(() => {
    if (!refineOpenId && !moreOpenId) return;
    const onDown = (e: MouseEvent) => {
      const el = e.target as HTMLElement | null;
      if (!el?.closest?.(".nx-refine-wrap, .nx-more-wrap")) {
        setRefineOpenId(null);
        setMoreOpenId(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setRefineOpenId(null);
        setMoreOpenId(null);
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [refineOpenId, moreOpenId]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
    nearBottomRef.current = dist < 140;
    setShowScrollPill(dist > 220);
    if (refineOpenId || moreOpenId) {
      setRefineOpenId(null);
      setMoreOpenId(null);
    }
  };

  useEffect(() => {
    if (prefs.autoScrollStream && nearBottomRef.current && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [prefs.autoScrollStream, messages.length, messages[messages.length - 1]?.content, messages[messages.length - 1]?.imageUrl]);

  useEffect(() => {
    if (taRef.current) {
      taRef.current.style.height = "auto";
      taRef.current.style.height = `${Math.min(taRef.current.scrollHeight, 180)}px`;
    }
  }, [input]);

  useEffect(() => {
    if (pendingPrompt) {
      const p = pendingPrompt;
      clearPendingPrompt();
      void sendMessage(p);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingPrompt]);

  const stopStream = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setLoading(false);
    setMessages((prev) => prev.map((m) => (m.streaming ? { ...m, streaming: false } : m)));
  };

  const runTerminalAgentInChat = async (
    aiId: string,
    goal: string,
    initialHistory: Array<{ command: string; stdout: string; stderr: string; exitCode: number }> = [],
    approvedCmd?: { command: string; runtime: "browser" | "cloud" }
  ) => {
    const t0 = streamStartRef.current[aiId] || Date.now();
    streamStartRef.current[aiId] = t0;
    const maxSteps = Math.min(Math.max(Number(prefs.terminalMaxSteps) || 8, 2), 15);
    const rt = approvedCmd?.runtime || await resolvePreferredTerminalRuntime(prefs.terminalRuntime || "auto");
    let cwd = "/workspace";
    const history = initialHistory.slice();
    const collectedImages: Array<{ name: string; dataUrl: string }> = [];
    const beforeFiles = new Map<string, string>();
    if (rt === "browser") {
      await sharedBrowserShell.init();
      for (const [k, v] of sharedBrowserShell.fs.files.entries()) beforeFiles.set(k, v);
    }

    const pushStep = (step: ThinkingStep) => {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === aiId ? { ...m, streaming: true, thinkingSteps: [...(m.thinkingSteps || []), step] } : m
        )
      );
    };

    try {
      setLoading(true);
      if (approvedCmd) {
        const res = await execTerminalCommand(approvedCmd.command, {
          runtime: rt,
          cwd,
          sessionId,
          approveDangerous: true,
          autoPackages: prefs.terminalAutoPackages !== false,
          timeoutSec: prefs.terminalTimeoutSec || 30
        });
        cwd = res.cwd;
        if (res.images?.length) collectedImages.push(...res.images);
        pushStep({
          title: `Ran ${approvedCmd.command.split(/\s+/)[0]}`,
          status: res.exitCode === 0 ? "done" : "error",
          terminal: { command: approvedCmd.command, stdout: res.stdout, stderr: res.stderr, exitCode: res.exitCode, durationMs: res.durationMs, runtime: rt }
        });
        history.push({ command: approvedCmd.command, stdout: res.stdout, stderr: res.stderr, exitCode: res.exitCode });
      }

      let finalText = "";
      let reachedStepLimit = false;
      for (let stepNum = history.length + 1; stepNum <= maxSteps; stepNum++) {
        if (abortRef.current?.signal.aborted) {
          finalText = finalText || "Execution stopped by request.";
          break;
        }
        const fileList = rt === "browser"
          ? sharedBrowserShell.fs.listWorkspaceEntries("/workspace").map((f) => f.path)
          : await listCloudWorkspacePaths(sessionId);
        const plan = await api({
          action: "terminal_plan",
          goal,
          runtime: rt,
          cwd,
          fileList,
          history,
          autoPackages: prefs.terminalAutoPackages !== false
        });
        if (!plan?.success) {
          finalText = `Terminal planner error: ${plan?.error || "failed"}`;
          break;
        }
        if (plan.done || !plan.command) {
          finalText = plan.message || "Completed.";
          break;
        }
        if (plan.blocked) {
          pushStep({ title: "Command blocked", detail: plan.riskReason || plan.command, status: "blocked" });
          finalText = `Blocked command for safety: \`${plan.command}\` (${plan.riskReason}).`;
          break;
        }
        const needsConfirm =
          prefs.terminalApprovalPolicy === "always_ask" ||
          (prefs.terminalApprovalPolicy !== "autonomous" && plan.needsApproval);
        if (needsConfirm) {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === aiId
                ? {
                    ...m,
                    streaming: false,
                    intent: "terminal_exec",
                    model: rt === "cloud" ? "NEXUS Cloud Linux" : "NEXUS Local Sandbox",
                    content: plan.thought ? `${plan.thought}\n\nWaiting for your confirmation to execute this command.` : "Waiting for your confirmation to execute this command.",
                    terminalApproval: {
                      command: plan.command,
                      reason: plan.riskReason || (prefs.terminalApprovalPolicy === "always_ask" ? "Always ask policy enabled in Settings → Terminal" : "Command requires confirmation"),
                      goal,
                      history,
                      runtime: rt
                    }
                  }
                : m
            )
          );
          setLoading(false);
          return;
        }

        const res = await execTerminalCommand(plan.command, {
          runtime: rt,
          cwd,
          sessionId,
          approveDangerous: prefs.terminalApprovalPolicy === "autonomous",
          autoPackages: prefs.terminalAutoPackages !== false,
          timeoutSec: prefs.terminalTimeoutSec || 30
        });
        cwd = res.cwd;
        if (res.images?.length) collectedImages.push(...res.images);
        pushStep({
          title: plan.thought ? plan.thought.slice(0, 64) : `Step ${stepNum}: ${plan.command.split(/\s+/)[0]}`,
          status: res.exitCode === 0 ? "done" : "error",
          terminal: {
            command: plan.command,
            stdout: res.stdout,
            stderr: res.stderr,
            exitCode: res.exitCode,
            durationMs: res.durationMs,
            runtime: rt
          }
        });
        history.push({ command: plan.command, stdout: res.stdout, stderr: res.stderr, exitCode: res.exitCode });
        if (res.needsApproval) {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === aiId
                ? {
                    ...m,
                    streaming: false,
                    intent: "terminal_exec",
                    content: "Waiting for your confirmation to execute this command.",
                    terminalApproval: { command: plan.command, reason: res.reason || "Approval required", goal, history: history.slice(0, -1), runtime: rt }
                  }
                : m
            )
          );
          setLoading(false);
          return;
        }
        if (stepNum === maxSteps) reachedStepLimit = true;
      }

      if (!finalText) {
        finalText = history.length
          ? reachedStepLimit
            ? `Reached the ${maxSteps}-command execution limit. The task may be unfinished; inspect the command results below.`
            : `Ran ${history.length} command${history.length === 1 ? "" : "s"} in ${rt === "cloud" ? "Cloud Linux" : "Local Sandbox"}.`
          : "No commands were run.";
      }

      if (history.length) {
        pushStep({ title: "Summarizing command results", status: "running" });
        let summary: any = null;
        try {
          summary = await api({
            action: "terminal_plan",
            summarize: true,
            goal,
            runtime: rt,
            history,
            executionNote: finalText
          });
        } catch (summaryErr: any) {
          const failed = history.filter((h) => h.exitCode !== 0);
          const last = history[history.length - 1];
          const output = String(last?.stdout || last?.stderr || "").trim().slice(0, 700);
          summary = {
            success: true,
            message: `${history.length} command${history.length === 1 ? "" : "s"} ran. ${failed.length ? `${failed.length} failed; the last exit code was ${last?.exitCode ?? "unknown"}.` : "All commands exited successfully."}${output ? `\n\nLatest command output:\n\n\`${output.replace(/`/g, "'")}\`` : ""}${finalText ? `\n\nExecution note: ${finalText}` : ""}`
          };
          console.warn("Terminal summary endpoint unavailable", summaryErr?.message || summaryErr);
        }
        if (summary?.success && typeof summary.message === "string" && summary.message.trim()) {
          finalText = summary.message.trim();
          pushStep({ title: "Terminal results summarized", status: "done" });
        } else {
          pushStep({ title: "Terminal results summarized", detail: "Showing captured command output", status: "done" });
        }
      }

      const changedFiles: Array<{ name: string; path: string; size: number; content: string }> = [];
      if (rt === "browser") {
        for (const [k, v] of sharedBrowserShell.fs.files.entries()) {
          if (k.startsWith("/workspace/") && beforeFiles.get(k) !== v) {
            changedFiles.push({ name: k.split("/").pop() || k, path: k, size: v.length, content: v });
          }
        }
      } else {
        changedFiles.push(...await readCloudHtmlArtifacts(sessionId));
      }
      const htmlPreview = changedFiles.find((file) => /\/(?:dist|out|build)\/index\.html?$/i.test(file.path))
        || changedFiles.find((file) => /^index\.html?$/i.test(file.name))
        || changedFiles.find((file) => /\.html?$/i.test(file.name));
      if (htmlPreview && prefs.autoOpenArtifacts) {
        let previewUrl = "";
        if (rt === "cloud") {
          try {
            const preview = await api({ action: "terminal_preview_start", sessionId, path: htmlPreview.path });
            if (preview?.success && typeof preview.previewUrl === "string") previewUrl = preview.previewUrl;
          } catch (previewErr: any) {
            console.warn("Live workspace preview unavailable", previewErr?.message || previewErr);
          }
        }
        if (previewUrl) {
          onOpenArtifact({ title: htmlPreview.name, kind: "html", url: previewUrl });
          pushStep({ title: "Website preview ready", detail: `Opened ${htmlPreview.path} from the cloud workspace`, status: "done" });
        } else {
          onOpenArtifact({ title: htmlPreview.name, kind: "html", content: htmlPreview.content });
        }
      }

      const elapsed = Date.now() - t0;
      delete streamStartRef.current[aiId];
      setMessages((prev) => {
        const merged = prev.map((m) =>
          m.id === aiId
            ? {
                ...m,
                content: finalText,
                streaming: false,
                intent: "terminal_exec",
                model: rt === "cloud" ? "NEXUS Cloud Linux" : "NEXUS Local Sandbox",
                latencyMs: elapsed,
                terminalApproval: undefined,
                terminalImages: collectedImages.length ? collectedImages : m.terminalImages,
                terminalFiles: changedFiles.length ? changedFiles : m.terminalFiles
              }
            : m
        );
        if (!temporary) onChatSaved(deriveSmartTitle(goal, finalText), conversationId, merged);
        return merged;
      });
      if (prefs.completionChime) playCompletionChime();
    } catch (err: any) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === aiId ? { ...m, content: `Terminal error: ${err?.message || "Execution failed"}`, streaming: false } : m
        )
      );
      toast(err?.message || "Terminal execution failed", "err");
    } finally {
      setLoading(false);
      abortRef.current = null;
    }
  };

  const sendMessage = async (rawText?: string, forceMode?: ChatMode) => {
    const activeAttachment = !rawText ? attachment : null;
    if (activeAttachment && !isAuthenticated) {
      setLoginRequiredOpen(true);
      return;
    }
    const rawInput = (rawText ?? input).trim();
    if (/^\/compact$/i.test(rawInput)) {
      if (!rawText) setInput("");
      handleCompactThread();
      return;
    }
    let displayText = rawInput;
    let hiddenPrefix = "";
    if (/^\/plan\s+/i.test(rawInput)) {
      hiddenPrefix = WORKFLOW_PREFIXES.plan;
      displayText = rawInput.replace(/^\/plan\s+/i, "").trim();
    } else if (/^\/review\s+/i.test(rawInput)) {
      hiddenPrefix = WORKFLOW_PREFIXES.review;
      displayText = rawInput.replace(/^\/review\s+/i, "").trim();
    } else if (/^\/debug\s+/i.test(rawInput)) {
      hiddenPrefix = "[ROOT-CAUSE DEBUG MODE — Diagnose systematically: (1) Exact root cause, (2) Minimal fix with code, (3) How to verify & regression test.]\n\n";
      displayText = rawInput.replace(/^\/debug\s+/i, "").trim();
    } else if (/^\/tdd\s+/i.test(rawInput)) {
      hiddenPrefix = "[TDD MODE — Red-Green-Refactor: (1) Write failing test cases first, (2) Minimal clean implementation to pass, (3) Edge cases & verification command.]\n\n";
      displayText = rawInput.replace(/^\/tdd\s+/i, "").trim();
    } else if (/^\/security\s+/i.test(rawInput)) {
      hiddenPrefix = "[SECURITY AUDIT MODE — Audit against OWASP Top 10, auth/session flaws, injection, XSS, secrets, and provide hardened code.]\n\n";
      displayText = rawInput.replace(/^\/security\s+/i, "").trim();
    } else if (/^\/refactor\s+/i.test(rawInput)) {
      hiddenPrefix = "[REFACTOR MODE — Simplify structure, reduce nesting, improve naming and modularity while strictly preserving behavior.]\n\n";
      displayText = rawInput.replace(/^\/refactor\s+/i, "").trim();
    } else if (/^\/diff\s+/i.test(rawInput)) {
      hiddenPrefix = "[DIFF MODE — Output a clean unified git diff (```diff) with minimal surgical changes and a short summary.]\n\n";
      displayText = rawInput.replace(/^\/diff\s+/i, "").trim();
    } else if (!rawText && selectedQuickTool && !rawInput.startsWith("/")) {
      hiddenPrefix = QUICK_TOOL_META[selectedQuickTool].prefix;
    } else if (!rawText && agentWorkflow !== "ask" && !rawInput.startsWith("/")) {
      hiddenPrefix = WORKFLOW_PREFIXES[agentWorkflow];
    }
    if (!displayText && activeAttachment) {
      displayText = activeAttachment.kind === "image"
        ? "Analyze this image in detail."
        : `Analyze ${activeAttachment.name} and highlight key takeaways and numbers.`;
    }
    if (!displayText || loading) return;

    let activeMode = forceMode || mode;
    if (displayText.startsWith("/council ")) { activeMode = "council"; displayText = displayText.slice(9).trim(); }
    else if (displayText.startsWith("/brain ")) { activeMode = "big_brain"; displayText = displayText.slice(7).trim(); }
    else if (displayText.startsWith("/deeper ")) { activeMode = "deeper_search"; displayText = displayText.slice(8).trim(); }
    else if (displayText.startsWith("/research ")) { activeMode = "deep_research"; displayText = displayText.slice(10).trim(); }
    else if (displayText.startsWith("/terminal ")) { activeMode = "terminal"; displayText = displayText.slice(10).trim(); }

    const isComputerMode = agentWorkflow === "agent" || activeMode === "terminal";
    const isPaidComputerUser = Boolean(isAdminTier || (quota?.plan && quota.plan !== "free"));
    if (isComputerMode && !isPaidComputerUser) {
      setCompUpgradeOpen(true);
      return;
    }

    const text = displayText;
    const apiMessage = hiddenPrefix ? (hiddenPrefix + displayText) : displayText;

    const editTargetId = !rawText ? editingMsgId : null;
    const activeAppSnap = !rawText ? selectedApp : null;
    const telegramFileSendRequest = Boolean(
      activeAttachment &&
      parseTelegramChatIntent(displayText, {
        connectorSelected: activeAppSnap?.id === "telegram",
        hasAttachment: true
      })?.action === "send_file"
    );
    let telegramFileBase64: string | undefined;
    if (telegramFileSendRequest && activeAttachment?.kind === "file") {
      if (activeAttachment.size > 4 * 1024 * 1024) {
        toast("Telegram attachments must be 4 MB or smaller.", "err");
        return;
      }
      telegramFileBase64 = activeAttachment.base64 ||
        (activeAttachment.originalFile ? await fileToBase64(activeAttachment.originalFile) : undefined);
    }
    if (!rawText) {
      setInput("");
      setAttachment(null);
      setSelectedQuickTool(null);
      if (editingMsgId) setEditingMsgId(null);
    }
    setOptsOpen(false);

    const userMsg: ChatMessage = {
      id: uid("u"),
      role: "user",
      content: displayText,
      createdAt: new Date().toISOString(),
      attachedImage: activeAttachment?.kind === "image" ? activeAttachment.dataUrl : undefined,
      attachedFileName: activeAttachment?.kind === "file" ? activeAttachment.name : undefined,
      attachedFileSize: activeAttachment?.size || undefined,
      attachedMimeType: activeAttachment?.mime || undefined
    };
    const aiId = uid("a");
    const aiPlaceholder: ChatMessage = {
      id: aiId,
      role: "assistant",
      content: "",
      createdAt: new Date().toISOString(),
      streaming: true,
      thinkingSteps: [],
      userPrompt: displayText
    };
    setMessages((prev) => {
      if (editTargetId) {
        const idx = prev.findIndex((x) => x.id === editTargetId);
        if (idx >= 0) {
          return [...prev.slice(0, idx), userMsg, aiPlaceholder];
        }
      }
      return [...prev, userMsg, aiPlaceholder];
    });
    setLoading(true);

    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const t0 = Date.now();
    streamStartRef.current[aiId] = t0;

    // Integrated NEXUS Terminal Agent inside Chat — evaluate ONLY clean user text (never hidden prefix!)
    if (
      !activeAttachment &&
      !activeAppSnap &&
      prefs.terminalEnabled !== false &&
      (activeMode === "terminal" || (activeMode === "chat" && shouldAutoRunTerminalInChat(displayText)))
    ) {
      await runTerminalAgentInChat(aiId, displayText);
      return;
    }

    // Direct inline file analysis (CSV/code/TXT/PDF) — zero KV dependency, exact math!
    if (activeAttachment?.kind === "file" && !telegramFileSendRequest) {
      try {
        const d = await api(
          {
            action: "file_analysis",
            filename: activeAttachment.name,
            fileType: activeAttachment.mime,
            text: activeAttachment.text,
            base64: activeAttachment.text ? undefined : activeAttachment.base64,
            question: text
          },
          ctrl.signal
        );
        const content = d?.response || d?.analysis || d?.error || "File analysis returned no output.";
        const updatedMsg: ChatMessage = {
          id: aiId,
          role: "assistant",
          content,
          createdAt: new Date().toISOString(),
          streaming: false,
          model: d?.model || "file-analyzer",
          intent: "file_analysis",
          latencyMs: Date.now() - t0,
          userPrompt: text
        };
        setMessages((prev) => {
          const merged = prev.map((m) => (m.id === aiId ? updatedMsg : m));
          if (!temporary) onChatSaved(text.slice(0, 60), conversationId, merged);
          return merged;
        });
        if (d?.success === false) toast(d?.error || "File analysis failed", "err");
        onRefreshQuota();
      } catch (err: any) {
        if (err?.name !== "AbortError") {
          setMessages((prev) => prev.map((m) => (m.id === aiId ? { ...m, content: `Error: ${err?.message || "File analysis failed"}`, streaming: false } : m)));
          toast(err?.message || "File analysis failed", "err");
        }
      } finally {
        setLoading(false);
        abortRef.current = null;
      }
      return;
    }

    // Explicit `/image <prompt>` direct call for fast deterministic image rendering
    if (text.startsWith("/image ")) {
      const imgPrompt = text.slice(7).trim();
      try {
        setMessages((prev) => prev.map((m) => (m.id === aiId ? { ...m, thinkingSteps: [{ title: "NEXUS Studio", detail: "Creating your image…" }] } : m)));
        const d = await api({ action: "image_generate", prompt: imgPrompt, format: "json" }, ctrl.signal);
        const src = extractImageFromPayload(d);
        if (d?.success !== false && src) {
          const provider = formatNexusModel(d.provider || "image");
          const updatedMsg: ChatMessage = {
            id: aiId,
            role: "assistant",
            content: "Here is your AI-generated image.",
            createdAt: new Date().toISOString(),
            streaming: false,
            intent: "image_generate",
            model: provider,
            imageUrl: src,
            imageMimeType: d.mimeType || "image/png",
            imageProvider: provider,
            latencyMs: Date.now() - t0,
            userPrompt: text
          };
          setMessages((prev) => {
            const merged = prev.map((m) => (m.id === aiId ? updatedMsg : m));
            if (!temporary) onChatSaved(imgPrompt.slice(0, 60), conversationId, merged);
            return merged;
          });
          onRefreshQuota();
        } else {
          const errText = d?.error || "Image generation failed.";
          setMessages((prev) => prev.map((m) => (m.id === aiId ? { ...m, content: `Image error: ${errText}`, premiumOffer: premiumOfferFrom(d), streaming: false } : m)));
          toast(errText, "err");
        }
      } catch (err: any) {
        if (err?.name !== "AbortError") {
          setMessages((prev) => prev.map((m) => (m.id === aiId ? { ...m, content: `Error: ${err?.message || "Image generation failed"}`, streaming: false } : m)));
          toast(err?.message || "Image generation failed", "err");
        }
      } finally {
        setLoading(false);
        abortRef.current = null;
      }
      return;
    }

    // Auto-route explicit PDF / DOCX / XLSX / CSV creation prompts in Chat to real binary doc_export
    const _docReqMeta = /\b(what (is|are)|kya hota hai|kya hai|define|explain what|meaning of|how to (?:open|edit|convert|read))\b/i.test(text);
    const _wantsDocFile = !_docReqMeta && !activeAttachment && /\b(pdf|docx|word\s*(?:doc|document|file)|xlsx|excel|spreadsheet|csv)\b/i.test(text) && /\b(banao|bana\s*do|bana|banake|create|make|generate|export|download|convert|do|chahiye|de\s*do|send|give)\b/i.test(text);
    if (_wantsDocFile) {
      const fmt: "pdf" | "docx" | "xlsx" | "csv" = /\b(docx|word\s*(?:doc|document|file))\b/i.test(text) ? "docx"
        : /\b(xlsx|excel|spreadsheet)\b/i.test(text) ? "xlsx"
        : /\bcsv\b/i.test(text) ? "csv" : "pdf";
      const refPrev = /\b(is\s+answer|iska|is\s+chat|above|this|ye|yeh|upar|previous|last\s+reply|reply)\b/i.test(text) || text.split(/\s+/).length <= 5;
      const prevAi = [...messages].reverse().find((m) => m.role === "assistant" && m.content?.trim());
      try {
        let docBody = "";
        if (refPrev && prevAi?.content?.trim()) {
          setMessages((prev) => prev.map((m) => (m.id === aiId ? { ...m, thinkingSteps: [{ title: `Exporting ${fmt.toUpperCase()}`, detail: "Packaging the previous response into a downloadable file…", status: "done" }] } : m)));
          docBody = prevAi.content.trim();
        } else {
          setMessages((prev) => prev.map((m) => (m.id === aiId ? { ...m, thinkingSteps: [{ title: "Drafting document", detail: `Structuring content for your ${fmt.toUpperCase()} file…`, status: "done" }] } : m)));
          const draftRes = await api({
            action: "chat",
            autoRoute: false,
            sessionId: uid("doc"),
            message: fmt === "xlsx" || fmt === "csv"
              ? `${text}\n\nIMPORTANT: Reply with ONLY a clean Markdown table with clear headers and realistic rows. Do NOT say you cannot create spreadsheets.`
              : `${text}\n\nIMPORTANT: Write the complete, well-structured document content using clear headings, bullet points, and tables where helpful. Do NOT say you cannot generate PDF or DOCX files.`,
            skillId: activeSkillId || undefined
          }, ctrl.signal);
          docBody = String(draftRes?.response || "").trim();
        }
        if (!docBody) throw new Error("Could not prepare document content.");
        const cleanTitle = (refPrev && prevAi?.userPrompt ? prevAi.userPrompt : text)
          .replace(/\b(please|pls|bhai|yaar|banao|bana\s*do|banake\s*do|create|make|generate|export|as|into|a|an|the|pdf|docx|word|document|doc|file|excel|xlsx|spreadsheet|csv|do|de\s*do|chahiye|is\s+answer\s+ka|iska|above|this|previous|reply|ka|ki|ke)\b/gi, " ")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 64) || "NEXUS Document";
        const exp = await api({ action: "doc_export", format: fmt, title: cleanTitle, content: docBody }, ctrl.signal);
        let dlUrl = exp?.downloadUrl || "";
        if (!dlUrl && exp?.base64) {
          try {
            const bin = Uint8Array.from(atob(exp.base64), (c) => c.charCodeAt(0));
            dlUrl = URL.createObjectURL(new Blob([bin], { type: exp.mimeType || "application/octet-stream" }));
          } catch {}
        }
        if (!dlUrl) throw new Error(exp?.error || `${fmt.toUpperCase()} export failed`);
        const fileName = exp.fileName || `nexus-document.${fmt}`;
        const updatedMsg: ChatMessage = {
          id: aiId,
          role: "assistant",
          content: `Your **${fileName}** (${fmt.toUpperCase()}) is ready to download below.${refPrev ? "" : `\n\n${docBody.slice(0, 900)}${docBody.length > 900 ? "\n\n_Full document is saved inside the downloadable file._" : ""}`}`,
          createdAt: new Date().toISOString(),
          streaming: false,
          intent: "doc_export",
          model: "NEXUS Docs Engine",
          downloadUrl: dlUrl,
          fileName,
          sizeBytes: exp.sizeBytes,
          latencyMs: Date.now() - t0,
          thinkingSteps: [
            { title: refPrev ? "Captured previous answer" : "Drafted structured content", status: "done" },
            { title: `Built real ${fmt.toUpperCase()} file`, detail: fileName, status: "done" }
          ],
          userPrompt: text
        };
        setMessages((prev) => {
          const merged = prev.map((m) => (m.id === aiId ? updatedMsg : m));
          if (!temporary) onChatSaved(deriveSmartTitle(text, updatedMsg.content), conversationId, merged);
          return merged;
        });
        toast(`Ready: ${fileName}`, "ok");
        onRefreshQuota();
      } catch (err: any) {
        if (err?.name !== "AbortError") {
          setMessages((prev) => prev.map((m) => (m.id === aiId ? { ...m, content: `Document export error: ${err?.message || "Export failed"}`, streaming: false } : m)));
          toast(err?.message || "Document export failed", "err");
        }
      } finally {
        setLoading(false);
        abortRef.current = null;
      }
      return;
    }

    try {
      let lastStepAt = t0;
      await streamChatSSE(
        {
          message: apiMessage,
          sessionId: editTargetId ? uid("ed") : sessionId,
          conversationId: editTargetId ? null : conversationId,
          mode: activeMode,
          style: style === "normal" && prefs.responseLength === "concise"
            ? "concise"
            : style === "normal" && prefs.responseLength === "detailed"
              ? "explanatory"
              : style,
          effort,
          temporary,
          rag,
          targetLanguage: prefs.defaultLanguage,
          noCache: !prefs.useResponseCache,
          projectId,
          skillId: activeSkillId || undefined,
          searchMode: prefs.searchMode,
          searchRegion: prefs.searchRegion,
          speedMode,
          orchestrator,
          mcpConnector: activeAppSnap?.id || undefined,
          mcpConnectorName: activeAppSnap?.name || undefined,
          image: activeAttachment?.kind === "image" ? activeAttachment.dataUrl : null,
          telegramAttachment: telegramFileSendRequest && activeAttachment
            ? {
                name: activeAttachment.name,
                mime: activeAttachment.mime,
                ...(activeAttachment.kind === "file"
                  ? { base64: telegramFileBase64 }
                  : {})
              }
            : null,
          conversationHistory: messages
            .filter((m) => !m.streaming && (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
            .slice(prefs.extendedContext ? -48 : -24)
            .map((m) => ({ role: m.role, content: m.content }))
        },
        {
          onThinking: (incoming) => {
            if (!streamStartRef.current[aiId]) streamStartRef.current[aiId] = t0;
            const now = Date.now();
            const stepDur = Math.max(0, now - lastStepAt);
            lastStepAt = now;
            const isObj = typeof incoming === "object" && incoming !== null;
            const stepText = isObj ? String(incoming.title || incoming.detail || "") : String(incoming || "");
            const baseStep: ThinkingStep = isObj ? incoming : parseThinkingStep(stepText);
            const parsed = {
              ...baseStep,
              durationMs: typeof baseStep.durationMs === "number" && baseStep.durationMs > 0
                ? baseStep.durationMs
                : (stepDur >= 80 ? stepDur : undefined),
              ...(!baseStep.connector && activeAppSnap && /mcp|connection|running|retrying|authoriz|tool/i.test(stepText)
                ? { connector: activeAppSnap.id, tag: "MCP" }
                : {})
            };
            setMessages((prev) =>
              prev.map((m) =>
                m.id === aiId
                  ? { ...m, thinkingSteps: [...(m.thinkingSteps || []), parsed] }
                  : m
              )
            );
          },
          onThinkingText: (thoughtText) => {
            if (!thoughtText) return;
            if (!streamStartRef.current[aiId]) streamStartRef.current[aiId] = t0;
            setMessages((prev) =>
              prev.map((m) =>
                m.id === aiId
                  ? { ...m, thinkingText: thoughtText }
                  : m
              )
            );
          },
          onImage: (evt) => {
            const src = extractImageFromPayload(evt);
            if (!src) return;
            setMessages((prev) =>
              prev.map((m) =>
                m.id === aiId
                  ? { ...m, imageUrl: src, imageMimeType: evt.mimeType || "image/png", imageProvider: formatNexusModel(evt.provider) }
                  : m
              )
            );
          },
          onDelta: (partial) => {
            setMessages((prev) => prev.map((m) => (m.id === aiId ? { ...m, content: partial, streaming: true } : m)));
          },
          onCard: (cardType, evt) => {
            setMessages((prev) =>
              prev.map((m) => {
                if (m.id !== aiId) return m;
                if (cardType === "clarify" && Array.isArray(evt.questions || evt.payload?.questions)) return { ...m, clarify: evt.questions || evt.payload.questions };
                if (cardType === "flashcards" && Array.isArray(evt.cards || evt.payload?.cards)) return { ...m, flashcards: evt.cards || evt.payload.cards };
                if (cardType === "quiz" && Array.isArray(evt.questions || evt.payload?.questions)) return { ...m, quiz: evt.questions || evt.payload.questions };
                if (evt.card || evt.payload?.card) return { ...m, card: evt.card || evt.payload.card };
                return m;
              })
            );
          },
          onFinal: (data) => {
            const elapsed = Date.now() - t0;
            delete streamStartRef.current[aiId];
            const art: ArtifactPayload | undefined =
              data?.artifact?.content
                ? {
                    id: data.artifact.id,
                    title: data.artifact.title || "Artifact",
                    kind: data.artifact.type === "html" || /<html|<body|<script/i.test(data.artifact.content) ? "html" : "code",
                    language: data.artifact.language,
                    content: data.artifact.content,
                    url: data.artifact.url
                  }
                : (typeof data?.html === "string" && data.html.length > 20
                  ? {
                      id: data.id,
                      title: data.title || "Interactive Artifact",
                      kind: "html",
                      language: "html",
                      content: data.html,
                      url: data.url
                    }
                  : undefined);

            const finalImg = extractImageFromPayload(data);
            const updatedMsg: ChatMessage = {
              id: aiId,
              role: "assistant",
              content: data?.consensus || data?.response || data?.analysis || data?.error || "",
              createdAt: new Date().toISOString(),
              streaming: false,
              model: formatNexusModel(data?.model || data?.provider),
              intent: data?.intent || activeMode,
              latencyMs: data?.latency || elapsed,
              searchPerformed: !!data?.searchPerformed,
              sources: Array.isArray(data?.sources) ? data.sources : [],
              relatedQuestions: Array.isArray(data?.relatedQuestions) ? data.relatedQuestions : [],
              nextActions: Array.isArray(data?.nextActions) ? data.nextActions : [],
              thinkingSteps: Array.isArray(data?.thinking_steps) ? data.thinking_steps : [],
              thinkingText: typeof data?.thinking === "string" ? data.thinking.trim() : undefined,
              agents: Array.isArray(data?.agents) ? data.agents : [],
              disagreements: Array.isArray(data?.disagreements) ? data.disagreements : [],
              keyTakeaways: Array.isArray(data?.keyTakeaways) ? data.keyTakeaways : [],
              confidence: typeof data?.confidence === "number" ? data.confidence : undefined,
              premiumOffer: premiumOfferFrom(data) || (data?.quota?.nearLimit || data?.quota?.degraded ? { reason: data?.quota?.premiumOffer?.reason || `You've reached your ${data?.quota?.tier || "free"} message allowance. Upgrade for higher limits.`, limitType: data?.quota?.limitReached ? "rolling_5h" : "rolling_5h_near" } : undefined),
              card: data?.card,
              clarify: Array.isArray(data?.questions) && data?.intent === "clarify" ? data.questions : undefined,
              flashcards: Array.isArray(data?.cards) && data?.intent === "flashcards" ? data.cards : undefined,
              quiz: Array.isArray(data?.questions) && data?.intent === "quiz" ? data.questions : undefined,
              photos: Array.isArray(data?.photos) ? data.photos : undefined,
              artifact: art,
              downloadUrl: data?.downloadUrl || (data?.base64 && (data?.action === "doc_export" || data?.intent === "doc_export" || !!data?.fileName) ? (() => {
                try {
                  const bin = Uint8Array.from(atob(data.base64), (c) => c.charCodeAt(0));
                  return URL.createObjectURL(new Blob([bin], { type: data.mimeType || "application/octet-stream" }));
                } catch { return undefined; }
              })() : undefined),
              fileName: data?.fileName,
              sizeBytes: data?.sizeBytes,
              mediaUrl: data?.url || data?.audioUrl,
              authorizeUrl: extractAuthUrl(data),
              mcpConnector: data?.mcp?.connector,
              mcpConnectorName: data?.mcp?.connector_name,
              mcpLastError: data?.mcp?.lastError?.message,
              mcpConfirm: data?.mcp?.confirmation_required && data?.mcp?.connector && data?.mcp?.tool ? {
                connector: data.mcp.connector,
                connectorName: data.mcp.connector_name,
                tool: data.mcp.tool,
                arguments: data.mcp.arguments || {},
                risk: data.mcp.risk || "destructive"
              } : undefined,
              telegramCard: data?.telegramCard || undefined,
              connectorVisual: data?.connectorVisual || undefined,
              imageUrl: finalImg,
              imageMimeType: data?.mimeType,
              imageProvider: formatNexusModel(data?.provider),
              invokedTitle: data?.metaDiscovery?.invokedTitle,
              activeSkill: data?.activeSkill,
              diff: data?.diff,
              diffStats: data?.stats,
              memoriesUsed: typeof data?.memoriesUsed === "number" ? data.memoriesUsed : undefined,
              memoryPreview: Array.isArray(data?.memoryPreview) ? data.memoryPreview : undefined,
              enginesUsed: Array.isArray(data?.enginesUsed) ? data.enginesUsed : undefined,
              userPrompt: text
            };

            if (data?.conversationId && !temporary) setConversationId(data.conversationId);
            try { localStorage.removeItem("nx_inflight_conv"); } catch {}

            setMessages((prev) => {
              const merged = prev.map((m) =>
                m.id === aiId
                  ? {
                      ...m,
                      ...updatedMsg,
                      imageUrl: updatedMsg.imageUrl || m.imageUrl,
                      photos: updatedMsg.photos || m.photos,
                      clarify: updatedMsg.clarify || m.clarify,
                      flashcards: updatedMsg.flashcards || m.flashcards,
                      quiz: updatedMsg.quiz || m.quiz,
                      thinkingText: updatedMsg.thinkingText || m.thinkingText,
                      thinkingSteps: (() => {
                        const finalSteps = updatedMsg.thinkingSteps || [];
                        const liveSteps = m.thinkingSteps || [];
                        if (!finalSteps.length) return liveSteps;
                        if (liveSteps.length > finalSteps.length) {
                          const hasFinalTitles = new Set(finalSteps.map((s) => String(s.title || "").toLowerCase()));
                          return [...liveSteps, ...finalSteps.filter((s) => !hasFinalTitles.has(String(s.title || "").toLowerCase()))];
                        }
                        return finalSteps;
                      })()
                    }
                  : m
              );
              if (!temporary) onChatSaved(deriveSmartTitle(text, updatedMsg.content), data?.conversationId || conversationId, merged);
              return merged;
            });

            if (art && (art.kind === "html" || art.kind === "svg") && prefs.autoOpenArtifacts) onOpenArtifact(art);
            if (prefs.completionChime && (updatedMsg.content?.length || 0) > 40) playCompletionChime();
            if (prefs.voiceAutoRead && updatedMsg.content) speakWithPrefs(updatedMsg.content, prefs);
            onRefreshQuota();
          }
        },
        ctrl.signal
      );
    } catch (err: any) {
      if (err?.name !== "AbortError") {
        const offer = premiumOfferFrom(err instanceof NexusApiError ? err.payload : err);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === aiId ? { ...m, content: err instanceof NexusApiError ? err.message : `Error: ${err?.message || "Request failed"}`, premiumOffer: offer, streaming: false } : m
          )
        );
        toast(err?.message || "Request failed", "err");
      }
    } finally {
      setLoading(false);
      abortRef.current = null;
    }
  };

  const runQuickAction = async (msg: ChatMessage, action: string, format?: string) => {
    const prompt = msg.userPrompt || msg.content.slice(0, 140);
    if (action === "variants") {
      toast("Generating 3 tone variants…");
      const d = await api({ action: "regenerate_variants", prompt });
      if (Array.isArray(d.variants) && d.variants.length) {
        setMessages((prev) =>
          prev.map((m) => (m.id === msg.id ? { ...m, variants: d.variants, activeVariant: 0, content: d.variants[0].text } : m))
        );
        toast("3 tones ready — switch tabs below answer", "ok");
      } else toast(d.error || "Could not generate variants", "err");
      return;
    }
    if (action === "verify_citations") {
      toast("Checking claim grounding…");
      const d = await api({ action: "verify_citations", answer: msg.content, sources: msg.sources || [] });
      toast(d.grounded !== undefined ? `Grounding checked (${d.supportedCount ?? 0} supported)` : d.error || "Done", "ok");
      if (d.summary || d.unverifiedNumbers?.length) {
        setMessages((prev) => [
          ...prev,
          { id: uid("a"), role: "assistant", createdAt: new Date().toISOString(), intent: "verify_citations", content: `### Citation Audit\n${d.summary || JSON.stringify(d, null, 2)}` }
        ]);
      }
      return;
    }
    if (action === "tts_speak") {
      if (prefs.voiceMode === "device") {
        if (speakWithPrefs(msg.content, prefs)) {
          setSpeakingMsgId(msg.id);
          setSpeechPaused(false);
          toast("Playing voice inline", "ok");
        } else toast("Device voice unavailable", "err");
        return;
      }
      toast("Preparing NEXUS Voice…");
      const d = await api({ action: "tts_speak", text: msg.content.slice(0, 1800) });
      if (d.url || d.audioUrl) {
        setMessages((prev) => prev.map((m) => (m.id === msg.id ? { ...m, mediaUrl: d.url || d.audioUrl } : m)));
        toast("Voice player ready inline below!", "ok");
      } else if (d.fallback && speakWithPrefs(msg.content, prefs)) {
        setSpeakingMsgId(msg.id);
        setSpeechPaused(false);
        toast("Playing voice inline", "ok");
      } else toast(d.error || "TTS failed", "err");
      return;
    }
    if (action === "doc_export") {
      toast(`Exporting ${(format || "pdf").toUpperCase()}…`);
      const d = await api({ action: "chat_export", format: format || "pdf", title: prompt.slice(0, 48), content: msg.content });
      let dlUrl = d.downloadUrl;
      if (!dlUrl && d.base64) {
        try {
          const bin = Uint8Array.from(atob(d.base64), (c) => c.charCodeAt(0));
          dlUrl = URL.createObjectURL(new Blob([bin], { type: d.mimeType || "application/octet-stream" }));
        } catch {}
      }
      if (dlUrl) {
        setMessages((prev) => prev.map((m) => (m.id === msg.id ? { ...m, downloadUrl: dlUrl, fileName: d.fileName, sizeBytes: d.sizeBytes } : m)));
        toast(`Ready: ${d.fileName || "file"}`, "ok");
      } else toast(d.error || "Export failed", "err");
      return;
    }
    if (action === "audio_overview") {
      toast("Creating 2-host podcast…");
      const d = await api({ action: "audio_overview", topic: prompt.slice(0, 120), duration: "short" });
      if (d.url || d.audioUrl) {
        setMessages((prev) => prev.map((m) => (m.id === msg.id ? { ...m, mediaUrl: d.url || d.audioUrl } : m)));
        toast("2-host podcast ready!", "ok");
      } else toast(d.error || "Podcast failed", "err");
      return;
    }
    if (action === "council") {
      await sendMessage(prompt, "council");
      return;
    }
    if (action === "flashcards") {
      toast("Building flashcards…");
      const d = await api({ action: "flashcards", topic: prompt.slice(0, 120), count: 6, saveDeck: true });
      if (Array.isArray(d.cards) && d.cards.length) {
        setMessages((prev) => [...prev, { id: uid("a"), role: "assistant", createdAt: new Date().toISOString(), intent: "flashcards", content: `Flashcards saved to your SM-2 deck for **${prompt.slice(0, 60)}**:`, flashcards: d.cards }]);
      } else toast(d.error || "Flashcards failed", "err");
    }
  };

  const sendFeedback = async (msg: ChatMessage, rating: "up" | "down") => {
    setMessages((prev) => prev.map((m) => (m.id === msg.id ? { ...m, feedback: rating } : m)));
    const d = await api({ action: "answer_feedback", rating, model: msg.model || "auto", taskType: msg.intent || "chat", latencyMs: msg.latencyMs, messagePreview: (msg.userPrompt || "").slice(0, 80) });
    if (d && d.success === false) {
      toast(d.error || "Feedback could not be saved", "err");
    } else if (d?.persisted === false) {
      toast("Feedback noted locally", "info");
    } else {
      toast(rating === "up" ? "Feedback saved (+1)" : "Noted for router tuning", "ok");
    }
  };

  const handleAttach = async (file?: File) => {
    if (!file) return;
    if (!isAuthenticated) {
      setLoginRequiredOpen(true);
      return;
    }
    try {
      const isImage = file.type.startsWith("image/") || /\.(png|jpe?g|webp|gif)$/i.test(file.name);
      if (isImage) {
        if (file.size > 4 * 1024 * 1024) return toast("Image too large (max 4 MB)", "err");
        const b64 = await fileToBase64(file);
        const mime = file.type || "image/png";
        setAttachment({ kind: "image", name: file.name, mime, dataUrl: `data:${mime};base64,${b64}`, base64: b64, size: file.size });
        toast(`Image attached — ask anything about ${file.name}`, "ok");
        return;
      }
      const textLike = /\.(txt|md|csv|json|js|ts|tsx|jsx|py|html|htm|css|sql|xml|ya?ml|go|rs|java|log)$/i.test(file.name) || file.type.startsWith("text/");
      if (textLike) {
        const text = (await file.text()).slice(0, 120000);
        setAttachment({ kind: "file", name: file.name, mime: file.type || "text/plain", text, originalFile: file, size: file.size });
        toast(`File attached: ${file.name} — ask or index to RAG`, "ok");
      } else {
        if (file.size > 4 * 1024 * 1024) return toast("File too large (max 4 MB)", "err");
        const b64 = await fileToBase64(file);
        setAttachment({ kind: "file", name: file.name, mime: file.type || "application/octet-stream", base64: b64, originalFile: file, size: file.size });
        toast(`Attached ${file.name}`, "ok");
      }
    } catch (e: any) {
      toast(e?.message || "Could not read file", "err");
    }
  };

  const indexAttachedToRag = async () => {
    if (!attachment || attachment.kind !== "file") return;
    setRagBusy(true);
    const d = await api({
      action: "rag_index",
      title: attachment.name,
      filename: attachment.name,
      content: attachment.text || "",
      base64: attachment.text ? undefined : attachment.base64
    });
    setRagBusy(false);
    if (d && d.success !== false) {
      setRag(true);
      setAttachment(null);
      toast(`Indexed ${attachment.name} into RAG (enabled!)`, "ok");
    } else {
      toast(d?.error || "RAG index failed", "err");
    }
  };

  const toggleDictate = async () => {
    if (recording) {
      recorderRef.current?.stop();
      setRecording(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => chunks.push(e.data);
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunks, { type: rec.mimeType || "audio/webm" });
        const file = new File([blob], "dictation.webm", { type: blob.type });
        toast("Transcribing voice…");
        const b64 = await fileToBase64(file);
        const d = await api({ action: "transcribe", audio_base64: b64, mime: blob.type || "audio/webm" });
        if (d.response || d.text) setInput((p) => `${p ? p + " " : ""}${String(d.response || d.text).trim()}`);
        else toast(d.error || "Transcribe failed", "err");
      };
      recorderRef.current = rec;
      rec.start();
      setRecording(true);
      toast("Listening… click mic again to stop");
    } catch {
      toast("Microphone permission denied", "err");
    }
  };

  const showSlash = input.startsWith("/") && !input.includes(" ");
  const showAt = input.startsWith("@") && !input.includes(" ");
  const skillSlashItems = savedSkills.map((sk) => ({
    cmd: `/${(sk.slashCommand || sk.id).replace(/^\//, "")} `,
    label: sk.name,
    desc: sk.description || "Saved reusable skill"
  }));
  const activeMenuItems = showSlash
    ? [...SLASH_CMDS, ...skillSlashItems].filter((c) => c.cmd.toLowerCase().includes(input.toLowerCase()) || c.label.toLowerCase().includes(input.slice(1).toLowerCase()))
    : showAt
      ? AT_MENTIONS.filter((c) => c.label.toLowerCase().includes(input.toLowerCase()) || c.desc.toLowerCase().includes(input.slice(1).toLowerCase()))
      : [];
  const menuOpen = activeMenuItems.length > 0;
  const liveSuggestions = useMemo(() => {
    if (prefs.autosuggest === false || menuOpen || suggestDismissed || loading || editingMsgId) return [];
    return buildLiveAutosuggestions(input, connectedApps, savedSkills);
  }, [prefs.autosuggest, menuOpen, suggestDismissed, loading, editingMsgId, input, connectedApps, savedSkills]);
  const showAutosuggest = liveSuggestions.length > 0;

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (it.kind === "file" && it.type.startsWith("image/")) {
        const f = it.getAsFile();
        if (f) {
          e.preventDefault();
          const named = f.name && f.name !== "image.png" ? f : new File([f], `screenshot-${Date.now()}.png`, { type: f.type || "image/png" });
          void handleAttach(named);
          return;
        }
      }
    }
  };

  const handleDropFile = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const f = e.dataTransfer?.files?.[0];
    if (f) void handleAttach(f);
  };


  const estTokens = estimateContextTokens(messages);
  const ctxPct = Math.min(100, Math.round((estTokens / 128000) * 100));
  const userTurns = messages.filter((m) => m.role === "user");

  useEffect(() => {
    onTelemetry?.({ agentMode: agentWorkflow, tokens: estTokens, turns: userTurns.length });
  }, [agentWorkflow, estTokens, userTurns.length, onTelemetry]);

  const handleCompactThread = () => {
    if (messages.length < 2) {
      toast("Nothing to compact yet", "info");
      return;
    }
    void sendMessage(
      "Compact our entire conversation so far into a dense, structured Context Handoff (Goals, Decisions Made, Files/Code State, Open Tasks as `- [ ]` checklist, and Next Step) so we can continue cleanly with minimal tokens."
    );
  };

  const handleRewindTo = (msgId: string) => {
    const idx = messages.findIndex((m) => m.id === msgId);
    if (idx < 0) return;
    const target = messages[idx];
    setMessages(messages.slice(0, idx));
    setInput(target.content);
    taRef.current?.focus();
    toast("Rewound to checkpoint — edit & re-run", "info");
  };

  const handleBranchFrom = (msgId: string) => {
    const idx = messages.findIndex((m) => m.id === msgId);
    if (idx < 0) return;
    const sliced = messages.slice(0, idx + 1);
    if (onBranchChat) {
      onBranchChat(sliced, `Branch: ${(messages[idx].content || "Chat").slice(0, 34)}`);
    } else {
      setMessages(sliced);
      toast("Branched conversation from checkpoint", "ok");
    }
  };

  const deleteSingleMsg = (msgId: string) => {
    setMessages((prev) => {
      const next = prev.filter((m) => m.id !== msgId);
      if (!temporary && next.length) onChatSaved(deriveSmartTitle(next[0].content, ""), conversationId, next);
      return next;
    });
    toast("Message removed", "info");
  };

  const startMsgHold = (msg: ChatMessage) => {
    if (msgHoldTimer.current) clearTimeout(msgHoldTimer.current);
    msgHoldTimer.current = setTimeout(() => {
      setHoldMsg(msg);
      try { navigator.vibrate?.(12); } catch {}
    }, 460);
  };
  const cancelMsgHold = () => {
    if (msgHoldTimer.current) {
      clearTimeout(msgHoldTimer.current);
      msgHoldTimer.current = null;
    }
  };

  useEffect(() => {
    const onVis = async () => {
      if (document.visibilityState !== "visible") return;
      const cid = conversationId;
      if (!cid || temporary || !loading) return;
      try {
        const res = await api({ action: "conversations_get", id: cid });
        const serverMsgs = res?.conversation?.messages;
        if (Array.isArray(serverMsgs) && serverMsgs.length > messages.length) {
          const lastSrv = serverMsgs[serverMsgs.length - 1];
          if (lastSrv?.role === "assistant" && lastSrv.content) {
            setMessages((prev) =>
              prev.map((m, idx) =>
                idx === prev.length - 1 && m.role === "assistant" && m.streaming
                  ? { ...m, content: String(lastSrv.content), streaming: false }
                  : m
              )
            );
            setLoading(false);
          }
        }
      } catch {}
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [conversationId, temporary, loading, messages.length, setMessages]);

  const composerEl = (
    <div className="nx-composer-wrap">
      {menuOpen && (
        <div className="nx-slash-menu">
          {activeMenuItems.map((c, i) => (
            <button
              key={i}
              className={`nx-slash-item${i === menuIdx % activeMenuItems.length ? " focused" : ""}`}
              onMouseEnter={() => setMenuIdx(i)}
              onClick={() => { setInput(c.cmd); setMenuIdx(0); taRef.current?.focus(); }}
            >
              <div>
                <div style={{ fontWeight: 550, fontSize: 13 }}>{c.label}</div>
                <div className="nx-muted" style={{ fontSize: 12 }}>{c.desc}</div>
              </div>
              <span className="nx-badge">{showAt ? "mention" : "use"}</span>
            </button>
          ))}
        </div>
      )}

      {optsOpen && (
        <div
          className={`nx-tools-pop${toolsPopUp ? " pop-up" : " pop-down"}`}
          style={{ maxHeight: toolsPopMaxH }}
          ref={toolsPopRef}
        >
          <div className="nx-tools-sec-label">Tools &amp; Reasoning</div>
          <div className="nx-tools-list">
            {[
              { id: "chat" as ChatMode, label: "Auto (Smart Router)", desc: "Automatically picks the best tool & depth", Icon: Sparkles },
              { id: "big_brain" as ChatMode, label: "Think (Big Brain)", desc: "Draft → Critique → Refine deep reasoning", Icon: Brain },
              { id: "deeper_search" as ChatMode, label: "Deeper Search", desc: "Live web + Hacker News + developer pulse", Icon: Search },
              { id: "deep_research" as ChatMode, label: "Deep Research", desc: "Multi-source cited executive report", Icon: Globe },
              { id: "council" as ChatMode, label: "4-Agent Council", desc: "3 specialists debate + consensus synthesis", Icon: Scale },
              { id: "terminal" as ChatMode, label: "Terminal & Python", desc: "Run shell, Python 3.12, plots & scripts in chat", Icon: TerminalSquare }
            ].map(({ id, label, desc, Icon }) => (
              <button
                key={id}
                className={`nx-tools-item${mode === id ? " active" : ""}`}
                onClick={() => { setMode(id); setOptsOpen(false); taRef.current?.focus(); }}
              >
                <span className="nx-tools-item-icon"><Icon size={14} /></span>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="nx-tools-item-title">{label}</div>
                  <div className="nx-tools-item-desc">{desc}</div>
                </div>
                {mode === id && <Check size={14} color="var(--accent)" />}
              </button>
            ))}
          </div>

          <div className="nx-tools-divider" />
          <div className="nx-tools-sec-label">Quick Create</div>
          <div className="nx-row" style={{ gap: 6, padding: "0 4px" }}>
            <button
              className={`nx-chip${selectedQuickTool === "image" ? " active" : ""}`}
              onClick={() => { setSelectedQuickTool((cur) => (cur === "image" ? null : "image")); setSelectedApp(null); setOptsOpen(false); taRef.current?.focus(); }}
            >
              <ImageIcon size={12} /> Image
            </button>
            <button
              className={`nx-chip${selectedQuickTool === "qr" ? " active" : ""}`}
              onClick={() => { setSelectedQuickTool((cur) => (cur === "qr" ? null : "qr")); setSelectedApp(null); setOptsOpen(false); taRef.current?.focus(); }}
            >
              <QrCode size={12} /> QR Code
            </button>
            <button
              className={`nx-chip${selectedQuickTool === "cards" ? " active" : ""}`}
              onClick={() => { setSelectedQuickTool((cur) => (cur === "cards" ? null : "cards")); setSelectedApp(null); setOptsOpen(false); taRef.current?.focus(); }}
            >
              <BookOpen size={12} /> Cards
            </button>
            <button className={`nx-chip${rag ? " active" : ""}`} onClick={() => setRag((r) => !r)}>
              <Database size={12} /> RAG {rag ? "ON" : "OFF"}
            </button>
            <button
              className={`nx-temp-btn${temporary ? " active" : ""}`}
              onClick={() => setTemporary(!temporary)}
              title={temporary ? "Temporary chat ON (skips history & memory)" : "Temporary chat (skips history & memory)"}
              aria-label="Toggle temporary chat"
              aria-pressed={temporary}
            >
              <TempChatIcon size={16} active={temporary} />
            </button>
          </div>

          <div className="nx-tools-divider" />
          <div className="nx-row-nowrap" style={{ justifyContent: "space-between", padding: "0 6px" }}>
            <span className="nx-tools-sec-label" style={{ padding: 0 }}>Connected Apps ({connectedApps.length})</span>
            {onOpenConnect && (
              <button className="nx-auth-link" onClick={() => { setOptsOpen(false); onOpenConnect(); }}>
                Manage apps →
              </button>
            )}
          </div>
          {connectedApps.length > 0 ? (
            <div className="nx-mcp-picker-wrap">
              {connectedApps.length > 4 && (
                <div className="nx-mcp-picker-search">
                  <Search size={13} />
                  <input
                    type="text"
                    value={mcpPickerQuery}
                    onChange={(e) => setMcpPickerQuery(e.target.value)}
                    placeholder={`Search ${connectedApps.length} connected MCPs…`}
                    aria-label="Search connected MCP connectors"
                  />
                  {mcpPickerQuery && (
                    <button type="button" className="nx-mcp-search-clear" onClick={() => setMcpPickerQuery("")} aria-label="Clear search">
                      <X size={11} />
                    </button>
                  )}
                </div>
              )}
              <div className="nx-mcp-picker-list" role="listbox" aria-label="Connected MCP connectors">
                {connectedApps
                  .filter((c) => {
                    const q = mcpPickerQuery.trim().toLowerCase();
                    if (!q) return true;
                    const nm = String(c.shortName || c.name || c.id || "").toLowerCase();
                    return nm.includes(q) || String(c.id || "").toLowerCase().includes(q);
                  })
                  .map((c) => {
                    const nm = c.shortName || c.name || c.id;
                    const isSel = selectedApp?.id === c.id;
                    const sub = c.id.startsWith("custom:") || c.id.startsWith("custom/")
                      ? "Custom MCP · Ready"
                      : c.auth === "open"
                        ? "Open MCP · Zero Auth"
                        : "Connected · Live MCP";
                    return (
                      <button
                        key={c.id}
                        type="button"
                        role="option"
                        aria-selected={isSel}
                        className={`nx-mcp-picker-row${isSel ? " active" : ""}`}
                        onClick={() => {
                          setSelectedApp((cur) => (cur?.id === c.id ? null : {
                            id: c.id,
                            name: nm,
                            mcpUrl: c.url || c.mcpUrl,
                            logoUrl: c.logoUrl
                          }));
                          setSelectedQuickTool(null);
                          setOptsOpen(false);
                          setMcpPickerQuery("");
                          taRef.current?.focus();
                        }}
                      >
                        <ConnectorLogo id={c.id} name={nm} logoUrl={c.logoUrl} mcpUrl={c.url || c.mcpUrl} size={24} />
                        <span className="nx-mcp-picker-meta">
                          <span className="nx-mcp-picker-name">{nm}</span>
                          <span className="nx-mcp-picker-sub">{sub}</span>
                        </span>
                        <span className={`nx-mcp-picker-state${isSel ? " active" : ""}`}>
                          <span className="nx-conn-dot" />
                          {isSel ? "Active" : "Use"}
                        </span>
                      </button>
                    );
                  })}
              </div>
            </div>
          ) : (
            <div className="nx-muted" style={{ fontSize: 11.8, padding: "2px 6px" }}>
              No MCP apps connected yet.{" "}
              {onOpenConnect && (
                <button className="nx-auth-link" onClick={() => { setOptsOpen(false); onOpenConnect(); }}>Connect Exa, GitHub, Cloudflare, Gmail…</button>
              )}
            </div>
          )}

          <div className="nx-tools-divider" />
          <div className="nx-row-nowrap" style={{ justifyContent: "space-between", padding: "0 6px" }}>
            <span className="nx-tools-sec-label" style={{ padding: 0 }}>Active Skill ({savedSkills.length})</span>
            {activeSkillId && (
              <button className="nx-auth-link" onClick={() => setActiveSkillId(null)}>Clear skill</button>
            )}
          </div>
          {savedSkills.length > 0 ? (
            <div className="nx-row" style={{ gap: 5, padding: "0 4px", flexWrap: "wrap" }}>
              {savedSkills.slice(0, 8).map((sk) => (
                <button
                  key={sk.id}
                  type="button"
                  className={`nx-chip${activeSkillId === sk.id ? " active" : ""}`}
                  style={{ fontSize: 11.2, padding: "3px 8px" }}
                  title={sk.description || sk.name}
                  onClick={() => {
                    setActiveSkillId((cur) => (cur === sk.id ? null : sk.id));
                    toast(activeSkillId === sk.id ? "Skill cleared" : `Skill active: ${sk.name}`, "ok");
                  }}
                >
                  <Sparkles size={11} /> {sk.name}
                </button>
              ))}
            </div>
          ) : (
            <div className="nx-muted" style={{ fontSize: 11.8, padding: "0 6px" }}>
              No saved skills yet. Create one in Automate → Skills &amp; Packs, then apply it here or type <code>/skill-name</code>.
            </div>
          )}

          <div className="nx-tools-divider" />
          <div className="nx-grid-2" style={{ gap: 10, padding: "0 4px" }}>
            <div className="nx-col" style={{ gap: 5 }}>
              <span className="nx-tools-sec-label" style={{ padding: 0 }}>Style</span>
              <div className="nx-row" style={{ gap: 4 }}>
                {(["normal", "concise", "explanatory", "developer", "study"] as ResponseStyle[]).map((s) => (
                  <button key={s} className={`nx-chip${style === s ? " active" : ""}`} style={{ fontSize: 11, padding: "2px 7px" }} onClick={() => setStyle(s)}>
                    {s}
                  </button>
                ))}
              </div>
            </div>
            <div className="nx-col" style={{ gap: 5 }}>
              <span className="nx-tools-sec-label" style={{ padding: 0 }}>Thinking</span>
              <div className="nx-row" style={{ gap: 4 }}>
                {(["low", "medium", "high", "xhigh"] as EffortLevel[]).map((e) => {
                  const locked = !allowedThinking.includes(e);
                  const label = e === "xhigh" ? "Extra" : e === "medium" ? "Med" : e.charAt(0).toUpperCase() + e.slice(1);
                  return (
                    <button
                      key={e}
                      className={`nx-chip${effort === e ? " active" : ""}`}
                      style={{ fontSize: 11, padding: "2px 7px", opacity: locked ? 0.72 : 1 }}
                      title={locked ? `Unlock ${label} thinking on ${e === "xhigh" ? "NEXUS Pro (₹1,599/mo)" : "NEXUS Go (₹319/mo)"}` : `${label} reasoning effort`}
                      onClick={() => {
                        if (locked) {
                          setOptsOpen(false);
                          toast(`Unlock ${label} thinking with ${e === "xhigh" ? "NEXUS Pro (₹1,599/mo)" : "NEXUS Go (₹319/mo)"}`, "info");
                          onOpenPlans?.();
                          return;
                        }
                        setEffort(e);
                      }}
                    >
                      {locked && <Lock size={9} />}
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
          <div className="nx-tools-divider" />
          <div className="nx-col" style={{ gap: 6, padding: "0 4px" }}>
            <div className="nx-row-nowrap" style={{ justifyContent: "space-between", alignItems: "center" }}>
              <span className="nx-tools-sec-label" style={{ padding: 0 }}>Speed &amp; Orchestrator</span>
              <span className="nx-muted" style={{ fontSize: 10.5 }}>~{estSessionTokens.toLocaleString()} tok · {messages.length} msgs</span>
            </div>
            <div className="nx-row" style={{ gap: 4, flexWrap: "wrap" }}>
              {([
                { id: "standard" as SpeedMode, label: "Standard 1×", reqTier: "" },
                { id: "fast" as SpeedMode, label: "Fast 2×", reqTier: "NEXUS Go (₹319/mo)" },
                { id: "ultrafast" as SpeedMode, label: "Ultrafast 4×", reqTier: "NEXUS Pro (₹1,599/mo)" }
              ]).map((sp) => {
                const locked = sp.id !== "standard" && !allowedSpeeds.includes(sp.id);
                return (
                  <button
                    key={sp.id}
                    className={`nx-chip${speedMode === sp.id ? " active" : ""}`}
                    style={{ fontSize: 11, padding: "2px 7px", opacity: locked ? 0.72 : 1 }}
                    title={locked ? `Unlock ${sp.label} on ${sp.reqTier}` : `${sp.label} response tier`}
                    onClick={() => {
                      if (locked) {
                        setOptsOpen(false);
                        toast(`Unlock ${sp.label} with ${sp.reqTier}`, "info");
                        onOpenPlans?.();
                        return;
                      }
                      setSpeedMode(sp.id);
                    }}
                  >
                    {locked ? <Lock size={9} /> : (sp.id !== "standard" ? <Zap size={9} /> : null)}
                    {sp.label}
                  </button>
                );
              })}
              <button
                className={`nx-chip${orchestrator ? " active" : ""}`}
                style={{ fontSize: 11, padding: "2px 7px", opacity: !orchestratorUnlocked ? 0.72 : 1 }}
                title={!orchestratorUnlocked ? "Unlock Orchestrator (Plan → Execute → Verify) on NEXUS Go (₹319/mo)" : "Multi-phase Plan → Execute → Verify mode"}
                onClick={() => {
                  if (!orchestratorUnlocked) {
                    setOptsOpen(false);
                    toast("Unlock Orchestrator Mode with NEXUS Go (₹319/mo)", "info");
                    onOpenPlans?.();
                    return;
                  }
                  setOrchestrator((v) => !v);
                }}
              >
                {!orchestratorUnlocked ? <Lock size={9} /> : <Cpu size={10} />}
                Orchestrator
              </button>
            </div>
          </div>
          {projectId && onClearProject && (
            <button className="nx-chip active" style={{ alignSelf: "flex-start", marginLeft: 4 }} onClick={onClearProject}>
              Project linked <X size={11} />
            </button>
          )}
        </div>
      )}

      <div ref={composerRootRef} className={`nx-composer${(mode !== "chat" || selectedQuickTool || selectedApp || activeSkillId || agentWorkflow !== "ask" || attachment || editingMsgId || temporary) ? " has-selection" : ""}`}>

        {editingMsgId && (
          <div className="nx-editing-banner" role="status">
            <span className="nx-row-nowrap" style={{ gap: 6, alignItems: "center" }}>
              <Pencil size={12} color="var(--accent)" />
              <strong>Editing message</strong>
              <span className="nx-muted">Send replaces this turn and replies below it.</span>
            </span>
            <button
              type="button"
              className="nx-chip"
              style={{ padding: "2px 8px", fontSize: 11 }}
              onClick={() => { setEditingMsgId(null); setInput(""); }}
            >
              Cancel
            </button>
          </div>
        )}
        {attachment && (
          <div className="nx-row" style={{ gap: 8, padding: "4px 4px 2px", alignItems: "center" }}>
            {attachment.kind === "image" && attachment.dataUrl ? (
              <div className="nx-row-nowrap" style={{ gap: 8, background: "var(--bg-elev)", border: "1px solid var(--border)", borderRadius: 10, padding: "4px 8px 4px 4px" }}>
                <img src={attachment.dataUrl} alt={attachment.name} style={{ width: 34, height: 34, objectFit: "cover", borderRadius: 7 }} />
                <div style={{ fontSize: 12 }}>
                  <div style={{ fontWeight: 550, maxWidth: 180, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{attachment.name}</div>
                  <div className="nx-muted" style={{ fontSize: 11 }}>Vision ready</div>
                </div>
                <button className="nx-icon-btn" title="Remove image" onClick={() => setAttachment(null)}><X size={13} /></button>
              </div>
            ) : (
              <div className="nx-row-nowrap" style={{ gap: 8, background: "var(--bg-elev)", border: "1px solid var(--border)", borderRadius: 10, padding: "5px 8px" }}>
                <FileText size={15} color="var(--accent)" />
                <span style={{ fontSize: 12, fontWeight: 550, maxWidth: 180, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{attachment.name}</span>
                <button className="nx-chip" disabled={ragBusy} onClick={() => void indexAttachedToRag()}>
                  <Database size={11} /> {ragBusy ? "Indexing…" : "+ RAG"}
                </button>
                <button className="nx-icon-btn" title="Remove file" onClick={() => setAttachment(null)}><X size={13} /></button>
              </div>
            )}
          </div>
        )}
        <textarea
          ref={taRef}
          rows={1}
          value={input}
          placeholder={
            editingMsgId
              ? "Edit your message to replace this turn and re-generate…"
              : attachment?.kind === "image"
                ? selectedApp?.id === "telegram"
                  ? `Send ${attachment.name} to a Telegram contact, or ask me to analyze it…`
                  : `Ask anything about ${attachment.name}…`
                : attachment?.kind === "file"
                  ? selectedApp?.id === "telegram"
                    ? `Send ${attachment.name} to a Telegram contact, or ask me to analyze it…`
                    : `Ask a question or summarize ${attachment.name}…`
                  : selectedApp
                    ? `Ask ${selectedApp.name} to ${CONNECTOR_COMPOSER_HINTS[selectedApp.id] || "inspect connected data or run an available action"}…`
                    : selectedQuickTool
                      ? QUICK_TOOL_META[selectedQuickTool].placeholder
                      : (agentWorkflow === "agent" || mode === "terminal")
                        ? "Do anything…"
                        : mode !== "chat"
                          ? MODE_PLACEHOLDERS[mode]
                          : activeSkillId
                            ? `Ask with skill "${savedSkills.find((s) => s.id === activeSkillId)?.name || activeSkillId}" active…`
                            : agentWorkflow === "plan"
                              ? "Describe what to build — NEXUS will write a structured plan first…"
                              : agentWorkflow === "review"
                                ? "Paste code or diff for a multi-axis engineering review…"
                                : temporary
                                  ? "Incognito message (not saved to history or memory)…"
                                  : "Type @ for connectors"
          }
          onChange={(e) => { setInput(e.target.value); setMenuIdx(0); setSuggestIdx(-1); setSuggestDismissed(false); }}
          onPaste={handlePaste}
          onKeyDown={(e) => {
            if (menuOpen) {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setMenuIdx((i) => (i + 1) % activeMenuItems.length);
                return;
              }
              if (e.key === "ArrowUp") {
                e.preventDefault();
                setMenuIdx((i) => (i - 1 + activeMenuItems.length) % activeMenuItems.length);
                return;
              }
              if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
                e.preventDefault();
                const picked = activeMenuItems[menuIdx % activeMenuItems.length];
                if (picked) setInput(picked.cmd);
                setMenuIdx(0);
                return;
              }
              if (e.key === "Escape") {
                e.preventDefault();
                setInput("");
                return;
              }
            }
            if (showAutosuggest && !menuOpen) {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setSuggestIdx((i) => (i + 1) % liveSuggestions.length);
                return;
              }
              if (e.key === "ArrowUp") {
                e.preventDefault();
                setSuggestIdx((i) => (i <= 0 ? liveSuggestions.length - 1 : i - 1));
                return;
              }
              if (e.key === "Tab" && suggestIdx >= 0 && liveSuggestions[suggestIdx]) {
                e.preventDefault();
                setInput(liveSuggestions[suggestIdx].text);
                setSuggestDismissed(true);
                setSuggestIdx(-1);
                return;
              }
              if (e.key === "Escape") {
                setSuggestDismissed(true);
                setSuggestIdx(-1);
                return;
              }
              if (e.key === "Enter" && !e.shiftKey && suggestIdx >= 0 && liveSuggestions[suggestIdx]) {
                e.preventDefault();
                const pickedText = liveSuggestions[suggestIdx].text;
                setSuggestDismissed(true);
                setSuggestIdx(-1);
                void sendMessage(pickedText);
                return;
              }
            }
            if (prefs.enterToSend ? (e.key === "Enter" && !e.shiftKey) : (e.key === "Enter" && (e.metaKey || e.ctrlKey))) {
              e.preventDefault();
              void sendMessage();
            }
          }}
        />
        {showAutosuggest && (
          <div className="nx-ppx-autosuggest" role="listbox" aria-label="Suggested questions">
            {liveSuggestions.map((item, idx) => (
              <button
                key={item.text}
                type="button"
                role="option"
                aria-selected={suggestIdx === idx}
                className={`nx-ppx-as-item${suggestIdx === idx ? " active" : ""}`}
                onMouseEnter={() => setSuggestIdx(idx)}
                onMouseDown={(e) => {
                  e.preventDefault();
                  setSuggestDismissed(true);
                  setSuggestIdx(-1);
                  void sendMessage(item.text);
                }}
              >
                <Search size={13} className="nx-ppx-as-ico" />
                <span className="nx-ppx-as-text">{item.text}</span>
                {item.tag && <span className="nx-ppx-as-tag">{item.tag}</span>}
              </button>
            ))}
          </div>
        )}
        <div className="nx-composer-bar nx-ref-comp-bar">
          <div className="nx-composer-tools nx-ref-comp-left">
            <input ref={fileRef} type="file" hidden accept="image/*,.txt,.md,.csv,.json,.js,.ts,.tsx,.jsx,.py,.html,.css,.sql,.xml,.yaml,.yml,.go,.rs,.java,.pdf" onChange={(e) => { void handleAttach(e.target.files?.[0]); e.target.value = ""; }} />
            <button
              type="button"
              className={`nx-plus-btn nx-ref-plus${plusMenuOpen ? " open" : ""}`}
              title={plusMenuOpen ? "Close menu" : "Add files, plugins, or modes"}
              aria-expanded={plusMenuOpen}
              onClick={() => {
                setModelMenuOpen(false);
                setOptsOpen(false);
                setPlusMenuOpen((o) => !o);
              }}
            >
              {plusMenuOpen ? <X size={15} /> : <Plus size={16} />}
            </button>

            <div className="nx-mode-seg" role="group" aria-label="Primary mode">
              <button
                type="button"
                className={`nx-mode-seg-btn${agentWorkflow !== "agent" && mode !== "terminal" ? " active" : ""}`}
                onClick={() => {
                  setAgentWorkflow("ask");
                  if (mode === "terminal") setMode("chat");
                }}
              >
                <Search size={12.5} />
                <span>Search</span>
              </button>
              <button
                type="button"
                className={`nx-mode-seg-btn${agentWorkflow === "agent" || mode === "terminal" ? " active" : ""}`}
                onClick={() => {
                  setAgentWorkflow("agent");
                  setMode("terminal");
                }}
              >
                <Monitor size={12.5} />
                <span>Computer</span>
              </button>
            </div>

            {selectedApp && (
              <span className="nx-composer-mcp-pill" role="status">
                <ConnectorLogo id={selectedApp.id} name={selectedApp.name} logoUrl={selectedApp.logoUrl} mcpUrl={selectedApp.mcpUrl} size={16} />
                <span className="nx-composer-mcp-pill-name">{selectedApp.name}</span>
                <span className="nx-conn-dot" aria-hidden="true" />
                <button
                  type="button"
                  className="nx-composer-mcp-pill-x"
                  title={`Remove ${selectedApp.name}`}
                  aria-label={`Remove ${selectedApp.name}`}
                  onClick={() => setSelectedApp(null)}
                >
                  <X size={11} />
                </button>
              </span>
            )}
            {selectedQuickTool && (() => {
              const qt = QUICK_TOOL_META[selectedQuickTool];
              const QIcon = qt.Icon;
              return (
                <button
                  type="button"
                  className="nx-active-mode-pill"
                  title={`Clear ${qt.label}`}
                  onClick={() => setSelectedQuickTool(null)}
                >
                  <QIcon size={12} />
                  <span>{qt.label}</span>
                  <X size={11} />
                </button>
              );
            })()}
            {activeSkillId && (
              <button
                type="button"
                className="nx-active-mode-pill"
                title="Remove active skill"
                onClick={() => setActiveSkillId(null)}
              >
                <Sparkles size={11} />
                <span>{savedSkills.find((s) => s.id === activeSkillId)?.name || activeSkillId}</span>
                <X size={11} />
              </button>
            )}
            {mode !== "chat" && mode !== "terminal" && (() => {
              const MIcon = MODE_ICONS[mode] || Sparkles;
              return (
                <button className="nx-active-mode-pill" title="Clear mode" onClick={() => setMode("chat")}>
                  <MIcon size={12} />
                  <span>{MODE_LABELS[mode] || mode}</span>
                  <X size={11} />
                </button>
              );
            })()}
            {(agentWorkflow === "plan" || agentWorkflow === "review") && (
              <button className="nx-active-mode-pill" title="Clear workflow" onClick={() => setAgentWorkflow("ask")}>
                <span>{agentWorkflow === "plan" ? "Plan" : "Review"}</span>
                <X size={11} />
              </button>
            )}
            {rag && <span className="nx-chip active" style={{ padding: "2px 8px", fontSize: 11 }}>RAG</span>}
            {speedMode !== "standard" && (
              <button className="nx-chip active" style={{ padding: "2px 8px", fontSize: 11 }} title="Reset to Standard speed" onClick={() => setSpeedMode("standard")}>
                <Zap size={10} /> {speedMode === "ultrafast" ? "4×" : "2×"} <X size={10} />
              </button>
            )}
            {orchestrator && (
              <button className="nx-chip active" style={{ padding: "2px 8px", fontSize: 11 }} title="Disable Orchestrator mode" onClick={() => setOrchestrator(false)}>
                <Cpu size={10} /> Orch <X size={10} />
              </button>
            )}
          </div>

          <div className="nx-row-nowrap nx-ref-comp-right" style={{ gap: 6 }}>
            <div className="nx-model-dd-wrap">
              <button
                type="button"
                className="nx-model-dd-btn"
                title="Choose intelligence tier"
                onClick={() => {
                  setPlusMenuOpen(false);
                  setOptsOpen(false);
                  setModelMenuOpen((v) => !v);
                }}
              >
                <span>
                  {(agentWorkflow === "agent" || mode === "terminal")
                    ? (effort === "low" || effort === "medium" ? "Light" : effort === "high" ? "Pro" : "Max")
                    : (effort === "low" ? "Fast" : effort === "high" ? "Pro" : effort === "xhigh" ? "Max" : "Model")}
                </span>
                <ChevronDown size={12} />
              </button>
              {modelMenuOpen && (
                <div className="nx-model-dd-pop" role="menu">
                  {[
                    { id: "low" as EffortLevel, name: "NEXUS Fast", desc: "Instant everyday answers" },
                    { id: "medium" as EffortLevel, name: "NEXUS Balanced", desc: "Smart auto-routing & web search" },
                    { id: "high" as EffortLevel, name: "NEXUS Deep", desc: "Thorough multi-step reasoning", lock: !allowedThinking.includes("high") },
                    { id: "xhigh" as EffortLevel, name: "NEXUS Max", desc: "Maximum analytical depth", lock: !allowedThinking.includes("xhigh") }
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      role="menuitem"
                      className={`nx-model-dd-item${effort === opt.id ? " active" : ""}`}
                      onClick={() => {
                        if (opt.lock) {
                          toast("Upgrade to unlock higher reasoning tiers.", "info");
                          setModelMenuOpen(false);
                          return;
                        }
                        setEffort(opt.id);
                        setModelMenuOpen(false);
                      }}
                    >
                      <div>
                        <strong>{opt.name}</strong>
                        <small>{opt.desc}</small>
                      </div>
                      {effort === opt.id ? <Check size={13} color="var(--accent)" /> : opt.lock ? <Lock size={12} className="nx-muted" /> : null}
                    </button>
                  ))}
                  <div className="nx-more-pop-sep" />
                  <button
                    type="button"
                    role="menuitem"
                    className="nx-model-dd-item"
                    onClick={() => {
                      setModelMenuOpen(false);
                      setOptsOpen(true);
                    }}
                  >
                    <div>
                      <strong>More tools &amp; skills…</strong>
                      <small>Image, QR, Cards, RAG, Style, MCP</small>
                    </div>
                    <ChevronRight size={13} className="nx-muted" />
                  </button>
                </div>
              )}
            </div>
            <button className={`nx-icon-btn nx-ref-mic${recording ? " active" : ""}`} title="Voice dictate" onClick={toggleDictate}>
              <Mic size={15} />
            </button>
            {loading ? (
              <button className="nx-send-btn nx-ref-orb" title="Stop generating" onClick={stopStream}>
                <Square size={11} fill="currentColor" />
              </button>
            ) : input.trim() || attachment ? (
              <button className="nx-send-btn nx-ref-orb" title="Send" onClick={() => void sendMessage()}>
                <ArrowUp size={16} strokeWidth={2.3} />
              </button>
            ) : (
              <button
                type="button"
                className={`nx-send-btn nx-ref-orb${voiceOpen ? " active" : ""}`}
                title="Live Voice-to-Voice chat"
                aria-label="Start live voice chat"
                onClick={() => setVoiceOpen(true)}
              >
                <AudioLines size={15} />
              </button>
            )}
          </div>
        </div>

        {plusMenuOpen && (
          <div className="nx-plus-twopane" role="menu" aria-label="Composer actions">
            <div className="nx-plus-left">
              <button
                type="button"
                className={`nx-plus-row${plusPaneTab === "files" ? " active" : ""}`}
                onMouseEnter={() => setPlusPaneTab("files")}
                onClick={() => {
                  setPlusMenuOpen(false);
                  if (!isAuthenticated) setLoginRequiredOpen(true);
                  else fileRef.current?.click();
                }}
              >
                <Paperclip size={14} />
                <span>Add images and files</span>
              </button>
              <button
                type="button"
                className={`nx-plus-row${plusPaneTab === "cloud" ? " active" : ""}`}
                onMouseEnter={() => setPlusPaneTab("cloud")}
                onClick={() => setPlusPaneTab("cloud")}
              >
                <Cloud size={14} />
                <span>Add files from cloud</span>
                <ChevronRight size={13} className="nx-plus-chev" />
              </button>
              <button
                type="button"
                className={`nx-plus-row${plusPaneTab === "plugins" ? " active" : ""}`}
                onMouseEnter={() => setPlusPaneTab("plugins")}
                onClick={() => setPlusPaneTab("plugins")}
              >
                <Plug size={14} />
                <span>Use a plugin</span>
                <ChevronRight size={13} className="nx-plus-chev" />
              </button>
              <button
                type="button"
                className={`nx-plus-row${plusPaneTab === "projects" ? " active" : ""}`}
                onMouseEnter={() => setPlusPaneTab("projects")}
                onClick={() => setPlusPaneTab("projects")}
              >
                <FolderKanban size={14} />
                <span>Work in a project</span>
                <ChevronRight size={13} className="nx-plus-chev" />
              </button>
              <div className="nx-plus-sep" />
              <button
                type="button"
                className={`nx-plus-row${mode === "deep_research" ? " active" : ""}`}
                onClick={() => { setMode("deep_research"); setPlusMenuOpen(false); taRef.current?.focus(); }}
              >
                <Globe size={14} />
                <span>Deep Research</span>
                <span className="nx-plus-pro-pill">Pro</span>
              </button>
              <button
                type="button"
                className={`nx-plus-row${mode === "council" ? " active" : ""}`}
                onClick={() => { setMode("council"); setPlusMenuOpen(false); taRef.current?.focus(); }}
              >
                <Scale size={14} />
                <span>Model Council</span>
              </button>
              <button
                type="button"
                className="nx-plus-row"
                onClick={() => { setAgentWorkflow("agent"); setMode("terminal"); setPlusMenuOpen(false); taRef.current?.focus(); }}
              >
                <Monitor size={14} />
                <span>Control Browser</span>
                <ChevronRight size={13} className="nx-plus-chev" />
              </button>
              <button
                type="button"
                className="nx-plus-row"
                onClick={() => { setStyle("study"); setPlusMenuOpen(false); taRef.current?.focus(); toast("Study mode active: step-by-step explanations", "info"); }}
              >
                <GraduationCap size={14} />
                <span>Learn Step by Step</span>
              </button>
              <div className="nx-plus-sep" />
              <button
                type="button"
                className="nx-plus-row"
                onClick={() => { setPlusMenuOpen(false); setOptsOpen(true); }}
              >
                <SlidersHorizontal size={14} />
                <span>All tools, skills &amp; quick create…</span>
              </button>
            </div>
            <div className="nx-plus-right">
              {plusPaneTab === "files" && (
                <div className="nx-plus-pane-info">
                  <div className="nx-plus-pane-title"><Paperclip size={13} /> Add images and files</div>
                  <p>Upload photos, PDFs, code, CSV, and documents from your device for instant analysis.</p>
                </div>
              )}
              {plusPaneTab === "cloud" && (
                <div className="nx-plus-pane-info">
                  <div className="nx-plus-pane-title"><Cloud size={13} /> Cloud files</div>
                  <p>Attach files directly via your connected Google Drive, GitHub, Dropbox, or Notion plugins.</p>
                  {onOpenConnect && (
                    <button type="button" className="nx-btn sm" onClick={() => { setPlusMenuOpen(false); onOpenConnect(); }}>
                      Manage cloud plugins
                    </button>
                  )}
                </div>
              )}
              {plusPaneTab === "plugins" && (
                <div className="nx-plus-pane-list">
                  <div className="nx-plus-pane-title"><Plug size={13} /> Connected plugins ({connectedApps.length})</div>
                  {connectedApps.length ? connectedApps.slice(0, 7).map((c: any) => (
                    <button
                      key={c.id}
                      type="button"
                      className="nx-plus-mini-app"
                      onClick={() => {
                        setSelectedApp({ id: c.id, name: c.name || c.shortName || c.id, mcpUrl: c.url || c.mcpUrl, logoUrl: c.logoUrl });
                        setPlusMenuOpen(false);
                        taRef.current?.focus();
                      }}
                    >
                      <ConnectorLogo id={c.id} name={c.shortName || c.name || c.id} logoUrl={c.logoUrl} mcpUrl={c.url || c.mcpUrl} size={18} />
                      <span>{c.name || c.shortName || c.id}</span>
                    </button>
                  )) : (
                    <p className="nx-muted" style={{ fontSize: 12, margin: "4px 0" }}>No plugins connected yet.</p>
                  )}
                  {onOpenConnect && (
                    <button type="button" className="nx-auth-link" onClick={() => { setPlusMenuOpen(false); onOpenConnect(); }}>
                      Browse Plugins →
                    </button>
                  )}
                </div>
              )}
              {plusPaneTab === "projects" && (
                <div className="nx-plus-pane-info">
                  <div className="nx-plus-pane-title"><FolderKanban size={13} /> Work in a project</div>
                  <p>Keep instructions, RAG documents, and group memory scoped to one workspace.</p>
                  <button
                    type="button"
                    className={`nx-btn sm${rag ? " primary" : ""}`}
                    onClick={() => { setRag((r) => !r); setPlusMenuOpen(false); toast(rag ? "RAG off" : "RAG search enabled", "ok"); }}
                  >
                    {rag ? "RAG active ✓" : "Enable Project RAG"}
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
      {loginRequiredOpen && (
        <div
          className="nx-modal-bg"
          role="dialog"
          aria-modal="true"
          aria-labelledby="nx-chat-login-title"
          onClick={() => setLoginRequiredOpen(false)}
        >
          <div className="nx-modal" style={{ maxWidth: 420, gap: 16 }} onClick={(e) => e.stopPropagation()}>
            <div className="nx-row-nowrap" style={{ justifyContent: "space-between", alignItems: "center" }}>
              <div className="nx-row-nowrap" style={{ gap: 9, alignItems: "center" }}>
                <span className="nx-icon-btn" style={{ color: "var(--accent)" }}><Lock size={17} /></span>
                <strong id="nx-chat-login-title">Sign in to add files</strong>
              </div>
              <button type="button" className="nx-icon-btn" aria-label="Close" onClick={() => setLoginRequiredOpen(false)}><X size={15} /></button>
            </div>
            <p className="nx-muted" style={{ margin: 0, lineHeight: 1.55 }}>
              You can keep chatting with text as a guest. Sign in to securely upload photos, PDFs, and other files for analysis.
            </p>
            <div className="nx-row" style={{ justifyContent: "flex-end", gap: 8 }}>
              <button type="button" className="nx-btn sm" onClick={() => setLoginRequiredOpen(false)}>Continue with text</button>
              <button type="button" className="nx-btn sm primary" onClick={() => {
                setLoginRequiredOpen(false);
                onOpenAuth?.();
              }}>Sign in</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );

  const voiceModalEl = (
    <VoiceChatModal
      open={voiceOpen}
      sessionId={sessionId}
      conversationId={conversationId}
      prefs={prefs}
      onClose={() => setVoiceOpen(false)}
      onTurnComplete={(userText, aiText, nextConvId) => {
        if (nextConvId && !temporary) setConversationId(nextConvId);
        const nowIso = new Date().toISOString();
        const appended: ChatMessage[] = [
          { id: uid("u"), role: "user", content: userText, createdAt: nowIso },
          { id: uid("a"), role: "assistant", content: aiText, createdAt: nowIso, intent: "voice_chat", model: "NEXUS Voice" }
        ];
        const merged = [...messages, ...appended];
        setMessages(merged);
        if (!temporary) onChatSaved(deriveSmartTitle(userText, aiText), nextConvId || conversationId, merged);
      }}
    />
  );

  if (messages.length === 0) {
    const isCompHome = agentWorkflow === "agent" || mode === "terminal";
    const ALL_COMP_TASKS = [
      { label: "Build an interactive financial dashboard", prompt: "Build a responsive interactive financial dashboard HTML app with charts and dark/light theme." },
      { label: "Audit repo security & API routes", prompt: "Audit my workspace code and API routes for OWASP vulnerabilities, auth bugs, and secret leaks." },
      { label: "Create morning executive brief", prompt: "Prepare a concise morning executive brief covering top tech, AI, and market updates with citations." },
      { label: "Ship a landing page prototype", prompt: "Design and build a modern product landing page prototype with crisp animations and mobile responsiveness." },
      { label: "Automate weekly competitor scan", prompt: "Compare 5 top competitors, pricing shifts, and positioning gaps into a structured report." },
      { label: "Refactor module with regression tests", prompt: "Plan and refactor a core module cleanly with unit tests verifying zero regressions." }
    ];
    const compPills = [0, 1, 2].map((i) => ALL_COMP_TASKS[(compPillOffset + i) % ALL_COMP_TASKS.length]);
    return (
      <div
        className="nx-hero"
        style={{ position: "relative" }}
        onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        onDrop={handleDropFile}
      >
        {dragOver && (
          <div className="nx-drop-overlay">
            <Paperclip size={26} color="var(--accent)" />
            <strong style={{ fontSize: 15 }}>Drop image or file to analyze</strong>
            <span className="nx-muted">Screenshots, PDFs, code, CSV, Markdown</span>
          </div>
        )}
        <div className="nx-hero-ref-wrap nx-fade-in">
          <div className="nx-hero-ref-mark" aria-hidden="true">
            {isCompHome ? <AgentComputerIcon size={32} /> : <NexusMark size={30} />}
          </div>
          <h1 className="nx-hero-ref-title">
            {isCompHome ? "What should we work on?" : "What do you want to know?"}
          </h1>
          {composerEl}
          {isCompHome && (
            <>
              <div className="nx-comp-ctx-strip">
                <button type="button" onClick={() => { setPlusMenuOpen(true); setPlusPaneTab("projects"); }}>
                  <FolderKanban size={12} /> Choose a project
                </button>
                <span className="nx-comp-ctx-dot">·</span>
                <button type="button" onClick={() => onOpenConnect?.()}>
                  <Plug size={12} /> Plugins
                </button>
                <span className="nx-comp-ctx-dot">·</span>
                <span className="nx-comp-ctx-static">
                  <Cloud size={12} /> Cloud
                </span>
              </div>
              <div className="nx-comp-pills-row">
                {compPills.map((task) => (
                  <button
                    key={task.label}
                    type="button"
                    className="nx-comp-task-pill"
                    onClick={() => void sendMessage(task.prompt)}
                  >
                    <Sparkles size={12} />
                    <span>{task.label}</span>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
        <div className="nx-hero-ref-foot">
          <a href="/terms" target="_blank" rel="noreferrer">Terms of Service</a>
          <span>·</span>
          <a href="/privacy" target="_blank" rel="noreferrer">Privacy Notice</a>
        </div>
        <ComputerUpgradeModal
          open={compUpgradeOpen}
          onClose={() => setCompUpgradeOpen(false)}
          onUpgrade={() => onOpenPlans?.()}
        />
        {voiceModalEl}
      </div>
    );
  }

  return (
    <div
      style={{ position: "relative", display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}
      onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDragOver(false); }}
      onDrop={handleDropFile}
    >
      {dragOver && (
        <div className="nx-drop-overlay">
          <Paperclip size={26} color="var(--accent)" />
          <strong style={{ fontSize: 15 }}>Drop image or file into chat</strong>
          <span className="nx-muted">Instant Vision or RAG document analysis</span>
        </div>
      )}
      {messages.length >= 2 && (
        <div className="nx-thread-bar">
          <div className="nx-row-nowrap" style={{ gap: 8 }}>
            <div className="nx-outline-wrap">
              <button
                className={`nx-thread-pill${outlineOpen ? " active" : ""}`}
                onClick={() => setOutlineOpen((o) => !o)}
                title="Jump to any turn in this thread"
              >
                <ListTree size={12} /> {userTurns.length} {userTurns.length === 1 ? "turn" : "turns"}
              </button>
              {outlineOpen && (
                <div className="nx-outline-pop">
                  <div className="nx-nav-label" style={{ padding: "4px 8px" }}>Thread Checkpoints</div>
                  {userTurns.map((ut, idx) => (
                    <button
                      key={ut.id}
                      onClick={() => {
                        setOutlineOpen(false);
                        document.getElementById(`msg-${ut.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
                      }}
                    >
                      <span className="nx-badge" style={{ padding: "1px 5px", fontSize: 10 }}>#{idx + 1}</span>
                      <span className="nx-outline-txt">{(ut.content || "").replace(/^\[.*?\]\s*/, "").slice(0, 62)}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <span className="nx-ctx-pill" title={`Estimated context usage: ~${estTokens.toLocaleString()} / 128,000 tokens`}>
              <Cpu size={11} />
              <span>~{estTokens >= 1000 ? `${(estTokens / 1000).toFixed(1)}k` : estTokens} tok</span>
              <span className="nx-ctx-bar"><i style={{ width: `${Math.max(4, ctxPct)}%` }} /></span>
            </span>
          </div>
          <button
            className="nx-thread-pill"
            onClick={handleCompactThread}
            title="Compact long conversation into a crisp context handoff (/compact)"
          >
            <Minimize2 size={11} /> Compact
          </button>
        </div>
      )}
      <div className="nx-chat-scroll" ref={scrollRef} onScroll={handleScroll}>
        <div className="nx-chat-col">
          {messages.map((m) =>
            m.role === "user" ? (
              <div
                className="nx-msg-user"
                id={`msg-${m.id}`}
                key={m.id}
                onContextMenu={(e) => { e.preventDefault(); setHoldMsg(m); }}
                onTouchStart={() => startMsgHold(m)}
                onTouchEnd={cancelMsgHold}
                onTouchMove={cancelMsgHold}
              >
                {(m.attachedImage || m.attachedFileName) && (
                  <div className="nx-user-media-tray">
                    {m.attachedImage && (
                      <button
                        type="button"
                        className="nx-user-photo-card"
                        onClick={() => setLightboxImg({ src: m.attachedImage!, name: m.attachedFileName || "attached-photo.png" })}
                        aria-label="Open attached image"
                      >
                        <img src={m.attachedImage} alt={m.attachedFileName || "Attached photo"} />
                        <span className="nx-user-photo-overlay">
                          <Eye size={13} /> View
                        </span>
                      </button>
                    )}
                    {m.attachedFileName && (() => {
                      const ext = (m.attachedFileName.split(".").pop() || "FILE").toUpperCase().slice(0, 5);
                      return (
                        <div className="nx-user-file-card">
                          <span className={`nx-file-badge ext-${ext.toLowerCase()}`}>{ext}</span>
                          <div className="nx-user-file-meta">
                            <div className="nx-user-file-name" title={m.attachedFileName}>{m.attachedFileName}</div>
                            <div className="nx-user-file-sub">
                              {[m.attachedFileSize ? formatBytes(m.attachedFileSize) : "", ext === "PDF" ? "PDF Document" : ext === "CSV" || ext === "XLSX" ? "Spreadsheet" : "Attached File"].filter(Boolean).join(" · ")}
                            </div>
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                )}
                {m.content && (
                  <div className="nx-msg-user-bubble">
                    <span>{m.content}</span>
                  </div>
                )}
                <div className="nx-msg-user-actions">
                  <button
                    className="nx-icon-btn"
                    title="Copy prompt"
                    onClick={async () => {
                      await copyText(m.content);
                      toast("Copied prompt", "ok");
                    }}
                  >
                    <Copy size={12} />
                  </button>
                  <button
                    className="nx-icon-btn"
                    title="Edit message & re-run from here"
                    onClick={() => { setEditingMsgId(m.id); setInput(m.content); taRef.current?.focus(); }}
                  >
                    <Pencil size={12} />
                  </button>
                  <button
                    className="nx-icon-btn"
                    title="Rewind thread to this checkpoint"
                    onClick={() => handleRewindTo(m.id)}
                  >
                    <RotateCcw size={12} />
                  </button>
                  <button
                    className="nx-icon-btn"
                    title="Branch / fork conversation from here"
                    onClick={() => handleBranchFrom(m.id)}
                  >
                    <GitBranch size={12} />
                  </button>
                </div>
              </div>
            ) : (
              <div
                className="nx-msg-ai"
                key={m.id}
                onContextMenu={(e) => {
                  if ((e.target as HTMLElement)?.closest("a, button, pre, code")) return;
                  e.preventDefault();
                  setHoldMsg(m);
                }}
                onTouchStart={(e) => {
                  if ((e.target as HTMLElement)?.closest("a, button, pre")) return;
                  startMsgHold(m);
                }}
                onTouchEnd={cancelMsgHold}
                onTouchMove={cancelMsgHold}
              >
                <div className="nx-msg-ai-head">
                  {m.invokedTitle && (
                    <span className="nx-badge accent"><Sparkles size={11} /> Auto-used: {m.invokedTitle}</span>
                  )}
                  {m.activeSkill?.name && (
                    <span className="nx-badge accent" title="Applied reusable skill"><Sparkles size={11} /> Skill: {m.activeSkill.name}</span>
                  )}
                  {m.searchPerformed && (
                    <span
                      className="nx-badge"
                      title={m.enginesUsed && m.enginesUsed.length ? `Sources: ${m.enginesUsed.join(" + ")}` : "Verified with live web sources"}
                    >
                      <Globe size={11} /> Web verified
                    </span>
                  )}
                  {m.memoriesUsed && m.memoriesUsed > 0 ? (
                    <span
                      className="nx-mem-badge"
                      title={m.memoryPreview && m.memoryPreview.length ? `Active memories:\n• ${m.memoryPreview.join("\n• ")}` : `${m.memoriesUsed} active memories used`}
                    >
                      <Brain size={11} /> {m.memoriesUsed} {m.memoriesUsed === 1 ? "memory" : "memories"}
                    </span>
                  ) : null}
                  {m.intent && m.intent !== "general_chat" && m.intent !== "chat" && (
                    <span className="nx-badge">{m.intent.replace(/_/g, " ")}</span>
                  )}
                  {prefs.showModelTier && m.model && <span className="nx-muted" style={{ fontSize: 11.5 }}>{formatNexusModel(m.model)}</span>}
                  {prefs.showModelTier && m.latencyMs ? <span className="nx-muted" style={{ fontSize: 11 }}>{(m.latencyMs / 1000).toFixed(1)}s</span> : null}
                  {prefs.showTimestamps && m.createdAt ? <span className="nx-muted" style={{ fontSize: 11 }}>{new Date(m.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span> : null}
                </div>

                {(m.streaming || m.thinkingText || (m.thinkingSteps && m.thinkingSteps.length > 0)) && (
                  <ThinkingTimeline
                    steps={m.thinkingSteps || []}
                    thinkingText={m.thinkingText}
                    defaultOpen={prefs.expandThinking}
                    showTerminalOutput={prefs.terminalShowOutput !== false}
                    streaming={Boolean(m.streaming)}
                    latencyMs={m.latencyMs}
                    startedAt={streamStartRef.current[m.id]}
                    forceOpenState={thinkToggle.open}
                    forceOpenEpoch={thinkToggle.epoch}
                  />
                )}

                {m.connectorVisual && (
                  <ConnectorVisualCard visual={m.connectorVisual} />
                )}

                {m.variants && m.variants.length > 0 && (
                  <div className="nx-row" style={{ gap: 6 }}>
                    {m.variants.map((v, vi) => (
                      <button
                        key={v.style}
                        className={`nx-chip${(m.activeVariant ?? 0) === vi ? " active" : ""}`}
                        onClick={() =>
                          setMessages((prev) =>
                            prev.map((x) => (x.id === m.id ? { ...x, activeVariant: vi, content: v.text } : x))
                          )
                        }
                      >
                        {v.label}
                      </button>
                    ))}
                  </div>
                )}

                {(m.sources?.length || m.photos?.length) ? (() => {
                  const ansTab = answerTabById[m.id] || "answer";
                  const linksCount = m.sources?.length || 0;
                  const imgsCount = m.photos?.length || 0;
                  return (
                    <div className="nx-ans-tabs" role="tablist" aria-label="Answer sections">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={ansTab === "answer"}
                        className={ansTab === "answer" ? "active" : ""}
                        onClick={() => setAnswerTabById((p) => ({ ...p, [m.id]: "answer" }))}
                      >
                        <Sparkles size={12} /> Answer
                      </button>
                      {linksCount > 0 && (
                        <button
                          type="button"
                          role="tab"
                          aria-selected={ansTab === "links"}
                          className={ansTab === "links" ? "active" : ""}
                          onClick={() => setAnswerTabById((p) => ({ ...p, [m.id]: "links" }))}
                        >
                          <Globe size={12} /> Links <span>{linksCount}</span>
                        </button>
                      )}
                      {imgsCount > 0 && (
                        <button
                          type="button"
                          role="tab"
                          aria-selected={ansTab === "images"}
                          className={ansTab === "images" ? "active" : ""}
                          onClick={() => setAnswerTabById((p) => ({ ...p, [m.id]: "images" }))}
                        >
                          <ImageIcon size={12} /> Images <span>{imgsCount}</span>
                        </button>
                      )}
                    </div>
                  );
                })() : null}

                {m.streaming && !m.content && !m.imageUrl ? (
                  null
                ) : (answerTabById[m.id] === "links" && m.sources?.length) ? (
                  <div className="nx-ans-links-panel nx-fade-in">
                    <SourcesStrip sources={m.sources} />
                  </div>
                ) : (answerTabById[m.id] === "images" && m.photos?.length) ? (
                  <div className="nx-ans-imgs-panel nx-fade-in">
                    <RealPhotoGrid photos={m.photos} />
                  </div>
                ) : m.photos && m.photos.length > 0 ? (
                  <>
                    <div style={{ fontSize: 13.5, color: "var(--text-secondary)", marginBottom: 4 }}>
                      Found <strong style={{ color: "var(--text-primary)" }}>{m.photos.length}</strong> verified photo{m.photos.length === 1 ? "" : "s"} from <strong style={{ color: "var(--text-primary)" }}>{Array.from(new Set(m.photos.map((p) => p.source).filter(Boolean))).join(" + ") || "Web Images"}</strong> — tap any photo to zoom or open its source.
                    </div>
                    <RealPhotoGrid photos={m.photos} />
                  </>
                ) : m.content ? (
                  <>
                    <Markdown
                      text={sanitizeAuthText(m.content, Boolean(m.authorizeUrl))}
                      serif={prefs.proseFont === "serif"}
                      sources={m.sources}
                      sessionId={sessionId}
                      onOpenArtifact={onOpenArtifact}
                      onFixError={(fixPrompt) => void sendMessage(fixPrompt)}
                      onWorkspaceChanged={onWorkspaceChanged}
                      toast={toast}
                    />
                    {!m.streaming && !m.artifact && (() => {
                      const autoArt = detectPrimaryArtifact(m.content);
                      if (!autoArt) return null;
                      return (
                        <button
                          className="nx-auto-art-card"
                          onClick={() => onOpenArtifact(autoArt)}
                        >
                          <span className="nx-auto-art-icon"><PanelRightOpen size={15} /></span>
                          <span className="nx-auto-art-copy">
                            <strong>{autoArt.title}</strong>
                            <span>Open in Live Workbench · Edit, Preview &amp; Save to /workspace</span>
                          </span>
                          <span className="nx-badge accent">{(autoArt.language || autoArt.kind).toUpperCase()}</span>
                        </button>
                      );
                    })()}
                  </>
                ) : null}
                {m.premiumOffer && (
                  <PremiumUpgradeCard
                    reason={m.premiumOffer.reason}
                    onViewPlans={onOpenPlans || (() => {})}
                    onDismiss={() => setMessages((prev) => prev.map((x) => x.id === m.id ? { ...x, premiumOffer: undefined } : x))}
                  />
                )}
                {m.streaming && m.content && <span className="nx-stream-dot" />}

                {m.agents && m.agents.length > 0 && (
                  <CouncilGrid agents={m.agents} disagreements={m.disagreements} confidence={m.confidence} />
                )}

                {m.card && <ActionCardWidget card={m.card} />}
                {m.clarify && <ClarifyWidget questions={m.clarify} onSubmit={(ans) => void sendMessage(ans)} />}
                {m.flashcards && <FlashcardsWidget cards={m.flashcards} />}
                {m.quiz && <QuizWidget questions={m.quiz} />}
                {m.diff && <DiffBlock diff={m.diff} stats={m.diffStats} />}

                {m.terminalApproval && (
                  <TerminalApprovalCard
                    command={m.terminalApproval.command}
                    reason={m.terminalApproval.reason}
                    onApprove={() => {
                      const ap = m.terminalApproval!;
                      setMessages((prev) => prev.map((x) => (x.id === m.id ? { ...x, terminalApproval: undefined, streaming: true } : x)));
                      void runTerminalAgentInChat(m.id, ap.goal, ap.history, { command: ap.command, runtime: ap.runtime });
                    }}
                    onCancel={() => {
                      setMessages((prev) => prev.map((x) => (x.id === m.id ? { ...x, terminalApproval: undefined, content: "Command cancelled." } : x)));
                      toast("Command cancelled", "info");
                    }}
                  />
                )}

                {m.terminalImages && m.terminalImages.length > 0 && (
                  <div className="nx-col" style={{ gap: 8 }}>
                    {m.terminalImages.map((img, ii) => (
                      <div key={ii} className="nx-col" style={{ gap: 6, alignItems: "flex-start" }}>
                        <img
                          src={img.dataUrl}
                          alt={img.name}
                          style={{ maxWidth: 520, width: "100%", borderRadius: 12, border: "1px solid var(--border)", background: "#fff", display: "block" }}
                        />
                        <button className="nx-btn sm" onClick={() => void downloadMediaUrl(img.dataUrl, img.name)}>
                          <Download size={12} /> Download {img.name}
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {m.terminalFiles && m.terminalFiles.length > 0 && (
                  <div className="nx-row" style={{ gap: 6, flexWrap: "wrap" }}>
                    {m.terminalFiles.map((tf) => (
                      <span key={tf.path} className="nx-row-nowrap" style={{ gap: 4 }}>
                        <button
                          className="nx-chip"
                          title={`Download ${tf.path}`}
                          onClick={() => downloadTextFile(tf.name, tf.content || "")}
                        >
                          <Download size={11} /> {tf.name} ({tf.size}B)
                        </button>
                        {/\.html?$/i.test(tf.name) && typeof tf.content === "string" && (
                          <button
                            className="nx-chip accent"
                            title={`Preview ${tf.name} in the artifact pane`}
                            onClick={() => onOpenArtifact({ title: tf.name, kind: "html", content: tf.content || "" })}
                          >
                            <Eye size={11} /> Preview
                          </button>
                        )}
                      </span>
                    ))}
                  </div>
                )}

                {m.imageUrl && (
                  <div className="nx-col" style={{ gap: 8, alignItems: "flex-start" }}>
                    <img
                      src={m.imageUrl}
                      alt={m.userPrompt || "Generated visual"}
                      style={
                        m.intent === "qr_generate"
                          ? { width: 220, height: 220, background: "#ffffff", padding: 12, borderRadius: 14, border: "1px solid var(--border)", display: "block" }
                          : { maxWidth: 460, width: "100%", borderRadius: 14, border: "1px solid var(--border)", display: "block" }
                      }
                    />
                    <div className="nx-row" style={{ gap: 6 }}>
                      <button
                        className="nx-btn sm"
                        onClick={() => {
                          const ext = m.intent === "qr_generate" ? "png" : ((m.imageMimeType || "").includes("jpeg") ? "jpg" : "png");
                          void downloadMediaUrl(m.imageUrl!, `nexus-${m.intent === "qr_generate" ? "qr" : "image"}-${Date.now()}.${ext}`);
                        }}
                      >
                        <Download size={13} /> {m.intent === "qr_generate" ? "Download QR" : "Download Image"}
                      </button>
                      {onSendToStudio && m.intent !== "qr_generate" && (
                        <button className="nx-btn sm" onClick={() => onSendToStudio(m.imageUrl!)}>
                          <ImageIcon size={13} /> Edit in Studio
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {m.artifact && (
                  <button className="nx-btn sm" style={{ alignSelf: "flex-start" }} onClick={() => onOpenArtifact(m.artifact!)}>
                    <PanelRightOpen size={14} /> Open Artifact: {m.artifact.title}
                  </button>
                )}

                {m.downloadUrl && <FileDownloadCard url={m.downloadUrl} fileName={m.fileName} sizeBytes={m.sizeBytes} />}

                {m.mediaUrl && (
                  <InlineAudioBar url={m.mediaUrl} title="NEXUS Voice" />
                )}
                {speakingMsgId === m.id && (
                  <DeviceSpeechBar
                    text={m.content}
                    paused={speechPaused}
                    onPauseToggle={() => {
                      if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
                      if (window.speechSynthesis.paused) {
                        window.speechSynthesis.resume();
                        setSpeechPaused(false);
                      } else {
                        window.speechSynthesis.pause();
                        setSpeechPaused(true);
                      }
                    }}
                    onStop={() => {
                      try { window.speechSynthesis?.cancel(); } catch {}
                      setSpeakingMsgId(null);
                      setSpeechPaused(false);
                    }}
                  />
                )}

                {m.authorizeUrl && (
                  <McpAuthCard
                    connector={m.mcpConnector}
                    connectorName={m.mcpConnectorName}
                    authorizeUrl={m.authorizeUrl}
                    lastError={m.mcpLastError}
                    onRetry={m.userPrompt ? () => void sendMessage(m.userPrompt) : undefined}
                    onBeforeNavigate={() => {
                      if (!temporary) onChatSaved(deriveSmartTitle(m.userPrompt || "App Connection", m.content), conversationId, messages);
                    }}
                    onOpenConnect={onOpenConnect}
                  />
                )}

                {m.mcpConfirm && (
                  <McpConfirmCard
                    connector={m.mcpConfirm.connector}
                    connectorName={m.mcpConfirm.connectorName}
                    tool={m.mcpConfirm.tool}
                    args={m.mcpConfirm.arguments}
                    onConfirm={async () => {
                      const d = await api({
                        action: "mcp_tools_call",
                        connector: m.mcpConfirm!.connector,
                        name: m.mcpConfirm!.tool,
                        arguments: m.mcpConfirm!.arguments || {}
                      });
                      const text = d?.normalized?.text || d?.error || JSON.stringify(d?.data || d, null, 2);
                      return { ok: d?.success !== false && !d?.isError, output: String(text).slice(0, 4000) };
                    }}
                    onCancel={() => toast("Cancelled destructive MCP action", "info")}
                  />
                )}

                {m.telegramCard && (
                  <TelegramActionCard
                    card={m.telegramCard}
                    onOpenConnect={onOpenConnect}
                    onPrefillChat={(prompt) => {
                      setInput(prompt);
                      taRef.current?.focus();
                    }}
                    toast={toast}
                  />
                )}

                {m.sources && m.sources.length > 0 && <SourcesStrip sources={m.sources} />}

                {!m.streaming && (m.content || m.imageUrl) && (
                  <>
                    <div className="nx-msg-actions">
                      {m.content && (
                        <button
                          className="nx-icon-btn"
                          title="Copy answer"
                          onClick={async () => {
                            await copyText(m.content);
                            setCopiedId(m.id);
                            toast("Copied response", "ok");
                            setTimeout(() => setCopiedId(null), 1400);
                          }}
                        >
                          {copiedId === m.id ? <Check size={14} /> : <Copy size={14} />}
                        </button>
                      )}
                      <button className={`nx-icon-btn${m.feedback === "up" ? " active" : ""}`} title="Helpful" onClick={() => void sendFeedback(m, "up")}>
                        <ThumbsUp size={14} />
                      </button>
                      <button className={`nx-icon-btn${m.feedback === "down" ? " active" : ""}`} title="Needs improvement" onClick={() => void sendFeedback(m, "down")}>
                        <ThumbsDown size={14} />
                      </button>
                      {m.userPrompt && (
                        <button className="nx-icon-btn" title="Regenerate" onClick={() => void sendMessage(m.userPrompt)}>
                          <RefreshCw size={14} />
                        </button>
                      )}
                      {m.content && (
                        <button className="nx-icon-btn" title="Speak aloud (NEXUS Voice)" onClick={() => void runQuickAction(m, "tts_speak")}>
                          <Volume2 size={14} />
                        </button>
                      )}
                      {m.content.length > 140 && (
                        <div className="nx-refine-wrap">
                          <button
                            className={`nx-chip${refineOpenId === m.id ? " active" : ""}`}
                            style={{ marginLeft: 4 }}
                            onClick={() => { setMoreOpenId(null); setRefineOpenId((cur) => (cur === m.id ? null : m.id)); }}
                          >
                            <Wand2 size={11} /> Refine
                          </button>
                          {refineOpenId === m.id && (
                            <div className="nx-refine-pop">
                              {REFINE_OPTIONS.map((opt) => (
                                <button
                                  key={opt.label}
                                  onClick={() => {
                                    setRefineOpenId(null);
                                    void sendMessage(opt.prompt);
                                  }}
                                >
                                  <span>{opt.label}</span>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                      {m.content && (
                        <div className="nx-more-wrap">
                          <button
                            className={`nx-icon-btn${moreOpenId === m.id ? " active" : ""}`}
                            title="Export & tools"
                            aria-label="Export and more tools"
                            onClick={() => { setRefineOpenId(null); setMoreOpenId((cur) => (cur === m.id ? null : m.id)); }}
                          >
                            <MoreHorizontal size={15} />
                          </button>
                          {moreOpenId === m.id && (
                            <div className="nx-more-pop">
                              <button onClick={() => { setMoreOpenId(null); void runQuickAction(m, "variants"); }}>
                                <Layers size={13} /> 3 Tone Variants
                              </button>
                              <button onClick={() => { setMoreOpenId(null); void runQuickAction(m, "doc_export", "pdf"); }}>
                                <FileText size={13} /> Export as PDF
                              </button>
                              <button onClick={() => { setMoreOpenId(null); void runQuickAction(m, "doc_export", "docx"); }}>
                                <FileText size={13} /> Export as DOCX
                              </button>
                              <button onClick={() => { setMoreOpenId(null); void runQuickAction(m, "doc_export", "xlsx"); }}>
                                <FileSpreadsheet size={13} /> Export as Excel
                              </button>
                              <button onClick={() => { setMoreOpenId(null); void runQuickAction(m, "audio_overview"); }}>
                                <Headphones size={13} /> 2-Host Podcast
                              </button>
                              <button onClick={() => { setMoreOpenId(null); void runQuickAction(m, "council"); }}>
                                <Scale size={13} /> 4-Agent Council
                              </button>
                              <button onClick={() => { setMoreOpenId(null); void runQuickAction(m, "flashcards"); }}>
                                <BookOpen size={13} /> Create Flashcards
                              </button>
                              {m.sources?.length ? (
                                <button onClick={() => { setMoreOpenId(null); void runQuickAction(m, "verify_citations"); }}>
                                  <ShieldCheck size={13} /> Verify Citations
                                </button>
                              ) : null}
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {prefs.showFollowUps && prefs.autosuggest !== false && m.relatedQuestions && m.relatedQuestions.length > 0 && (
                      <div className="nx-next-list">
                        {m.relatedQuestions.slice(0, 3).map((rq, ri) => (
                          <button key={ri} className="nx-next-row" onClick={() => void sendMessage(rq)}>
                            <CornerDownRight size={13} />
                            <span>{rq}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </div>
            )
          )}
        </div>
      </div>

      {showScrollPill && (
        <button
          className="nx-scroll-pill"
          onClick={() => {
            nearBottomRef.current = true;
            scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
          }}
        >
          <ArrowDown size={13} /> Jump to latest
        </button>
      )}

      <div className="nx-composer-dock">{composerEl}</div>

      {holdMsg && (
        <div className="nx-confirm-backdrop" style={{ alignItems: "flex-end", paddingBottom: 0 }} onClick={() => setHoldMsg(null)} role="dialog" aria-label="Message actions">
          <div className="nx-hold-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="nx-hold-head">
              {holdMsg.role === "user" ? "Your prompt" : "NEXUS reply"} · {(holdMsg.content || "").slice(0, 48)}
            </div>
            {holdMsg.content && (
              <button type="button" onClick={async () => { await copyText(holdMsg.content); setHoldMsg(null); toast("Copied text", "ok"); }}>
                <Copy size={15} /> Copy {holdMsg.role === "user" ? "prompt" : "response"}
              </button>
            )}
            {holdMsg.role === "user" ? (
              <button type="button" onClick={() => { setEditingMsgId(holdMsg.id); setInput(holdMsg.content); setHoldMsg(null); taRef.current?.focus(); }}>
                <Pencil size={15} /> Edit &amp; replace
              </button>
            ) : holdMsg.userPrompt ? (
              <button type="button" onClick={() => { const p = holdMsg.userPrompt!; setHoldMsg(null); void sendMessage(p); }}>
                <RefreshCw size={15} /> Regenerate reply
              </button>
            ) : null}
            {holdMsg.role === "assistant" && holdMsg.content && (
              <button type="button" onClick={() => { const target = holdMsg; setHoldMsg(null); void runQuickAction(target, "tts_speak"); }}>
                <Volume2 size={15} /> Speak aloud
              </button>
            )}
            <button type="button" onClick={() => { const id = holdMsg.id; setHoldMsg(null); handleRewindTo(id); }}>
              <RotateCcw size={15} /> Rewind to here
            </button>
            <button type="button" onClick={() => { const id = holdMsg.id; setHoldMsg(null); handleBranchFrom(id); }}>
              <GitBranch size={15} /> Branch chat from here
            </button>
            {holdMsg.role === "assistant" && holdMsg.content && (
              <button type="button" onClick={() => { const target = holdMsg; setHoldMsg(null); void runQuickAction(target, "doc_export", "pdf"); }}>
                <FileText size={15} /> Export as PDF
              </button>
            )}
            <button type="button" className="danger" onClick={() => { const id = holdMsg.id; setHoldMsg(null); deleteSingleMsg(id); }}>
              <Trash2 size={15} /> Delete message
            </button>
          </div>
        </div>
      )}
      {lightboxImg && (
        <div
          className="nx-modal-bg nx-lightbox-bg"
          onClick={() => setLightboxImg(null)}
          role="dialog"
          aria-label="Image preview"
        >
          <div className="nx-lightbox-card" onClick={(e) => e.stopPropagation()}>
            <div className="nx-lightbox-head">
              <span className="nx-lightbox-title">{lightboxImg.name || "Photo preview"}</span>
              <div className="nx-row-nowrap" style={{ gap: 6 }}>
                <button
                  type="button"
                  className="nx-btn sm"
                  onClick={() => void downloadMediaUrl(lightboxImg.src, lightboxImg.name || "nexus-photo.png")}
                >
                  <Download size={13} /> Save
                </button>
                <button type="button" className="nx-icon-btn" onClick={() => setLightboxImg(null)} aria-label="Close preview">
                  <X size={16} />
                </button>
              </div>
            </div>
            <img src={lightboxImg.src} alt={lightboxImg.name || "Preview"} className="nx-lightbox-img" />
          </div>
        </div>
      )}
      <ComputerUpgradeModal
        open={compUpgradeOpen}
        onClose={() => setCompUpgradeOpen(false)}
        onUpgrade={() => onOpenPlans?.()}
      />
      {voiceModalEl}
    </div>
  );
}
