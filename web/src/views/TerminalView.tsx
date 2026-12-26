import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle, Bot, Check, Cloud, Copy, Download, FileCode2, Folder, FolderOpen,
  Laptop, Loader2, Play, Plus, RefreshCw, RotateCcw, Send, ShieldAlert, Square,
  TerminalSquare, Trash2, X
} from "lucide-react";
import { api, downloadTextFile, uid } from "../lib/api";
import {
  BrowserShell,
  type FsEntry,
  type RuntimeBridgeRequest,
  type RuntimeBridgeResult,
  classifyTerminalCommand
} from "../lib/browserShell";
import type { ToastFn } from "../lib/types";

interface Props {
  sessionId: string;
  toast: ToastFn;
}

interface LogEntry {
  id: string;
  kind: "cmd" | "info" | "agent" | "error";
  command?: string;
  cwd?: string;
  stdout?: string;
  stderr?: string;
  exitCode?: number;
  durationMs?: number;
  runtime?: "browser" | "cloud";
  text?: string;
  thought?: string;
}

interface PendingApproval {
  command: string;
  reason: string;
  source: "manual" | "agent";
  agentGoal?: string;
  agentHistory?: AgentStep[];
}

interface AgentStep {
  command: string;
  stdout: string;
  stderr: string;
  exitCode: number;
}

interface CloudInfo {
  configured: boolean;
  host: string | null;
  hasToken: boolean;
  recommendedFreeHosts?: Array<{ name: string; freeTier: string; file: string }>;
}

const STARTER_CHIPS = [
  "ls -la",
  "python3 hello.py",
  "jq '.items[].name' demo.json",
  `node -e "console.log('Sum:', [1,2,3,4,5].reduce((a,b)=>a+b,0))"`
];

const AGENT_CHIPS = [
  "Analyze sales.csv with Python and write report.md",
  "Create a fib.py script and run it for n=12",
  "Read demo.json and list all free items"
];

