import { useEffect, useMemo, useRef, useState } from "react";
import {
  Bot, CheckCircle2, Cpu, Crown, ExternalLink, FileCode2, Lock, MessageSquare,
  Pause, Play, Plus, RefreshCw, ShieldAlert, ShieldCheck, Smartphone, Sparkles,
  Terminal, Trash2, XCircle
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

interface QaCheck {
  category: string;
  id: string;
  label: string;
  passed: boolean;
  severity: string;
  detail: string;
}

interface QaReport {
  score: number;
  securityScore: number;
  a11yScore: number;
  seoScore: number;
  grade: string;
  passed: boolean;
  errorCount: number;
  warnCount: number;
  checks: QaCheck[];
  issues: Array<{ severity: string; code: string; message: string }>;
  autoFixPrompt?: string;
}

interface RuntimeProbe {
  ok: boolean;
  errors: string[];
  warnings: string[];
  domNodes: number;
  buttons: number;
  inputs: number;
  brokenImages: number;
  overflowX: boolean;
  scrollWidth: number;
  clientWidth: number;
}

const MODES = [
  { id: "plan_build", label: "Plan & Build" },
  { id: "debug_fix", label: "Debug & Fix" },
  { id: "security_audit", label: "Security Audit" },
  { id: "qa_sweep", label: "Full QA Sweep" }
] as const;

const SCOPES = ["workspace", "terminal", "web_search", "qa_audit", "mcp", "memory"] as const;

const SAMPLE_BUGGY_HTML = `<html>
<head><title>Demo</title></head>
<body>
  <div onclick="alert(1)">Click me</div>
  <a href="http://example.com" target="_blank">Insecure Link</a>
  <img src="broken-missing.png">
  <button></button>
  <script>
    const key = "sk-demo1234567890abcdefghijklmnop";
    document.body.innerHTML += "<p>Injected</p>";
    console.error("Simulated runtime failure");
  </script>
</body>
</html>`;

const SAMPLE_CLEAN_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="description" content="Responsive clean landing page verified by NEXUS QA">
  <title>Clean Verified App</title>
  <style>
    body { margin: 0; font-family: system-ui, sans-serif; background: #0f172a; color: #f8fafc; }
    main { max-width: 680px; margin: 0 auto; padding: 32px 16px; }
    button { background: #38bdf8; color: #0f172a; border: 0; border-radius: 10px; padding: 10px 16px; font-weight: 600; cursor: pointer; }
  </style>
</head>
<body>
  <main>
    <h1>NEXUS Verified Landing Page</h1>
    <p>Mobile-friendly, accessible, and hardened against common XSS/mixed-content risks.</p>
    <button id="cta" type="button">Run Action</button>
    <p id="status" aria-live="polite">Ready</p>
  </main>
  <script>
    document.getElementById("cta").addEventListener("click", function () {
      document.getElementById("status").textContent = "Verified click OK";
    });
  </script>
</body>
</html>`;

function buildRuntimeProbeHtml(rawHtml: string): string {
  const probe = `<script>
(function(){
  var errors = [];
  var warnings = [];
  window.addEventListener('error', function(e){
    errors.push(String(e.message || 'Runtime error'));
  });
  window.addEventListener('unhandledrejection', function(e){
    errors.push('Unhandled rejection: ' + String((e.reason && e.reason.message) || e.reason));
  });
  var origErr = console.error;
  console.error = function(){
    errors.push(Array.prototype.slice.call(arguments).map(String).join(' ').slice(0, 240));
    return origErr && origErr.apply(console, arguments);
  };
  var origWarn = console.warn;
  console.warn = function(){
    warnings.push(Array.prototype.slice.call(arguments).map(String).join(' ').slice(0, 200));
    return origWarn && origWarn.apply(console, arguments);
  };
  function report(){
    var imgs = Array.prototype.slice.call(document.querySelectorAll('img'));
    var broken = imgs.filter(function(img){ return !img.complete || img.naturalWidth === 0; }).length;
    var sw = document.documentElement.scrollWidth || document.body.scrollWidth || 0;
    var cw = window.innerWidth || document.documentElement.clientWidth || 390;
    parent.postMessage({
      type: 'nx_qa_probe',
      payload: {
        ok: errors.length === 0 && broken === 0 && sw <= cw + 2,
        errors: errors.slice(0, 8),
        warnings: warnings.slice(0, 8),
        domNodes: document.querySelectorAll('*').length,
        buttons: document.querySelectorAll('button, [role="button"]').length,
        inputs: document.querySelectorAll('input, textarea, select').length,
        brokenImages: broken,
        overflowX: sw > cw + 2,
        scrollWidth: sw,
        clientWidth: cw
      }
    }, '*');
  }
  window.addEventListener('load', function(){ setTimeout(report, 180); });
  setTimeout(report, 900);
})();
</script>`;
  if (/<head[^>]*>/i.test(rawHtml)) {
    return rawHtml.replace(/<head[^>]*>/i, (m) => `${m}\n${probe}`);
  }
  return `${probe}\n${rawHtml}`;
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
  const [tab, setTab] = useState<"studio" | "bots" | "qa">("studio");
  const [status, setStatus] = useState<AgentStatus | null>(null);

  // Studio state
  const [goal, setGoal] = useState("");
  const [codeCtx, setCodeCtx] = useState("");
  const [mode, setMode] = useState<(typeof MODES)[number]["id"]>("plan_build");
  const [approvalMode, setApprovalMode] = useState<"safe_ask" | "autonomous">("safe_ask");
  const [running, setRunning] = useState(false);
  const [activeSession, setActiveSession] = useState<any | null>(null);
  const [sessions, setSessions] = useState<any[]>([]);

  // Cloud Bots state
  const [bots, setBots] = useState<any[]>([]);
  const [bName, setBName] = useState("");
  const [bGoal, setBGoal] = useState("");
  const [bSchedule, setBSchedule] = useState<"hourly" | "daily" | "weekly">("daily");
  const [bCap, setBCap] = useState("100");
  const [bScopes, setBScopes] = useState<string[]>(["web_search", "qa_audit"]);
  const [botBusy, setBotBusy] = useState<string | null>(null);
  const [botOut, setBotOut] = useState<string>("");

  // QA Lab state
  const [wsFiles, setWsFiles] = useState<string[]>([]);
  const [qaHtml, setQaHtml] = useState(SAMPLE_CLEAN_HTML);
  const [qaBusy, setQaBusy] = useState(false);
  const [qaReport, setQaReport] = useState<QaReport | null>(null);
  const [probeSrcDoc, setProbeSrcDoc] = useState<string>("");
  const [probeRunKey, setProbeRunKey] = useState(0);
  const [probeResult, setProbeResult] = useState<RuntimeProbe | null>(null);
  const probeDoneRef = useRef(false);

  const loadAll = async () => {
    const [st, ss, bl] = await Promise.all([
      api({ action: "nexus_agent_status" }),
      api({ action: "nexus_agent_sessions" }),
      api({ action: "nexus_agent_bot_list" })
    ]);
    if (st?.success) setStatus(st);
    if (Array.isArray(ss?.sessions)) setSessions(ss.sessions);
    if (Array.isArray(bl?.bots)) setBots(bl.bots);
  };

  useEffect(() => {
    void loadAll();
    sharedBrowserShell.init().then(() => {
      try {
        const htmls = Array.from(sharedBrowserShell.fs.files.keys())
          .filter((p) => p.startsWith("/workspace/") && /\.html?$/i.test(p))
          .sort();
        setWsFiles(htmls);
      } catch {}
    }).catch(() => {});
  }, []);

  useEffect(() => {
    const onMsg = (ev: MessageEvent) => {
      if (ev.data?.type !== "nx_qa_probe" || probeDoneRef.current) return;
      probeDoneRef.current = true;
      setProbeResult(ev.data.payload as RuntimeProbe);
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, []);

  const isLocked = useMemo(() => {
    if (status) return status.previewOnly || !status.enabled;
    const plan = String(quota?.plan || "free").toLowerCase();
    return plan === "free" && !quota?.isVerifiedAdmin;
  }, [status, quota]);

  const runAgent = async () => {
    if (!goal.trim()) return toast("Describe the engineering task first", "err");
    setRunning(true);
    const d = await api({
      action: "nexus_agent_run",
      goal: goal.trim(),
      mode,
      approvalMode,
      code: codeCtx.trim() || undefined
    });
    setRunning(false);
    if (d?.code === "PREMIUM_REQUIRED" || d?.status === 403) {
      toast(d?.error || "NEXUS Agent requires Go, Pro, or Ultra plan", "err");
      onOpenPlans();
      return;
    }
    if (!d?.success || !d?.session) {
      toast(d?.error || "Agent run failed", "err");
      return;
    }
    setActiveSession(d.session);
    toast(`NEXUS Agent completed (${d.session.phases?.length || 0} phases)`, "ok");
    void loadAll();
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

  const runDualQa = async (overrideHtml?: string) => {
    const src = (overrideHtml ?? qaHtml).trim();
    if (!src) return toast("Paste HTML code or pick a /workspace file first", "err");
    setQaBusy(true);
    setProbeResult(null);
    probeDoneRef.current = false;
    setProbeSrcDoc(buildRuntimeProbeHtml(src));
    setProbeRunKey((k) => k + 1);
    const d = await api({ action: "qa_audit", html: src });
    setQaBusy(false);
    if (d?.success) {
      setQaReport({
        score: Number(d.score || 0),
        securityScore: Number(d.securityScore || 0),
        a11yScore: Number(d.a11yScore || 0),
        seoScore: Number(d.seoScore || 0),
        grade: d.grade || "C",
        passed: !!d.passed,
        errorCount: Number(d.errorCount || 0),
        warnCount: Number(d.warnCount || 0),
        checks: Array.isArray(d.checks) ? d.checks : [],
        issues: Array.isArray(d.issues) ? d.issues : [],
        autoFixPrompt: d.autoFixPrompt
      });
      toast(`QA Audit: ${d.score}/100 (Grade ${d.grade})`, d.passed ? "ok" : "err");
      void loadAll();
    } else {
      toast(d?.error || "QA Audit failed", "err");
    }
  };

  const toggleScope = (sc: string) => {
    setBScopes((prev) => (prev.includes(sc) ? prev.filter((x) => x !== sc) : [...prev, sc]));
  };

  const scoreColor = (n: number) => (n >= 88 ? "var(--ok)" : n >= 65 ? "var(--warn)" : "var(--err)");

  return (
    <div className="nx-page">
      <div className="nx-page-inner">
        <div className="nx-page-header" style={{ flexWrap: "wrap", gap: 10 }}>
          <div>
            <h1 className="nx-page-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Cpu size={20} color="var(--accent)" /> NEXUS Agent
              <span className={`nx-badge${isLocked ? "" : " accent"}`}>
                {status?.isAdmin ? "ADMIN" : (status?.planName || quota?.plan || "FREE").toUpperCase()}
              </span>
            </h1>
            <p className="nx-page-desc">
              Claude Code studio runs × Grok Bot persistent cloud teammates × Antigravity dual-engine QA &amp; security lab.
            </p>
          </div>
          {isLocked && (
            <button className="nx-btn primary sm" onClick={onOpenPlans}>
              <Crown size={14} /> Unlock Pro Agent
            </button>
          )}
        </div>

        {/* Tier & Usage Strip */}
        <div className="nx-panel" style={{ padding: "12px 16px" }}>
          <div className="nx-row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 12 }}>
            <div className="nx-row" style={{ gap: 16, flexWrap: "wrap", fontSize: 12.5 }}>
              <span>
                <span className="nx-muted">Runs Today:</span>{" "}
                <strong>
                  {status?.isAdmin ? "Unlimited" : `${status?.runsUsedToday ?? 0} / ${status?.runsPerDay ?? 0}`}
                </strong>
              </span>
              <span>
                <span className="nx-muted">Cloud Bots:</span>{" "}
                <strong>
                  {status?.isAdmin ? `${status?.persistentBotCount ?? 0} / ∞` : `${status?.persistentBotCount ?? 0} / ${status?.persistentBots ?? 0}`}
                </strong>
              </span>
              <span>
                <span className="nx-muted">Max Steps:</span>{" "}
                <strong>{status?.maxSteps ?? 0}</strong>
              </span>
              <span>
                <span className="nx-muted">Last QA:</span>{" "}
                <strong style={{ color: status?.lastQa ? scoreColor(status.lastQa.score) : undefined }}>
                  {status?.lastQa ? `${status.lastQa.score}/100 (${status.lastQa.grade})` : "—"}
                </strong>
              </span>
            </div>
            <div className="nx-row" style={{ gap: 6 }}>
              <button className="nx-btn sm" onClick={() => void loadAll()}><RefreshCw size={12} /> Sync</button>
              {isLocked && (
                <button className="nx-chip active" onClick={onOpenPlans}>
                  <Lock size={11} /> Free Preview · Go ₹319 / Pro ₹1,599 / Ultra ₹4,999
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="nx-subtabs">
          <button className={`nx-subtab${tab === "studio" ? " active" : ""}`} onClick={() => setTab("studio")}>Agent Studio</button>
          <button className={`nx-subtab${tab === "bots" ? " active" : ""}`} onClick={() => setTab("bots")}>Cloud Bots ({bots.length})</button>
          <button className={`nx-subtab${tab === "qa" ? " active" : ""}`} onClick={() => setTab("qa")}>QA &amp; Security Lab</button>
        </div>

        {tab === "studio" && (
          <div className="nx-col" style={{ gap: 14 }}>
            {isLocked && (
              <div className="nx-panel" style={{ borderColor: "var(--accent)", background: "var(--accent-soft)" }}>
                <div className="nx-row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
                  <div style={{ flex: 1, minWidth: 220 }}>
                    <strong><Crown size={14} style={{ verticalAlign: "-2px" }} /> Premium Feature · NEXUS Agent</strong>
                    <div className="nx-muted" style={{ fontSize: 12.5, marginTop: 4 }}>
                      Free users can preview the full Agent Studio &amp; run static QA scans. Unlock multi-step autonomous runs &amp; persistent Cloud Bots with Go (5 runs/day, 2 bots), Pro (25 runs/day, 10 bots), or Ultra (100 runs/day, 50 bots).
                    </div>
                  </div>
                  <button className="nx-btn primary sm" onClick={onOpenPlans}>View Plans</button>
                </div>
              </div>
            )}

            <div className="nx-grid-2">
              <div className="nx-panel">
                <h3><Terminal size={15} color="var(--accent)" /> Launch Agent Run</h3>
                <div className="nx-row" style={{ flexWrap: "wrap", gap: 6 }}>
                  {MODES.map((m) => (
                    <button key={m.id} className={`nx-chip${mode === m.id ? " active" : ""}`} onClick={() => setMode(m.id)}>
                      {m.label}
                    </button>
                  ))}
                </div>
                <textarea
                  className="nx-textarea"
                  style={{ minHeight: 96 }}
                  placeholder="Describe what NEXUS Agent should plan, patch, test, and verify…"
                  value={goal}
                  onChange={(e) => setGoal(e.target.value)}
                />
                <textarea
                  className="nx-textarea"
                  style={{ minHeight: 72, fontFamily: "var(--font-mono, monospace)", fontSize: 12 }}
                  placeholder="Optional: paste HTML/TS/JS code or error log for grounded diff & QA audit…"
                  value={codeCtx}
                  onChange={(e) => setCodeCtx(e.target.value)}
                />
                <div className="nx-row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                  <div className="nx-row" style={{ gap: 6 }}>
                    <button className={`nx-chip${approvalMode === "safe_ask" ? " active" : ""}`} onClick={() => setApprovalMode("safe_ask")}>Safe Ask</button>
                    <button className={`nx-chip${approvalMode === "autonomous" ? " active" : ""}`} onClick={() => setApprovalMode("autonomous")}>Autonomous</button>
                  </div>
                  <button className="nx-btn primary" disabled={running} onClick={() => void runAgent()}>
                    {isLocked ? <Lock size={14} /> : <Play size={14} />}
                    {running ? "Executing…" : isLocked ? "Unlock & Run" : "Run Agent"}
                  </button>
                </div>
              </div>

              <div className="nx-panel">
                <h3>Saved Sessions ({sessions.length})</h3>
                {sessions.map((s) => (
                  <div className="nx-item-card" key={s.id}>
                    <div className="nx-row" style={{ justifyContent: "space-between" }}>
                      <strong style={{ fontSize: 13 }}>{s.title}</strong>
                      <div className="nx-row" style={{ gap: 4 }}>
                        {s.qaScore != null && <span className="nx-badge accent">QA {s.qaScore}</span>}
                        <button
                          className="nx-chip"
                          onClick={async () => {
                            const d = await api({ action: "nexus_agent_session_get", id: s.id });
                            if (d?.session) setActiveSession(d.session);
                          }}
                        >
                          Open
                        </button>
                        <button
                          className="nx-icon-btn"
                          title="Delete session"
                          onClick={async () => {
                            await api({ action: "nexus_agent_session_delete", id: s.id });
                            if (activeSession?.id === s.id) setActiveSession(null);
                            void loadAll();
                          }}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                    <div className="nx-muted" style={{ fontSize: 11.5 }}>{s.mode} · {String(s.createdAt || "").slice(0, 16).replace("T", " ")}</div>
                  </div>
                ))}
                {!sessions.length && <div className="nx-empty">Completed Agent Studio runs appear here with diffs, commands &amp; QA scores.</div>}
              </div>
            </div>

            {activeSession && (
              <div className="nx-panel">
                <div className="nx-row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                  <div>
                    <h3 style={{ margin: 0 }}>{activeSession.title}</h3>
                    <div className="nx-muted" style={{ fontSize: 12 }}>{activeSession.summary}</div>
                  </div>
                  <div className="nx-row" style={{ gap: 6 }}>
                    {activeSession.artifact && (
                      <button
                        className="nx-btn sm primary"
                        onClick={() => onOpenArtifact(activeSession.artifact)}
                      >
                        <FileCode2 size={13} /> Open in Workbench
                      </button>
                    )}
                    <button
                      className="nx-btn sm"
                      onClick={() => onRunInChat(`Continue this NEXUS Agent task "${activeSession.title}":\n${activeSession.summary}`)}
                    >
                      <MessageSquare size={13} /> Send to Chat
                    </button>
                  </div>
                </div>

                {Array.isArray(activeSession.phases) && activeSession.phases.length > 0 && (
                  <div className="nx-grid-2" style={{ marginTop: 10 }}>
                    {activeSession.phases.map((p: any, idx: number) => (
                      <div className="nx-item-card" key={idx}>
                        <div className="nx-row" style={{ justifyContent: "space-between" }}>
                          <strong><span className="nx-badge accent">{p.phase}</span> {p.title}</strong>
                          <CheckCircle2 size={14} color={p.status === "warn" ? "var(--warn)" : "var(--ok)"} />
                        </div>
                        <div className="nx-muted" style={{ fontSize: 12 }}>{p.detail}</div>
                      </div>
                    ))}
                  </div>
                )}

                {activeSession.diff && (
                  <div style={{ marginTop: 10 }}>
                    <strong style={{ fontSize: 12.5 }}>Unified Diff Preview</strong>
                    <div className="nx-diff-view" style={{ marginTop: 6, maxHeight: 260, overflowY: "auto" }}>
                      {String(activeSession.diff).split("\n").map((line: string, i: number) => {
                        const cls = line.startsWith("+") && !line.startsWith("+++") ? "add" : line.startsWith("-") && !line.startsWith("---") ? "del" : line.startsWith("@@") ? "hunk" : "ctx";
                        return (
                          <div key={i} className={`nx-diff-line ${cls}`}>
                            <span className="nx-diff-ln">{i + 1}</span>
                            <span>{line}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {activeSession.finalMarkdown && (
                  <div style={{ marginTop: 10 }}>
                    <Markdown text={activeSession.finalMarkdown} toast={toast} />
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {tab === "bots" && (
          <div className="nx-grid-2">
            <div className="nx-panel">
              <h3><Bot size={15} color="var(--accent)" /> Deploy Persistent Cloud Bot</h3>
              <input className="nx-input" placeholder="Bot name (e.g. Security Sentinel)" value={bName} onChange={(e) => setBName(e.target.value)} />
              <textarea className="nx-textarea" placeholder="Always-on mission, checks & reporting rules…" value={bGoal} onChange={(e) => setBGoal(e.target.value)} />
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
                  <button key={sc} className={`nx-chip${bScopes.includes(sc) ? " active" : ""}`} onClick={() => toggleScope(sc)}>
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
                      <button
                        className="nx-chip"
                        onClick={async () => {
                          await api({ action: "nexus_agent_bot_toggle", id: b.id });
                          void loadAll();
                        }}
                      >
                        {b.status === "active" ? <><Pause size={11} /> Pause</> : <><Play size={11} /> Resume</>}
                      </button>
                      <button
                        className="nx-icon-btn"
                        title="Delete bot"
                        onClick={async () => {
                          await api({ action: "nexus_agent_bot_delete", id: b.id });
                          void loadAll();
                        }}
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

        {tab === "qa" && (
          <div className="nx-col" style={{ gap: 14 }}>
            <div className="nx-panel">
              <div className="nx-row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                <h3><ShieldCheck size={15} color="var(--accent)" /> Antigravity Dual-Engine QA &amp; Security Lab</h3>
                <div className="nx-row" style={{ flexWrap: "wrap", gap: 6 }}>
                  <button className="nx-chip" onClick={() => { setQaHtml(SAMPLE_CLEAN_HTML); void runDualQa(SAMPLE_CLEAN_HTML); }}>Load Clean Sample</button>
                  <button className="nx-chip" onClick={() => { setQaHtml(SAMPLE_BUGGY_HTML); void runDualQa(SAMPLE_BUGGY_HTML); }}>Load Buggy Sample</button>
                  {wsFiles.slice(0, 3).map((fp) => (
                    <button
                      key={fp}
                      className="nx-chip"
                      onClick={() => {
                        try {
                          const content = sharedBrowserShell.fs.readFile(fp) || "";
                          setQaHtml(content);
                          toast(`Loaded ${fp}`, "ok");
                        } catch { toast("Could not read file", "err"); }
                      }}
                    >
                      {fp.split("/").pop()}
                    </button>
                  ))}
                </div>
              </div>

              <textarea
                className="nx-textarea"
                style={{ minHeight: 150, fontFamily: "var(--font-mono, monospace)", fontSize: 12 }}
                value={qaHtml}
                onChange={(e) => setQaHtml(e.target.value)}
                placeholder="Paste HTML / web app code to run OWASP static audit + live mobile 390px DOM probe…"
              />

              <div className="nx-row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                <span className="nx-muted" style={{ fontSize: 12 }}>
                  Checks: OWASP XSS/secrets · Mixed Content · <code>target=&quot;_blank&quot;</code> · A11y · SEO · Zero-eval JS syntax · Live <code>390px</code> iframe overflow &amp; console errors
                </span>
                <div className="nx-row" style={{ gap: 6 }}>
                  <button
                    className="nx-btn sm"
                    onClick={() => onOpenArtifact({ title: "QA Preview", kind: "html", language: "html", content: qaHtml })}
                  >
                    <ExternalLink size={12} /> Open Workbench
                  </button>
                  <button className="nx-btn primary" disabled={qaBusy} onClick={() => void runDualQa()}>
                    <ShieldCheck size={14} /> {qaBusy ? "Auditing…" : "Run Dual-Engine QA"}
                  </button>
                </div>
              </div>
            </div>

            {(qaReport || probeResult) && (
              <div className="nx-grid-2">
                {qaReport && (
                  <div className="nx-panel">
                    <div className="nx-row" style={{ justifyContent: "space-between", alignItems: "center" }}>
                      <div>
                        <strong style={{ fontSize: 22, color: scoreColor(qaReport.score) }}>
                          {qaReport.score}/100 · {qaReport.grade}
                        </strong>
                        <div className="nx-muted" style={{ fontSize: 12 }}>
                          {qaReport.errorCount} error(s) · {qaReport.warnCount} warning(s)
                        </div>
                      </div>
                      {qaReport.autoFixPrompt && (
                        <button className="nx-btn sm primary" onClick={() => onRunInChat(qaReport.autoFixPrompt + `\n\n\`\`\`html\n${qaHtml.slice(0, 6000)}\n\`\`\``)}>
                          <Sparkles size={13} /> Auto-fix in Chat
                        </button>
                      )}
                    </div>
                    <div className="nx-grid-3" style={{ marginTop: 6 }}>
                      <div className="nx-item-card">
                        <span className="nx-muted" style={{ fontSize: 11.5 }}>Security</span>
                        <strong style={{ fontSize: 17, color: scoreColor(qaReport.securityScore) }}>{qaReport.securityScore}</strong>
                      </div>
                      <div className="nx-item-card">
                        <span className="nx-muted" style={{ fontSize: 11.5 }}>A11y</span>
                        <strong style={{ fontSize: 17, color: scoreColor(qaReport.a11yScore) }}>{qaReport.a11yScore}</strong>
                      </div>
                      <div className="nx-item-card">
                        <span className="nx-muted" style={{ fontSize: 11.5 }}>SEO</span>
                        <strong style={{ fontSize: 17, color: scoreColor(qaReport.seoScore) }}>{qaReport.seoScore}</strong>
                      </div>
                    </div>
                    <div className="nx-col" style={{ gap: 6, marginTop: 8 }}>
                      {qaReport.checks.map((ck) => (
                        <div key={ck.id} className="nx-row" style={{ justifyContent: "space-between", fontSize: 12.2, padding: "5px 8px", borderRadius: 8, background: ck.passed ? "var(--ok-soft)" : ck.severity === "error" ? "var(--err-soft)" : "var(--bg-hover)" }}>
                          <span className="nx-row-nowrap" style={{ gap: 6, alignItems: "center" }}>
                            {ck.passed ? <CheckCircle2 size={13} color="var(--ok)" /> : ck.severity === "error" ? <XCircle size={13} color="var(--err)" /> : <ShieldAlert size={13} color="var(--warn)" />}
                            <span>{ck.label}</span>
                          </span>
                          <span className="nx-muted" style={{ fontSize: 11 }}>{ck.category}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="nx-panel">
                  <h3><Smartphone size={15} color="var(--accent)" /> Live Mobile Runtime Probe (390px)</h3>
                  {probeResult ? (
                    <div className="nx-col" style={{ gap: 8 }}>
                      <div className="nx-row" style={{ gap: 8, flexWrap: "wrap" }}>
                        <span className={`nx-badge${probeResult.ok ? " accent" : ""}`}>
                          {probeResult.ok ? "RUNTIME PASS" : "ISSUES DETECTED"}
                        </span>
                        <span className="nx-badge">DOM: {probeResult.domNodes}</span>
                        <span className="nx-badge">Buttons: {probeResult.buttons}</span>
                        <span className="nx-badge">Inputs: {probeResult.inputs}</span>
                        <span className="nx-badge">Broken img: {probeResult.brokenImages}</span>
                        <span className="nx-badge">
                          Overflow-X: {probeResult.overflowX ? `YES (${probeResult.scrollWidth}px)` : "NO"}
                        </span>
                      </div>
                      {probeResult.errors.length > 0 && (
                        <div className="nx-item-card" style={{ borderColor: "var(--err)" }}>
                          <strong style={{ color: "var(--err)", fontSize: 12 }}>Runtime Console Errors ({probeResult.errors.length})</strong>
                          {probeResult.errors.map((e, i) => (
                            <div key={i} style={{ fontSize: 11.8, fontFamily: "var(--font-mono, monospace)" }}>{e}</div>
                          ))}
                        </div>
                      )}
                      {probeResult.errors.length === 0 && (
                        <div className="nx-muted" style={{ fontSize: 12.5 }}>Zero uncaught errors or console.error events inside sandboxed 390px viewport.</div>
                      )}
                    </div>
                  ) : (
                    <div className="nx-muted" style={{ fontSize: 12.5 }}>Running live sandboxed DOM probe…</div>
                  )}
                  {probeSrcDoc && (
                    <iframe
                      key={probeRunKey}
                      title="NEXUS QA 390px Runtime Probe"
                      sandbox="allow-scripts"
                      srcDoc={probeSrcDoc}
                      style={{ width: 390, maxWidth: "100%", height: 220, border: "1px solid var(--border)", borderRadius: 12, background: "#fff", marginTop: 8 }}
                    />
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
