import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bot, CheckCircle2, Cpu, Crown, Download, Eye, FileCode2, FilePlus2,
  FolderOpen, GitCompare, History, ListChecks, Lock, MessageSquare,
  MousePointerClick, Pause, Play, Plus, RefreshCw, RotateCcw, Search,
  ShieldAlert, ShieldCheck, Smartphone, Sparkles, Square, Terminal,
  Trash2, Undo2, XCircle, Zap
} from "lucide-react";
import { api, copyText } from "../lib/api";
import { requestConfirm } from "../lib/confirm";
import { sharedBrowserShell } from "../lib/terminalBridge";
import type { ArtifactPayload, QuotaSummary, ToastFn } from "../lib/types";
import { AgentComputerIcon } from "../components/Icons";
import { Markdown } from "../components/Markdown";

interface AgentStatus {
  tier: string;
  planName: string;
  isAdmin: boolean;
  enabled: boolean;
  previewOnly: boolean;
  runsPerDay: number;
  maxSteps: number;
  persistentBots: number;
  qaLiveRunner: boolean;
  runsUsedToday: number;
  runsRemainingToday: number;
  activeSessions: number;
  persistentBotCount: number;
  maxSpendCapInr: number;
  lastQa?: { score: number; grade: string; passed: boolean; at: string } | null;
}

interface SubagentCard {
  id: "security" | "dom" | "responsive" | "a11y";
  name: string;
  role: string;
  status: "idle" | "running" | "pass" | "warn" | "fail";
  score: number | null;
  summary: string;
  findings: string[];
}

interface DiffSummary {
  additions: number;
  deletions: number;
  text: string;
}

interface TodoItem {
  id: string;
  text: string;
  status: "pending" | "in_progress" | "completed";
}

interface TimelineStep {
  id: string;
  stepNum: number;
  tool: string;
  thought: string;
  args: Record<string, any>;
  status: "running" | "awaiting_approval" | "awaiting_answer" | "done" | "skipped" | "error";
  observation?: string;
  diff?: DiffSummary;
  previousContent?: string | null;
  fileExistedBefore?: boolean;
  reverted?: boolean;
  sources?: Array<{ title?: string; url?: string }>;
  subagentRole?: string;
  subagentMarkdown?: string;
  question?: string;
  options?: string[];
  qaScore?: number;
  qaGrade?: string;
  qaCards?: SubagentCard[];
}

type PermissionMode = "ask" | "plan" | "accept_edits" | "auto";

const MODES = [
  { id: "plan_build", label: "Plan & Build" },
  { id: "debug_fix", label: "Debug & Fix" },
  { id: "security_audit", label: "Security Audit" },
  { id: "qa_sweep", label: "QA Sweep" }
] as const;

const PERMISSION_MODES: Array<{ id: PermissionMode; label: string; hint: string }> = [
  { id: "ask", label: "Ask", hint: "Approve every edit and shell command" },
  { id: "plan", label: "Plan", hint: "Read-only exploration & structured plan" },
  { id: "accept_edits", label: "Accept Edits", hint: "Auto-apply file edits; approve commands" },
  { id: "auto", label: "Auto", hint: "Autonomous safe workflow" }
];

const SLASH_COMMANDS = [
  { cmd: "/init", desc: "Create or update /workspace/NEXUS.md project rules" },
  { cmd: "/plan", desc: "Switch to read-only Plan mode" },
  { cmd: "/ask", desc: "Switch to Ask permission mode" },
  { cmd: "/accept-edits", desc: "Switch to Accept Edits mode" },
  { cmd: "/auto", desc: "Switch to Autonomous mode" },
  { cmd: "/review", desc: "Run reviewer + security subagents on /workspace" },
  { cmd: "/qa", desc: "Run all 4 parallel QA subagents on active HTML" },
  { cmd: "/compact", desc: "Compress long tool history to save context" },
  { cmd: "/diff", desc: "Show all changes vs latest checkpoint" },
  { cmd: "/rewind", desc: "Restore the most recent workspace checkpoint" },
  { cmd: "/cost", desc: "Show session step count, token & quota metrics" },
  { cmd: "/clear", desc: "Reset current session timeline & todos" },
  { cmd: "/help", desc: "List available NEXUS Agent slash commands" }
];

const SCOPES = ["workspace", "terminal", "web_search", "qa_audit", "mcp", "memory"] as const;

const DEFAULT_NEXUS_MD = `# NEXUS Project Rules
- Write clean, responsive, accessible HTML5/CSS/JS.
- Always use addEventListener instead of inline onclick handlers.
- Never hardcode API keys or use unsafe innerHTML sinks.
- Verify HTML edits with QA Subagents (390px mobile + 1280px desktop).
`;

