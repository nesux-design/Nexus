import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle, Bot, Check, Cloud, Copy, Download, Eye, FileCode2, Folder, FolderOpen,
  Laptop, Loader2, Monitor, Play, Plus, RefreshCw, RotateCcw, Send, ShieldAlert,
  Smartphone, Sparkles, Square, TerminalSquare, Trash2, Wrench, X
} from "lucide-react";
import { api, downloadMediaUrl, downloadTextFile, uid } from "../lib/api";
import { type FsEntry, classifyTerminalCommand } from "../lib/browserShell";
import { sharedBrowserShell } from "../lib/terminalBridge";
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
  stepNum?: number;
  maxSteps?: number;
  images?: Array<{ name: string; dataUrl: string }>;
}

interface ShellTab {
  id: string;
  title: string;
  cwd: string;
  logs: LogEntry[];
  history: string[];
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
}

const KNOWN_CMDS = [
  "ls", "cd", "pwd", "cat", "head", "tail", "grep", "find", "wc", "sort", "uniq",
  "echo", "touch", "mkdir", "rm", "cp", "mv", "sed", "awk", "jq", "tree", "env",
  "clear", "help", "history", "python3", "python", "pip", "node", "sqlite3", "curl",
  "bash", "git", "npm", "pnpm", "pytest", "ffmpeg", "gcc", "rg", "fd", "whoami", "date"
];

const STARTER_CHIPS = [
  "ls -la",
  "python3 hello.py",
  "jq '.items[].name' demo.json",
  `node -e "console.log('Sum:', [1,2,3,4,5].reduce((a,b)=>a+b,0))"`
];

const AGENT_CHIPS = [
  "Analyze sales.csv with pandas, plot a bar chart, and summarize",
  "Create a responsive index.html dashboard and verify it",
  "Create a fib.py script and run it for n=12"
];

const RUNTIME_PILLS_BROWSER = [
  "POSIX Shell", "Python 3.12", "numpy · pandas · matplotlib", "Node/JS", "jq", "sqlite3"
];

const RUNTIME_PILLS_CLOUD = [
  "Ubuntu Bash", "git", "Node 22 · pnpm", "Python 3 · pip · pytest", "ffmpeg", "gcc"
];

function createTab(num: number): ShellTab {
  return { id: uid("sh"), title: `Shell ${num}`, cwd: "/workspace", logs: [], history: [] };
}

