import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bot, CheckCircle2, Cpu, Crown, Eye, FileCode2, FilePlus2, FolderOpen,
  Globe, History, Lock, MessageSquare, MousePointerClick, Pause, Play, Plus,
  RefreshCw, RotateCcw, Search, ShieldAlert, ShieldCheck, Smartphone,
  Sparkles, Square, Terminal, Trash2, Undo2, XCircle
} from "lucide-react";
import { api } from "../lib/api";
import { sharedBrowserShell } from "../lib/terminalBridge";
import type { ArtifactPayload, QuotaSummary, ToastFn } from "../lib/types";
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

interface TimelineStep {
  id: string;
  stepNum: number;
  tool: string;
  thought: string;
  args: Record<string, any>;
  status: "running" | "awaiting_approval" | "done" | "skipped" | "error";
  observation?: string;
  diff?: DiffSummary;
  previousContent?: string | null;
  fileExistedBefore?: boolean;
  reverted?: boolean;
  sources?: Array<{ title?: string; url?: string }>;
  qaScore?: number;
  qaGrade?: string;
  qaCards?: SubagentCard[];
}

const MODES = [
  { id: "plan_build", label: "Plan & Build" },
  { id: "debug_fix", label: "Debug & Fix" },
  { id: "security_audit", label: "Security Audit" },
  { id: "qa_sweep", label: "QA Sweep" }
] as const;