const SAMPLE_CLEAN_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="description" content="Responsive clean interactive app verified by NEXUS QA Subagents">
  <title>Clean Interactive App</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #0f172a; color: #f8fafc; }
    main { max-width: 680px; margin: 0 auto; padding: 28px 16px; display: flex; flex-direction: column; gap: 12px; }
    button { align-self: flex-start; background: #38bdf8; color: #0f172a; border: 0; border-radius: 10px; padding: 10px 16px; font-weight: 600; cursor: pointer; }
    .card { padding: 14px; border-radius: 12px; background: #1e293b; border: 1px solid #334155; }
  </style>
</head>
<body>
  <main>
    <h1>NEXUS Verified Starter</h1>
    <p>Accessible, responsive, and hardened against XSS and mixed-content issues.</p>
    <div class="card">
      <button id="counter-btn" type="button">Increment Counter</button>
      <p id="status" aria-live="polite">Count: 0</p>
    </div>
  </main>
  <script>
    let count = 0;
    const btn = document.getElementById("counter-btn");
    const status = document.getElementById("status");
    btn.addEventListener("click", function () {
      count += 1;
      status.textContent = "Count: " + count;
    });
  </script>
</body>
</html>`;

const SAMPLE_BUGGY_HTML = `<html>
<head><title>Demo</title></head>
<body>
  <div style="width:900px;background:#fef2f2;color:#7f1d1d;padding:12px">Wide overflowing element (breaks mobile 390px)</div>
  <div onclick="void 0">Inline handler</div>
  <a href="http://example.com" target="_blank">Insecure Link</a>
  <img src="broken-missing.png">
  <button></button>
  <script>
    const key = "sk-demo1234567890abcdefghijklmnop";
    document.body.innerHTML += "<p>Injected via innerHTML</p>";
    console.error("Simulated runtime failure");
  </script>
</body>
</html>`;

const TEMPLATE_FILES: Array<{ id: string; label: string; path: string; content: string }> = [
  { id: "landing", label: "Clean Landing Page", path: "/workspace/index.html", content: SAMPLE_CLEAN_HTML },
  {
    id: "counter",
    label: "Interactive Counter App",
    path: "/workspace/counter.html",
    content: SAMPLE_CLEAN_HTML.replace("NEXUS Verified Starter", "Interactive Counter")
  },
  { id: "buggy", label: "Buggy QA Demo", path: "/workspace/buggy-demo.html", content: SAMPLE_BUGGY_HTML }
];

function computeSimpleDiff(before: string, after: string): DiffSummary {
  const aLines = before ? before.split("\n") : [];
  const bLines = after ? after.split("\n") : [];
  const out: string[] = [];
  let additions = 0;
  let deletions = 0;
  const maxLen = Math.max(aLines.length, bLines.length);
  if (!before && after) {
    for (let i = 0; i < Math.min(bLines.length, 220); i++) {
      out.push(`+ ${bLines[i]}`);
      additions++;
    }
    if (bLines.length > 220) {
      additions += bLines.length - 220;
      out.push(`... (+${bLines.length - 220} more lines)`);
    }
    return { additions, deletions, text: out.join("\n") };
  }
  let i = 0;
  let j = 0;
  let guard = 0;
  while ((i < aLines.length || j < bLines.length) && guard < 420) {
    guard++;
    if (i < aLines.length && j < bLines.length && aLines[i] === bLines[j]) {
      if (out.length === 0 || out[out.length - 1].startsWith("+") || out[out.length - 1].startsWith("-")) {
        out.push(`  ${aLines[i]}`);
      }
      i++;
      j++;
    } else if (i < aLines.length && (j >= bLines.length || (aLines[i] !== bLines[j + 1] && i < maxLen))) {
      out.push(`- ${aLines[i]}`);
      deletions++;
      i++;
    } else if (j < bLines.length) {
      out.push(`+ ${bLines[j]}`);
      additions++;
      j++;
    }
  }
  return { additions, deletions, text: out.join("\n") || "  (no changes)" };
}

function globMatch(filePath: string, pattern: string): boolean {
  const rel = filePath.replace(/^\/workspace\//, "");
  const esc = String(pattern || "*")
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*/g, "___GLOBSTAR___")
    .replace(/\*/g, "[^/]*")
    .replace(/___GLOBSTAR___/g, ".*")
    .replace(/\?/g, ".");
  const re = new RegExp(`^${esc}$`, "i");
  return re.test(rel) || re.test(filePath) || re.test(rel.split("/").pop() || "");
}

function runIframeSubagentProbe(html: string, widthPx: number, testClicks: boolean, timeoutMs = 2600): Promise<any> {
  return new Promise((resolve) => {
    const channelId = `nxp_${Math.random().toString(36).slice(2, 10)}`;
    const iframe = document.createElement("iframe");
    iframe.setAttribute("sandbox", "allow-scripts");
    iframe.style.position = "fixed";
    iframe.style.left = "-9999px";
    iframe.style.top = "0";
    iframe.style.width = `${widthPx}px`;
    iframe.style.height = "640px";
    iframe.style.border = "0";
    iframe.style.visibility = "hidden";

    let done = false;
    const finish = (payload: any) => {
      if (done) return;
      done = true;
      window.removeEventListener("message", onMsg);
      clearTimeout(timer);
      iframe.remove();
      resolve(payload);
    };

    const onMsg = (ev: MessageEvent) => {
      if (ev.data?.type === "nx_subagent_probe" && ev.data?.channelId === channelId) {
        finish(ev.data.payload);
      }
    };

    const timer = setTimeout(() => {
      finish({
        errors: [],
        warnings: ["Probe timed out before load completed"],
        domNodes: 0,
        buttons: 0,
        clicked: 0,
        domMutated: false,
        brokenImages: 0,
        emptyLinks: 0,
        overflowX: false,
        scrollWidth: widthPx,
        clientWidth: widthPx
      });
    }, timeoutMs);

    window.addEventListener("message", onMsg);

    const probeScript = `<script>
(function(){
  var cid = ${JSON.stringify(channelId)};
  var doClicks = ${testClicks ? "true" : "false"};
  var errors = [];
  var warnings = [];
  window.addEventListener('error', function(e){ errors.push(String(e.message || 'Runtime error')); });
  window.addEventListener('unhandledrejection', function(e){ errors.push('Unhandled rejection: ' + String((e.reason && e.reason.message) || e.reason)); });
  var oe = console.error;
  console.error = function(){ errors.push(Array.prototype.slice.call(arguments).map(String).join(' ').slice(0, 220)); return oe && oe.apply(console, arguments); };
  var ow = console.warn;
  console.warn = function(){ warnings.push(Array.prototype.slice.call(arguments).map(String).join(' ').slice(0, 180)); return ow && ow.apply(console, arguments); };
  function run(){
    var beforeTxt = (document.body && document.body.innerText || '').trim();
    var btns = Array.prototype.slice.call(document.querySelectorAll('button, [role="button"]'));
    var clicked = 0;
    if (doClicks) {
      btns.slice(0, 5).forEach(function(b){
        try { b.click(); clicked++; } catch(err) { errors.push('Click error: ' + String(err.message || err)); }
      });
    }
    var afterTxt = (document.body && document.body.innerText || '').trim();
    var imgs = Array.prototype.slice.call(document.querySelectorAll('img'));
    var broken = imgs.filter(function(img){ return !img.complete || img.naturalWidth === 0; }).length;
    var missingAlt = imgs.filter(function(img){ return !img.getAttribute('alt'); }).length;
    var emptyBtns = btns.filter(function(b){ return !(b.innerText || '').trim() && !b.getAttribute('aria-label'); }).length;
    var emptyLinks = Array.prototype.slice.call(document.querySelectorAll('a')).filter(function(a){ var h = (a.getAttribute('href') || '').trim(); return !h || h === '#'; }).length;
    var sw = Math.max(document.documentElement.scrollWidth || 0, document.body ? document.body.scrollWidth || 0 : 0);
    var cw = window.innerWidth || document.documentElement.clientWidth || ${widthPx};
    parent.postMessage({
      type: 'nx_subagent_probe',
      channelId: cid,
      payload: {
        errors: errors.slice(0, 8),
        warnings: warnings.slice(0, 6),
        domNodes: document.querySelectorAll('*').length,
        buttons: btns.length,
        clicked: clicked,
        domMutated: beforeTxt !== afterTxt,
        brokenImages: broken,
        missingAlt: missingAlt,
        emptyBtns: emptyBtns,
        emptyLinks: emptyLinks,
        overflowX: sw > cw + 2,
        scrollWidth: sw,
        clientWidth: cw,
        hasLang: !!(document.documentElement && document.documentElement.getAttribute('lang')),
        hasMain: !!document.querySelector('main, [role="main"]'),
        hasTitle: !!(document.title && document.title.trim().length > 1),
        hasViewport: !!document.querySelector('meta[name="viewport"]'),
        hasDesc: !!document.querySelector('meta[name="description"]')
      }
    }, '*');
  }
  window.addEventListener('load', function(){ setTimeout(run, 160); });
  setTimeout(run, 1200);
})();
</script>`;

    iframe.srcdoc = /<head[^>]*>/i.test(html)
      ? html.replace(/<head[^>]*>/i, (m) => `${m}\n${probeScript}`)
      : `${probeScript}\n${html}`;
    document.body.appendChild(iframe);
  });
}

function makeIdleSubagents(): SubagentCard[] {
  return [
    { id: "security", name: "Security & Static", role: "OWASP XSS, secrets, mixed content & syntax", status: "idle", score: null, summary: "Ready", findings: [] },
    { id: "dom", name: "Interactive DOM", role: "Clicks buttons, catches runtime errors & broken assets", status: "idle", score: null, summary: "Ready", findings: [] },
    { id: "responsive", name: "Responsive Layout", role: "Tests 390px mobile & 1280px desktop overflow", status: "idle", score: null, summary: "Ready", findings: [] },
    { id: "a11y", name: "A11y & SEO", role: "Checks lang, landmarks, labels, alt text & meta", status: "idle", score: null, summary: "Ready", findings: [] }
  ];
}

function scoreColor(n: number | null) {
  if (n == null) return "var(--text-muted)";
  return n >= 88 ? "var(--ok)" : n >= 65 ? "var(--warn)" : "var(--err)";
}

export function NexusAgentView({
  quota,
  onOpenPlans,
  onOpenArtifact,
  onRunInChat,
  toast
}: {
  quota: QuotaSummary | null;
  onOpenPlans: () => void;
  onOpenArtifact: (a: ArtifactPayload) => void;
  onRunInChat: (prompt: string) => void;
  toast: ToastFn;
}) {
  const [tab, setTab] = useState<"studio" | "qa" | "bots">("studio");
  const [status, setStatus] = useState<AgentStatus | null>(null);

  // Real /workspace file explorer, NEXUS.md rules, pinned @files & checkpoints
  const [wsFiles, setWsFiles] = useState<Array<{ path: string; size: number }>>([]);
  const [newFileName, setNewFileName] = useState("");
  const [pinnedFiles, setPinnedFiles] = useState<string[]>([]);
  const [nexusMd, setNexusMd] = useState("");
  const [showRulesEditor, setShowRulesEditor] = useState(false);
  const [autoQaHook, setAutoQaHook] = useState(true);
  const [secretGuardHook, setSecretGuardHook] = useState(true);
  const [xssGuardHook, setXssGuardHook] = useState(true);
  const [checkpoints, setCheckpoints] = useState<Array<{ id: string; label: string; ts: string; files: Array<[string, string]> }>>([]);
  const [connectedApps, setConnectedApps] = useState<string[]>([]);

  // Real GitHub Branch -> Commit -> PR Workflow
  const [ghOpen, setGhOpen] = useState(false);
  const [cliOpen, setCliOpen] = useState(false);
  const [ghRepos, setGhRepos] = useState<Array<{ full_name: string; default_branch?: string }>>([]);
  const [ghRepo, setGhRepo] = useState("");
  const [ghBase, setGhBase] = useState("main");
  const [ghBranch, setGhBranch] = useState(() => `nexus/agent-${Date.now().toString(36).slice(-5)}`);
  const [ghTitle, setGhTitle] = useState("feat: updates from NEXUS Agent");
  const [ghBody, setGhBody] = useState("Automated workspace changes verified in NEXUS Agent Studio.");
  const [ghBusy, setGhBusy] = useState(false);
  const [ghResult, setGhResult] = useState<{ url?: string; message: string; ok: boolean } | null>(null);

  // Agent Studio loop
  const [goal, setGoal] = useState("");
  const [mode, setMode] = useState<(typeof MODES)[number]["id"]>("plan_build");
  const [permissionMode, setPermissionMode] = useState<PermissionMode>("ask");
  const [running, setRunning] = useState(false);
  const [steps, setSteps] = useState<TimelineStep[]>([]);
  const [todos, setTodos] = useState<TodoItem[]>([]);
  const [compactSummary, setCompactSummary] = useState("");
  const [approxTokens, setApproxTokens] = useState(0);
  const [sessions, setSessions] = useState<any[]>([]);
  const [activeSummary, setActiveSummary] = useState<{ summary: string; checklist: string[] } | null>(null);
  const [customAnswer, setCustomAnswer] = useState("");
  const [slashIndex, setSlashIndex] = useState(0);
  const stopRef = useRef(false);
  const approvalResolverRef = useRef<((approved: boolean) => void) | null>(null);
  const answerResolverRef = useRef<((answer: string) => void) | null>(null);
  const historyRef = useRef<Array<{ tool: string; args: any; observation: string }>>([]);

  // QA Subagents Lab
  const [qaHtml, setQaHtml] = useState(SAMPLE_CLEAN_HTML);
  const [qaPath, setQaPath] = useState("/workspace/index.html");
  const [qaCards, setQaCards] = useState<SubagentCard[]>(makeIdleSubagents());
  const [qaBusy, setQaBusy] = useState(false);
  const [qaOverall, setQaOverall] = useState<{ score: number; grade: string; autoFixPrompt: string; passed: boolean } | null>(null);
  const [qaPreviewKey, setQaPreviewKey] = useState(0);

  // Cloud Bots
  const [bots, setBots] = useState<any[]>([]);
  const [bName, setBName] = useState("");
  const [bGoal, setBGoal] = useState("");
  const [bSchedule, setBSchedule] = useState<"hourly" | "daily" | "weekly">("daily");
  const [bCap, setBCap] = useState("100");
  const [bScopes, setBScopes] = useState<string[]>(["web_search", "qa_audit"]);
  const [botBusy, setBotBusy] = useState<string | null>(null);
  const [botOut, setBotOut] = useState<string>("");

  const refreshWorkspace = useCallback(() => {
    try {
      const list = Array.from(sharedBrowserShell.fs.files.entries())
        .filter(([p]) => p.startsWith("/workspace/"))
        .map(([path, content]) => ({ path, size: content.length }))
        .sort((a, b) => a.path.localeCompare(b.path));
      setWsFiles(list);
      const md = sharedBrowserShell.fs.readFile("/workspace/NEXUS.md");
      if (md != null) setNexusMd(md);
    } catch {}
  }, []);

  const loadAll = useCallback(async () => {
    const [st, ss, bl, mc] = await Promise.all([
      api({ action: "nexus_agent_status" }),
      api({ action: "nexus_agent_sessions" }),
      api({ action: "nexus_agent_bot_list" }),
      api({ action: "mcp_connectors" }).catch(() => null)
    ]);
    if (st?.success) setStatus(st);
    if (Array.isArray(ss?.sessions)) setSessions(ss.sessions);
    if (Array.isArray(bl?.bots)) setBots(bl.bots);
    if (Array.isArray(mc?.connectors)) {
      setConnectedApps(mc.connectors.filter((c: any) => c?.connected).map((c: any) => String(c.id)));
    }
  }, []);

  useEffect(() => {
    void loadAll();
    sharedBrowserShell.init().then(() => refreshWorkspace()).catch(() => {});
  }, [loadAll, refreshWorkspace]);

  const isLocked = useMemo(() => {
    if (status) return status.previewOnly || !status.enabled;
    const plan = String(quota?.plan || "free").toLowerCase();
    return plan === "free" && !quota?.isVerifiedAdmin;
  }, [status, quota]);

  const matchingSlash = useMemo(() => {
    const trimmed = goal.trimStart();
    if (!trimmed.startsWith("/") || trimmed.includes(" ")) return [];
    const q = trimmed.toLowerCase();
    return SLASH_COMMANDS.filter((c) => c.cmd.startsWith(q));
  }, [goal]);

  const workspaceSnapshot = useCallback((maxChars = 12000) => {
    let out = "";
    for (const [p, c] of sharedBrowserShell.fs.files.entries()) {
      if (!p.startsWith("/workspace/")) continue;
      const chunk = `\n=== ${p} (${c.length}B) ===\n${c.slice(0, 2200)}\n`;
      if (out.length + chunk.length > maxChars) break;
      out += chunk;
    }
    return out || "(empty /workspace)";
  }, []);

  const saveCheckpoint = (label = "Manual snapshot") => {
    const snap: Array<[string, string]> = [];
    for (const [k, v] of sharedBrowserShell.fs.files.entries()) {
      if (k.startsWith("/workspace/")) snap.push([k, v]);
    }
    setCheckpoints((prev) => [{ id: `cp_${Date.now()}`, label, ts: new Date().toLocaleTimeString(), files: snap }, ...prev].slice(0, 8));
    toast(`Saved checkpoint (${snap.length} files)`, "ok");
  };

  const restoreCheckpoint = (cp: { label: string; files: Array<[string, string]> }) => {
    for (const [k] of Array.from(sharedBrowserShell.fs.files.entries())) {
      if (k.startsWith("/workspace/")) sharedBrowserShell.fs.deletePath(k, false);
    }
    for (const [k, v] of cp.files) sharedBrowserShell.fs.writeFile(k, v);
    refreshWorkspace();
    toast(`Restored checkpoint: ${cp.label}`, "ok");
  };

  const computeWorkspaceDiff = () => {
    if (!checkpoints.length) return "No checkpoints saved yet. Click Save in /workspace first.";
    const base = new Map(checkpoints[0].files);
    const cur = new Map<string, string>();
    for (const [k, v] of sharedBrowserShell.fs.files.entries()) {
      if (k.startsWith("/workspace/")) cur.set(k, v);
    }
    const allKeys = [...new Set([...base.keys(), ...cur.keys()])].sort();
    const parts: string[] = [];
    for (const k of allKeys) {
      const b = base.get(k) ?? "";
      const c = cur.get(k) ?? "";
      if (b === c) continue;
      const d = computeSimpleDiff(b, c);
      parts.push(`### ${k} (+${d.additions} / -${d.deletions})\n\`\`\`diff\n${d.text.slice(0, 1800)}\n\`\`\``);
    }
    return parts.length ? parts.join("\n\n") : "Workspace matches the latest checkpoint — zero uncommitted edits.";
  };

  const exportWorkspaceJson = () => {
    const files: Record<string, string> = {};
    for (const [k, v] of sharedBrowserShell.fs.files.entries()) {
      if (k.startsWith("/workspace/")) files[k] = v;
    }
    const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), files }, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "nexus-workspace.json";
    a.click();
    toast("Exported nexus-workspace.json", "ok");
  };

  const runFourQaSubagents = useCallback(async (htmlInput: string, onProgress?: (cards: SubagentCard[]) => void) => {
    const cards: SubagentCard[] = makeIdleSubagents().map((c) => ({ ...c, status: "running", summary: "Analyzing…" }));
    onProgress?.([...cards]);

    const [auditRes, mobileRes, desktopRes] = await Promise.all([
      api({ action: "qa_audit", html: htmlInput }).catch(() => null),
      runIframeSubagentProbe(htmlInput, 390, true, 2600),
      runIframeSubagentProbe(htmlInput, 1280, false, 2400)
    ]);

    const secIssues: string[] = (auditRes?.issues || [])
      .filter((i: any) => /SECRET|XSS|INLINE|TABNABBING|HTTP|LOCALSTORAGE|EVAL|URI|WRITE|SYNTAX|UNBALANCED/i.test(i.code || ""))
      .map((i: any) => `[${String(i.severity).toUpperCase()}] ${i.message}`);
    const secScore = typeof auditRes?.securityScore === "number" ? auditRes.securityScore : 80;
    cards[0] = {
      ...cards[0],
      status: secScore >= 88 && !secIssues.some((s) => s.startsWith("[ERROR]")) ? "pass" : secScore >= 60 ? "warn" : "fail",
      score: secScore,
      summary: secIssues.length ? `${secIssues.length} security/static issue(s)` : "Clean OWASP & syntax pass",
      findings: secIssues.length ? secIssues : ["Zero XSS sinks, secrets, mixed-content links, or syntax errors."]
    };

    const domFindings: string[] = [];
    if (mobileRes.errors?.length) domFindings.push(...mobileRes.errors.map((e: string) => `[ERROR] Runtime: ${e}`));
    if (mobileRes.brokenImages > 0) domFindings.push(`[ERROR] ${mobileRes.brokenImages} broken <img> asset(s) failed to load`);
    if (mobileRes.emptyLinks > 0) domFindings.push(`[WARN] ${mobileRes.emptyLinks} empty or '#' link(s)`);
    const domScore = Math.max(0, 100 - (mobileRes.errors?.length || 0) * 28 - (mobileRes.brokenImages || 0) * 20 - (mobileRes.emptyLinks || 0) * 6);
    cards[1] = {
      ...cards[1],
      status: domScore >= 90 ? "pass" : domScore >= 65 ? "warn" : "fail",
      score: domScore,
      summary: `${mobileRes.domNodes} DOM nodes · ${mobileRes.clicked}/${mobileRes.buttons} btn clicked${mobileRes.domMutated ? " · UI reacted" : ""}`,
      findings: domFindings.length ? domFindings : [`Zero runtime errors; clicked ${mobileRes.clicked} button(s) cleanly.`]
    };

    const respFindings: string[] = [];
    if (mobileRes.overflowX) respFindings.push(`[ERROR] Mobile 390px horizontal overflow (${mobileRes.scrollWidth}px > ${mobileRes.clientWidth}px)`);
    if (desktopRes.overflowX) respFindings.push(`[WARN] Desktop 1280px horizontal overflow (${desktopRes.scrollWidth}px > ${desktopRes.clientWidth}px)`);
    if (!mobileRes.hasViewport) respFindings.push(`[WARN] Missing responsive <meta name="viewport"> tag`);
    const respScore = Math.max(0, 100 - (mobileRes.overflowX ? 35 : 0) - (desktopRes.overflowX ? 20 : 0) - (!mobileRes.hasViewport ? 18 : 0));
    cards[2] = {
      ...cards[2],
      status: respScore >= 90 ? "pass" : respScore >= 65 ? "warn" : "fail",
      score: respScore,
      summary: `390px: ${mobileRes.overflowX ? "OVERFLOW" : "OK"} · 1280px: ${desktopRes.overflowX ? "OVERFLOW" : "OK"}`,
      findings: respFindings.length ? respFindings : ["Zero horizontal overflow on both 390px mobile and 1280px desktop."]
    };

    const a11yFindings: string[] = [];
    if (!mobileRes.hasLang) a11yFindings.push("[WARN] Missing <html lang=\"en\"> attribute");
    if (!mobileRes.hasMain) a11yFindings.push("[WARN] Missing semantic <main> landmark");
    if (!mobileRes.hasTitle) a11yFindings.push("[WARN] Missing non-empty <title>");
    if (!mobileRes.hasDesc) a11yFindings.push("[WARN] Missing <meta name=\"description\">");
    if (mobileRes.emptyBtns > 0) a11yFindings.push(`[WARN] ${mobileRes.emptyBtns} button(s) without text or aria-label`);
    if (mobileRes.missingAlt > 0) a11yFindings.push(`[WARN] ${mobileRes.missingAlt} image(s) missing alt text`);
    const a11yScore = Math.max(0, 100 - a11yFindings.length * 14);
    cards[3] = {
      ...cards[3],
      status: a11yScore >= 88 ? "pass" : a11yScore >= 65 ? "warn" : "fail",
      score: a11yScore,
      summary: a11yFindings.length ? `${a11yFindings.length} a11y/SEO gap(s)` : "All landmarks, labels & SEO tags OK",
      findings: a11yFindings.length ? a11yFindings : ["lang, <main>, title, meta description, buttons & alt text verified."]
    };

    onProgress?.([...cards]);
    const avgScore = Math.round((secScore + domScore + respScore + a11yScore) / 4);
    const grade = avgScore >= 95 ? "A+" : avgScore >= 88 ? "A" : avgScore >= 78 ? "B" : avgScore >= 65 ? "C" : avgScore >= 50 ? "D" : "F";
    const allFailed = cards.flatMap((c) => c.status === "pass" ? [] : c.findings.map((f) => `[${c.name}] ${f}`));
    const passed = cards.every((c) => c.status !== "fail");
    const autoFixPrompt = allFailed.length
      ? `Fix every issue reported by the 4 QA Subagents (current score ${avgScore}/100, Grade ${grade}):\n${allFailed.map((f) => `- ${f}`).join("\n")}`
      : "";
    return { cards, score: avgScore, grade, passed, autoFixPrompt };
  }, []);

  const runQaLab = async (htmlOverride?: string) => {
    const src = (htmlOverride ?? qaHtml).trim();
    if (!src) return toast("Paste HTML code or select a /workspace file", "err");
    setQaBusy(true);
    setQaOverall(null);
    setQaPreviewKey((k) => k + 1);
    const res = await runFourQaSubagents(src, (updated) => setQaCards(updated));
    setQaOverall({ score: res.score, grade: res.grade, autoFixPrompt: res.autoFixPrompt, passed: res.passed });
    setStatus((prev) => prev ? {
      ...prev,
      lastQa: { score: res.score, grade: res.grade, passed: res.passed, at: new Date().toISOString() }
    } : prev);
    setQaBusy(false);
    toast(`4 QA Subagents finished: ${res.score}/100 (${res.grade})`, res.passed ? "ok" : "err");
    void loadAll();
  };

  const runDirectSubagent = async (role: "explore" | "architect" | "reviewer" | "security", task: string) => {
    const sid = `sub_${Date.now()}_${role}`;
    setSteps((prev) => [...prev, { id: sid, stepNum: prev.length + 1, tool: "spawn_subagent", thought: `Running ${role} subagent…`, args: { role, task }, status: "running", subagentRole: role }]);
    const d = await api({ action: "nexus_agent_subagent", role, task, workspaceContext: workspaceSnapshot() });
    if (d?.code === "PREMIUM_REQUIRED") {
      setSteps((prev) => prev.map((s) => (s.id === sid ? { ...s, status: "error", observation: d.error } : s)));
      onOpenPlans();
      return;
    }
    const out = d?.output || d?.error || "No response";
    setApproxTokens((t) => t + Number(d?.approxTokens || 0));
    setSteps((prev) => prev.map((s) => (s.id === sid ? { ...s, status: d?.success ? "done" : "error", subagentMarkdown: out, observation: out.slice(0, 160) } : s)));
  };

  const handleSlashCommand = async (raw: string): Promise<boolean> => {
    const [cmd, ...rest] = raw.trim().split(/\s+/);
    const lower = cmd.toLowerCase();
    const arg = rest.join(" ");
    if (lower === "/init") {
      sharedBrowserShell.fs.writeFile("/workspace/NEXUS.md", nexusMd.trim() || DEFAULT_NEXUS_MD);
      setNexusMd(nexusMd.trim() || DEFAULT_NEXUS_MD);
      refreshWorkspace();
      setShowRulesEditor(true);
      toast("Initialized /workspace/NEXUS.md", "ok");
      setGoal("");
      return true;
    }
    if (lower === "/plan") { setPermissionMode("plan"); setGoal(""); toast("Permission mode → Plan (read-only)", "info"); return true; }
    if (lower === "/ask") { setPermissionMode("ask"); setGoal(""); toast("Permission mode → Ask", "info"); return true; }
    if (lower === "/accept-edits") { setPermissionMode("accept_edits"); setGoal(""); toast("Permission mode → Accept Edits", "info"); return true; }
    if (lower === "/auto") { setPermissionMode("auto"); setGoal(""); toast("Permission mode → Auto", "info"); return true; }
    if (lower === "/clear") {
      setSteps([]); setTodos([]); setActiveSummary(null); setCompactSummary(""); setApproxTokens(0); historyRef.current = []; setGoal("");
      toast("Session cleared", "info");
      return true;
    }
    if (lower === "/rewind") {
      if (checkpoints.length) restoreCheckpoint(checkpoints[0]);
      else toast("No checkpoint saved yet", "err");
      setGoal("");
      return true;
    }
    if (lower === "/diff") {
      setActiveSummary({ summary: computeWorkspaceDiff(), checklist: [] });
      setGoal("");
      return true;
    }
    if (lower === "/qa") {
      setTab("qa");
      setGoal("");
      void runQaLab();
      return true;
    }
    if (lower === "/review") {
      setGoal("");
      await Promise.all([
        runDirectSubagent("reviewer", arg || "Review all /workspace files for bugs, edge cases, and maintainability."),
        runDirectSubagent("security", arg || "Audit all /workspace files for XSS, secrets, injection, and CSP hygiene.")
      ]);
      return true;
    }
    if (lower === "/compact") {
      setGoal("");
      const d = await api({ action: "nexus_agent_compact", history: historyRef.current });
      if (d?.success) {
        setCompactSummary(d.summary);
        historyRef.current = [];
        toast(`Compacted context (saved ~${d.savedTokens || 0} tokens)`, "ok");
      } else {
        toast(d?.error || "Compact unavailable", "err");
      }
      return true;
    }
    if (lower === "/cost") {
      setActiveSummary({
        summary: `### Session Metrics\n- **Steps run:** ${steps.length}\n- **Approx tokens:** ~${approxTokens.toLocaleString()}\n- **Runs used today:** ${status?.isAdmin ? "Unlimited (Admin)" : `${status?.runsUsedToday ?? 0} / ${status?.runsPerDay ?? 0}`}\n- **Permission mode:** \`${permissionMode}\`\n- **Active todos:** ${todos.filter((t) => t.status !== "completed").length} open / ${todos.length} total`,
        checklist: []
      });
      setGoal("");
      return true;
    }
    if (lower === "/help") {
      setActiveSummary({
        summary: `### NEXUS Agent Commands\n${SLASH_COMMANDS.map((c) => `- \`${c.cmd}\` — ${c.desc}`).join("\n")}`,
        checklist: []
      });
      setGoal("");
      return true;
    }
    return false;
  };

  const waitForApproval = (): Promise<boolean> => new Promise((resolve) => { approvalResolverRef.current = resolve; });
  const waitForAnswer = (): Promise<string> => new Promise((resolve) => { answerResolverRef.current = resolve; });

  const runAgentLoop = async (overrideGoal?: string) => {
    const activeGoal = (overrideGoal ?? goal).trim();
    if (!activeGoal) return toast("Describe the task or type /help", "err");
    if (activeGoal.startsWith("/") && await handleSlashCommand(activeGoal)) return;
    if (running) return;

    await sharedBrowserShell.init();
    saveCheckpoint(`Before: ${activeGoal.slice(0, 26)}`);
    stopRef.current = false;
    setRunning(true);
    setSteps([]);
    setActiveSummary(null);
    historyRef.current = [];
    let currentTodos = [...todos];
    let sessionTokens = approxTokens;
    let lastQaScore: number | null = null;
    let finalSum = "";
    let finalChk: string[] = [];

    const maxLoop = Math.max(1, Math.min(status?.maxSteps || 10, 18));
    const attachedPayload = pinnedFiles
      .map((p) => ({ path: p, content: sharedBrowserShell.fs.readFile(p) || "" }))
      .filter((f) => f.content);

    try {
      for (let i = 0; i < maxLoop; i++) {
        if (stopRef.current) {
          toast("Agent loop stopped", "info");
          break;
        }
        const filesSnapshot = Array.from(sharedBrowserShell.fs.files.entries())
          .filter(([p]) => p.startsWith("/workspace/"))
          .map(([path, content]) => ({ path, size: content.length }));

        let res: any;
        try {
          res = await api({
            action: "nexus_agent_step",
            goal: activeGoal,
            mode,
            permissionMode,
            stepIndex: i,
            files: filesSnapshot,
            attachedFiles: attachedPayload,
            projectInstructions: nexusMd,
            connectedApps,
            todos: currentTodos,
            compactSummary,
            history: historyRef.current
          });
        } catch (err: any) {
          if (err?.status === 403 || err?.payload?.code === "PREMIUM_REQUIRED") {
            toast(err?.message || "Upgrade to Go, Pro, or Ultra to run autonomous loops", "err");
            onOpenPlans();
            return;
          }
          toast(err?.message || "Network error during agent step", "err");
          break;
        }

        if (res?.code === "PREMIUM_REQUIRED" || res?.status === 403) {
          toast(res?.error || "Upgrade to Go, Pro, or Ultra to run autonomous loops", "err");
          onOpenPlans();
          return;
        }
        if (!res?.success || !res?.decision) {
          toast(res?.error || "Agent step failed", "err");
          break;
        }

        sessionTokens += Number(res.approxTokens || 0);
        setApproxTokens(sessionTokens);

        const { tool, thought, args } = res.decision;
        const stepId = `st_${Date.now()}_${i}`;
        setSteps((prev) => [...prev, { id: stepId, stepNum: i + 1, tool, thought, args: args || {}, status: "running" }]);

        let observation = "";
        if (tool === "list_files") {
          const list = Array.from(sharedBrowserShell.fs.files.entries())
            .filter(([p]) => p.startsWith("/workspace/"))
            .map(([p, c]) => `${p} (${c.length}B)`);
          observation = list.length ? `Files:\n${list.join("\n")}` : "/workspace is empty.";
          setSteps((prev) => prev.map((s) => (s.id === stepId ? { ...s, status: "done", observation } : s)));
        } else if (tool === "glob_files") {
          const pat = String(args?.pattern || "*");
          const matches = Array.from(sharedBrowserShell.fs.files.keys()).filter((p) => p.startsWith("/workspace/") && globMatch(p, pat));
          observation = matches.length ? `Matches (${matches.length}):\n${matches.join("\n")}` : `No files matched "${pat}".`;
          setSteps((prev) => prev.map((s) => (s.id === stepId ? { ...s, status: "done", observation } : s)));
        } else if (tool === "grep_search") {
          const q = String(args?.query || "");
          const cs = Boolean(args?.caseSensitive);
          const target = args?.path ? String(args.path) : "/workspace/";
          const hits: string[] = [];
          for (const [p, c] of sharedBrowserShell.fs.files.entries()) {
            if (!p.startsWith(target)) continue;
            const lines = c.split("\n");
            for (let li = 0; li < lines.length && hits.length < 40; li++) {
              const hay = cs ? lines[li] : lines[li].toLowerCase();
              const needle = cs ? q : q.toLowerCase();
              if (needle && hay.includes(needle)) hits.push(`${p}:${li + 1}: ${lines[li].trim().slice(0, 140)}`);
            }
          }
          observation = hits.length ? hits.join("\n") : `No matches for "${q}".`;
          setSteps((prev) => prev.map((s) => (s.id === stepId ? { ...s, status: "done", observation } : s)));
        } else if (tool === "read_file") {
          const fp = String(args?.path || "/workspace/index.html");
          const content = sharedBrowserShell.fs.readFile(fp);
          if (content != null) {
            const allLines = content.split("\n");
            const sL = Math.max(1, Number(args?.startLine || 1));
            const eL = Math.min(allLines.length, Number(args?.endLine || allLines.length));
            const numbered = allLines.slice(sL - 1, eL).map((ln, idx) => `${sL + idx}: ${ln}`).join("\n");
            observation = numbered.slice(0, 6500);
            setSteps((prev) => prev.map((s) => (s.id === stepId ? { ...s, status: "done", observation: `Read lines ${sL}–${eL} (${content.length}B) from ${fp}` } : s)));
          } else {
            observation = `File not found: ${fp}`;
            setSteps((prev) => prev.map((s) => (s.id === stepId ? { ...s, status: "error", observation } : s)));
          }
        } else if (tool === "write_file" || tool === "edit_file") {
          const fp = String(args?.path || "/workspace/index.html");
          const prevContent = sharedBrowserShell.fs.readFile(fp);
          const existed = prevContent != null;
          let nextContent = "";
          if (tool === "edit_file") {
            const oldStr = String(args?.oldString || "");
            const newStr = String(args?.newString || "");
            if (!existed || !oldStr || !(prevContent || "").includes(oldStr)) {
              observation = !existed ? `Cannot edit missing file: ${fp}` : `oldString not found in ${fp}. Read the file again and match exact lines.`;
              setSteps((prev) => prev.map((s) => (s.id === stepId ? { ...s, status: "error", observation } : s)));
              historyRef.current.push({ tool, args, observation });
              continue;
            }
            nextContent = (prevContent || "").replace(oldStr, () => newStr);
          } else {
            nextContent = String(args?.content || "");
          }
          const preHookIssues: string[] = [];
          if (secretGuardHook && /(?:sk-[a-zA-Z0-9]{18,}|tvly-[a-zA-Z0-9]{12,}|AIza[0-9A-Za-z_-]{20,}|ghp_[a-zA-Z0-9]{20,}|xoxb-[0-9A-Za-z-]{20,})/.test(nextContent)) {
            preHookIssues.push("PreEdit Secret Guard blocked a potential hardcoded API key/token. Use environment variables or secrets instead.");
          }
          if (xssGuardHook && /\.html?$/i.test(fp) && (/\.innerHTML\s*[+]?=\s*[^"'`]*[+$]/i.test(nextContent) || /\beval\s*\(/.test(nextContent))) {
            preHookIssues.push("PreEdit XSS Guard flagged unsafe innerHTML concatenation or eval(). Use textContent or safe DOM APIs.");
          }
          if (preHookIssues.length) {
            observation = `[Lifecycle Hook Blocked]\n${preHookIssues.join("\n")}\nRevise the edit cleanly before retrying.`;
            setSteps((prev) => prev.map((s) => (s.id === stepId ? { ...s, status: "error", observation } : s)));
            historyRef.current.push({ tool, args, observation });
            continue;
          }
          const diff = computeSimpleDiff(prevContent || "", nextContent);
          let approved = permissionMode === "accept_edits" || permissionMode === "auto";
          if (!approved) {
            setSteps((prev) => prev.map((s) => (s.id === stepId ? { ...s, status: "awaiting_approval", diff, observation: `Approve ${tool} on ${fp}?` } : s)));
            approved = await waitForApproval();
          }
          if (!approved || stopRef.current) {
            observation = `User skipped ${tool} on ${fp}.`;
            setSteps((prev) => prev.map((s) => (s.id === stepId ? { ...s, status: "skipped", observation } : s)));
          } else {
            sharedBrowserShell.fs.writeFile(fp, nextContent);
            refreshWorkspace();
            observation = `Applied ${tool} to ${fp} (+${diff.additions} / -${diff.deletions}).`;
            if (/\.json$/i.test(fp)) {
              try {
                JSON.parse(nextContent);
                observation += "\n[PostEdit Hook] JSON syntax OK.";
              } catch (jErr: any) {
                observation += `\n[PostEdit Hook WARN] Invalid JSON syntax: ${jErr?.message || "parse error"}. Fix before finishing!`;
              }
            }
            setSteps((prev) => prev.map((s) => (s.id === stepId ? { ...s, status: "done", observation, diff, previousContent: prevContent, fileExistedBefore: existed } : s)));
            if (autoQaHook && /\.html?$/i.test(fp)) {
              const qaRes = await runFourQaSubagents(nextContent);
              lastQaScore = qaRes.score;
              observation += `\n[Auto-QA Hook] Score ${qaRes.score}/100 (${qaRes.grade})${qaRes.passed ? " PASS" : " — issues found"}`;
            }
          }
        } else if (tool === "todo_write") {
          const nextTodos: TodoItem[] = Array.isArray(args?.todos) ? args.todos : [];
          currentTodos = nextTodos;
          setTodos(nextTodos);
          observation = `Updated todo plan (${nextTodos.filter((t) => t.status === "completed").length}/${nextTodos.length} completed).`;
          setSteps((prev) => prev.map((s) => (s.id === stepId ? { ...s, status: "done", observation } : s)));
        } else if (tool === "run_command") {
          const cmd = String(args?.command || "ls -la /workspace");
          let approved = permissionMode === "auto";
          if (!approved) {
            setSteps((prev) => prev.map((s) => (s.id === stepId ? { ...s, status: "awaiting_approval", observation: `Approve shell command: ${cmd}` } : s)));
            approved = await waitForApproval();
          }
          if (!approved || stopRef.current) {
            observation = "User skipped this command.";
            setSteps((prev) => prev.map((s) => (s.id === stepId ? { ...s, status: "skipped", observation } : s)));
          } else {
            setSteps((prev) => prev.map((s) => (s.id === stepId ? { ...s, status: "running", observation: `Executing: ${cmd}` } : s)));
            try {
              const shellRes = await sharedBrowserShell.exec(cmd);
              const combined = [shellRes.stdout, shellRes.stderr].filter(Boolean).join("\n").trim() || "(no output)";
              observation = `Exit code ${shellRes.exitCode}:\n${combined.slice(0, 2200)}`;
              setSteps((prev) => prev.map((s) => (s.id === stepId ? { ...s, status: shellRes.exitCode === 0 ? "done" : "error", observation } : s)));
              refreshWorkspace();
            } catch (e: any) {
              observation = `Command error: ${e?.message || "failed"}`;
              setSteps((prev) => prev.map((s) => (s.id === stepId ? { ...s, status: "error", observation } : s)));
            }
          }
        } else if (tool === "web_search") {
          const q = String(args?.query || activeGoal);
          const sr = await api({ action: "web_search", query: q }).catch(() => null);
          const results = Array.isArray(sr?.results || sr?.sources) ? (sr.results || sr.sources).slice(0, 5) : [];
          observation = results.length
            ? results.map((r: any, idx: number) => `${idx + 1}. ${r.title} (${r.url})\n${String(r.snippet || "").slice(0, 180)}`).join("\n\n")
            : "No web results returned.";
          setSteps((prev) => prev.map((s) => (s.id === stepId ? { ...s, status: "done", observation: `Found ${results.length} sources for "${q}"`, sources: results } : s)));
        } else if (tool === "web_fetch") {
          const u = String(args?.url || "");
          const fr = await api({ action: "web_fetch", url: u, purpose: args?.purpose }).catch(() => null);
          observation = fr?.content ? String(fr.content).slice(0, 3500) : `Fetch failed: ${fr?.error || "unavailable"}`;
          setSteps((prev) => prev.map((s) => (s.id === stepId ? { ...s, status: fr?.success ? "done" : "error", observation: fr?.success ? `Read ${fr.content.length} chars from ${u}` : observation } : s)));
        } else if (tool === "spawn_subagent") {
          const role = String(args?.role || "explore");
          const task = String(args?.task || activeGoal);
          const sub = await api({ action: "nexus_agent_subagent", role, task, workspaceContext: workspaceSnapshot() }).catch((e: any) => ({ success: false, error: e?.message || "Subagent error" }));
          const out = sub?.output || sub?.error || "Subagent returned empty response.";
          sessionTokens += Number(sub?.approxTokens || 0);
          setApproxTokens(sessionTokens);
          observation = `[Subagent ${role}]\n${out.slice(0, 2200)}`;
          setSteps((prev) => prev.map((s) => (s.id === stepId ? { ...s, status: sub?.success ? "done" : "error", subagentRole: role, subagentMarkdown: out, observation: out.slice(0, 140) } : s)));
        } else if (tool === "ask_user") {
          const question = String(args?.question || "Choose how to continue:");
          const options = Array.isArray(args?.options) ? args.options : ["Continue", "Show plan first"];
          setSteps((prev) => prev.map((s) => (s.id === stepId ? { ...s, status: "awaiting_answer", question, options } : s)));
          const ans = await waitForAnswer();
          setCustomAnswer("");
          observation = `User answered: ${ans}`;
          setSteps((prev) => prev.map((s) => (s.id === stepId ? { ...s, status: "done", observation } : s)));
        } else if (tool === "mcp_call") {
          const rawConn = String(args?.connector || "");
          const connector = rawConn.startsWith("custom:") ? `custom/${rawConn.slice(7)}` : rawConn;
          const tName = String(args?.tool || "");
          const tArgs = args?.arguments || {};
          const isDestructive = /\b(delete|remove|drop|destroy|revoke|purge|send|post|publish|create_release|merge)\b/i.test(tName);
          let approved = permissionMode === "auto" && !isDestructive;
          if (!approved) {
            setSteps((prev) => prev.map((s) => (s.id === stepId ? { ...s, status: "awaiting_approval", observation: `Approve MCP ${connector}.${tName}` } : s)));
            approved = await waitForApproval();
          }
          if (!approved || stopRef.current) {
            observation = `Skipped MCP call ${connector}.${tName}`;
            setSteps((prev) => prev.map((s) => (s.id === stepId ? { ...s, status: "skipped", observation } : s)));
          } else {
            const mr = await api({ action: "mcp_tools_call", connector, name: tName, arguments: tArgs }).catch((e: any) => ({ success: false, isError: true, error: e?.message || "MCP call failed" }));
            observation = String(mr?.normalized?.text || mr?.error || JSON.stringify(mr?.data || mr)).slice(0, 2000);
            setSteps((prev) => prev.map((s) => (s.id === stepId ? { ...s, status: mr?.success !== false && !mr?.isError ? "done" : "error", observation } : s)));
          }
        } else if (tool === "qa_test_subagents") {
          const fp = String(args?.path || "/workspace/index.html");
          const html = sharedBrowserShell.fs.readFile(fp) || qaHtml;
          const qaRes = await runFourQaSubagents(html, (cards) => {
            setSteps((prev) => prev.map((s) => (s.id === stepId ? { ...s, qaCards: cards } : s)));
          });
          lastQaScore = qaRes.score;
          observation = `QA Subagents Score: ${qaRes.score}/100 (${qaRes.grade}). Passed: ${qaRes.passed}.\n${qaRes.cards.map((c) => `- ${c.name}: ${c.status.toUpperCase()} (${c.score}) — ${c.findings.join("; ")}`).join("\n")}`;
          setSteps((prev) => prev.map((s) => (s.id === stepId ? { ...s, status: qaRes.passed ? "done" : "error", observation: `${qaRes.score}/100 (${qaRes.grade})`, qaScore: qaRes.score, qaGrade: qaRes.grade, qaCards: qaRes.cards } : s)));
        } else if (tool === "finish") {
          finalSum = String(args?.summary || "Agent task complete.");
          finalChk = Array.isArray(args?.checklist) ? args.checklist : [];
          setActiveSummary({ summary: finalSum, checklist: finalChk });
          setSteps((prev) => prev.map((s) => (s.id === stepId ? { ...s, status: "done", observation: finalSum } : s)));
          toast("NEXUS Agent finished task", "ok");
          break;
        }

        historyRef.current.push({ tool, args, observation });
        if (res.done) break;
      }
    } finally {
      setRunning(false);
    }
    // Persist completed interactive loop session cleanly (zero KV.list())
    if (historyRef.current.length || finalSum) {
      await api({
        action: "nexus_agent_session_save",
        title: activeGoal.slice(0, 68),
        goal: activeGoal,
        mode,
        permissionMode,
        summary: finalSum,
        checklist: finalChk,
        todos: currentTodos,
        qaScore: lastQaScore,
        approxTokens: sessionTokens,
        steps: historyRef.current.slice(0, 20).map((h) => ({ tool: h.tool, args: h.args, observation: String(h.observation || "").slice(0, 400) }))
      }).catch(() => {});
    }
    void loadAll();
  };

  const resumeSavedSession = async (id: string) => {
    const d = await api({ action: "nexus_agent_session_get", id });
    if (!d?.success || !d?.session) return toast("Could not load session", "err");
    const s = d.session;
    setGoal(s.goal || "");
    if (s.mode) setMode(s.mode);
    if (s.permissionMode) setPermissionMode(s.permissionMode);
    if (Array.isArray(s.todos)) setTodos(s.todos);
    if (s.summary) setActiveSummary({ summary: s.summary, checklist: Array.isArray(s.checklist) ? s.checklist : [] });
    if (Array.isArray(s.steps)) {
      setSteps(s.steps.map((st: any, idx: number) => ({
        id: `loaded_${idx}`,
        stepNum: idx + 1,
        tool: st.tool || "step",
        thought: "",
        args: st.args || {},
        status: "done",
        observation: st.observation || ""
      })));
    }
    toast(`Loaded session: ${s.title}`, "ok");
  };

  const revertStepFile = (st: TimelineStep) => {
    const fp = String(st.args?.path || "");
    if (!fp) return;
    if (st.fileExistedBefore && st.previousContent != null) {
      sharedBrowserShell.fs.writeFile(fp, st.previousContent);
    } else {
      sharedBrowserShell.fs.deletePath(fp, false);
    }
    refreshWorkspace();
    setSteps((prev) => prev.map((s) => (s.id === st.id ? { ...s, reverted: true } : s)));
    toast(`Reverted ${fp}`, "info");
  };

  const createCloudBot = async () => {
    if (!bName.trim() || !bGoal.trim()) return toast("Bot name and mission required", "err");
    setBotBusy("create");
    const d = await api({
      action: "nexus_agent_bot_create",
      name: bName.trim(),
      goal: bGoal.trim(),
      schedule: bSchedule,
      spendCapInr: Number(bCap) || 0,
      toolScopes: bScopes
    });
    setBotBusy(null);
    if (d?.code === "PREMIUM_REQUIRED") {
      toast(d?.error || "Upgrade to unlock Cloud Bots", "err");
      onOpenPlans();
      return;
    }
    if (!d?.success) return toast(d?.error || "Could not create bot", "err");
    toast(`Cloud Bot "${bName.trim()}" deployed`, "ok");
    setBName("");
    setBGoal("");
    void loadAll();
  };

  const loadWorkspaceIntoQa = (fp: string) => {
    const content = sharedBrowserShell.fs.readFile(fp);
    if (content != null) {
      setQaPath(fp);
      setQaHtml(content);
      setTab("qa");
      toast(`Loaded ${fp} into QA Lab`, "ok");
    }
  };

  const togglePinFile = (fp: string) => {
    setPinnedFiles((prev) => prev.includes(fp) ? prev.filter((x) => x !== fp) : [...prev, fp].slice(-5));
  };

  const diffCheckpoint = (cp: { id: string; label: string; files: Array<[string, string]> }) => {
    const snapMap = new Map<string, string>(cp.files);
    const liveMap = new Map<string, string>();
    for (const [p, c] of sharedBrowserShell.fs.files.entries()) {
      if (p.startsWith("/workspace/")) liveMap.set(p, c);
    }
    const allPaths = Array.from(new Set([...snapMap.keys(), ...liveMap.keys()])).sort();
    const sections: string[] = [];
    for (const p of allPaths) {
      const a = snapMap.get(p) ?? "";
      const b = liveMap.get(p) ?? "";
      if (a === b) continue;
      const d = computeSimpleDiff(a, b);
      sections.push(`#### \`${p}\` (+${d.additions} / -${d.deletions})\n\`\`\`diff\n${d.text.slice(0, 1600)}\n\`\`\``);
    }
    setActiveSummary({
      summary: sections.length
        ? `### Diff vs Checkpoint: ${cp.label}\n\n${sections.join("\n\n")}`
        : `### Diff vs Checkpoint: ${cp.label}\n\nWorkspace matches this checkpoint cleanly (no changes).`,
      checklist: []
    });
    setTab("studio");
    toast(sections.length ? `Showing diff for ${sections.length} changed file(s)` : "No changes since checkpoint", "info");
  };

  const openGitHubPrModal = async () => {
    setGhOpen(true);
    setGhResult(null);
    if (!ghRepos.length) {
      const d = await api({ action: "mcp_tools_call", connector: "github", name: "github_list_repositories", arguments: { per_page: 20 } }).catch(() => null);
      const list = Array.isArray(d?.data) ? d.data : (Array.isArray(d?.raw?.content) ? (() => {
        try { return JSON.parse(d.raw.content[0]?.text || "[]"); } catch { return []; }
      })() : []);
      if (Array.isArray(list) && list.length) {
        const mapped = list.filter((r: any) => r?.full_name).map((r: any) => ({ full_name: String(r.full_name), default_branch: String(r.default_branch || "main") }));
        setGhRepos(mapped);
        if (!ghRepo && mapped[0]) {
          setGhRepo(mapped[0].full_name);
          setGhBase(mapped[0].default_branch || "main");
        }
      }
    }
  };

  const pushWorkspaceAsPr = async () => {
    const parts = ghRepo.trim().split("/");
    if (parts.length !== 2 || !parts[0] || !parts[1]) return toast("Enter repo as owner/repo", "err");
    const [owner, repo] = parts;
    const filesToPush = Array.from(sharedBrowserShell.fs.files.entries()).filter(([p]) => p.startsWith("/workspace/"));
    if (!filesToPush.length) return toast("/workspace is empty — load or create a file first", "err");
    const branch = ghBranch.trim() || `nexus/agent-${Date.now().toString(36).slice(-5)}`;
    setGhBusy(true);
    setGhResult(null);
    try {
      const br = await api({ action: "mcp_tools_call", connector: "github", name: "github_create_branch", arguments: { owner, repo, branch, from_branch: ghBase.trim() || "main" } });
      if (br?.success === false || br?.isError) {
        setGhResult({ ok: false, message: br?.normalized?.text || br?.error || "Could not create branch. Connect GitHub in Connect Apps first." });
        return;
      }
      let committed = 0;
      for (const [fullPath, content] of filesToPush.slice(0, 8)) {
        const relPath = fullPath.replace(/^\/workspace\//, "");
        let existingSha: string | undefined;
        const gf = await api({ action: "mcp_tools_call", connector: "github", name: "github_get_file", arguments: { owner, repo, path: relPath, ref: branch } }).catch(() => null);
        const gfSha = gf?.data?.sha;
        if (typeof gfSha === "string") existingSha = gfSha;
        const up = await api({
          action: "mcp_tools_call",
          connector: "github",
          name: "github_create_or_update_file",
          arguments: { owner, repo, path: relPath, content, message: ghTitle.trim() || `Update ${relPath}`, branch, ...(existingSha ? { sha: existingSha } : {}) }
        });
        if (up?.success !== false && !up?.isError) committed++;
      }
      if (committed === 0) {
        setGhResult({ ok: false, message: "No files could be committed — verify GitHub write scope & repo permissions." });
        return;
      }
      const pr = await api({
        action: "mcp_tools_call",
        connector: "github",
        name: "github_create_pull_request",
        arguments: { owner, repo, title: ghTitle.trim() || "Updates from NEXUS Agent", head: branch, base: ghBase.trim() || "main", body: `${ghBody.trim()}\n\nCommitted ${committed} file(s) from \`/workspace\`.` }
      });
      const prUrl = pr?.data?.url || pr?.data?.html_url || "";
      if (pr?.success !== false && !pr?.isError) {
        setGhResult({ ok: true, url: prUrl, message: `Opened PR on ${owner}/${repo} (${branch} → ${ghBase}) with ${committed} file(s).` });
        toast("GitHub Pull Request opened!", "ok");
      } else {
        setGhResult({ ok: true, message: `Committed ${committed} file(s) to branch "${branch}" (PR step: ${pr?.normalized?.text || pr?.error || "check repo"}).` });
        toast(`Committed ${committed} file(s) to ${branch}`, "ok");
      }
    } catch (e: any) {
      setGhResult({ ok: false, message: e?.message || "GitHub PR workflow failed" });
    } finally {
      setGhBusy(false);
    }
  };

  return (
    <div className="nx-page">
      <div className="nx-page-inner" style={{ maxWidth: 1260 }}>
        <div className="nx-page-header" style={{ flexWrap: "wrap", gap: 10 }}>
          <div>
            <h1 className="nx-page-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <AgentComputerIcon size={22} className="nx-agent-title-icon" /> NEXUS Agent
              <span className={`nx-badge${isLocked ? "" : " accent"}`}>
                {status?.isAdmin ? "ADMIN" : (status?.planName || quota?.plan || "FREE PREVIEW").toUpperCase()}
              </span>
            </h1>
            <p className="nx-page-desc">
              Full-stack autonomous coding studio — 14 live tools, lifecycle hooks, surgical diffs, subagents, 4 QA runners, GitHub PR push &amp; Cloud Bots.
            </p>
          </div>
          <div className="nx-row" style={{ gap: 6, flexWrap: "wrap" }}>
            <button className="nx-btn sm primary" onClick={() => setCliOpen(true)} title="Download & install NEXUS Agent CLI in Termux, Linux, macOS, or Windows">
              <Terminal size={13} /> Install CLI
            </button>
            <button className="nx-btn sm" onClick={() => void openGitHubPrModal()} title="Create branch, commit /workspace files & open GitHub PR">
              <GitCompare size={13} /> Push PR
            </button>
            <button className="nx-btn sm" onClick={exportWorkspaceJson} title="Download /workspace bundle">
              <Download size={13} /> Export
            </button>
            {isLocked && (
              <button className="nx-btn primary sm" onClick={onOpenPlans}>
                <Crown size={14} /> Upgrade Plan
              </button>
            )}
          </div>
        </div>

        {/* Live Metrics Strip */}
        <div className="nx-panel" style={{ padding: "11px 16px" }}>
          <div className="nx-row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 12 }}>
            <div className="nx-row" style={{ gap: 16, flexWrap: "wrap", fontSize: 12.5 }}>
              <span><span className="nx-muted">Runs Today:</span> <strong>{status?.isAdmin ? "Unlimited" : `${status?.runsUsedToday ?? 0} / ${status?.runsPerDay ?? 0}`}</strong></span>
              <span><span className="nx-muted">Max Steps:</span> <strong>{status?.maxSteps ?? 0}</strong></span>
              <span><span className="nx-muted">Mode:</span> <strong style={{ textTransform: "capitalize" }}>{permissionMode.replace("_", " ")}</strong></span>
              <span><span className="nx-muted">Tokens:</span> <strong>~{approxTokens.toLocaleString()}</strong></span>
              <span><span className="nx-muted">Cloud Bots:</span> <strong>{status?.isAdmin ? `${status?.persistentBotCount ?? 0} / ∞` : `${status?.persistentBotCount ?? 0} / ${status?.persistentBots ?? 0}`}</strong></span>
              <span>
                <span className="nx-muted">Last QA:</span>{" "}
                <strong style={{ color: scoreColor(status?.lastQa?.score ?? null) }}>
                  {status?.lastQa ? `${status.lastQa.score}/100 (${status.lastQa.grade})` : "—"}
                </strong>
              </span>
            </div>
            <div className="nx-row" style={{ gap: 6, flexWrap: "wrap" }}>
              <button
                className={`nx-chip${autoQaHook ? " active" : ""}`}
                title="Automatically run 4 QA subagents after HTML edits"
                onClick={() => setAutoQaHook((v) => !v)}
              >
                <Zap size={11} /> Auto-QA {autoQaHook ? "ON" : "OFF"}
              </button>
              <button
                className={`nx-chip${secretGuardHook ? " active" : ""}`}
                title="PreEdit Hook: block hardcoded API keys & secrets before saving"
                onClick={() => setSecretGuardHook((v) => !v)}
              >
                <ShieldCheck size={11} /> Secret Guard
              </button>
              <button
                className={`nx-chip${xssGuardHook ? " active" : ""}`}
                title="PreEdit Hook: block unsafe innerHTML & eval() sinks before saving"
                onClick={() => setXssGuardHook((v) => !v)}
              >
                <ShieldAlert size={11} /> XSS Guard
              </button>
              <button className="nx-btn sm" onClick={() => { refreshWorkspace(); void loadAll(); }}><RefreshCw size={12} /> Sync</button>
            </div>
          </div>
        </div>

        <div className="nx-subtabs">
          <button className={`nx-subtab${tab === "studio" ? " active" : ""}`} onClick={() => setTab("studio")}>Agent Studio</button>
          <button className={`nx-subtab${tab === "qa" ? " active" : ""}`} onClick={() => setTab("qa")}>QA Subagents (4)</button>
          <button className={`nx-subtab${tab === "bots" ? " active" : ""}`} onClick={() => setTab("bots")}>Cloud Bots ({bots.length})</button>
        </div>

        {/* ── TAB 1: FULL-PARITY AGENT STUDIO ── */}
        {tab === "studio" && (
          <div className="nx-agent-shell">
            {/* Left Rail: /workspace, NEXUS.md, Templates, Checkpoints, Sessions */}
            <aside className="nx-agent-rail">
              <div className="nx-panel" style={{ gap: 8 }}>
                <div className="nx-row" style={{ justifyContent: "space-between" }}>
                  <strong style={{ fontSize: 13, display: "flex", alignItems: "center", gap: 6 }}>
                    <FolderOpen size={14} color="var(--accent)" /> /workspace ({wsFiles.length})
                  </strong>
                  <div className="nx-row-nowrap" style={{ gap: 4 }}>
                    <button className="nx-chip" style={{ padding: "2px 7px", fontSize: 11 }} onClick={() => setShowRulesEditor((v) => !v)} title="Edit NEXUS.md project rules">
                      NEXUS.md
                    </button>
                    <button className="nx-chip" style={{ padding: "2px 7px", fontSize: 11 }} onClick={() => saveCheckpoint()}>
                      <History size={11} /> Save
                    </button>
                  </div>
                </div>

                {showRulesEditor && (
                  <div className="nx-col" style={{ gap: 6, padding: 8, borderRadius: 10, border: "1px solid var(--accent-border)", background: "var(--bg-app)" }}>
                    <div className="nx-row" style={{ justifyContent: "space-between" }}>
                      <strong style={{ fontSize: 11.5 }}>NEXUS.md Project Rules</strong>
                      <button
                        className="nx-chip active"
                        style={{ padding: "2px 7px", fontSize: 10.5 }}
                        onClick={() => {
                          sharedBrowserShell.fs.writeFile("/workspace/NEXUS.md", nexusMd || DEFAULT_NEXUS_MD);
                          refreshWorkspace();
                          toast("Saved /workspace/NEXUS.md", "ok");
                        }}
                      >
                        Save
                      </button>
                    </div>
                    <textarea
                      className="nx-input nx-schema-json"
                      rows={4}
                      value={nexusMd}
                      onChange={(e) => setNexusMd(e.target.value)}
                      placeholder={DEFAULT_NEXUS_MD}
                    />
                  </div>
                )}

                <div className="nx-row-nowrap" style={{ gap: 5 }}>
                  <input
                    className="nx-input"
                    style={{ fontSize: 12, padding: "6px 8px" }}
                    placeholder="app.html"
                    value={newFileName}
                    onChange={(e) => setNewFileName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && newFileName.trim()) {
                        const fp = `/workspace/${newFileName.trim().replace(/^\/+/, "")}`;
                        sharedBrowserShell.fs.writeFile(fp, fp.endsWith(".html") ? SAMPLE_CLEAN_HTML : "// Created in NEXUS Agent\n");
                        setNewFileName("");
                        refreshWorkspace();
                        toast(`Created ${fp}`, "ok");
                      }
                    }}
                  />
                  <button
                    className="nx-icon-btn"
                    title="Create file"
                    onClick={() => {
                      if (!newFileName.trim()) return;
                      const fp = `/workspace/${newFileName.trim().replace(/^\/+/, "")}`;
                      sharedBrowserShell.fs.writeFile(fp, fp.endsWith(".html") ? SAMPLE_CLEAN_HTML : "// Created in NEXUS Agent\n");
                      setNewFileName("");
                      refreshWorkspace();
                      toast(`Created ${fp}`, "ok");
                    }}
                  >
                    <FilePlus2 size={14} />
                  </button>
                </div>

                <div className="nx-col" style={{ gap: 4, maxHeight: 220, overflowY: "auto" }}>
                  {wsFiles.map((f) => {
                    const isPinned = pinnedFiles.includes(f.path);
                    return (
                      <div key={f.path} className="nx-agent-file-row">
                        <button
                          type="button"
                          className="nx-agent-file-btn"
                          onClick={() => {
                            const content = sharedBrowserShell.fs.readFile(f.path) || "";
                            const ext = f.path.split(".").pop() || "txt";
                            onOpenArtifact({
                              id: f.path,
                              title: f.path.split("/").pop() || f.path,
                              kind: /\.html?$/i.test(f.path) ? "html" : /\.svg$/i.test(f.path) ? "svg" : /\.md$/i.test(f.path) ? "markdown" : "code",
                              language: ext,
                              content
                            });
                          }}
                        >
                          <FileCode2 size={13} />
                          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {f.path.replace("/workspace/", "")}
                          </span>
                        </button>
                        <button
                          className="nx-icon-btn"
                          title={isPinned ? "Unpin @file context" : "Pin as @file context"}
                          style={{ color: isPinned ? "var(--accent)" : undefined, fontSize: 11, fontWeight: 700 }}
                          onClick={() => togglePinFile(f.path)}
                        >
                          @
                        </button>
                        {/\.html?$/i.test(f.path) && (
                          <button className="nx-icon-btn" title="Run QA Subagents on file" onClick={() => loadWorkspaceIntoQa(f.path)}>
                            <ShieldCheck size={12} />
                          </button>
                        )}
                        <button
                          className="nx-icon-btn"
                          title="Delete file"
                          onClick={() => {
                            sharedBrowserShell.fs.deletePath(f.path, false);
                            setPinnedFiles((p) => p.filter((x) => x !== f.path));
                            refreshWorkspace();
                          }}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    );
                  })}
                  {!wsFiles.length && <div className="nx-muted" style={{ fontSize: 12 }}>No files yet — pick a starter template below.</div>}
                </div>

                <div className="nx-tools-divider" />
                <div className="nx-muted" style={{ fontSize: 11.2, fontWeight: 600 }}>Quick Templates</div>
                <div className="nx-col" style={{ gap: 5 }}>
                  {TEMPLATE_FILES.map((t) => (
                    <button
                      key={t.id}
                      className="nx-chip"
                      style={{ justifyContent: "flex-start", fontSize: 11.5 }}
                      onClick={() => {
                        sharedBrowserShell.fs.writeFile(t.path, t.content);
                        refreshWorkspace();
                        setQaPath(t.path);
                        setQaHtml(t.content);
                        toast(`Loaded template → ${t.path}`, "ok");
                      }}
                    >
                      <Plus size={11} /> {t.label}
                    </button>
                  ))}
                </div>
              </div>

              {todos.length > 0 && (
                <div className="nx-panel" style={{ gap: 6 }}>
                  <strong style={{ fontSize: 12.5, display: "flex", alignItems: "center", gap: 6 }}>
                    <ListChecks size={14} color="var(--accent)" /> Plan Todos ({todos.filter((t) => t.status === "completed").length}/{todos.length})
                  </strong>
                  <div className="nx-col" style={{ gap: 4 }}>
                    {todos.map((td) => (
                      <div key={td.id} className="nx-row-nowrap" style={{ gap: 6, fontSize: 11.8, alignItems: "flex-start" }}>
                        <span className={`nx-todo-dot ${td.status}`} />
                        <span style={{ textDecoration: td.status === "completed" ? "line-through" : undefined, opacity: td.status === "completed" ? 0.65 : 1 }}>{td.text}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {checkpoints.length > 0 && (
                <div className="nx-panel" style={{ gap: 6 }}>
                  <strong style={{ fontSize: 12.5 }}>Checkpoints ({checkpoints.length})</strong>
                  {checkpoints.map((cp) => (
                    <div key={cp.id} className="nx-row" style={{ justifyContent: "space-between", fontSize: 11.8, gap: 6 }}>
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0, flex: 1 }}>{cp.label}</span>
                      <div className="nx-row-nowrap" style={{ gap: 4, flexShrink: 0 }}>
                        <button className="nx-chip" style={{ padding: "2px 6px", fontSize: 10.5 }} onClick={() => diffCheckpoint(cp)}>
                          <GitCompare size={10} /> Diff
                        </button>
                        <button className="nx-chip" style={{ padding: "2px 6px", fontSize: 10.5 }} onClick={() => restoreCheckpoint(cp)}>
                          <RotateCcw size={10} /> Restore
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="nx-panel" style={{ gap: 6 }}>
                <strong style={{ fontSize: 12.5 }}>Saved Sessions ({sessions.length})</strong>
                {sessions.slice(0, 8).map((s) => (
                  <div key={s.id} className="nx-row-nowrap" style={{ justifyContent: "space-between", gap: 5, fontSize: 12 }}>
                    <button
                      type="button"
                      className="nx-agent-file-btn"
                      style={{ flex: 1, minWidth: 0, textAlign: "left" }}
                      onClick={() => void resumeSavedSession(s.id)}
                      title="Load & resume session"
                    >
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{s.title}</span>
                    </button>
                    {s.qaScore != null && <span className="nx-badge accent">{s.qaScore}</span>}
                    <button
                      className="nx-icon-btn"
                      title="Delete session"
                      onClick={async () => {
                        await api({ action: "nexus_agent_session_delete", id: s.id });
                        void loadAll();
                      }}
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                ))}
                {!sessions.length && <div className="nx-muted" style={{ fontSize: 11.8 }}>Session logs save automatically after runs.</div>}
              </div>
            </aside>

            {/* Right Main Loop */}
            <section className="nx-agent-main">
              {isLocked && (
                <div className="nx-panel" style={{ borderColor: "var(--accent)", background: "var(--accent-soft)", flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
                  <div style={{ flex: 1, minWidth: 220 }}>
                    <strong><Crown size={14} style={{ verticalAlign: "-2px" }} /> Premium Workspace · Autonomous Loop</strong>
                    <div className="nx-muted" style={{ fontSize: 12.3, marginTop: 2 }}>
                      Free tier includes the File Explorer, Templates, <code>NEXUS.md</code> rules &amp; full <strong>QA Subagents (4)</strong> lab. Upgrade to Go (₹319 · 5 runs/day), Pro (₹1,599 · 25 runs/day), or Ultra (₹4,999 · 100 runs/day) for multi-step coding loops, subagents &amp; Cloud Bots.
                    </div>
                  </div>
                  <button className="nx-btn primary sm" onClick={onOpenPlans}>View Plans</button>
                </div>
              )}

              {compactSummary && (
                <div className="nx-panel" style={{ gap: 6, borderColor: "var(--accent-border)" }}>
                  <strong style={{ fontSize: 12.5 }}>Compacted Context Summary</strong>
                  <Markdown text={compactSummary} toast={toast} />
                </div>
              )}

              {steps.length === 0 && (
                <div className="nx-panel" style={{ gap: 12 }}>
                  <div className="nx-row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                    <strong style={{ fontSize: 14 }}>NEXUS Agent Studio · Ready</strong>
                    <div className="nx-row" style={{ gap: 5, flexWrap: "wrap" }}>
                      <button
                        className="nx-chip active"
                        onClick={() => {
                          sharedBrowserShell.fs.writeFile("/workspace/buggy-demo.html", SAMPLE_BUGGY_HTML);
                          refreshWorkspace();
                          setQaPath("/workspace/buggy-demo.html");
                          setQaHtml(SAMPLE_BUGGY_HTML);
                          setTab("qa");
                          toast("Loaded buggy demo — tap Run All 4 QA Subagents", "ok");
                        }}
                      >
                        <ShieldCheck size={11} /> Try QA Demo
                      </button>
                      <button className="nx-chip" onClick={() => void handleSlashCommand("/init")}>/init NEXUS.md</button>
                      <button className="nx-chip" onClick={() => void handleSlashCommand("/review")}>/review</button>
                      <button className="nx-chip" onClick={() => void handleSlashCommand("/diff")}><GitCompare size={11} /> /diff</button>
                      <button className="nx-chip" onClick={() => void handleSlashCommand("/help")}>/help</button>
                    </div>
                  </div>
                  <div className="nx-row" style={{ gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                    <span className="nx-muted" style={{ fontSize: 11.4, fontWeight: 600 }}>Subagents:</span>
                    {(["explore", "architect", "reviewer", "security"] as const).map((role) => (
                      <button
                        key={role}
                        className="nx-chip"
                        style={{ textTransform: "capitalize", fontSize: 11.3 }}
                        onClick={() => void runDirectSubagent(role, `Run a focused ${role} analysis of the current /workspace files.`)}
                      >
                        <Sparkles size={10} /> {role}
                      </button>
                    ))}
                  </div>
                  <div className="nx-guide-grid">
                    <div className="nx-guide-step">
                      <span className="nx-guide-num">1</span>
                      <div>
                        <div className="nx-guide-title">14 Live Engineering Tools</div>
                        <div className="nx-muted" style={{ fontSize: 12 }}><code>glob</code>, <code>grep</code>, <code>read</code>, <code>edit</code>, <code>write</code>, <code>shell</code>, <code>web_search</code>, <code>web_fetch</code>, <code>todo</code>, <code>subagent</code>, <code>ask_user</code> &amp; <code>MCP</code>.</div>
                      </div>
                    </div>
                    <div className="nx-guide-step">
                      <span className="nx-guide-num">2</span>
                      <div>
                        <div className="nx-guide-title">4 Permission Modes</div>
                        <div className="nx-muted" style={{ fontSize: 12 }}>Switch seamlessly between <strong>Ask</strong>, read-only <strong>Plan</strong>, <strong>Accept Edits</strong>, and <strong>Auto</strong>.</div>
                      </div>
                    </div>
                    <div className="nx-guide-step">
                      <span className="nx-guide-num">3</span>
                      <div>
                        <div className="nx-guide-title">Auto-QA &amp; Checkpoints</div>
                        <div className="nx-muted" style={{ fontSize: 12 }}>Auto-snapshots every run, surgical diffs with Revert, and 4 parallel QA Subagents before finish.</div>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Live Tool Timeline */}
              {steps.length > 0 && (
                <div className="nx-col" style={{ gap: 10 }}>
                  {steps.map((st) => (
                    <div key={st.id} className={`nx-agent-step-card status-${st.status}`}>
                      <div className="nx-row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                        <div className="nx-row-nowrap" style={{ gap: 8 }}>
                          <span className="nx-badge accent">Step {st.stepNum} · {st.tool}</span>
                          <strong style={{ fontSize: 13 }}>{st.args?.path || st.args?.command || st.args?.pattern || st.args?.query || st.args?.url || st.args?.role || st.thought.slice(0, 56)}</strong>
                        </div>
                        <span className={`nx-status-tag ${st.status === "done" ? "ok" : st.status === "error" ? "warn" : "subtle"}`}>
                          {st.status === "awaiting_approval" ? "Needs Approval" : st.status === "awaiting_answer" ? "Needs Input" : st.status}
                        </span>
                      </div>

                      {st.thought && <div className="nx-muted" style={{ fontSize: 12.2 }}>{st.thought}</div>}

                      {st.status === "awaiting_approval" && (
                        <div className="nx-approval-bar">
                          <code style={{ fontSize: 12 }}>
                            {st.args?.command ? `$ ${st.args.command}` : st.args?.connector ? `MCP ${st.args.connector}.${st.args.tool}` : `${st.tool} → ${st.args?.path}`}
                          </code>
                          <div className="nx-row-nowrap" style={{ gap: 6 }}>
                            <button className="nx-btn sm primary" onClick={() => approvalResolverRef.current?.(true)}>Approve &amp; Run</button>
                            <button className="nx-btn sm" onClick={() => approvalResolverRef.current?.(false)}>Skip</button>
                          </div>
                        </div>
                      )}

                      {st.status === "awaiting_answer" && st.question && (
                        <div className="nx-col" style={{ gap: 8, padding: 10, borderRadius: 10, border: "1px solid var(--accent-border)", background: "var(--bg-app)" }}>
                          <strong style={{ fontSize: 13 }}>{st.question}</strong>
                          <div className="nx-row" style={{ gap: 6, flexWrap: "wrap" }}>
                            {(st.options || []).map((opt) => (
                              <button key={opt} className="nx-btn sm" onClick={() => answerResolverRef.current?.(opt)}>{opt}</button>
                            ))}
                          </div>
                          <div className="nx-row-nowrap" style={{ gap: 6 }}>
                            <input
                              className="nx-input"
                              placeholder="Or write a custom answer…"
                              value={customAnswer}
                              onChange={(e) => setCustomAnswer(e.target.value)}
                              onKeyDown={(e) => { if (e.key === "Enter" && customAnswer.trim()) answerResolverRef.current?.(customAnswer.trim()); }}
                            />
                            <button className="nx-btn sm primary" onClick={() => { if (customAnswer.trim()) answerResolverRef.current?.(customAnswer.trim()); }}>Send</button>
                          </div>
                        </div>
                      )}

                      {st.subagentMarkdown && (
                        <div className="nx-item-card" style={{ padding: 10 }}>
                          <Markdown text={st.subagentMarkdown} toast={toast} />
                        </div>
                      )}

                      {st.diff && (
                        <div className="nx-col" style={{ gap: 6 }}>
                          <div className="nx-row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 6 }}>
                            <span className="nx-diff-stats">
                              <span className="add">+{st.diff.additions}</span>{" "}
                              <span className="del">-{st.diff.deletions}</span>{" "}
                              <span className="nx-muted">lines · {st.args?.path}</span>
                            </span>
                            <div className="nx-row-nowrap" style={{ gap: 5 }}>
                              <button
                                className="nx-chip"
                                onClick={() => {
                                  const content = sharedBrowserShell.fs.readFile(st.args?.path) || "";
                                  onOpenArtifact({ id: st.args?.path, title: String(st.args?.path).split("/").pop() || "File", kind: /\.html?$/i.test(String(st.args?.path)) ? "html" : "code", content });
                                }}
                              >
                                <Eye size={11} /> Workbench
                              </button>
                              {!st.reverted && st.status === "done" && (
                                <button className="nx-chip" onClick={() => revertStepFile(st)}>
                                  <Undo2 size={11} /> Revert
                                </button>
                              )}
                            </div>
                          </div>
                          <div className="nx-diff-view" style={{ maxHeight: 210, overflowY: "auto" }}>
                            {st.diff.text.split("\n").map((ln, idx) => {
                              const cls = ln.startsWith("+") ? "add" : ln.startsWith("-") ? "del" : "ctx";
                              return (
                                <div key={idx} className={`nx-diff-line ${cls}`}>
                                  <span className="nx-diff-ln">{idx + 1}</span>
                                  <span>{ln}</span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {st.qaCards && (
                        <div className="nx-qa-subgrid">
                          {st.qaCards.map((c) => (
                            <div key={c.id} className={`nx-qa-subcard st-${c.status}`}>
                              <div className="nx-row" style={{ justifyContent: "space-between" }}>
                                <strong>{c.name}</strong>
                                <span style={{ color: scoreColor(c.score), fontWeight: 650 }}>{c.score ?? "…"}</span>
                              </div>
                              <div className="nx-muted" style={{ fontSize: 11.4 }}>{c.summary}</div>
                            </div>
                          ))}
                        </div>
                      )}

                      {st.observation && !st.diff && !st.qaCards && !st.subagentMarkdown && (
                        <pre className="nx-pre" style={{ maxHeight: 160, overflow: "auto", margin: 0, fontSize: 11.6 }}>{st.observation}</pre>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {activeSummary && (
                <div className="nx-panel" style={{ borderColor: "var(--ok)" }}>
                  <strong style={{ color: "var(--ok)", display: "flex", alignItems: "center", gap: 6 }}>
                    <CheckCircle2 size={15} /> Engineering Report
                  </strong>
                  <Markdown text={activeSummary.summary} toast={toast} />
                  {activeSummary.checklist.length > 0 && (
                    <ul style={{ margin: "4px 0 0 18px", fontSize: 12.6 }}>
                      {activeSummary.checklist.map((item, i) => <li key={i}>{item}</li>)}
                    </ul>
                  )}
                </div>
              )}

              {/* Task Composer with Slash Autocomplete + @files + 4 Permission Modes */}
              <div className="nx-panel" style={{ gap: 10, position: "relative" }}>
                <div className="nx-row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                  <div className="nx-row" style={{ gap: 6, flexWrap: "wrap" }}>
                    {MODES.map((m) => (
                      <button key={m.id} className={`nx-chip${mode === m.id ? " active" : ""}`} onClick={() => setMode(m.id)}>
                        {m.label}
                      </button>
                    ))}
                  </div>
                  <div className="nx-row" style={{ gap: 4, flexWrap: "wrap" }}>
                    {PERMISSION_MODES.map((pm) => (
                      <button
                        key={pm.id}
                        className={`nx-chip${permissionMode === pm.id ? " active" : ""}`}
                        onClick={() => setPermissionMode(pm.id)}
                        title={pm.hint}
                      >
                        {pm.label}
                      </button>
                    ))}
                  </div>
                </div>

                {pinnedFiles.length > 0 && (
                  <div className="nx-row" style={{ gap: 5, flexWrap: "wrap" }}>
                    {pinnedFiles.map((fp) => (
                      <button key={fp} className="nx-chip active" style={{ fontSize: 11 }} onClick={() => togglePinFile(fp)}>
                        @{fp.replace("/workspace/", "")} ×
                      </button>
                    ))}
                  </div>
                )}

                {matchingSlash.length > 0 && (
                  <div className="nx-slash-menu">
                    {matchingSlash.map((sc, idx) => (
                      <button
                        key={sc.cmd}
                        type="button"
                        className={`nx-slash-item${idx === slashIndex ? " active" : ""}`}
                        onClick={() => { setGoal(sc.cmd); setSlashIndex(0); }}
                      >
                        <code>{sc.cmd}</code>
                        <span className="nx-muted">{sc.desc}</span>
                      </button>
                    ))}
                  </div>
                )}

                <textarea
                  className="nx-textarea"
                  style={{ minHeight: 84 }}
                  placeholder="Describe task or type / for commands (/init, /plan, /review, /compact, /diff, /qa, /help)…"
                  value={goal}
                  onChange={(e) => { setGoal(e.target.value); setSlashIndex(0); }}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                      e.preventDefault();
                      void runAgentLoop();
                    }
                  }}
                />
                <div className="nx-row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                  <div className="nx-row" style={{ gap: 5, flexWrap: "wrap" }}>
                    <button className="nx-chip" style={{ fontSize: 11 }} onClick={() => void handleSlashCommand("/compact")}>/compact</button>
                    <button className="nx-chip" style={{ fontSize: 11 }} onClick={() => void handleSlashCommand("/diff")}>/diff</button>
                    <button className="nx-chip" style={{ fontSize: 11 }} onClick={() => void handleSlashCommand("/review")}>/review</button>
                    <button className="nx-chip" style={{ fontSize: 11 }} onClick={() => void handleSlashCommand("/clear")}>/clear</button>
                  </div>
                  <div className="nx-row-nowrap" style={{ gap: 6 }}>
                    {running && (
                      <button className="nx-btn sm danger" onClick={() => { stopRef.current = true; approvalResolverRef.current?.(false); answerResolverRef.current?.("Cancelled by user"); }}>
                        <Square size={12} /> Stop
                      </button>
                    )}
                    <button className="nx-btn primary" disabled={running} onClick={() => void runAgentLoop()}>
                      {isLocked && !goal.trim().startsWith("/") ? <Lock size={14} /> : <Play size={14} />}
                      {running ? "Running…" : goal.trim().startsWith("/") ? "Run Command" : isLocked ? "Unlock & Run" : "Run Agent Loop"}
                    </button>
                  </div>
                </div>
              </div>
            </section>
          </div>
        )}

        {/* ── TAB 2: 4 PARALLEL QA SUBAGENTS LAB ── */}
        {tab === "qa" && (
          <div className="nx-col" style={{ gap: 14 }}>
            <div className="nx-panel" style={{ gap: 10 }}>
              <div className="nx-row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                <h3><ShieldCheck size={16} color="var(--accent)" /> Parallel QA Test Subagents (4)</h3>
                <div className="nx-row" style={{ flexWrap: "wrap", gap: 6 }}>
                  <button className="nx-chip" onClick={() => { setQaHtml(SAMPLE_CLEAN_HTML); setQaPath("/workspace/index.html"); void runQaLab(SAMPLE_CLEAN_HTML); }}>Test Clean App</button>
                  <button className="nx-chip" onClick={() => { setQaHtml(SAMPLE_BUGGY_HTML); setQaPath("/workspace/buggy-demo.html"); void runQaLab(SAMPLE_BUGGY_HTML); }}>Test Buggy App</button>
                  {wsFiles.filter((f) => /\.html?$/i.test(f.path)).slice(0, 3).map((f) => (
                    <button key={f.path} className="nx-chip" onClick={() => { const c = sharedBrowserShell.fs.readFile(f.path) || ""; setQaPath(f.path); setQaHtml(c); toast(`Loaded ${f.path}`, "ok"); }}>
                      {f.path.split("/").pop()}
                    </button>
                  ))}
                </div>
              </div>

              <textarea
                className="nx-textarea"
                style={{ minHeight: 140, fontFamily: "var(--font-mono)", fontSize: 12 }}
                value={qaHtml}
                onChange={(e) => setQaHtml(e.target.value)}
                placeholder="Paste HTML / web app code to dispatch all 4 QA Subagents in parallel…"
              />

              <div className="nx-row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                <span className="nx-muted" style={{ fontSize: 12 }}>
                  Target: <code>{qaPath}</code> · Runs OWASP static audit, live button-click DOM test, <code>390px</code>/<code>1280px</code> overflow probe &amp; A11y/SEO checks.
                </span>
                <div className="nx-row" style={{ gap: 6 }}>
                  <button className="nx-btn sm" onClick={() => onOpenArtifact({ id: qaPath, title: qaPath.split("/").pop() || "QA Preview", kind: "html", language: "html", content: qaHtml })}>
                    <Eye size={12} /> Open Workbench
                  </button>
                  <button className="nx-btn primary" disabled={qaBusy} onClick={() => void runQaLab()}>
                    <ShieldCheck size={14} /> {qaBusy ? "Running 4 Subagents…" : "Run All 4 QA Subagents"}
                  </button>
                </div>
              </div>
            </div>

            {qaOverall && (
              <div className="nx-panel" style={{ borderColor: qaOverall.passed ? "var(--ok)" : "var(--err)" }}>
                <div className="nx-row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
                  <div>
                    <strong style={{ fontSize: 22, color: scoreColor(qaOverall.score) }}>
                      {qaOverall.score}/100 · Grade {qaOverall.grade}
                    </strong>
                    <div className="nx-muted" style={{ fontSize: 12.2 }}>
                      {qaOverall.passed ? "All 4 QA subagents cleared release checks." : "One or more subagents flagged issues requiring fixes."}
                    </div>
                  </div>
                  {qaOverall.autoFixPrompt && (
                    <div className="nx-row" style={{ gap: 6 }}>
                      <button
                        className="nx-btn sm primary"
                        onClick={() => {
                          sharedBrowserShell.fs.writeFile(qaPath, qaHtml);
                          refreshWorkspace();
                          setGoal(`Fix all issues in ${qaPath} reported below and verify again with qa_test_subagents:\n\n${qaOverall.autoFixPrompt}`);
                          setMode("debug_fix");
                          setTab("studio");
                        }}
                      >
                        <Terminal size={13} /> Fix in Agent Studio
                      </button>
                      <button
                        className="nx-btn sm"
                        onClick={() => onRunInChat(`${qaOverall.autoFixPrompt}\n\n\`\`\`html\n${qaHtml.slice(0, 6000)}\n\`\`\``)}
                      >
                        <Sparkles size={13} /> Fix in Chat
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}

            <div className="nx-qa-subgrid">
              {qaCards.map((c) => {
                const Icon = c.id === "security" ? ShieldAlert : c.id === "dom" ? MousePointerClick : c.id === "responsive" ? Smartphone : Search;
                return (
                  <div key={c.id} className={`nx-qa-subcard st-${c.status}`}>
                    <div className="nx-row" style={{ justifyContent: "space-between", alignItems: "center" }}>
                      <strong style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13.5 }}>
                        <Icon size={15} color={scoreColor(c.score)} /> {c.name}
                      </strong>
                      <span className={`nx-status-tag ${c.status === "pass" ? "ok" : c.status === "fail" || c.status === "warn" ? "warn" : "subtle"}`}>
                        {c.status === "running" ? "Running…" : c.score != null ? `${c.score}/100` : "Idle"}
                      </span>
                    </div>
                    <div className="nx-muted" style={{ fontSize: 11.8 }}>{c.role}</div>
                    <div style={{ fontSize: 12.2, fontWeight: 560 }}>{c.summary}</div>
                    {c.findings.length > 0 && (
                      <div className="nx-col" style={{ gap: 4, marginTop: 4 }}>
                        {c.findings.slice(0, 6).map((f, i) => (
                          <div key={i} className="nx-row-nowrap" style={{ gap: 6, fontSize: 11.6, alignItems: "flex-start" }}>
                            {c.status === "pass" ? <CheckCircle2 size={12} color="var(--ok)" style={{ marginTop: 2, flexShrink: 0 }} /> : <XCircle size={12} color={f.startsWith("[ERROR]") ? "var(--err)" : "var(--warn)"} style={{ marginTop: 2, flexShrink: 0 }} />}
                            <span>{f}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {qaPreviewKey > 0 && (
              <div className="nx-panel">
                <h3><Smartphone size={14} color="var(--accent)" /> Live Sandboxed Preview (390px Mobile Frame)</h3>
                <iframe
                  key={qaPreviewKey}
                  title="NEXUS QA Mobile Preview"
                  sandbox="allow-scripts"
                  srcDoc={qaHtml}
                  style={{ width: 390, maxWidth: "100%", height: 220, border: "1px solid var(--border)", borderRadius: 12, background: "#fff" }}
                />
              </div>
            )}
          </div>
        )}

        {/* ── TAB 3: CLOUD BOTS ── */}
        {tab === "bots" && (
          <div className="nx-grid-2">
            <div className="nx-panel">
              <h3><Bot size={15} color="var(--accent)" /> Deploy Persistent Cloud Bot</h3>
              <input className="nx-input" placeholder="Bot name (e.g. Security Sentinel)" value={bName} onChange={(e) => setBName(e.target.value)} />
              <textarea className="nx-textarea" placeholder="Scheduled mission, checks & reporting rules…" value={bGoal} onChange={(e) => setBGoal(e.target.value)} />
              <div className="nx-row">
                <select className="nx-select" style={{ flex: 1 }} value={bSchedule} onChange={(e) => setBSchedule(e.target.value as any)}>
                  <option value="hourly">Hourly</option>
                  <option value="daily">Daily</option>
                  <option value="weekly">Weekly</option>
                </select>
                <input className="nx-input" style={{ width: 130 }} type="number" min={0} placeholder="Cap ₹/mo" value={bCap} onChange={(e) => setBCap(e.target.value)} />
              </div>
              <div className="nx-row" style={{ flexWrap: "wrap", gap: 6 }}>
                {SCOPES.map((sc) => (
                  <button key={sc} className={`nx-chip${bScopes.includes(sc) ? " active" : ""}`} onClick={() => setBScopes((prev) => prev.includes(sc) ? prev.filter((x) => x !== sc) : [...prev, sc])}>
                    {sc}
                  </button>
                ))}
              </div>
              <button className="nx-btn primary" disabled={botBusy === "create"} onClick={() => void createCloudBot()}>
                {isLocked ? <Lock size={14} /> : <Plus size={14} />}
                {botBusy === "create" ? "Deploying…" : isLocked ? "Unlock Cloud Bots" : "Deploy Cloud Bot"}
              </button>
            </div>

            <div className="nx-panel">
              <h3>Active Cloud Bots ({bots.length})</h3>
              {bots.map((b) => (
                <div className="nx-item-card" key={b.id}>
                  <div className="nx-row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 6 }}>
                    <strong>{b.name} <span className={`nx-badge${b.status === "active" ? " accent" : ""}`}>{b.status}</span></strong>
                    <div className="nx-row" style={{ gap: 4 }}>
                      <button
                        className="nx-chip active"
                        disabled={botBusy === b.id || b.status === "paused"}
                        onClick={async () => {
                          setBotBusy(b.id);
                          const d = await api({ action: "nexus_agent_bot_run", id: b.id });
                          setBotBusy(null);
                          if (d?.success) {
                            setBotOut(d.output || "Completed run.");
                            toast(`${b.name} run completed`, "ok");
                            void loadAll();
                          } else {
                            toast(d?.error || "Run failed", "err");
                            if (d?.code === "PREMIUM_REQUIRED") onOpenPlans();
                          }
                        }}
                      >
                        <Play size={11} /> Run
                      </button>
                      <button className="nx-chip" onClick={async () => { await api({ action: "nexus_agent_bot_toggle", id: b.id }); void loadAll(); }}>
                        {b.status === "active" ? <><Pause size={11} /> Pause</> : <><Play size={11} /> Resume</>}
                      </button>
                      <button
                        className="nx-icon-btn"
                        title="Delete bot"
                        onClick={() => requestConfirm({
                          title: "Delete agent bot?",
                          description: `Permanently delete "${b.name || b.id}"?`,
                          confirmLabel: "Delete",
                          onConfirm: async () => {
                            await api({ action: "nexus_agent_bot_delete", id: b.id });
                            toast("Agent bot deleted", "info");
                            void loadAll();
                          }
                        })}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                  <div className="nx-muted" style={{ fontSize: 12 }}>
                    {b.schedule} · Cap ₹{b.spendCapInr || 0} · Runs: {b.runCount || 0} · Scopes: {(b.toolScopes || []).join(", ")}
                  </div>
                  {b.lastSummary && <div className="nx-muted" style={{ fontSize: 11.8 }}>{b.lastSummary}</div>}
                </div>
              ))}
              {!bots.length && <div className="nx-empty">No persistent Cloud Bots deployed yet.</div>}
              {botOut && <Markdown text={botOut} toast={toast} />}
            </div>
          </div>
        )}
      </div>

      {ghOpen && (
        <div className="nx-confirm-backdrop" onClick={() => !ghBusy && setGhOpen(false)} role="dialog" aria-label="Push workspace to GitHub PR">
          <div className="nx-confirm-card" style={{ maxWidth: 460, width: "100%" }} onClick={(e) => e.stopPropagation()}>
            <div className="nx-row" style={{ justifyContent: "space-between", alignItems: "center" }}>
              <strong style={{ fontSize: 15, display: "flex", alignItems: "center", gap: 6 }}>
                <GitCompare size={15} color="var(--accent)" /> Push /workspace to GitHub PR
              </strong>
              <button type="button" className="nx-icon-btn" onClick={() => setGhOpen(false)}>✕</button>
            </div>
            <div className="nx-muted" style={{ fontSize: 12.2, lineHeight: 1.45 }}>
              Creates a branch, commits up to 8 <code>/workspace</code> files via your connected GitHub MCP account, and opens a real Pull Request.
            </div>
            {ghRepos.length > 0 && (
              <select
                className="nx-select"
                value={ghRepo}
                onChange={(e) => {
                  setGhRepo(e.target.value);
                  const found = ghRepos.find((r) => r.full_name === e.target.value);
                  if (found?.default_branch) setGhBase(found.default_branch);
                }}
              >
                {ghRepos.map((r) => (
                  <option key={r.full_name} value={r.full_name}>{r.full_name}</option>
                ))}
              </select>
            )}
            <input className="nx-input" placeholder="Repository (owner/repo)" value={ghRepo} onChange={(e) => setGhRepo(e.target.value)} />
            <div className="nx-row" style={{ gap: 8 }}>
              <input className="nx-input" style={{ flex: 1 }} placeholder="Base (main)" value={ghBase} onChange={(e) => setGhBase(e.target.value)} />
              <input className="nx-input" style={{ flex: 2 }} placeholder="New branch (nexus/agent-...)" value={ghBranch} onChange={(e) => setGhBranch(e.target.value)} />
            </div>
            <input className="nx-input" placeholder="Commit & PR title" value={ghTitle} onChange={(e) => setGhTitle(e.target.value)} />
            <textarea className="nx-input" rows={2} placeholder="PR description…" value={ghBody} onChange={(e) => setGhBody(e.target.value)} />
            {ghResult && (
              <div className={`nx-auth-alert ${ghResult.ok ? "ok" : "err"}`}>
                <div style={{ fontSize: 12.5 }}>
                  {ghResult.message}{" "}
                  {ghResult.url && (
                    <a href={ghResult.url} target="_blank" rel="noopener noreferrer" style={{ color: "inherit", textDecoration: "underline", fontWeight: 600 }}>
                      Open PR ↗
                    </a>
                  )}
                </div>
              </div>
            )}
            <div className="nx-row" style={{ justifyContent: "flex-end", gap: 8 }}>
              <button type="button" className="nx-btn sm" disabled={ghBusy} onClick={() => setGhOpen(false)}>Close</button>
              <button type="button" className="nx-btn sm primary" disabled={ghBusy || !ghRepo.includes("/")} onClick={() => void pushWorkspaceAsPr()}>
                {ghBusy ? "Pushing PR…" : "Create Branch & Open PR"}
              </button>
            </div>
          </div>
        </div>
      )}
      {cliOpen && (
        <div className="nx-modal-bg" onClick={() => setCliOpen(false)} role="dialog" aria-modal="true" aria-label="Install NEXUS Agent CLI">
          <div className="nx-modal nx-cli-modal" onClick={(e) => e.stopPropagation()}>
            <div className="nx-row-nowrap" style={{ justifyContent: "space-between", alignItems: "center" }}>
              <div className="nx-row-nowrap" style={{ gap: 8 }}>
                <AgentComputerIcon size={20} />
                <strong style={{ fontSize: 15 }}>Install NEXUS Agent CLI</strong>
              </div>
              <button type="button" className="nx-icon-btn" onClick={() => setCliOpen(false)} aria-label="Close">
                <XCircle size={17} />
              </button>
            </div>
            <pre className="nx-cli-banner">
{`    ╭────────────────╮
    │    ██    ██    │
    │    ██    ██    │
    ╰────────────────╯
  ━━━━━━━━━━━━━━━━━━━━━━`}
              <div className="nx-cli-banner-sub">NEXUS Agent CLI v1.0.0 · AGENT mode · /help · /login · /run</div>
            </pre>
            <div className="nx-auth-alert subtle">
              After installing, run <code>nexus</code> and use <code>/login</code>. Agent execution requires an eligible paid plan; local shell commands always ask for confirmation.
            </div>
            <div className="nx-col" style={{ gap: 6 }}>
              <span className="nx-muted" style={{ fontSize: 11.8 }}>Android Termux / Linux / macOS (one-line install):</span>
              <div className="nx-cli-cmd">
                <code>curl -fsSL {window.location.origin}/cli/install.sh | sh</code>
                <button
                  type="button"
                  className="nx-btn sm"
                  onClick={() => {
                    void copyText(`curl -fsSL ${window.location.origin}/cli/install.sh | sh`);
                    toast("Copied install command!", "ok");
                  }}
                >
                  Copy
                </button>
              </div>
            </div>
            <div className="nx-col" style={{ gap: 6 }}>
              <span className="nx-muted" style={{ fontSize: 11.8 }}>Windows PowerShell:</span>
              <div className="nx-cli-cmd">
                <code>irm {window.location.origin}/cli/install.ps1 | iex</code>
                <button
                  type="button"
                  className="nx-btn sm"
                  onClick={() => {
                    void copyText(`irm ${window.location.origin}/cli/install.ps1 | iex`);
                    toast("Copied PowerShell command!", "ok");
                  }}
                >
                  Copy
                </button>
              </div>
            </div>
            <div className="nx-row" style={{ gap: 8, flexWrap: "wrap", justifyContent: "space-between" }}>
              <div className="nx-row" style={{ gap: 6, flexWrap: "wrap" }}>
                <a className="nx-btn sm" href={`${window.location.origin}/cli/nexus.mjs`} download="nexus.mjs">
                  <Download size={12.5} /> nexus.mjs
                </a>
                <a className="nx-btn sm" href={`${window.location.origin}/cli/install.sh`} download="install.sh">
                  <Download size={12.5} /> install.sh
                </a>
              </div>
              <button type="button" className="nx-btn sm primary" onClick={() => setCliOpen(false)}>Done</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