export function TerminalView({ sessionId, toast }: Props) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const cmdInputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef(false);
  const runtimeChosenRef = useRef(false);

  const [runtime, setRuntime] = useState<"auto" | "browser" | "cloud">("auto");
  const [cloudInfo, setCloudInfo] = useState<CloudInfo>({ configured: false, host: null, hasToken: false });

  // Multi-tab shell sessions
  const [tabs, setTabs] = useState<ShellTab[]>(() => [createTab(1)]);
  const [activeTabId, setActiveTabId] = useState<string>(() => "");
  const tabCounterRef = useRef(1);
  const activeTab = tabs.find((t) => t.id === activeTabId) || tabs[0];
  const cwd = activeTab?.cwd || "/workspace";
  const logs = activeTab?.logs || [];

  const [cmdInput, setCmdInput] = useState("");
  const [histIdx, setHistIdx] = useState(-1);
  const [running, setRunning] = useState(false);
  const [agentGoal, setAgentGoal] = useState("");
  const [agentStep, setAgentStep] = useState<string | null>(null);
  const [agentTrace, setAgentTrace] = useState<{ goal: string; step: number; maxSteps: number; lastThought?: string } | null>(null);
  const [approval, setApproval] = useState<PendingApproval | null>(null);

  // Right IDE Pane: Files | Editor | Live Preview
  const [showFiles, setShowFiles] = useState(() => window.innerWidth > 980);
  const [ideTab, setIdeTab] = useState<"files" | "editor" | "preview">("files");
  const [files, setFiles] = useState<FsEntry[]>([]);
  const [filesError, setFilesError] = useState<string | null>(null);
  const [editingFile, setEditingFile] = useState<{ path: string; content: string } | null>(null);
  const [previewPath, setPreviewPath] = useState<string>("");
  const [previewHtml, setPreviewHtml] = useState<string>("");
  const [previewMobile, setPreviewMobile] = useState(false);
  const [previewKey, setPreviewKey] = useState(0);

  const [showCloudModal, setShowCloudModal] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    if (!activeTabId && tabs[0]) setActiveTabId(tabs[0].id);
  }, [activeTabId, tabs]);

  const updateActiveTab = useCallback((fn: (t: ShellTab) => ShellTab) => {
    setTabs((prev) => {
      const targetId = activeTabId || prev[0]?.id;
      return prev.map((t) => (t.id === targetId ? fn(t) : t));
    });
  }, [activeTabId]);

  const appendLog = useCallback((entry: LogEntry) => {
    updateActiveTab((t) => ({ ...t, logs: [...t.logs, entry] }));
  }, [updateActiveTab]);

  const refreshFiles = useCallback(async (mode = runtime) => {
    const resolvedMode: "browser" | "cloud" = mode === "cloud" ? "cloud" : mode === "browser" ? "browser" : (cloudInfo.configured && cloudInfo.hasToken ? "cloud" : "browser");
    if (resolvedMode === "browser") {
      await sharedBrowserShell.init();
      const entries = sharedBrowserShell.fs.listWorkspaceEntries("/workspace");
      setFiles(entries);
      setFilesError(null);
      if (!previewPath) {
        const htmlFile = entries.find((e) => e.type === "file" && /\.html?$/i.test(e.path));
        if (htmlFile) {
          setPreviewPath(htmlFile.path);
          setPreviewHtml(sharedBrowserShell.fs.readFile(htmlFile.path) || "");
        }
      } else if (sharedBrowserShell.fs.readFile(previewPath) != null) {
        setPreviewHtml(sharedBrowserShell.fs.readFile(previewPath) || "");
      }
      return;
    }
    try {
      const d = await api({ action: "terminal_files", op: "list", sessionId });
      if (!d?.success || !Array.isArray(d.files)) {
        setFilesError(d?.error || "Could not load workspace files.");
        return;
      }
      setFiles(d.files);
      setFilesError(null);
    } catch (error) {
      setFilesError(error instanceof Error ? error.message : String(error));
    }
  }, [cloudInfo.configured, cloudInfo.hasToken, previewPath, runtime, sessionId]);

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
    void sharedBrowserShell.init().then(() => {
      updateActiveTab((t) => ({ ...t, cwd: sharedBrowserShell.cwd || "/workspace" }));
      setFiles(sharedBrowserShell.fs.listWorkspaceEntries("/workspace"));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadStatus]);

  useEffect(() => {
    void refreshFiles(runtime);
  }, [runtime, refreshFiles]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [logs, approval, agentStep]);

  const executeSingleCommand = useCallback(async (
    command: string,
    opts?: { approveDangerous?: boolean; forceRuntime?: "browser" | "cloud"; stepNum?: number; maxSteps?: number }
  ): Promise<{ stdout: string; stderr: string; exitCode: number; cwd: string; blocked?: boolean; needsApproval?: boolean; reason?: string }> => {
    const mode = opts?.forceRuntime || (runtime === "cloud" ? "cloud" : runtime === "browser" ? "browser" : (cloudInfo.configured && cloudInfo.hasToken ? "cloud" : "browser"));
    const risk = classifyTerminalCommand(command);
    if (risk.risk === "blocked") {
      appendLog({ id: uid("l"), kind: "error", command, cwd, stderr: `Blocked: ${risk.reason}`, exitCode: 126, runtime: mode, stepNum: opts?.stepNum, maxSteps: opts?.maxSteps });
      return { stdout: "", stderr: `Blocked: ${risk.reason}`, exitCode: 126, cwd, blocked: true, reason: risk.reason };
    }
    if (risk.risk === "dangerous" && !opts?.approveDangerous) {
      return { stdout: "", stderr: `Approval required: ${risk.reason}`, exitCode: 0, cwd, needsApproval: true, reason: risk.reason };
    }

    updateActiveTab((t) => ({
      ...t,
      history: t.history[t.history.length - 1] === command ? t.history : [...t.history, command].slice(-80)
    }));

    if (mode === "browser") {
      const r = await sharedBrowserShell.exec(command);
      updateActiveTab((t) => ({ ...t, cwd: r.cwd }));
      if (r.clear) {
        updateActiveTab((t) => ({ ...t, logs: [] }));
      } else {
        appendLog({
          id: uid("l"),
          kind: "cmd",
          command,
          cwd,
          stdout: r.stdout,
          stderr: r.stderr,
          exitCode: r.exitCode,
          durationMs: r.durationMs,
          runtime: "browser",
          images: r.images,
          stepNum: opts?.stepNum,
          maxSteps: opts?.maxSteps
        });
      }
      await refreshFiles("browser");
      return r;
    }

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
      appendLog({ id: uid("l"), kind: "error", command, cwd, stderr: d.error || "Cloud Linux runner not connected.", exitCode: 1, runtime: "cloud" });
      setShowCloudModal(true);
      return { stdout: "", stderr: d.error || "Cloud runner not connected", exitCode: 1, cwd };
    }
    const nextCwd = d?.cwd || cwd;
    updateActiveTab((t) => ({ ...t, cwd: nextCwd }));
    const out = {
      stdout: String(d?.stdout || ""),
      stderr: String(d?.stderr || (d?.success === false && d?.error ? d.error : "")),
      exitCode: Number(d?.exitCode ?? (d?.success ? 0 : 1)),
      cwd: nextCwd
    };
    appendLog({
      id: uid("l"),
      kind: "cmd",
      command,
      cwd,
      stdout: out.stdout,
      stderr: out.stderr,
      exitCode: out.exitCode,
      durationMs: d?.durationMs ?? undefined,
      runtime: "cloud",
      stepNum: opts?.stepNum,
      maxSteps: opts?.maxSteps
    });
    await refreshFiles("cloud");
    return out;
  }, [appendLog, cloudInfo.configured, cloudInfo.hasToken, cwd, refreshFiles, runtime, sessionId, updateActiveTab]);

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
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      appendLog({ id: uid("l"), kind: "error", command: cmd, cwd, stderr: message, exitCode: 1, runtime: runtime === "cloud" ? "cloud" : runtime === "browser" ? "browser" : (cloudInfo.configured && cloudInfo.hasToken ? "cloud" : "browser") });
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
    const maxSteps = 24;
    let completionNote: string | null = null;
    let shouldSummarize = false;
    let waitingForApproval = false;
    setAgentTrace({ goal: cleanGoal, step: history.length + 1, maxSteps });
    if (initialHistory.length === 0) {
      appendLog({ id: uid("l"), kind: "agent", text: cleanGoal, runtime: runtime === "cloud" ? "cloud" : runtime === "browser" ? "browser" : (cloudInfo.configured && cloudInfo.hasToken ? "cloud" : "browser") });
    }

    try {
      for (let step = history.length + 1; step <= maxSteps; step++) {
        if (abortRef.current) {
          completionNote = "The user stopped the agent. The task may be incomplete.";
          shouldSummarize = true;
          break;
        }
        setAgentStep(`Planning step ${step}/${maxSteps}…`);
        setAgentTrace((prev) => prev ? { ...prev, step } : { goal: cleanGoal, step, maxSteps });
        const fileList = files.map((f) => f.path);
        let plan = await api({
          action: "terminal_plan",
          goal: cleanGoal,
          runtime: runtime === "cloud" ? "cloud" : runtime === "browser" ? "browser" : (cloudInfo.configured && cloudInfo.hasToken ? "cloud" : "browser"),
          availableRuntimes: cloudInfo.configured && cloudInfo.hasToken ? ["browser", "cloud"] : ["browser"],
          cwd,
          fileList,
          history
        });
        if (!plan?.success) {
          await new Promise((resolve) => window.setTimeout(resolve, 350));
          plan = await api({
            action: "terminal_plan",
            goal: cleanGoal,
            runtime: runtime === "cloud" ? "cloud" : runtime === "browser" ? "browser" : (cloudInfo.configured && cloudInfo.hasToken ? "cloud" : "browser"),
            availableRuntimes: cloudInfo.configured && cloudInfo.hasToken ? ["browser", "cloud"] : ["browser"],
            cwd,
            fileList,
            history
          });
          if (!plan?.success) {
            completionNote = `The planner failed twice: ${plan?.error || "Unknown planner error"}. Task completion is not confirmed.`;
            shouldSummarize = true;
            break;
          }
        }
        if (plan.thought) {
          setAgentTrace((prev) => prev ? { ...prev, lastThought: plan.thought } : prev);
        }
        if (plan.done || !plan.command) {
          completionNote = "The planner reported completion. Summarize only what is supported by executed command output; do not infer success.";
          shouldSummarize = true;
          break;
        }
        if (plan.thought) {
          appendLog({ id: uid("l"), kind: "info", text: `Step ${step}/${maxSteps} · ${plan.thought}` });
        }
        if (plan.blocked) {
          appendLog({ id: uid("l"), kind: "error", command: plan.command, stderr: `Blocked: ${plan.riskReason}` });
          completionNote = `The next command was blocked: ${plan.riskReason || "safety policy"}. The task may be incomplete.`;
          shouldSummarize = true;
          break;
        }
        if (plan.needsApproval) {
          waitingForApproval = true;
          setApproval({
            command: plan.command,
            reason: plan.riskReason || "Confirmation required",
            source: "agent",
            agentGoal: cleanGoal,
            agentHistory: history
          });
          break;
        }
        setAgentStep(`Executing step ${step}/${maxSteps}: ${plan.command.slice(0, 44)}…`);
        const planRuntime = plan.runtime === "cloud" || plan.runtime === "browser"
          ? plan.runtime
          : (runtime === "cloud" ? "cloud" : runtime === "browser" ? "browser" : (cloudInfo.configured && cloudInfo.hasToken ? "cloud" : "browser"));
        if (runtime === "auto" && planRuntime !== (cloudInfo.configured && cloudInfo.hasToken ? "cloud" : "browser")) {
          setRuntime(planRuntime);
        }
        const res = await executeSingleCommand(plan.command, { forceRuntime: planRuntime, stepNum: step, maxSteps });
        history.push({ command: plan.command, stdout: res.stdout, stderr: res.stderr, exitCode: res.exitCode });
        if (res.blocked) {
          completionNote = `Execution stopped because a command was blocked: ${res.reason || "safety policy"}. The task may be incomplete.`;
          shouldSummarize = true;
          break;
        }
        if (res.needsApproval) {
          waitingForApproval = true;
          setApproval({
            command: plan.command,
            reason: res.reason || "Confirmation required",
            source: "agent",
            agentGoal: cleanGoal,
            agentHistory: history.slice(0, -1)
          });
          break;
        }
      }
      if (!waitingForApproval && !shouldSummarize && history.length >= maxSteps) {
        completionNote = `The agent reached its ${maxSteps}-step limit. Task completion is not confirmed.`;
        shouldSummarize = true;
      }
      if (shouldSummarize && !waitingForApproval) {
        setAgentStep("Summarizing verified command output…");
        const summary = await api({
          action: "terminal_plan",
          goal: cleanGoal,
          runtime: runtime === "cloud" ? "cloud" : runtime === "browser" ? "browser" : (cloudInfo.configured && cloudInfo.hasToken ? "cloud" : "browser"),
          summarize: true,
          executionNote: completionNote,
          history
        });
        const fallback = `Agent stopped after ${history.length} command${history.length === 1 ? "" : "s"}. Task completion is not confirmed.`;
        const summaryText = summary?.success && typeof summary.message === "string" && summary.message.trim()
          ? summary.message
          : `${fallback}${summary?.error ? `\n${summary.error}` : ""}`;
        const taskUnconfirmed = Boolean(completionNote && /may be incomplete|not confirmed/i.test(completionNote));
        appendLog({
          id: uid("l"),
          kind: "agent",
          text: taskUnconfirmed && !/completion not confirmed/i.test(summaryText)
            ? `Task completion not confirmed. ${summaryText}`
            : summaryText
        });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      appendLog({ id: uid("l"), kind: "error", stderr: `Terminal agent stopped: ${message}` });
    } finally {
      setAgentStep(null);
      setAgentTrace(null);
      setRunning(false);
    }
  }, [appendLog, cloudInfo.configured, cloudInfo.hasToken, cwd, executeSingleCommand, files, runtime]);

  const handleFixWithAi = (entry: LogEntry) => {
    if (running) return;
    const errText = (entry.stderr || entry.stdout || "").slice(0, 600);
    const goal = `This command failed with exit ${entry.exitCode ?? 1}: \`${entry.command}\`\nError output:\n${errText}\nDiagnose the root cause, fix the file/command, and re-run to verify exit 0.`;
    void runAgentLoop(goal);
  };

  const handleStopExecution = () => {
    abortRef.current = true;
    setAgentStep("Stopping after the current command…");
    if (runtime === "cloud" || runtime === "auto") {
      void api({ action: "terminal_cancel", sessionId }).catch(() => {});
    }
  };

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
    let content = "";
    if (runtime === "browser") {
      content = sharedBrowserShell.fs.readFile(f.path) ?? "";
    } else {
      const d = await api({ action: "terminal_files", op: "read", path: f.path, sessionId });
      if (!d?.success) {
        toast(d?.error || "Could not read file", "err");
        return;
      }
      content = String(d.content || "");
    }
    setEditingFile({ path: f.path, content });
    setIdeTab("editor");
    setShowFiles(true);
    if (/\.html?$/i.test(f.path)) {
      setPreviewPath(f.path);
      setPreviewHtml(content);
    }
  };

  const handleSaveFile = async () => {
    if (!editingFile) return;
    if (runtime === "browser") {
      sharedBrowserShell.fs.writeFile(editingFile.path, editingFile.content);
      toast(`Saved ${editingFile.path.split("/").pop()}`, "ok");
      if (/\.html?$/i.test(editingFile.path)) {
        setPreviewPath(editingFile.path);
        setPreviewHtml(editingFile.content);
        setPreviewKey((k) => k + 1);
      }
      await refreshFiles("browser");
      return;
    }
    const d = await api({ action: "terminal_files", op: "write", path: editingFile.path, content: editingFile.content, sessionId });
    if (d?.success) {
      toast(`Saved ${editingFile.path.split("/").pop()}`, "ok");
      await refreshFiles("cloud");
    } else toast(d?.error || "Save failed", "err");
  };

  const handleDeleteFile = async (p: string) => {
    if (runtime === "browser") {
      const r = sharedBrowserShell.fs.deletePath(p, true);
      if (!r.ok) toast(r.error || "Delete failed", "err");
      if (editingFile?.path === p) { setEditingFile(null); setIdeTab("files"); }
      await refreshFiles("browser");
      return;
    }
    const d = await api({ action: "terminal_files", op: "delete", path: p, sessionId });
    if (d?.success) {
      if (editingFile?.path === p) { setEditingFile(null); setIdeTab("files"); }
      await refreshFiles("cloud");
    } else toast(d?.error || "Delete failed", "err");
  };

  const handlePreviewFile = (path?: string, content?: string) => {
    const p = path || previewPath || files.find((f) => /\.html?$/i.test(f.path))?.path || "";
    if (!p) {
      toast("Create or select an .html file to preview", "info");
      return;
    }
    const html = content ?? (runtime === "browser" ? (sharedBrowserShell.fs.readFile(p) || "") : "");
    setPreviewPath(p);
    setPreviewHtml(html);
    setPreviewKey((k) => k + 1);
    setIdeTab("preview");
    setShowFiles(true);
  };

  const copyOut = (id: string, txt: string) => {
    navigator.clipboard?.writeText(txt).catch(() => {});
    setCopiedId(id);
    setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1500);
  };

  const addShellTab = () => {
    tabCounterRef.current += 1;
    const nt = createTab(tabCounterRef.current);
    setTabs((prev) => [...prev, nt]);
    setActiveTabId(nt.id);
    setTimeout(() => cmdInputRef.current?.focus(), 40);
  };

  const closeShellTab = (id: string) => {
    setTabs((prev) => {
      if (prev.length <= 1) return prev;
      const next = prev.filter((t) => t.id !== id);
      if (activeTabId === id && next[0]) setActiveTabId(next[0].id);
      return next;
    });
  };

  const onCmdKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const h = activeTab?.history || [];
    if (e.key === "Enter") {
      e.preventDefault();
      void handleRunManual();
    } else if (e.key === "Tab") {
      e.preventDefault();
      const val = cmdInput;
      const parts = val.split(/\s+/);
      const token = parts[parts.length - 1] || "";
      if (!token) return;
      const isCmdPos = parts.length === 1 && !token.includes("/");
      const candidates = isCmdPos
        ? KNOWN_CMDS.filter((c) => c.startsWith(token.toLowerCase()))
        : files.map((f) => f.path.replace(/^\/workspace\//, "")).filter((fn) => fn.toLowerCase().startsWith(token.toLowerCase()));
      if (candidates.length === 1) {
        parts[parts.length - 1] = candidates[0];
        setCmdInput(parts.join(" ") + (isCmdPos ? " " : ""));
      } else if (candidates.length > 1) {
        appendLog({ id: uid("l"), kind: "info", text: candidates.slice(0, 12).join("   ") });
      }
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
      updateActiveTab((t) => ({ ...t, logs: [] }));
    } else if (e.key.toLowerCase() === "c" && e.ctrlKey && running) {
      e.preventDefault();
      handleStopExecution();
    }
  };

  const editorLineCount = editingFile ? editingFile.content.split("\n").length : 0;

  return (
    <div className="nx-term-root">
      {/* Top Runtime + Session Toolbar */}
      <div className="nx-term-bar">
        <div className="nx-term-bar-left">
          <div className="nx-term-title">
            <span className="nx-term-title-icon"><TerminalSquare size={15} /></span>
            <span><strong>Workspace</strong><small>Terminal</small></span>
          </div>
          <div className="nx-term-seg" role="tablist" aria-label="Terminal runtime">
            <button
              className={`nx-term-seg-btn${runtime === "auto" ? " active" : ""}`}
              onClick={() => { runtimeChosenRef.current = true; setRuntime("auto"); }}
            >
              <Sparkles size={13} /> Auto
            </button>
            <button
              className={`nx-term-seg-btn${runtime === "browser" ? " active" : ""}`}
              onClick={() => { runtimeChosenRef.current = true; setRuntime("browser"); }}
            >
              <Laptop size={13} /> Local Sandbox
            </button>
            <button
              className={`nx-term-seg-btn${runtime === "cloud" ? " active" : ""}`}
              onClick={() => {
                runtimeChosenRef.current = true;
                setRuntime("cloud");
                if (!cloudInfo.configured || !cloudInfo.hasToken) setShowCloudModal(true);
              }}
            >
              <Cloud size={13} /> Cloud Linux
              <span className={`nx-term-dot${cloudInfo.configured ? " ok" : ""}`} />
            </button>
          </div>
          <span className="nx-term-cwd" title={cwd}>{cwd}</span>
        </div>

        <div className="nx-term-bar-right">
          <span className={`nx-term-runtime-status${runtime === "cloud" && cloudInfo.configured && cloudInfo.hasToken ? " ready" : ""}`}>
            <span />
            {runtime === "auto"
              ? (cloudInfo.configured && cloudInfo.hasToken ? "AI · Cloud/Linux + Local" : "AI · Local Sandbox")
              : runtime === "cloud" && cloudInfo.configured && cloudInfo.hasToken
              ? `Linux · ${cloudInfo.host}`
              : runtime === "cloud" ? "Runner setup needed" : "Browser sandbox"}
          </span>
          <button className="nx-chip" onClick={() => handlePreviewFile()} title="Open Live HTML Preview">
            <Eye size={12} /> <span className="nx-hide-xs">Preview</span>
          </button>
          <button className="nx-chip" onClick={() => setShowCloudModal(true)} title="Cloud Linux runner configuration">
            <Cloud size={12} /> <span className="nx-hide-xs">{cloudInfo.configured ? "Runner" : "Linux"}</span>
          </button>
          <button className={`nx-icon-btn${showFiles ? " active" : ""}`} onClick={() => setShowFiles((v) => !v)} title="Toggle IDE pane">
            <Folder size={15} />
          </button>
          {runtime === "browser" && (
            <button
              className="nx-icon-btn"
              title="Reset sample workspace"
              onClick={async () => {
                await sharedBrowserShell.fs.resetToDefaults();
                updateActiveTab((t) => ({ ...t, cwd: "/workspace" }));
                await refreshFiles("browser");
                toast("Workspace reset", "ok");
              }}
            >
              <RotateCcw size={14} />
            </button>
          )}
          <button className="nx-icon-btn" onClick={() => updateActiveTab((t) => ({ ...t, logs: [] }))} title="Clear terminal (Ctrl+L)">
            <Trash2 size={14} />
          </button>
        </div>
      </div>

      {/* Live Multi-Tab Shell Strip + Runtime Stack */}
      <div className="nx-term-tabstrip">
        <div className="nx-term-tabs">
          {tabs.map((t) => (
            <div key={t.id} className={`nx-term-tab${t.id === activeTab?.id ? " active" : ""}`}>
              <button type="button" className="nx-term-tab-btn" onClick={() => setActiveTabId(t.id)}>
                <TerminalSquare size={11} />
                <span>{t.title}</span>
              </button>
              {tabs.length > 1 && (
                <button type="button" className="nx-term-tab-x" onClick={() => closeShellTab(t.id)} title="Close shell">
                  <X size={10} />
                </button>
              )}
            </div>
          ))}
          <button type="button" className="nx-term-tab-add" onClick={addShellTab} title="New shell tab">
            <Plus size={12} />
          </button>
        </div>
        <div className="nx-term-stack">
          {(runtime === "cloud" ? RUNTIME_PILLS_CLOUD : RUNTIME_PILLS_BROWSER).map((p) => (
            <span key={p} className="nx-term-pkg-pill">{p}</span>
          ))}
        </div>
      </div>

      {/* Agentic Task Runner Bar */}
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
        <div className="nx-term-agent-ico"><Sparkles size={15} /></div>
        <input
          className="nx-term-agent-input"
          value={agentGoal}
          onChange={(e) => setAgentGoal(e.target.value)}
          placeholder={
            runtime === "browser"
              ? "Assign an autonomous terminal task (Plan → Run → Fix → Verify)…"
              : runtime === "cloud"
                ? "Assign a Cloud Linux task (git, npm, pip, ffmpeg, pytest, gcc)…"
                : "AI will choose Local or Cloud Linux and verify the result…"
          }
          disabled={running}
        />
        {running ? (
          <button type="button" className="nx-btn sm danger" onClick={handleStopExecution}>
            <Square size={12} /> Stop after command
          </button>
        ) : (
          <button type="submit" className="nx-btn sm primary" disabled={!agentGoal.trim()}>
            <Send size={13} /> Run
          </button>
        )}
      </form>

      {/* Main Split Workspace */}
      <div className="nx-term-body">
        <div className="nx-term-console-col">
          {agentTrace && (
            <div className="nx-term-plan-banner">
              <div className="nx-row-nowrap" style={{ gap: 8, alignItems: "center", minWidth: 0 }}>
                <Loader2 size={13} className="nx-spin" color="var(--accent)" />
                <strong style={{ fontSize: 12 }}>Agent Loop</strong>
                <span className="nx-badge accent">Step {agentTrace.step}/{agentTrace.maxSteps}</span>
                <span className="nx-muted" style={{ fontSize: 11.8, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {agentTrace.lastThought || agentTrace.goal}
                </span>
              </div>
              <button type="button" className="nx-chip" style={{ padding: "2px 8px", fontSize: 11 }} onClick={() => { abortRef.current = true; }}>
                Stop
              </button>
            </div>
          )}

          <div className="nx-term-scroll" ref={scrollRef}>
            {logs.length === 0 && (
              <div className="nx-term-empty">
                <div className="nx-term-empty-head">
                  <TerminalSquare size={19} />
                  <span>{runtime === "browser" ? "NEXUS Local Sandbox" : "NEXUS Cloud Linux"}</span>
                </div>
                <p className="nx-muted" style={{ margin: 0, fontSize: 12.6, lineHeight: 1.55, maxWidth: 560 }}>
                  {runtime === "browser"
                    ? "Persistent /workspace synced across Chat & Agent Studio. Supports 35+ Unix commands, Tab autocomplete, Ctrl+L clear, sandboxed Node/JS, Python 3.12 with scientific stack (inline PNG plots), live HTML Preview, and automatic AI error-repair."
                    : cloudInfo.configured
                      ? `Connected to ${cloudInfo.host}. Native Ubuntu container with bash, git, node 22, pnpm, typescript, python3, ffmpeg, imagemagick, gcc & doc libraries.`
                      : "No Cloud Linux runner connected. Local Sandbox is ready immediately — or connect a Cloud Linux runner for native git, npm, ffmpeg, and gcc."}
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
                    <span className="nx-term-prompt-full"><span className="nx-term-prompt">user@nexus</span><span className="nx-term-colon">:</span></span>
                    <span className="nx-term-path">{entry.cwd || cwd}</span>
                    <span className="nx-term-dollar">$</span>
                    <code className="nx-term-cmd-txt">{entry.command}</code>
                    <span className="nx-term-meta">
                      {entry.stepNum && (
                        <span className="nx-term-ec step">#{entry.stepNum}</span>
                      )}
                      {typeof entry.exitCode === "number" && (
                        <span className={`nx-term-ec${entry.exitCode === 0 ? " ok" : " err"}`}>
                          {entry.exitCode === 0 ? "exit 0" : `exit ${entry.exitCode}`}
                        </span>
                      )}
                      {typeof entry.durationMs === "number" && <span>{entry.durationMs}ms</span>}
                      <button
                        className="nx-term-copy"
                        title="Rerun command"
                        disabled={running}
                        onClick={() => void handleRunManual(entry.command)}
                      >
                        <Play size={10} />
                      </button>
                      {(entry.stdout || entry.stderr) && (
                        <button className="nx-term-copy" title="Copy output" onClick={() => copyOut(entry.id, [entry.stdout, entry.stderr].filter(Boolean).join("\n"))}>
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
                {entry.command && typeof entry.exitCode === "number" && entry.exitCode !== 0 && (
                  <div style={{ marginTop: 4 }}>
                    <button
                      type="button"
                      className="nx-chip active"
                      style={{ fontSize: 11, padding: "2px 8px" }}
                      disabled={running}
                      onClick={() => handleFixWithAi(entry)}
                    >
                      <Wrench size={11} /> Fix with AI
                    </button>
                  </div>
                )}
                {entry.images && entry.images.length > 0 && (
                  <div className="nx-col" style={{ gap: 8, marginTop: 6 }}>
                    {entry.images.map((im, ii) => (
                      <div key={ii} className="nx-col" style={{ gap: 6, alignItems: "flex-start" }}>
                        <img src={im.dataUrl} alt={im.name} style={{ maxWidth: 480, width: "100%", borderRadius: 10, background: "#fff", border: "1px solid rgba(255,255,255,0.14)" }} />
                        <button className="nx-btn sm" onClick={() => void downloadMediaUrl(im.dataUrl, im.name)}>
                          <Download size={12} /> {im.name}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}

            {agentStep && (
              <div className="nx-term-status">
                <Loader2 size={13} className="nx-spin" />
                <span>{agentStep}</span>
              </div>
            )}

            {approval && (
              <div className="nx-term-approval" role="alertdialog" aria-label="Confirm terminal command">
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
                  <button className="nx-btn primary sm" onClick={() => void handleApprove()}>
                    <Play size={12} /> Approve &amp; Run
                  </button>
                  <button className="nx-btn sm" onClick={() => { setApproval(null); toast("Command cancelled", "info"); }}>
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="nx-term-input-row">
            <span className="nx-term-prompt-full"><span className="nx-term-prompt">user@nexus</span><span className="nx-term-colon">:</span></span>
            <span className="nx-term-path">{cwd}</span>
            <span className="nx-term-dollar">$</span>
            <input
              ref={cmdInputRef}
              className="nx-term-input"
              value={cmdInput}
              onChange={(e) => setCmdInput(e.target.value)}
              onKeyDown={onCmdKeyDown}
              placeholder="Enter command… (Tab autocomplete · ↑/↓ history · Ctrl+L clear)"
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

        {/* 3-Tab Right IDE Pane: Files | Editor | Live Preview */}
        {showFiles && (
          <aside className="nx-term-files">
            <div className="nx-term-ide-tabs">
              <button className={`nx-term-ide-tab${ideTab === "files" ? " active" : ""}`} onClick={() => setIdeTab("files")}>
                <FolderOpen size={12} /> Files
              </button>
              <button className={`nx-term-ide-tab${ideTab === "editor" ? " active" : ""}`} onClick={() => setIdeTab("editor")}>
                <FileCode2 size={12} /> Editor
              </button>
              <button className={`nx-term-ide-tab${ideTab === "preview" ? " active" : ""}`} onClick={() => handlePreviewFile()}>
                <Eye size={12} /> Preview
              </button>
            </div>

            {ideTab === "files" && (
              <>
                <div className="nx-term-files-head">
                  <span style={{ fontSize: 12, fontWeight: 600 }}>/workspace ({files.length})</span>
                  <div style={{ display: "flex", gap: 4 }}>
                    <button
                      className="nx-icon-btn"
                      title="New HTML page"
                      onClick={() => {
                        setEditingFile({ path: "/workspace/app.html", content: "<!doctype html>\n<html lang=\"en\">\n<head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>NEXUS App</title></head>\n<body style=\"font-family:system-ui;padding:24px\"><h1>Hello NEXUS!</h1></body>\n</html>\n" });
                        setIdeTab("editor");
                      }}
                    >
                      <Plus size={13} />
                    </button>
                    <button className="nx-icon-btn" title="Refresh files" onClick={() => void refreshFiles()}>
                      <RefreshCw size={12} />
                    </button>
                  </div>
                </div>
                {filesError && <div className="nx-term-files-error" role="status">{filesError}</div>}
                <div className="nx-term-file-list">
                  {files.length === 0 && <div className="nx-muted" style={{ padding: 12, fontSize: 12 }}>Empty workspace</div>}
                  {files.map((f) => (
                    <div key={f.path} className="nx-term-file-row">
                      <button className="nx-term-file-btn" onClick={() => void handleOpenFile(f)}>
                        {f.type === "dir" ? <Folder size={13} /> : <FileCode2 size={13} />}
                        <span className="nx-term-file-name">{f.path.replace(/^\/workspace\//, "")}</span>
                        {f.type === "file" && <span className="nx-term-file-size">{f.size}B</span>}
                      </button>
                      {f.type === "file" && /\.html?$/i.test(f.path) && (
                        <button className="nx-term-file-del" onClick={() => handlePreviewFile(f.path)} title="Live Preview">
                          <Eye size={11} />
                        </button>
                      )}
                      <button className="nx-term-file-del" onClick={() => void handleDeleteFile(f.path)} title="Delete">
                        <Trash2 size={11} />
                      </button>
                    </div>
                  ))}
                </div>
              </>
            )}

            {ideTab === "editor" && (
              editingFile ? (
                <div className="nx-term-editor">
                  <div className="nx-term-editor-top">
                    <input className="nx-term-editor-name" value={editingFile.path} onChange={(e) => setEditingFile({ ...editingFile, path: e.target.value })} />
                    <span className="nx-muted" style={{ fontSize: 10.5, flexShrink: 0 }}>{editorLineCount}L</span>
                    <button className="nx-icon-btn" onClick={() => setIdeTab("files")} title="Back to files"><X size={13} /></button>
                  </div>
                  <textarea className="nx-term-editor-area" value={editingFile.content} onChange={(e) => setEditingFile({ ...editingFile, content: e.target.value })} spellCheck={false} />
                  <div className="nx-term-editor-actions">
                    <button className="nx-btn primary sm" onClick={() => void handleSaveFile()}>Save</button>
                    {/\.(py|js|mjs)$/i.test(editingFile.path) && (
                      <button
                        className="nx-btn sm"
                        onClick={async () => {
                          await handleSaveFile();
                          const runner = editingFile.path.endsWith(".py") ? "python3" : "node";
                          void handleRunManual(`${runner} ${editingFile.path}`);
                        }}
                      >
                        <Play size={12} /> Run
                      </button>
                    )}
                    {/\.html?$/i.test(editingFile.path) && (
                      <button className="nx-btn sm" onClick={async () => { await handleSaveFile(); handlePreviewFile(editingFile.path, editingFile.content); }}>
                        <Eye size={12} /> Preview
                      </button>
                    )}
                    <button className="nx-btn sm" onClick={() => downloadTextFile(editingFile.path.split("/").pop() || "file.txt", editingFile.content)}>
                      <Download size={12} />
                    </button>
                  </div>
                </div>
              ) : (
                <div className="nx-empty" style={{ margin: 12 }}>Select a file from Files tab to edit.</div>
              )
            )}

            {ideTab === "preview" && (
              <div className="nx-term-preview-wrap">
                <div className="nx-term-files-head">
                  <span style={{ fontSize: 11.5, fontFamily: "var(--font-mono)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {previewPath ? previewPath.replace(/^\/workspace\//, "") : "No HTML file"}
                  </span>
                  <div className="nx-row-nowrap" style={{ gap: 3 }}>
                    <button className={`nx-icon-btn${!previewMobile ? " active" : ""}`} title="Desktop preview" onClick={() => setPreviewMobile(false)}><Monitor size={12} /></button>
                    <button className={`nx-icon-btn${previewMobile ? " active" : ""}`} title="Mobile 390px preview" onClick={() => setPreviewMobile(true)}><Smartphone size={12} /></button>
                    <button className="nx-icon-btn" title="Reload preview" onClick={() => { if (previewPath && runtime === "browser") setPreviewHtml(sharedBrowserShell.fs.readFile(previewPath) || ""); setPreviewKey((k) => k + 1); }}><RefreshCw size={12} /></button>
                  </div>
                </div>
                {previewHtml ? (
                  <div className={`nx-term-preview-stage${previewMobile ? " mobile" : ""}`}>
                    <iframe
                      key={previewKey}
                      title="NEXUS Live Preview"
                      sandbox="allow-scripts"
                      srcDoc={previewHtml}
                      className="nx-term-preview-frame"
                    />
                  </div>
                ) : (
                  <div className="nx-empty" style={{ margin: 12 }}>Open or create an <code>.html</code> file to see live preview here.</div>
                )}
              </div>
            )}
          </aside>
        )}
      </div>

      {showCloudModal && (
        <div className="nx-modal-bg" onClick={() => setShowCloudModal(false)}>
          <div className="nx-modal" style={{ maxWidth: 560, padding: 20 }} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Cloud Linux Runner">
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 650, fontSize: 15 }}>
                <Cloud size={17} /> Connect Cloud Linux Runner
              </div>
              <button className="nx-icon-btn" onClick={() => setShowCloudModal(false)}><X size={15} /></button>
            </div>
            <p className="nx-muted" style={{ margin: "0 0 12px", fontSize: 12.6, lineHeight: 1.55 }}>
              Status: {cloudInfo.configured ? <strong style={{ color: "var(--ok)" }}>Connected ({cloudInfo.host})</strong> : <strong style={{ color: "var(--warn)" }}>Local Sandbox active</strong>}.
              Deploy <code>sandbox-runner/</code> for native Ubuntu Linux (<code>git</code>, <code>node 22</code>, <code>pnpm</code>, <code>typescript</code>, <code>ffmpeg</code>, <code>imagemagick</code>, <code>gcc</code>, <code>opencv</code>, <code>pypdf</code>, <code>openpyxl</code>, <code>pytest</code>), then set Worker secrets <code>SANDBOX_RUNNER_URL</code> &amp; <code>SANDBOX_RUNNER_TOKEN</code>:
            </p>
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div className="nx-term-host-card">
                <div className="nx-term-host-title">1. Modal (persistent Volume + full package stack)</div>
                <pre className="nx-term-host-code">{`pip install modal && modal setup\nmodal secret create nexus-sandbox SANDBOX_RUNNER_TOKEN="$(openssl rand -hex 24)"\nmodal deploy sandbox-runner/modal_app.py`}</pre>
              </div>
              <div className="nx-term-host-card">
                <div className="nx-term-host-title">2. Docker / Oracle Always Free ARM VM</div>
                <pre className="nx-term-host-code">{`docker build -t nexus-runner sandbox-runner/\ndocker run -d -p 8787:8787 -e SANDBOX_RUNNER_TOKEN="<token>" -v nexus_data:/data nexus-runner`}</pre>
              </div>
              <div className="nx-term-host-card">
                <div className="nx-term-host-title">3. Local Linux / macOS / Termux</div>
                <pre className="nx-term-host-code">{`bash sandbox-runner/termux-start.sh\ncloudflared tunnel --url http://127.0.0.1:8787`}</pre>
              </div>
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 14 }}>
              <button className="nx-btn sm" onClick={() => { void loadStatus(); toast("Refreshed status", "info"); }}>
                <RefreshCw size={13} /> Recheck
              </button>
              <button className="nx-btn primary sm" onClick={() => setShowCloudModal(false)}>Done</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