export function TerminalView({ sessionId, toast }: Props) {
  const shellRef = useRef<BrowserShell | null>(null);
  if (!shellRef.current) shellRef.current = new BrowserShell();

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const pendingRpc = useRef<Map<string, { resolve: (r: RuntimeBridgeResult) => void; reject: (e: Error) => void }>>(new Map());
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef(false);

  const [runtime, setRuntime] = useState<"browser" | "cloud">("browser");
  const [cloudInfo, setCloudInfo] = useState<CloudInfo>({ configured: false, host: null, hasToken: false });
  const [cwd, setCwd] = useState("/workspace");
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [cmdInput, setCmdInput] = useState("");
  const [histIdx, setHistIdx] = useState(-1);
  const [running, setRunning] = useState(false);
  const [agentGoal, setAgentGoal] = useState("");
  const [agentStep, setAgentStep] = useState<string | null>(null);
  const [approval, setApproval] = useState<PendingApproval | null>(null);

  const [showFiles, setShowFiles] = useState(() => window.innerWidth > 980);
  const [files, setFiles] = useState<FsEntry[]>([]);
  const [editingFile, setEditingFile] = useState<{ path: string; content: string } | null>(null);
  const [showCloudModal, setShowCloudModal] = useState(false);
  const [rtStatus, setRtStatus] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const refreshFiles = useCallback(async (mode = runtime) => {
    if (mode === "browser") {
      await shellRef.current!.init();
      setFiles(shellRef.current!.fs.listWorkspaceEntries("/workspace"));
      return;
    }
    try {
      const d = await api({ action: "terminal_files", op: "list", sessionId });
      if (d?.success && Array.isArray(d.files)) setFiles(d.files);
    } catch {}
  }, [runtime, sessionId]);

  const loadStatus = useCallback(async () => {
    try {
      const d = await api({ action: "terminal_status" });
      if (d?.cloudRuntime) {
        setCloudInfo(d.cloudRuntime);
      }
    } catch {}
  }, []);

  useEffect(() => {
    void loadStatus();
    void shellRef.current!.init().then(() => {
      setFiles(shellRef.current!.fs.listWorkspaceEntries("/workspace"));
    });
  }, [loadStatus]);

  useEffect(() => {
    void refreshFiles(runtime);
  }, [runtime, refreshFiles]);

  // Isolated opaque-origin iframe RPC bridge (JS + lazy Pyodide CPython 3.12 WASM)
  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      if (!iframeRef.current || ev.source !== iframeRef.current.contentWindow) return;
      const msg = ev.data;
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "nx_rt_progress" && msg.text) {
        setRtStatus(String(msg.text));
        return;
      }
      if (msg.type === "nx_rt_result" && msg.id && pendingRpc.current.has(msg.id)) {
        const p = pendingRpc.current.get(msg.id)!;
        pendingRpc.current.delete(msg.id);
        setRtStatus(null);
        p.resolve({
          stdout: String(msg.stdout || ""),
          stderr: String(msg.stderr || ""),
          exitCode: Number(msg.exitCode ?? 0),
          fsOps: Array.isArray(msg.fsOps) ? msg.fsOps : []
        });
      }
    };
    window.addEventListener("message", onMessage);

    shellRef.current!.setRuntimeRunner((req: RuntimeBridgeRequest) => {
      return new Promise<RuntimeBridgeResult>((resolve, reject) => {
        const win = iframeRef.current?.contentWindow;
        if (!win) return reject(new Error("Runtime iframe unavailable"));
        const id = uid("rt");
        pendingRpc.current.set(id, { resolve, reject });
        const timer = setTimeout(() => {
          if (pendingRpc.current.has(id)) {
            pendingRpc.current.delete(id);
            setRtStatus(null);
            resolve({ stdout: "", stderr: "Runtime timed out (60s).\n", exitCode: 124, fsOps: [] });
          }
        }, 60000);
        const origResolve = pendingRpc.current.get(id)!.resolve;
        pendingRpc.current.set(id, {
          resolve: (r) => { clearTimeout(timer); origResolve(r); },
          reject: (e) => { clearTimeout(timer); reject(e); }
        });
        win.postMessage({ ...req, id }, "*");
      });
    });

    return () => {
      window.removeEventListener("message", onMessage);
      pendingRpc.current.clear();
    };
  }, []);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [logs, approval, rtStatus, agentStep]);

  const executeSingleCommand = useCallback(async (
    command: string,
    opts?: { approveDangerous?: boolean; forceRuntime?: "browser" | "cloud" }
  ): Promise<{ stdout: string; stderr: string; exitCode: number; cwd: string; blocked?: boolean; needsApproval?: boolean; reason?: string }> => {
    const mode = opts?.forceRuntime || runtime;
    const risk = classifyTerminalCommand(command);
    if (risk.risk === "blocked") {
      setLogs((prev) => [...prev, { id: uid("l"), kind: "error", command, cwd, stderr: `Blocked: ${risk.reason}`, exitCode: 126, runtime: mode }]);
      return { stdout: "", stderr: `Blocked: ${risk.reason}`, exitCode: 126, cwd, blocked: true, reason: risk.reason };
    }
    if (risk.risk === "dangerous" && !opts?.approveDangerous) {
      return { stdout: "", stderr: `Approval required: ${risk.reason}`, exitCode: 0, cwd, needsApproval: true, reason: risk.reason };
    }

    if (mode === "browser") {
      const r = await shellRef.current!.exec(command);
      setCwd(r.cwd);
      if (r.clear) {
        setLogs([]);
      } else {
        setLogs((prev) => [
          ...prev,
          { id: uid("l"), kind: "cmd", command, cwd, stdout: r.stdout, stderr: r.stderr, exitCode: r.exitCode, durationMs: r.durationMs, runtime: "browser" }
        ]);
      }
      await refreshFiles("browser");
      return r;
    }

    // Cloud Linux Runner
    const d = await api({
      action: "terminal_exec",
      command,
      cwd,
      sessionId,
      approveDangerous: opts?.approveDangerous === true
    });
    if (d?.needsApproval) {
      return { stdout: "", stderr: d.error || "Approval required", exitCode: 0, cwd, needsApproval: true, reason: d.reason || d.error };
    }
    if (d?.code === "CLOUD_RUNNER_NOT_CONFIGURED") {
      setLogs((prev) => [...prev, { id: uid("l"), kind: "error", command, cwd, stderr: d.error || "Cloud Linux runner not configured yet.", exitCode: 1, runtime: "cloud" }]);
      setShowCloudModal(true);
      return { stdout: "", stderr: d.error || "Cloud runner not configured", exitCode: 1, cwd };
    }
    const nextCwd = d?.cwd || cwd;
    setCwd(nextCwd);
    const out = { stdout: String(d?.stdout || ""), stderr: String(d?.stderr || (d?.success === false && d?.error ? d.error : "")), exitCode: Number(d?.exitCode ?? (d?.success ? 0 : 1)), cwd: nextCwd };
    setLogs((prev) => [
      ...prev,
      { id: uid("l"), kind: "cmd", command, cwd, stdout: out.stdout, stderr: out.stderr, exitCode: out.exitCode, durationMs: d?.durationMs ?? undefined, runtime: "cloud" }
    ]);
    await refreshFiles("cloud");
    return out;
  }, [cwd, refreshFiles, runtime, sessionId]);

  const handleRunManual = async (raw?: string) => {
    const cmd = String(raw ?? cmdInput).trim();
    if (!cmd || running) return;
    if (!raw) setCmdInput("");
    setHistIdx(-1);
    const risk = classifyTerminalCommand(cmd);
    if (risk.risk === "dangerous") {
      setApproval({ command: cmd, reason: risk.reason, source: "manual" });
      return;
    }
    setRunning(true);
    try {
      await executeSingleCommand(cmd);
    } finally {
      setRunning(false);
    }
  };

  const runAgentLoop = useCallback(async (goal: string, initialHistory: AgentStep[] = []) => {
    const cleanGoal = goal.trim();
    if (!cleanGoal) return;
    abortRef.current = false;
    setRunning(true);
    const history = initialHistory.slice();
    const maxSteps = 6;
    if (initialHistory.length === 0) {
      setLogs((prev) => [...prev, { id: uid("l"), kind: "agent", text: `Goal: ${cleanGoal}`, runtime }]);
    }

    try {
      for (let step = history.length + 1; step <= maxSteps; step++) {
        if (abortRef.current) {
          setLogs((prev) => [...prev, { id: uid("l"), kind: "info", text: "AI agent stopped." }]);
          break;
        }
        setAgentStep(`Planning step ${step}/${maxSteps}...`);
        const fileList = files.map((f) => f.path);
        const plan = await api({
          action: "terminal_plan",
          goal: cleanGoal,
          runtime,
          cwd,
          fileList,
          history
        });
        if (!plan?.success) {
          setLogs((prev) => [...prev, { id: uid("l"), kind: "error", stderr: plan?.error || "Planner failed" }]);
          break;
        }
        if (plan.done || !plan.command) {
          setLogs((prev) => [...prev, { id: uid("l"), kind: "agent", text: plan.message || "Task completed.", thought: plan.thought }]);
          break;
        }
        if (plan.thought) {
          setLogs((prev) => [...prev, { id: uid("l"), kind: "info", text: `Step ${step}: ${plan.thought}` }]);
        }
        if (plan.blocked) {
          setLogs((prev) => [...prev, { id: uid("l"), kind: "error", command: plan.command, stderr: `AI command blocked: ${plan.riskReason}` }]);
          break;
        }
        if (plan.needsApproval) {
          setApproval({
            command: plan.command,
            reason: plan.riskReason || "Dangerous command requires approval",
            source: "agent",
            agentGoal: cleanGoal,
            agentHistory: history
          });
          toast("Approval needed before running command", "info");
          break;
        }
        setAgentStep(`Running step ${step}/${maxSteps}...`);
        const res = await executeSingleCommand(plan.command);
        history.push({
          command: plan.command,
          stdout: res.stdout,
          stderr: res.stderr,
          exitCode: res.exitCode
        });
        if (res.needsApproval) {
          setApproval({
            command: plan.command,
            reason: res.reason || "Dangerous command requires approval",
            source: "agent",
            agentGoal: cleanGoal,
            agentHistory: history.slice(0, -1)
          });
          break;
        }
      }
    } finally {
      setAgentStep(null);
      setRunning(false);
    }
  }, [cwd, executeSingleCommand, files, runtime, toast]);

  const handleApprove = async () => {
    if (!approval) return;
    const ap = approval;
    setApproval(null);
    setRunning(true);
    try {
      const res = await executeSingleCommand(ap.command, { approveDangerous: true });
      if (ap.source === "agent" && ap.agentGoal) {
        const nextHist = [...(ap.agentHistory || []), { command: ap.command, stdout: res.stdout, stderr: res.stderr, exitCode: res.exitCode }];
        setRunning(false);
        await runAgentLoop(ap.agentGoal, nextHist);
        return;
      }
    } finally {
      setRunning(false);
    }
  };

  const handleOpenFile = async (f: FsEntry) => {
    if (f.type === "dir") return;
    if (runtime === "browser") {
      const content = shellRef.current!.fs.readFile(f.path) ?? "";
      setEditingFile({ path: f.path, content });
      return;
    }
    const d = await api({ action: "terminal_files", op: "read", path: f.path, sessionId });
    if (d?.success) setEditingFile({ path: f.path, content: String(d.content || "") });
    else toast(d?.error || "Could not read file", "err");
  };

  const handleSaveFile = async () => {
    if (!editingFile) return;
    if (runtime === "browser") {
      shellRef.current!.fs.writeFile(editingFile.path, editingFile.content);
      toast(`Saved ${editingFile.path.split("/").pop()}`, "ok");
      await refreshFiles("browser");
      return;
    }
    const d = await api({ action: "terminal_files", op: "write", path: editingFile.path, content: editingFile.content, sessionId });
    if (d?.success) {
      toast(`Saved ${editingFile.path.split("/").pop()}`, "ok");
      await refreshFiles("cloud");
    } else {
      toast(d?.error || "Save failed", "err");
    }
  };

  const handleDeleteFile = async (p: string) => {
    if (runtime === "browser") {
      const r = shellRef.current!.fs.deletePath(p, true);
      if (!r.ok) toast(r.error || "Delete failed", "err");
      if (editingFile?.path === p) setEditingFile(null);
      await refreshFiles("browser");
      return;
    }
    const d = await api({ action: "terminal_files", op: "delete", path: p, sessionId });
    if (d?.success) {
      if (editingFile?.path === p) setEditingFile(null);
      await refreshFiles("cloud");
    } else toast(d?.error || "Delete failed", "err");
  };

  const copyText = (id: string, txt: string) => {
    navigator.clipboard?.writeText(txt).catch(() => {});
    setCopiedId(id);
    setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1500);
  };

  const onCmdKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const h = shellRef.current!.history;
    if (e.key === "Enter") {
      e.preventDefault();
      void handleRunManual();
    } else if (e.key === "ArrowUp" && h.length) {
      e.preventDefault();
      const next = histIdx < h.length - 1 ? histIdx + 1 : h.length - 1;
      setHistIdx(next);
      setCmdInput(h[h.length - 1 - next] || "");
    } else if (e.key === "ArrowDown" && h.length) {
      e.preventDefault();
      const next = histIdx > 0 ? histIdx - 1 : -1;
      setHistIdx(next);
      setCmdInput(next === -1 ? "" : h[h.length - 1 - next] || "");
    } else if (e.key.toLowerCase() === "l" && e.ctrlKey) {
      e.preventDefault();
      setLogs([]);
    }
  };

  return (
    <div className="nx-term-root">
      {/* Hidden opaque-origin sandbox iframe running JS + lazy Pyodide CPython 3.12 WASM */}
      <iframe
        ref={iframeRef}
        src="/terminal-runtime"
        sandbox="allow-scripts"
        title="NEXUS isolated terminal runtime"
        style={{ display: "none" }}
      />

      {/* Toolbar */}
      <div className="nx-term-bar">
        <div className="nx-term-bar-left">
          <div className="nx-term-seg" role="tablist" aria-label="Terminal runtime">
            <button
              className={`nx-term-seg-btn${runtime === "browser" ? " active" : ""}`}
              onClick={() => setRuntime("browser")}
            >
              <Laptop size={13} /> Browser <span className="nx-term-free">Free</span>
            </button>
            <button
              className={`nx-term-seg-btn${runtime === "cloud" ? " active" : ""}`}
              onClick={() => {
                setRuntime("cloud");
                if (!cloudInfo.configured) setShowCloudModal(true);
              }}
            >
              <Cloud size={13} /> Cloud Linux
              <span className={`nx-term-dot${cloudInfo.configured ? " ok" : ""}`} />
            </button>
          </div>
          <span className="nx-term-cwd" title={cwd}>
            {cwd}
          </span>
        </div>

        <div className="nx-term-bar-right">
          <button className="nx-chip" onClick={() => setShowCloudModal(true)} title="Free Cloud Linux setup guide">
            <Cloud size={12} /> {cloudInfo.configured ? "Runner" : "Setup Cloud"}
          </button>
          <button className={`nx-icon-btn${showFiles ? " active" : ""}`} onClick={() => setShowFiles((v) => !v)} title="Toggle workspace files">
            <Folder size={15} />
          </button>
          {runtime === "browser" && (
            <button
              className="nx-icon-btn"
              title="Reset sample files"
              onClick={async () => {
                await shellRef.current!.fs.resetToDefaults();
                setCwd("/workspace");
                await refreshFiles("browser");
                toast("Workspace reset to default files", "ok");
              }}
            >
              <RotateCcw size={14} />
            </button>
          )}
          <button className="nx-icon-btn" onClick={() => setLogs([])} title="Clear terminal">
            <Trash2 size={14} />
          </button>
        </div>
      </div>

      {/* AI Terminal Agent Bar */}
      <form
        className="nx-term-agent-bar"
        onSubmit={(e) => {
          e.preventDefault();
          if (running || !agentGoal.trim()) return;
          const g = agentGoal.trim();
          setAgentGoal("");
          void runAgentLoop(g);
        }}
      >
        <div className="nx-term-agent-ico"><Bot size={15} /></div>
        <input
          className="nx-term-agent-input"
          value={agentGoal}
          onChange={(e) => setAgentGoal(e.target.value)}
          placeholder={
            runtime === "browser"
              ? "Ask AI to run commands (e.g. Analyze sales.csv with Python and save report.md)..."
              : "Ask AI to run Linux commands (git, npm, pip, ffmpeg, python3, bash)..."
          }
          disabled={running}
        />
        {running ? (
          <button
            type="button"
            className="nx-btn nx-btn-danger"
            onClick={() => { abortRef.current = true; setAgentStep("Stopping..."); }}
          >
            <Square size={12} /> Stop
          </button>
        ) : (
          <button type="submit" className="nx-btn nx-btn-primary" disabled={!agentGoal.trim()}>
            <Send size={13} /> Run AI
          </button>
        )}
      </form>

      {/* Main Split: Console + Files */}
      <div className="nx-term-body">
        <div className="nx-term-console-col">
          <div className="nx-term-scroll" ref={scrollRef}>
            {logs.length === 0 && (
              <div className="nx-term-empty">
                <div className="nx-term-empty-head">
                  <TerminalSquare size={20} />
                  <span>NEXUS {runtime === "browser" ? "Browser Terminal" : "Cloud Linux Terminal"}</span>
                </div>
                <p className="nx-muted" style={{ margin: 0, fontSize: 12.6, lineHeight: 1.55, maxWidth: 520 }}>
                  {runtime === "browser"
                    ? "₹0 forever, unlimited commands, persistent /workspace. Runs 35+ Unix commands, sandboxed JS (node), and real CPython 3.12 (Pyodide WASM)."
                    : cloudInfo.configured
                      ? `Connected to ${cloudInfo.host}. Full Linux bash, git, npm, pip, and ffmpeg ready.`
                      : "Cloud Linux runner not configured yet. Deploy sandbox-runner/ free on Modal ($30/mo credits), Oracle Always Free, or Termux."}
                </p>
                <div className="nx-term-chips">
                  {STARTER_CHIPS.map((c) => (
                    <button key={c} className="nx-term-chip" onClick={() => void handleRunManual(c)}>
                      <code>{c}</code>
                    </button>
                  ))}
                </div>
                <div className="nx-term-chips" style={{ marginTop: 4 }}>
                  {AGENT_CHIPS.map((g) => (
                    <button key={g} className="nx-term-chip ai" onClick={() => void runAgentLoop(g)}>
                      <Bot size={11} /> {g}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {logs.map((entry) => (
              <div key={entry.id} className={`nx-term-entry ${entry.kind}`}>
                {entry.command && (
                  <div className="nx-term-cmd-line">
                    <span className="nx-term-prompt">user@nexus</span>
                    <span className="nx-term-colon">:</span>
                    <span className="nx-term-path">{entry.cwd || cwd}</span>
                    <span className="nx-term-dollar">$</span>
                    <code className="nx-term-cmd-txt">{entry.command}</code>
                    <span className="nx-term-meta">
                      {typeof entry.exitCode === "number" && (
                        <span className={`nx-term-ec${entry.exitCode === 0 ? " ok" : " err"}`}>
                          {entry.exitCode === 0 ? "✓ 0" : `✗ ${entry.exitCode}`}
                        </span>
                      )}
                      {typeof entry.durationMs === "number" && <span>{entry.durationMs}ms</span>}
                      {(entry.stdout || entry.stderr) && (
                        <button
                          className="nx-term-copy"
                          title="Copy output"
                          onClick={() => copyText(entry.id, [entry.stdout, entry.stderr].filter(Boolean).join("\n"))}
                        >
                          {copiedId === entry.id ? <Check size={11} /> : <Copy size={11} />}
                        </button>
                      )}
                    </span>
                  </div>
                )}
                {entry.kind === "agent" && (
                  <div className="nx-term-agent-msg">
                    <Bot size={13} />
                    <div>
                      {entry.thought && <div className="nx-term-thought">{entry.thought}</div>}
                      <div style={{ whiteSpace: "pre-wrap" }}>{entry.text}</div>
                    </div>
                  </div>
                )}
                {entry.kind === "info" && <div className="nx-term-info">{entry.text}</div>}
                {entry.stdout && <pre className="nx-term-out">{entry.stdout}</pre>}
                {entry.stderr && <pre className="nx-term-err">{entry.stderr}</pre>}
              </div>
            ))}

            {(rtStatus || agentStep) && (
              <div className="nx-term-status">
                <Loader2 size={13} className="nx-spin" />
                <span>{rtStatus || agentStep}</span>
              </div>
            )}

            {approval && (
              <div className="nx-term-approval" role="alertdialog" aria-label="Confirm dangerous command">
                <div className="nx-term-approval-head">
                  <ShieldAlert size={16} />
                  <span>Confirm command before running</span>
                </div>
                <div className="nx-muted" style={{ fontSize: 12.2 }}>
                  <AlertTriangle size={11} style={{ verticalAlign: "-1px", marginRight: 4 }} />
                  {approval.reason}
                </div>
                <pre className="nx-term-approval-cmd">{approval.command}</pre>
                <div className="nx-term-approval-actions">
                  <button className="nx-btn nx-btn-primary" onClick={() => void handleApprove()}>
                    <Play size={12} /> Approve & Run
                  </button>
                  <button className="nx-btn" onClick={() => { setApproval(null); toast("Command cancelled", "info"); }}>
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Direct Command Input */}
          <div className="nx-term-input-row">
            <span className="nx-term-prompt">user@nexus</span>
            <span className="nx-term-colon">:</span>
            <span className="nx-term-path">{cwd}</span>
            <span className="nx-term-dollar">$</span>
            <input
              className="nx-term-input"
              value={cmdInput}
              onChange={(e) => setCmdInput(e.target.value)}
              onKeyDown={onCmdKeyDown}
              placeholder="Type a shell command (ls, cat, jq, python3, node, help)..."
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              disabled={running}
            />
            <button className="nx-icon-btn" onClick={() => void handleRunManual()} disabled={running || !cmdInput.trim()} title="Run command">
              <Play size={14} />
            </button>
          </div>
        </div>

        {/* Workspace Files Drawer */}
        {showFiles && (
          <aside className="nx-term-files">
            <div className="nx-term-files-head">
              <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 600, fontSize: 12.5 }}>
                <FolderOpen size={14} /> /workspace
              </div>
              <div style={{ display: "flex", gap: 4 }}>
                <button
                  className="nx-icon-btn"
                  title="New file"
                  onClick={() => setEditingFile({ path: "/workspace/script.py", content: "print('Hello from NEXUS!')\n" })}
                >
                  <Plus size={13} />
                </button>
                <button className="nx-icon-btn" title="Refresh files" onClick={() => void refreshFiles()}>
                  <RefreshCw size={12} />
                </button>
              </div>
            </div>

            {editingFile ? (
              <div className="nx-term-editor">
                <div className="nx-term-editor-top">
                  <input
                    className="nx-term-editor-name"
                    value={editingFile.path}
                    onChange={(e) => setEditingFile({ ...editingFile, path: e.target.value })}
                  />
                  <button className="nx-icon-btn" onClick={() => setEditingFile(null)} title="Close editor">
                    <X size={13} />
                  </button>
                </div>
                <textarea
                  className="nx-term-editor-area"
                  value={editingFile.content}
                  onChange={(e) => setEditingFile({ ...editingFile, content: e.target.value })}
                  spellCheck={false}
                />
                <div className="nx-term-editor-actions">
                  <button className="nx-btn nx-btn-primary" onClick={() => void handleSaveFile()}>Save</button>
                  {/\.(py|js|mjs)$/i.test(editingFile.path) && (
                    <button
                      className="nx-btn"
                      onClick={async () => {
                        await handleSaveFile();
                        const runner = editingFile.path.endsWith(".py") ? "python3" : "node";
                        void handleRunManual(`${runner} ${editingFile.path}`);
                      }}
                    >
                      <Play size={12} /> Run
                    </button>
                  )}
                  <button
                    className="nx-btn"
                    onClick={() => downloadTextFile(editingFile.path.split("/").pop() || "file.txt", editingFile.content)}
                  >
                    <Download size={12} />
                  </button>
                </div>
              </div>
            ) : (
              <div className="nx-term-file-list">
                {files.length === 0 && <div className="nx-muted" style={{ padding: 12, fontSize: 12 }}>Empty workspace</div>}
                {files.map((f) => (
                  <div key={f.path} className="nx-term-file-row">
                    <button className="nx-term-file-btn" onClick={() => void handleOpenFile(f)}>
                      {f.type === "dir" ? <Folder size={13} /> : <FileCode2 size={13} />}
                      <span className="nx-term-file-name">{f.path.replace(/^\/workspace\//, "")}</span>
                      {f.type === "file" && <span className="nx-term-file-size">{f.size}B</span>}
                    </button>
                    <button className="nx-term-file-del" onClick={() => void handleDeleteFile(f.path)} title="Delete">
                      <Trash2 size={11} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </aside>
        )}
      </div>

      {/* Free Cloud Linux Runner Setup Modal */}
      {showCloudModal && (
        <div className="nx-modal-bg" onClick={() => setShowCloudModal(false)}>
          <div className="nx-modal" style={{ maxWidth: 560, padding: 20 }} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Free Cloud Linux Setup">
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 650, fontSize: 15 }}>
                <Cloud size={17} /> Connect Free Cloud Linux Runner
              </div>
              <button className="nx-icon-btn" onClick={() => setShowCloudModal(false)}><X size={15} /></button>
            </div>
            <p className="nx-muted" style={{ margin: "0 0 12px", fontSize: 12.6, lineHeight: 1.55 }}>
              Status: {cloudInfo.configured ? <strong style={{ color: "var(--ok)" }}>Connected ({cloudInfo.host})</strong> : <strong style={{ color: "var(--warn)" }}>Browser-only (₹0 Free)</strong>}.
              For <code>git</code>, <code>npm</code>, <code>pip</code> native wheels, <code>ffmpeg</code>, or Docker, deploy <code>sandbox-runner/</code> from the repo on any free host below and set <code>SANDBOX_RUNNER_URL</code> + <code>SANDBOX_RUNNER_TOKEN</code> in Cloudflare Worker secrets:
            </p>
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div className="nx-term-host-card">
                <div className="nx-term-host-title">1. Modal Starter — $30/mo renewable free credits</div>
                <pre className="nx-term-host-code">{`pip install modal && modal setup\nmodal secret create nexus-sandbox SANDBOX_RUNNER_TOKEN="$(openssl rand -hex 24)"\nmodal deploy sandbox-runner/modal_app.py`}</pre>
              </div>
              <div className="nx-term-host-card">
                <div className="nx-term-host-title">2. Oracle Cloud Always Free (2 OCPU / 12 GB ARM VM)</div>
                <pre className="nx-term-host-code">{`docker build -t nexus-runner sandbox-runner/\ndocker run -d -p 8787:8787 -e SANDBOX_RUNNER_TOKEN="<token>" -v nexus_data:/data nexus-runner`}</pre>
              </div>
              <div className="nx-term-host-card">
                <div className="nx-term-host-title">3. Android Termux / Personal PC (₹0, unlimited)</div>
                <pre className="nx-term-host-code">{`bash sandbox-runner/termux-start.sh\ncloudflared tunnel --url http://127.0.0.1:8787`}</pre>
              </div>
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 14 }}>
              <button className="nx-btn" onClick={() => { void loadStatus(); toast("Refreshed runner status", "info"); }}>
                <RefreshCw size={13} /> Recheck
              </button>
              <button className="nx-btn nx-btn-primary" onClick={() => setShowCloudModal(false)}>Done</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
