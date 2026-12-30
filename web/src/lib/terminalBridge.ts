import { BrowserShell, type RuntimeBridgeRequest, type RuntimeBridgeResult, classifyTerminalCommand } from "./browserShell";
import { api, uid } from "./api";

export const sharedBrowserShell = new BrowserShell();

/** Exact parity with features/terminal-engine.js shouldAutoRunTerminalInChat(). */
export function shouldAutoRunTerminalInChat(message: string): boolean {
  const m = String(message || "").trim();
  if (!m || m.length > 4000) return false;
  if (/^\/terminal(\s|$)/i.test(m)) return true;
  const ml = m.toLowerCase();
  if (/\b(mat\s+run|nahi\s+run|nhi\s+run|na\s+run|don'?t\s+run|do\s+not\s+run|not\s+(?:in\s+)?sandbox|no\s+sandbox|bina\s+sandbox|sandbox\s+me(?:in)?\s+mat|sandbox\s+mat|mat\s+chala|nahi\s+chala)\b/.test(ml)) {
    return false;
  }
  if (/\b(web\s*search|google\s*search|online\s*search|latest\s+news|news\s+about|cbse|ncert|icse)\b/.test(ml)) return false;
  if (/\b(cloudflare|github|netlify|vercel|supabase|linear|notion|slack|discord|stripe|sentry|asana|canva|figma|hubspot|zoom|telegram|airtable|dropbox|atlassian|jira|confluence|gmail|google\s*drive|google\s*calendar|mcp|connector|connectors)\b/.test(ml)) {
    return false;
  }
  const hasExplicitTerminal = /\b(terminal|bash|shell|command\s*line|cli)\b/.test(ml) && /\b(run|execute|chala|chalao|open|use|test|check|list|ls|cat|grep|jq|mkdir|echo|python3?|node|pip|script|file|access|hai|kya|do\s+you\s+have)\b/.test(ml);
  const hasRunScript = /\b(run|execute|chala|chalao|test)\b/.test(ml) && /\b(python3?|node(?:\.js)?|script|ls|pwd|cat|grep|jq|awk|sed|find|csv|pandas|numpy|matplotlib|chart|plot|sqlite)\b/.test(ml);
  const hasCodeAction = /\b(pip\s+install|ls\s+-[la]+|mkdir\s+-p|cat\s+>|jq\s+['".]|python3?\s+-c|node\s+-e)\b/.test(ml);
  const hasDataPlot = /\b(plot|chart|graph)\b/.test(ml) && /\b(python|matplotlib|csv|pandas|numpy|data|sales|histogram|bar\s+chart|line\s+chart)\b/.test(ml);
  return hasExplicitTerminal || hasRunScript || hasCodeAction || hasDataPlot;
}

export function attachIframeRuntimeBridge(
  iframeRef: React.RefObject<HTMLIFrameElement | null>,
  onProgress?: (text: string | null) => void,
  timeoutSec = 60
): () => void {
  const pending = new Map<string, { resolve: (r: RuntimeBridgeResult) => void; timer: number }>();

  const onMessage = (ev: MessageEvent) => {
    if (!iframeRef.current || ev.source !== iframeRef.current.contentWindow) return;
    const msg = ev.data;
    if (!msg || typeof msg !== "object") return;
    if (msg.type === "nx_rt_progress" && msg.text) {
      onProgress?.(String(msg.text));
      return;
    }
    if (msg.type === "nx_rt_result" && msg.id && pending.has(msg.id)) {
      const entry = pending.get(msg.id)!;
      window.clearTimeout(entry.timer);
      pending.delete(msg.id);
      onProgress?.(null);
      entry.resolve({
        stdout: String(msg.stdout || ""),
        stderr: String(msg.stderr || ""),
        exitCode: Number(msg.exitCode ?? 0),
        fsOps: Array.isArray(msg.fsOps) ? msg.fsOps : [],
        images: Array.isArray(msg.images) ? msg.images : []
      });
    }
  };

  window.addEventListener("message", onMessage);
  sharedBrowserShell.setRuntimeRunner((req: RuntimeBridgeRequest) => {
    return new Promise<RuntimeBridgeResult>((resolve) => {
      const win = iframeRef.current?.contentWindow;
      if (!win) {
        return resolve({ stdout: "", stderr: "Terminal runtime initializing — retry in a second.\n", exitCode: 1, fsOps: [], images: [] });
      }
      const id = uid("rt");
      const capMs = Math.min(Math.max((Number(timeoutSec) || 60) * 1000, 10000), 120000);
      const timer = window.setTimeout(() => {
        if (pending.has(id)) {
          pending.delete(id);
          onProgress?.(null);
          resolve({ stdout: "", stderr: `Execution timed out (${Math.round(capMs / 1000)}s).\n`, exitCode: 124, fsOps: [], images: [] });
        }
      }, capMs);
      pending.set(id, { resolve, timer });
      win.postMessage({ ...req, id }, "*");
    });
  });

  return () => {
    window.removeEventListener("message", onMessage);
    for (const p of pending.values()) window.clearTimeout(p.timer);
    pending.clear();
  };
}

export async function resolvePreferredTerminalRuntime(pref: "auto" | "browser" | "cloud"): Promise<"browser" | "cloud"> {
  if (pref === "browser") return "browser";
  try {
    const st = await api({ action: "terminal_status" });
    if (st?.cloudRuntime?.configured) return "cloud";
  } catch {}
  return pref === "cloud" ? "cloud" : "browser";
}

export async function execTerminalCommand(
  command: string,
  opts: {
    runtime: "browser" | "cloud";
    cwd: string;
    sessionId: string;
    approveDangerous?: boolean;
    autoPackages?: boolean;
    timeoutSec?: number;
  }
): Promise<{
  stdout: string;
  stderr: string;
  exitCode: number;
  cwd: string;
  durationMs: number;
  images: Array<{ name: string; dataUrl: string }>;
  blocked?: boolean;
  needsApproval?: boolean;
  reason?: string;
}> {
  const cls = classifyTerminalCommand(command);
  if (cls.risk === "blocked") {
    return { stdout: "", stderr: `Blocked: ${cls.reason}`, exitCode: 126, cwd: opts.cwd, durationMs: 0, images: [], blocked: true, reason: cls.reason };
  }
  if (cls.risk === "dangerous" && !opts.approveDangerous) {
    return { stdout: "", stderr: `Approval required: ${cls.reason}`, exitCode: 0, cwd: opts.cwd, durationMs: 0, images: [], needsApproval: true, reason: cls.reason };
  }

  if (opts.runtime === "browser") {
    sharedBrowserShell.autoPackages = opts.autoPackages !== false;
    const r = await sharedBrowserShell.exec(command);
    return { ...r, images: r.images || [] };
  }

  const t0 = Date.now();
  const d = await api({
    action: "terminal_exec",
    command,
    cwd: opts.cwd,
    sessionId: opts.sessionId,
    timeoutMs: Math.min(Math.max((Number(opts.timeoutSec) || 30) * 1000, 5000), 120000),
    approveDangerous: opts.approveDangerous === true
  });
  if (d?.needsApproval) {
    return { stdout: "", stderr: d.error || "Approval required", exitCode: 0, cwd: opts.cwd, durationMs: Date.now() - t0, images: [], needsApproval: true, reason: d.reason || d.error };
  }
  return {
    stdout: String(d?.stdout || ""),
    stderr: String(d?.stderr || (d?.success === false && d?.error ? d.error : "")),
    exitCode: Number(d?.exitCode ?? (d?.success ? 0 : 1)),
    cwd: d?.cwd || opts.cwd,
    durationMs: Number(d?.durationMs ?? (Date.now() - t0)),
    images: []
  };
}