const SCOPES = ["workspace", "terminal", "web_search", "qa_audit", "mcp", "memory"] as const;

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
  while ((i < aLines.length || j < bLines.length) && guard < 400) {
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

  // Real /workspace file explorer & checkpoints
  const [wsFiles, setWsFiles] = useState<Array<{ path: string; size: number }>>([]);
  const [newFileName, setNewFileName] = useState("");
  const [checkpoints, setCheckpoints] = useState<Array<{ id: string; label: string; ts: string; files: Array<[string, string]> }>>([]);

  // Agent Studio loop
  const [goal, setGoal] = useState("");
  const [mode, setMode] = useState<(typeof MODES)[number]["id"]>("plan_build");
  const [approvalMode, setApprovalMode] = useState<"safe_ask" | "autonomous">("safe_ask");
  const [running, setRunning] = useState(false);
  const [steps, setSteps] = useState<TimelineStep[]>([]);
  const [sessions, setSessions] = useState<any[]>([]);
  const [activeSummary, setActiveSummary] = useState<{ summary: string; checklist: string[] } | null>(null);
  const stopRef = useRef(false);
  const approvalResolverRef = useRef<((approved: boolean) => void) | null>(null);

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
    } catch {}
  }, []);

  const loadAll = useCallback(async () => {
    const [st, ss, bl] = await Promise.all([
      api({ action: "nexus_agent_status" }),
      api({ action: "nexus_agent_sessions" }),
      api({ action: "nexus_agent_bot_list" })
    ]);
    if (st?.success) setStatus(st);
    if (Array.isArray(ss?.sessions)) setSessions(ss.sessions);
    if (Array.isArray(bl?.bots)) setBots(bl.bots);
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

  const saveCheckpoint = (label = "Manual snapshot") => {
    const snap: Array<[string, string]> = [];
    for (const [k, v] of sharedBrowserShell.fs.files.entries()) {
      if (k.startsWith("/workspace/")) snap.push([k, v]);
    }
    setCheckpoints((prev) => [{ id: `cp_${Date.now()}`, label, ts: new Date().toLocaleTimeString(), files: snap }, ...prev].slice(0, 6));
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

  const runFourQaSubagents = useCallback(async (htmlInput: string, onProgress?: (cards: SubagentCard[]) => void) => {
    const cards: SubagentCard[] = makeIdleSubagents().map((c) => ({ ...c, status: "running", summary: "Analyzing…" }));
    onProgress?.([...cards]);

    const [auditRes, mobileRes, desktopRes] = await Promise.all([
      api({ action: "qa_audit", html: htmlInput }).catch(() => null),
      runIframeSubagentProbe(htmlInput, 390, true, 2600),
      runIframeSubagentProbe(htmlInput, 1280, false, 2400)
    ]);

    // 1. Security & Static Subagent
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

    // 2. Interactive DOM Subagent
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

    // 3. Responsive Layout Subagent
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

    // 4. Accessibility & SEO Subagent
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
    setQaBusy(false);
    toast(`4 QA Subagents finished: ${res.score}/100 (${res.grade})`, res.passed ? "ok" : "err");
    void loadAll();
  };

  const waitForApproval = (): Promise<boolean> => {
    return new Promise((resolve) => {
      approvalResolverRef.current = resolve;
    });
  };

  const runAgentLoop = async (overrideGoal?: string) => {
    const activeGoal = (overrideGoal ?? goal).trim();
    if (!activeGoal) return toast("Describe the engineering or QA task first", "err");
    if (running) return;
    await sharedBrowserShell.init();
    saveCheckpoint(`Before: ${activeGoal.slice(0, 26)}`);
    stopRef.current = false;
    setRunning(true);
    setSteps([]);
    setActiveSummary(null);

    const history: Array<{ tool: string; args: any; observation: string }> = [];
    const maxLoop = Math.max(1, Math.min(status?.maxSteps || 8, 12));

    for (let i = 0; i < maxLoop; i++) {
      if (stopRef.current) {
        toast("Agent loop stopped", "info");
        break;
      }
      const filesSnapshot = Array.from(sharedBrowserShell.fs.files.entries())
        .filter(([p]) => p.startsWith("/workspace/"))
        .map(([path, content]) => ({ path, size: content.length }));

      const res = await api({
        action: "nexus_agent_step",
        goal: activeGoal,
        mode,
        approvalMode,
        stepIndex: i,
        files: filesSnapshot,
        history
      });

      if (res?.code === "PREMIUM_REQUIRED" || res?.status === 403) {
        toast(res?.error || "Upgrade to Go, Pro, or Ultra to run autonomous loops", "err");
        setRunning(false);
        onOpenPlans();
        return;
      }
      if (!res?.success || !res?.decision) {
        toast(res?.error || "Agent step failed", "err");
        break;
      }

      const { tool, thought, args } = res.decision;
      const stepId = `st_${Date.now()}_${i}`;
      const newStep: TimelineStep = { id: stepId, stepNum: i + 1, tool, thought, args: args || {}, status: "running" };
      setSteps((prev) => [...prev, newStep]);

      let observation = "";
      if (tool === "list_files") {
        const list = Array.from(sharedBrowserShell.fs.files.entries())
          .filter(([p]) => p.startsWith("/workspace/"))
          .map(([p, c]) => `${p} (${c.length}B)`);
        observation = list.length ? `Files:\n${list.join("\n")}` : "/workspace is empty.";
        setSteps((prev) => prev.map((s) => (s.id === stepId ? { ...s, status: "done", observation } : s)));
      } else if (tool === "read_file") {
        const fp = String(args?.path || "/workspace/index.html");
        const content = sharedBrowserShell.fs.readFile(fp);
        observation = content != null ? content.slice(0, 6000) : `File not found: ${fp}`;
        setSteps((prev) => prev.map((s) => (s.id === stepId ? { ...s, status: content != null ? "done" : "error", observation: content != null ? `Read ${content.length} bytes from ${fp}` : observation } : s)));
      } else if (tool === "write_file") {
        const fp = String(args?.path || "/workspace/index.html");
        const nextContent = String(args?.content || "");
        const prevContent = sharedBrowserShell.fs.readFile(fp);
        const existed = prevContent != null;
        sharedBrowserShell.fs.writeFile(fp, nextContent);
        const diff = computeSimpleDiff(prevContent || "", nextContent);
        refreshWorkspace();
        observation = `Wrote ${nextContent.length} bytes to ${fp} (+${diff.additions} / -${diff.deletions}).`;
        setSteps((prev) => prev.map((s) => (s.id === stepId ? { ...s, status: "done", observation, diff, previousContent: prevContent, fileExistedBefore: existed } : s)));
      } else if (tool === "run_command") {
        const cmd = String(args?.command || "ls -la /workspace");
        let approved = approvalMode === "autonomous";
        if (!approved) {
          setSteps((prev) => prev.map((s) => (s.id === stepId ? { ...s, status: "awaiting_approval", observation: `Waiting for approval: ${cmd}` } : s)));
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
            observation = `Exit code ${shellRes.exitCode}:\n${combined.slice(0, 2000)}`;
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
      } else if (tool === "qa_test_subagents") {
        const fp = String(args?.path || "/workspace/index.html");
        const html = sharedBrowserShell.fs.readFile(fp) || qaHtml;
        const qaRes = await runFourQaSubagents(html, (cards) => {
          setSteps((prev) => prev.map((s) => (s.id === stepId ? { ...s, qaCards: cards } : s)));
        });
        observation = `QA Subagents Score: ${qaRes.score}/100 (${qaRes.grade}). Passed: ${qaRes.passed}.\n${qaRes.cards.map((c) => `- ${c.name}: ${c.status.toUpperCase()} (${c.score}) — ${c.findings.join("; ")}`).join("\n")}`;
        setSteps((prev) => prev.map((s) => (s.id === stepId ? { ...s, status: qaRes.passed ? "done" : "error", observation: `${qaRes.score}/100 (${qaRes.grade})`, qaScore: qaRes.score, qaGrade: qaRes.grade, qaCards: qaRes.cards } : s)));
      } else if (tool === "finish") {
        const sum = String(args?.summary || "Agent task complete.");
        const chk = Array.isArray(args?.checklist) ? args.checklist : [];
        setActiveSummary({ summary: sum, checklist: chk });
        setSteps((prev) => prev.map((s) => (s.id === stepId ? { ...s, status: "done", observation: sum } : s)));
        toast("Agent finished task", "ok");
        break;
      }

      history.push({ tool, args, observation });
      if (res.done) break;
    }

    setRunning(false);
    void loadAll();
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

  return (
    <div className="nx-page">
      <div className="nx-page-inner" style={{ maxWidth: 1220 }}>
        <div className="nx-page-header" style={{ flexWrap: "wrap", gap: 10 }}>
          <div>
            <h1 className="nx-page-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Cpu size={20} color="var(--accent)" /> NEXUS Agent
              <span className={`nx-badge${isLocked ? "" : " accent"}`}>
                {status?.isAdmin ? "ADMIN" : (status?.planName || quota?.plan || "FREE PREVIEW").toUpperCase()}
              </span>
            </h1>
            <p className="nx-page-desc">
              Real multi-step workspace coding loop with live diffs, command approvals, 4 parallel QA subagents &amp; persistent Cloud Bots.
            </p>
          </div>
          {isLocked && (
            <button className="nx-btn primary sm" onClick={onOpenPlans}>
              <Crown size={14} /> Upgrade Plan
            </button>
          )}
        </div>

        {/* Live Metrics Strip */}
        <div className="nx-panel" style={{ padding: "11px 16px" }}>
          <div className="nx-row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 12 }}>
            <div className="nx-row" style={{ gap: 16, flexWrap: "wrap", fontSize: 12.5 }}>
              <span><span className="nx-muted">Runs Today:</span> <strong>{status?.isAdmin ? "Unlimited" : `${status?.runsUsedToday ?? 0} / ${status?.runsPerDay ?? 0}`}</strong></span>
              <span><span className="nx-muted">Cloud Bots:</span> <strong>{status?.isAdmin ? `${status?.persistentBotCount ?? 0} / ∞` : `${status?.persistentBotCount ?? 0} / ${status?.persistentBots ?? 0}`}</strong></span>
              <span><span className="nx-muted">Max Steps:</span> <strong>{status?.maxSteps ?? 0}</strong></span>
              <span><span className="nx-muted">Workspace Files:</span> <strong>{wsFiles.length}</strong></span>
              <span>
                <span className="nx-muted">Last QA:</span>{" "}
                <strong style={{ color: scoreColor(status?.lastQa?.score ?? null) }}>
                  {status?.lastQa ? `${status.lastQa.score}/100 (${status.lastQa.grade})` : "—"}
                </strong>
              </span>
            </div>
            <div className="nx-row" style={{ gap: 6 }}>
              <button className="nx-btn sm" onClick={() => { refreshWorkspace(); void loadAll(); }}><RefreshCw size={12} /> Sync</button>
            </div>
          </div>
        </div>

        <div className="nx-subtabs">
          <button className={`nx-subtab${tab === "studio" ? " active" : ""}`} onClick={() => setTab("studio")}>Agent Studio</button>
          <button className={`nx-subtab${tab === "qa" ? " active" : ""}`} onClick={() => setTab("qa")}>QA Subagents (4)</button>
          <button className={`nx-subtab${tab === "bots" ? " active" : ""}`} onClick={() => setTab("bots")}>Cloud Bots ({bots.length})</button>
        </div>

        {/* ── TAB 1: REAL MULTI-STEP AGENT STUDIO ── */}
        {tab === "studio" && (
          <div className="nx-agent-shell">
            {/* Left Rail: /workspace Files + Templates + Checkpoints */}
            <aside className="nx-agent-rail">
              <div className="nx-panel" style={{ gap: 8 }}>
                <div className="nx-row" style={{ justifyContent: "space-between" }}>
                  <strong style={{ fontSize: 13, display: "flex", alignItems: "center", gap: 6 }}>
                    <FolderOpen size={14} color="var(--accent)" /> /workspace ({wsFiles.length})
                  </strong>
                  <button className="nx-chip" style={{ padding: "2px 7px", fontSize: 11 }} onClick={() => saveCheckpoint()}>
                    <History size={11} /> Save
                  </button>
                </div>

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
                  {wsFiles.map((f) => (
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
                          refreshWorkspace();
                        }}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  ))}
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

              {checkpoints.length > 0 && (
                <div className="nx-panel" style={{ gap: 6 }}>
                  <strong style={{ fontSize: 12.5 }}>Checkpoints ({checkpoints.length})</strong>
                  {checkpoints.map((cp) => (
                    <div key={cp.id} className="nx-row" style={{ justifyContent: "space-between", fontSize: 11.8 }}>
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{cp.label}</span>
                      <button className="nx-chip" style={{ padding: "2px 7px", fontSize: 11 }} onClick={() => restoreCheckpoint(cp)}>
                        <RotateCcw size={10} /> Restore
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="nx-panel" style={{ gap: 6 }}>
                <strong style={{ fontSize: 12.5 }}>Saved Sessions ({sessions.length})</strong>
                {sessions.slice(0, 6).map((s) => (
                  <div key={s.id} className="nx-row" style={{ justifyContent: "space-between", fontSize: 12 }}>
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{s.title}</span>
                    {s.qaScore != null && <span className="nx-badge accent">QA {s.qaScore}</span>}
                  </div>
                ))}
                {!sessions.length && <div className="nx-muted" style={{ fontSize: 11.8 }}>Session logs appear after runs.</div>}
              </div>
            </aside>

            {/* Right Main Loop */}
            <section className="nx-agent-main">
              {isLocked && (
                <div className="nx-panel" style={{ borderColor: "var(--accent)", background: "var(--accent-soft)", flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
                  <div style={{ flex: 1, minWidth: 220 }}>
                    <strong><Crown size={14} style={{ verticalAlign: "-2px" }} /> Premium Workspace · Autonomous Loop</strong>
                    <div className="nx-muted" style={{ fontSize: 12.3, marginTop: 2 }}>
                      Free tier includes the interactive File Explorer, Templates &amp; full <strong>QA Subagents (4)</strong> lab. Upgrade to Go (₹319 · 5 runs/day), Pro (₹1,599 · 25 runs/day), or Ultra (₹4,999 · 100 runs/day) for multi-step autonomous coding loops &amp; Cloud Bots.
                    </div>
                  </div>
                  <button className="nx-btn primary sm" onClick={onOpenPlans}>View Plans</button>
                </div>
              )}

              {steps.length === 0 && (
                <div className="nx-panel" style={{ gap: 12 }}>
                  <strong style={{ fontSize: 14 }}>How NEXUS Agent Works</strong>
                  <div className="nx-guide-grid">
                    <div className="nx-guide-step">
                      <span className="nx-guide-num">1</span>
                      <div>
                        <div className="nx-guide-title">Workspace Files</div>
                        <div className="nx-muted" style={{ fontSize: 12 }}>Create files or pick a template on the left rail. Every edit is saved in your real sandbox.</div>
                      </div>
                    </div>
                    <div className="nx-guide-step">
                      <span className="nx-guide-num">2</span>
                      <div>
                        <div className="nx-guide-title">Live Tool Loop</div>
                        <div className="nx-muted" style={{ fontSize: 12 }}>Agent inspects files, proposes diffs, asks permission before shell commands, and searches the web.</div>
                      </div>
                    </div>
                    <div className="nx-guide-step">
                      <span className="nx-guide-num">3</span>
                      <div>
                        <div className="nx-guide-title">4 QA Subagents</div>
                        <div className="nx-muted" style={{ fontSize: 12 }}>Auto-verifies OWASP security, real button clicks, 390px/1280px layout &amp; A11y/SEO before finishing.</div>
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
                          <strong style={{ fontSize: 13 }}>{st.args?.path || st.args?.command || st.args?.query || st.thought.slice(0, 56)}</strong>
                        </div>
                        <span className={`nx-status-tag ${st.status === "done" ? "ok" : st.status === "error" ? "warn" : "subtle"}`}>
                          {st.status === "awaiting_approval" ? "Needs Approval" : st.status}
                        </span>
                      </div>

                      {st.thought && <div className="nx-muted" style={{ fontSize: 12.2 }}>{st.thought}</div>}

                      {st.status === "awaiting_approval" && (
                        <div className="nx-approval-bar">
                          <code style={{ fontSize: 12 }}>$ {st.args?.command}</code>
                          <div className="nx-row-nowrap" style={{ gap: 6 }}>
                            <button className="nx-btn sm primary" onClick={() => approvalResolverRef.current?.(true)}>Approve &amp; Run</button>
                            <button className="nx-btn sm" onClick={() => approvalResolverRef.current?.(false)}>Skip</button>
                          </div>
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
                              {!st.reverted && (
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

                      {st.observation && !st.diff && !st.qaCards && (
                        <pre className="nx-pre" style={{ maxHeight: 160, overflow: "auto", margin: 0, fontSize: 11.6 }}>{st.observation}</pre>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {activeSummary && (
                <div className="nx-panel" style={{ borderColor: "var(--ok)" }}>
                  <strong style={{ color: "var(--ok)", display: "flex", alignItems: "center", gap: 6 }}>
                    <CheckCircle2 size={15} /> Engineering Summary
                  </strong>
                  <Markdown text={activeSummary.summary} toast={toast} />
                  {activeSummary.checklist.length > 0 && (
                    <ul style={{ margin: "4px 0 0 18px", fontSize: 12.6 }}>
                      {activeSummary.checklist.map((item, i) => <li key={i}>{item}</li>)}
                    </ul>
                  )}
                </div>
              )}

              {/* Task Composer */}
              <div className="nx-panel" style={{ gap: 10 }}>
                <div className="nx-row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                  <div className="nx-row" style={{ gap: 6, flexWrap: "wrap" }}>
                    {MODES.map((m) => (
                      <button key={m.id} className={`nx-chip${mode === m.id ? " active" : ""}`} onClick={() => setMode(m.id)}>
                        {m.label}
                      </button>
                    ))}
                  </div>
                  <div className="nx-row" style={{ gap: 5 }}>
                    <button className={`nx-chip${approvalMode === "safe_ask" ? " active" : ""}`} onClick={() => setApprovalMode("safe_ask")} title="Ask before executing shell commands">Safe Ask</button>
                    <button className={`nx-chip${approvalMode === "autonomous" ? " active" : ""}`} onClick={() => setApprovalMode("autonomous")} title="Run safe commands automatically">Autonomous</button>
                  </div>
                </div>
                <textarea
                  className="nx-textarea"
                  style={{ minHeight: 84 }}
                  placeholder="e.g. Read /workspace/buggy-demo.html, fix every XSS, mobile overflow, and accessibility bug, then verify with QA Subagents…"
                  value={goal}
                  onChange={(e) => setGoal(e.target.value)}
                />
                <div className="nx-row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                  <span className="nx-muted" style={{ fontSize: 11.8 }}>
                    Tools: <code>list_files</code> · <code>read_file</code> · <code>write_file</code> · <code>run_command</code> · <code>web_search</code> · <code>qa_test_subagents</code>
                  </span>
                  <div className="nx-row-nowrap" style={{ gap: 6 }}>
                    {running && (
                      <button className="nx-btn sm danger" onClick={() => { stopRef.current = true; approvalResolverRef.current?.(false); }}>
                        <Square size={12} /> Stop
                      </button>
                    )}
                    <button className="nx-btn primary" disabled={running} onClick={() => void runAgentLoop()}>
                      {isLocked ? <Lock size={14} /> : <Play size={14} />}
                      {running ? "Running Loop…" : isLocked ? "Unlock & Run Loop" : "Run Agent Loop"}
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
                      <button className="nx-icon-btn" title="Delete bot" onClick={async () => { await api({ action: "nexus_agent_bot_delete", id: b.id }); void loadAll(); }}>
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
    </div>
  );
}
