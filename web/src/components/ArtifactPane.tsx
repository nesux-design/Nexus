import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  Code2,
  Columns2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  Maximize2,
  Minimize2,
  Monitor,
  Save,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Tablet,
  Terminal,
  Trash2,
  X
} from "lucide-react";
import { api, copyText, downloadTextFile } from "../lib/api";
import { sharedBrowserShell } from "../lib/terminalBridge";
import type { ArtifactPayload, ToastFn } from "../lib/types";
import { Markdown } from "./Markdown";

interface Props {
  artifact: ArtifactPayload;
  onClose: () => void;
  onFixInChat?: (prompt: string) => void;
  onWorkspaceChanged?: () => void;
  toast: ToastFn;
}

interface ConsoleEntry {
  level: "log" | "warn" | "error";
  text: string;
  ts: string;
}

interface VerifyReport {
  score: number;
  passed: boolean;
  errorCount: number;
  warnCount: number;
  grade?: string;
  securityScore?: number;
  a11yScore?: number;
  seoScore?: number;
  issues: Array<{ severity: string; code: string; message: string }>;
}

type ViewportMode = "desktop" | "tablet" | "mobile";

const CONSOLE_BRIDGE_SCRIPT = `<script>
(function(){
  function send(level, args){
    try {
      var text = Array.prototype.slice.call(args).map(function(a){
        if (typeof a === 'string') return a;
        try { return JSON.stringify(a); } catch(e) { return String(a); }
      }).join(' ');
      parent.postMessage({ type: 'nx_art_console', level: level, text: text.slice(0, 800) }, '*');
    } catch(e){}
  }
  ['log','warn','error'].forEach(function(lvl){
    var orig = console[lvl];
    console[lvl] = function(){ send(lvl, arguments); return orig && orig.apply(console, arguments); };
  });
  window.addEventListener('error', function(e){
    send('error', [(e.message || 'Runtime error') + (e.lineno ? ' (line ' + e.lineno + ')' : '')]);
  });
  window.addEventListener('unhandledrejection', function(e){
    send('error', ['Unhandled promise rejection: ' + (e.reason && e.reason.message ? e.reason.message : String(e.reason))]);
  });
})();
</script>`;

function injectConsoleBridge(html: string): string {
  if (!html) return html;
  if (/<head[^>]*>/i.test(html)) {
    return html.replace(/<head[^>]*>/i, (m) => `${m}\n${CONSOLE_BRIDGE_SCRIPT}`);
  }
  return `${CONSOLE_BRIDGE_SCRIPT}\n${html}`;
}

export function ArtifactPane({ artifact, onClose, onFixInChat, onWorkspaceChanged, toast }: Props) {
  const canPreview =
    artifact.kind === "html" ||
    artifact.kind === "svg" ||
    artifact.kind === "markdown" ||
    !!artifact.url;

  const [tab, setTab] = useState<"preview" | "split" | "code">(canPreview ? "preview" : "code");
  const [viewport, setViewport] = useState<ViewportMode>("desktop");
  const [expanded, setExpanded] = useState(false);
  const [draft, setDraft] = useState(artifact.content || "");
  const [copied, setCopied] = useState(false);
  const [logs, setLogs] = useState<ConsoleEntry[]>([]);
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [verifyReport, setVerifyReport] = useState<VerifyReport | null>(null);

  useEffect(() => {
    setDraft(artifact.content || "");
    setLogs([]);
    setConsoleOpen(false);
    setVerifyReport(null);
    setTab(
      artifact.kind === "html" || artifact.kind === "svg" || artifact.kind === "markdown" || !!artifact.url
        ? "preview"
        : "code"
    );
  }, [artifact]);

  useEffect(() => {
    const onMsg = (ev: MessageEvent) => {
      const d = ev.data;
      if (!d || d.type !== "nx_art_console") return;
      const lvl: ConsoleEntry["level"] =
        d.level === "error" || d.level === "warn" ? d.level : "log";
      setLogs((prev) => [
        ...prev.slice(-49),
        {
          level: lvl,
          text: String(d.text || ""),
          ts: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })
        }
      ]);
      if (lvl === "error") setConsoleOpen(true);
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, []);

  const errorCount = useMemo(() => logs.filter((l) => l.level === "error").length, [logs]);

  const handleCopy = async () => {
    await copyText(draft || artifact.url || "");
    setCopied(true);
    toast("Artifact copied", "ok");
    setTimeout(() => setCopied(false), 1600);
  };

  const suggestedExt =
    artifact.kind === "html"
      ? "html"
      : artifact.kind === "svg"
        ? "svg"
        : artifact.kind === "markdown"
          ? "md"
          : artifact.kind === "diff"
            ? "diff"
            : artifact.language || "txt";

  const suggestedName = useMemo(() => {
    if (artifact.id && artifact.id.startsWith("/workspace/")) {
      return artifact.id;
    }
    const slug = (artifact.title || "artifact")
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 42);
    return slug.includes(".") ? `/workspace/${slug}` : `/workspace/${slug || "artifact"}.${suggestedExt}`;
  }, [artifact.id, artifact.title, suggestedExt]);

  const handleDownload = () => {
    const fname = suggestedName.split("/").pop() || `artifact.${suggestedExt}`;
    downloadTextFile(fname, draft);
    toast(`Downloaded ${fname}`, "ok");
  };

  const handleSaveWorkspace = async () => {
    try {
      await sharedBrowserShell.init();
      sharedBrowserShell.fs.writeFile(suggestedName, draft);
      onWorkspaceChanged?.();
      toast(`Saved to ${suggestedName}`, "ok");
    } catch {
      toast("Failed to save to workspace", "err");
    }
  };

  const handleFixErrors = () => {
    if (!onFixInChat) return;
    const errText = logs
      .filter((l) => l.level === "error")
      .map((l) => l.text)
      .join("\n");
    onFixInChat(
      `Fix the runtime error(s) in "${artifact.title}":\n\nErrors:\n\`\`\`\n${errText}\n\`\`\`\n\nCurrent code:\n\`\`\`${suggestedExt}\n${draft.slice(0, 6000)}\n\`\`\``
    );
  };

  const handleVerifyApp = async () => {
    if (!draft.trim() || verifying) return;
    setVerifying(true);
    try {
      let res = await api({ action: "qa_audit", html: draft });
      if (!res || typeof res.score !== "number") {
        res = await api({ action: "app_verify", html: draft });
      }
      if (res && typeof res.score === "number") {
        setVerifyReport({
          score: res.score,
          passed: !!res.passed,
          errorCount: Number(res.errorCount || 0),
          warnCount: Number(res.warnCount || 0),
          grade: res.grade,
          securityScore: res.securityScore,
          a11yScore: res.a11yScore,
          seoScore: res.seoScore,
          issues: Array.isArray(res.issues) ? res.issues : []
        });
        toast(`QA Audit: ${res.score}/100${res.grade ? ` (${res.grade})` : ""} · ${res.errorCount || 0} errors`, res.passed ? "ok" : "err");
      }
    } catch {
      toast("Verification check failed", "err");
    } finally {
      setVerifying(false);
    }
  };

  const handleFixAuditIssues = () => {
    if (!onFixInChat || !verifyReport?.issues?.length) return;
    const list = verifyReport.issues.map((it) => `- [${it.severity.toUpperCase()}] ${it.code}: ${it.message}`).join("\n");
    onFixInChat(
      `Fix these QA & security issues in "${artifact.title}" (current score ${verifyReport.score}/100):\n\n${list}\n\nCurrent code:\n\`\`\`${suggestedExt}\n${draft.slice(0, 6000)}\n\`\`\``
    );
  };

  const previewHtml = useMemo(() => {
    if (artifact.kind === "svg") {
      return `<!doctype html><html><body style="margin:0;display:flex;align-items:center;justify-content:center;min-height:100vh;background:#111">${draft}</body></html>`;
    }
    return injectConsoleBridge(draft);
  }, [artifact.kind, draft]);

  const frameWidth =
    viewport === "mobile" ? "390px" : viewport === "tablet" ? "768px" : "100%";

  const renderPreview = () => {
    if (artifact.url && !draft) {
      return (
        <iframe
          className="nx-artifact-frame"
          style={{ width: frameWidth }}
          src={artifact.url}
          title={artifact.title}
          sandbox="allow-scripts allow-forms allow-same-origin"
        />
      );
    }
    if (artifact.kind === "html" || artifact.kind === "svg") {
      return (
        <div className={`nx-art-viewport${viewport !== "desktop" ? " framed" : ""}`}>
          <iframe
            className="nx-artifact-frame"
            style={{ width: frameWidth }}
            srcDoc={previewHtml}
            title={artifact.title}
            sandbox="allow-scripts"
          />
        </div>
      );
    }
    if (artifact.kind === "markdown") {
      return (
        <div className="nx-panel" style={{ height: "100%", overflowY: "auto" }}>
          <Markdown text={draft} toast={toast} />
        </div>
      );
    }
    return null;
  };

  const renderEditor = () => {
    if (artifact.kind === "diff") {
      const lines = draft.split("\n");
      return (
        <div className="nx-diff-view">
          {lines.map((line, idx) => {
            const cls =
              line.startsWith("+") && !line.startsWith("+++")
                ? "add"
                : line.startsWith("-") && !line.startsWith("---")
                  ? "del"
                  : line.startsWith("@@")
                    ? "hunk"
                    : "ctx";
            return (
              <div key={idx} className={`nx-diff-line ${cls}`}>
                <span className="nx-diff-ln">{idx + 1}</span>
                <span>{line}</span>
              </div>
            );
          })}
        </div>
      );
    }
    return (
      <textarea
        className="nx-art-editor"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        spellCheck={false}
        aria-label="Edit artifact source code"
      />
    );
  };

  return (
    <aside
      className={`nx-artifact-pane${expanded ? " expanded" : ""}`}
      aria-label="Interactive Artifact Workbench"
    >
      <div className="nx-artifact-head">
        <div className="nx-row-nowrap" style={{ minWidth: 0, flex: 1, gap: 7 }}>
          <span className="nx-badge accent">{(artifact.language || artifact.kind).toUpperCase()}</span>
          <strong style={{ fontSize: 13.2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            {artifact.title}
          </strong>
        </div>

        <div className="nx-row-nowrap" style={{ gap: 4 }}>
          {canPreview && (
            <div className="nx-mode-pills">
              <button className={`nx-mode-pill${tab === "preview" ? " active" : ""}`} onClick={() => setTab("preview")} title="Live preview">
                <Eye size={12} /> Preview
              </button>
              <button className={`nx-mode-pill${tab === "split" ? " active" : ""}`} onClick={() => setTab("split")} title="Side-by-side live edit">
                <Columns2 size={12} /> Split
              </button>
              <button className={`nx-mode-pill${tab === "code" ? " active" : ""}`} onClick={() => setTab("code")} title="Edit source code">
                <Code2 size={12} /> Code
              </button>
            </div>
          )}

          {(tab === "preview" || tab === "split") && (artifact.kind === "html" || artifact.kind === "svg") && (
            <div className="nx-mode-pills nx-vp-pills">
              <button className={`nx-mode-pill${viewport === "desktop" ? " active" : ""}`} onClick={() => setViewport("desktop")} title="Desktop viewport">
                <Monitor size={12} />
              </button>
              <button className={`nx-mode-pill${viewport === "tablet" ? " active" : ""}`} onClick={() => setViewport("tablet")} title="Tablet (768px)">
                <Tablet size={12} />
              </button>
              <button className={`nx-mode-pill${viewport === "mobile" ? " active" : ""}`} onClick={() => setViewport("mobile")} title="Mobile (390px)">
                <Smartphone size={12} />
              </button>
            </div>
          )}

          {draft && artifact.kind === "html" && (
            <button
              className={`nx-icon-btn${verifyReport ? (verifyReport.passed ? " active" : "") : ""}`}
              onClick={() => void handleVerifyApp()}
              disabled={verifying}
              title="Run Antigravity Static Verify (syntax, viewport, a11y, broken links)"
              aria-label="Verify app"
            >
              <ShieldCheck size={14} color={verifyReport ? (verifyReport.passed ? "var(--ok)" : "var(--err)") : undefined} />
            </button>
          )}
          {draft && (
            <button className="nx-icon-btn" onClick={() => void handleSaveWorkspace()} title={`Save to ${suggestedName}`}>
              <Save size={14} />
            </button>
          )}
          <button className="nx-icon-btn" onClick={handleCopy} title="Copy source">
            {copied ? <Check size={14} /> : <Copy size={14} />}
          </button>
          {draft && (
            <button className="nx-icon-btn" onClick={handleDownload} title="Download file">
              <Download size={14} />
            </button>
          )}
          {artifact.url && (
            <a className="nx-icon-btn" href={artifact.url} target="_blank" rel="noopener noreferrer" title="Open in new tab">
              <ExternalLink size={14} />
            </a>
          )}
          <button className="nx-icon-btn" onClick={() => setExpanded((e) => !e)} title={expanded ? "Restore width" : "Expand workbench"}>
            {expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>
          <button className="nx-icon-btn" onClick={onClose} title="Close workbench">
            <X size={15} />
          </button>
        </div>
      </div>

      {verifyReport && (
        <div className="nx-art-verify" style={{ borderBottom: "1px solid var(--border)", padding: "8px 12px", background: verifyReport.passed ? "var(--ok-soft)" : "var(--err-soft)", fontSize: 12 }}>
          <div className="nx-row" style={{ justifyContent: "space-between", alignItems: "center", gap: 8 }}>
            <div className="nx-row-nowrap" style={{ gap: 6, alignItems: "center" }}>
              <ShieldCheck size={13} color={verifyReport.passed ? "var(--ok)" : "var(--err)"} />
              <strong>
                Verify Score: {verifyReport.score}/100{verifyReport.grade ? ` · ${verifyReport.grade}` : ""}
              </strong>
              <span className="nx-muted">
                {verifyReport.errorCount} err · {verifyReport.warnCount} warn
                {typeof verifyReport.securityScore === "number" ? ` · Sec ${verifyReport.securityScore}` : ""}
                {typeof verifyReport.a11yScore === "number" ? ` · A11y ${verifyReport.a11yScore}` : ""}
                {typeof verifyReport.seoScore === "number" ? ` · SEO ${verifyReport.seoScore}` : ""}
              </span>
            </div>
            <div className="nx-row-nowrap" style={{ gap: 6 }}>
              {verifyReport.issues.length > 0 && onFixInChat && (
                <button className="nx-chip active" style={{ padding: "2px 8px", fontSize: 11 }} onClick={handleFixAuditIssues}>
                  <Sparkles size={11} /> Auto-fix
                </button>
              )}
              <button className="nx-icon-btn" onClick={() => setVerifyReport(null)} title="Dismiss report"><X size={12} /></button>
            </div>
          </div>
          {verifyReport.issues.length > 0 && (
            <div style={{ marginTop: 6, display: "flex", flexDirection: "column", gap: 3 }}>
              {verifyReport.issues.slice(0, 6).map((it, i) => (
                <div key={i} style={{ fontSize: 11.4, color: "var(--text-primary)" }}>
                  <span style={{ fontWeight: 600, color: it.severity === "error" ? "var(--err)" : it.severity === "warn" ? "var(--warn)" : "var(--text-secondary)" }}>
                    [{it.severity.toUpperCase()}]
                  </span>{" "}
                  {it.message}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <div className={`nx-artifact-body${tab === "split" ? " is-split" : ""}`}>
        {tab === "split" && canPreview ? (
          <>
            <div className="nx-art-split-pane">{renderEditor()}</div>
            <div className="nx-art-split-pane">{renderPreview()}</div>
          </>
        ) : tab === "preview" && canPreview ? (
          renderPreview()
        ) : (
          renderEditor()
        )}
      </div>

      {artifact.kind === "html" && (
        <div className={`nx-art-console${consoleOpen ? " open" : ""}`}>
          <div className="nx-art-console-bar">
            <button className="nx-art-console-toggle" onClick={() => setConsoleOpen((o) => !o)}>
              <Terminal size={12} />
              <span>Console ({logs.length})</span>
              {errorCount > 0 && (
                <span className="nx-badge" style={{ background: "var(--err-soft)", color: "var(--err)", borderColor: "transparent" }}>
                  <AlertTriangle size={10} /> {errorCount}
                </span>
              )}
            </button>
            <div className="nx-row-nowrap" style={{ gap: 6 }}>
              {errorCount > 0 && onFixInChat && (
                <button className="nx-chip active" style={{ padding: "2px 8px", fontSize: 11 }} onClick={handleFixErrors}>
                  <Sparkles size={11} /> Fix with NEXUS
                </button>
              )}
              {logs.length > 0 && (
                <button className="nx-icon-btn" title="Clear console" onClick={() => setLogs([])}>
                  <Trash2 size={12} />
                </button>
              )}
            </div>
          </div>
          {consoleOpen && (
            <div className="nx-art-console-logs">
              {logs.length === 0 ? (
                <div className="nx-muted" style={{ fontSize: 11.5 }}>No console output yet.</div>
              ) : (
                logs.map((l, idx) => (
                  <div key={idx} className={`nx-art-log lvl-${l.level}`}>
                    <span className="nx-art-log-ts">{l.ts}</span>
                    <span>{l.text}</span>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
