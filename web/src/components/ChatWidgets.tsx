import { useEffect, useState } from "react";
import {
  AlertTriangle, ArrowRight, Brain, Check, ChevronDown, ChevronRight, Copy, CreditCard, Database, Download, ExternalLink, Globe,
  Image as ImageIcon, Info, Layers, Loader2, Lock, MapPin, MessageSquare, Play, Plug, RotateCw,
  Scale, Send, ShieldAlert, ShieldCheck, Sparkles, Star, TerminalSquare, Wrench, X, CheckCircle2, XCircle
} from "lucide-react";
import { ConnectorLogo } from "./ConnectorLogo";
import type {
  ActionCardData, ClarifyQuestion, ConnectorVisualData, CouncilAgent, FlashcardItem,
  QuizQuestion, SourceItem, TelegramActionCardData, TelegramCandidate, TerminalStepTrace, ThinkingStep
} from "../lib/types";
import { api, copyText, formatBytes } from "../lib/api";

function stepMeta(step: ThinkingStep) {
  if (step.terminal) return { Icon: TerminalSquare, tone: "accent" };
  const txt = `${step.title || ""} ${step.detail || ""}`.toLowerCase();
  if (/terminal|bash|shell|python|node|pytest|stdout|stderr|command/.test(txt)) {
    return { Icon: TerminalSquare, tone: "accent" };
  }
  if (/mcp|connect|oauth|authorize|plugin|netlify|github|cloudflare|slack|notion|linear|supabase|sentry|stripe|vercel|airtable|asana|figma|hubspot|atlassian|jira/.test(txt)) {
    return { Icon: Plug, tone: "accent" };
  }
  if (/search|web|fetch|browse|research|source|hn|reddit|news/.test(txt)) {
    return { Icon: Globe, tone: "accent" };
  }
  if (/memory|remember|recall|yaad|profile|dream/.test(txt)) {
    return { Icon: Brain, tone: "accent" };
  }
  if (/rag|doc|pdf|table|excel|xlsx|index|chunk/.test(txt)) {
    return { Icon: Database, tone: "accent" };
  }
  if (/image|photo|qr|draw|visual|studio|render/.test(txt)) {
    return { Icon: ImageIcon, tone: "accent" };
  }
  if (/verify|cite|ground|audit|check|approval|security/.test(txt)) {
    return { Icon: ShieldCheck, tone: "accent" };
  }
  if (/tool|call|run|execute|calc|code|diff/.test(txt)) {
    return { Icon: Wrench, tone: "accent" };
  }
  return { Icon: Sparkles, tone: "muted" };
}

function TerminalRunBlock({ run, defaultOpen = true }: { run: TerminalStepTrace; defaultOpen?: boolean }) {
  const [expanded, setExpanded] = useState(defaultOpen);
  const [copied, setCopied] = useState(false);
  const ok = run.exitCode === undefined || run.exitCode === 0;
  const fullOut = [run.stdout, run.stderr].filter(Boolean).join("\n");

  return (
    <div className={`nx-trace-term${ok ? "" : " err"}`}>
      <button type="button" className="nx-trace-term-head" onClick={() => setExpanded((v) => !v)}>
        <code className="nx-trace-term-cmd">$ {run.command}</code>
        <span className="nx-trace-term-meta">
          {typeof run.exitCode === "number" && (
            <span className={`nx-term-ec${ok ? " ok" : " err"}`}>{ok ? `exit 0` : `exit ${run.exitCode}`}</span>
          )}
          {typeof run.durationMs === "number" && <span>{run.durationMs}ms</span>}
          {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        </span>
      </button>
      {expanded && (
        <div className="nx-trace-term-body">
          {fullOut ? (
            <>
              <button
                type="button"
                className="nx-trace-term-copy"
                title="Copy output"
                onClick={async () => {
                  await copyText(fullOut);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1200);
                }}
              >
                {copied ? <Check size={11} /> : <Copy size={11} />}
              </button>
              {run.stdout && <pre className="nx-trace-term-out">{run.stdout}</pre>}
              {run.stderr && <pre className="nx-trace-term-err">{run.stderr}</pre>}
            </>
          ) : (
            <div className="nx-trace-term-empty">(no output)</div>
          )}
        </div>
      )}
    </div>
  );
}

export function TerminalApprovalCard({
  command,
  reason,
  onApprove,
  onCancel
}: {
  command: string;
  reason: string;
  onApprove: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="nx-term-approval" role="alertdialog" aria-label="Confirm terminal command">
      <div className="nx-term-approval-head">
        <ShieldAlert size={15} />
        <span>Approve command before executing?</span>
      </div>
      <div style={{ fontSize: 12.2, opacity: 0.9 }}>
        <AlertTriangle size={11} style={{ verticalAlign: "-1px", marginRight: 4 }} />
        {reason}
      </div>
      <pre className="nx-term-approval-cmd">{command}</pre>
      <div className="nx-term-approval-actions">
        <button className="nx-btn primary sm" onClick={onApprove}>
          <Play size={12} /> Approve &amp; Run
        </button>
        <button className="nx-btn sm" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

function formatDuration(ms?: number): string {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) return "";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

export function ThinkingTimeline({
  steps,
  thinkingText,
  defaultOpen = false,
  showTerminalOutput = true,
  streaming = false,
  latencyMs,
  startedAt,
  forceOpenState,
  forceOpenEpoch
}: {
  steps: ThinkingStep[];
  thinkingText?: string;
  defaultOpen?: boolean;
  showTerminalOutput?: boolean;
  streaming?: boolean;
  latencyMs?: number;
  startedAt?: number;
  forceOpenState?: boolean;
  forceOpenEpoch?: number;
}) {
  const hasTerminal = steps.some((s) => Boolean(s.terminal));
  const cleanProse = String(thinkingText || "").trim();
  const [open, setOpen] = useState(defaultOpen || streaming || (hasTerminal && showTerminalOutput));
  const [expandedIdx, setExpandedIdx] = useState<number | null>(null);
  const [liveMs, setLiveMs] = useState(0);
  const [copiedThought, setCopiedThought] = useState(false);

  useEffect(() => {
    if (typeof forceOpenEpoch === "number" && forceOpenEpoch > 0 && typeof forceOpenState === "boolean") {
      setOpen(forceOpenState);
    }
  }, [forceOpenEpoch, forceOpenState]);

  useEffect(() => {
    if (!streaming) {
      if (!defaultOpen && !(hasTerminal && showTerminalOutput)) setOpen(false);
      return;
    }
    setOpen(true);
    const origin = startedAt || Date.now();
    const id = window.setInterval(() => setLiveMs(Date.now() - origin), 120);
    return () => window.clearInterval(id);
  }, [streaming, defaultOpen, startedAt, hasTerminal, showTerminalOutput]);

  if (!steps.length && !cleanProse && !streaming) return null;
  const shownMs = streaming ? liveMs : (latencyMs || 0);
  const secsNum = shownMs > 0 ? shownMs / 1000 : 0;
  const secsLabel = secsNum >= 10
    ? `${Math.round(secsNum)} seconds`
    : secsNum >= 1
      ? `${secsNum.toFixed(1)}s`
      : secsNum > 0
        ? `${Math.round(shownMs)}ms`
        : "";
  const count = steps.length;
  const lastStep = count ? steps[count - 1] : null;
  const hasBlocked = steps.some((s) => s.status === "blocked");
  const hasError = steps.some((s) => s.status === "error");

  const activeVerb = lastStep?.title && !/^thinking$/i.test(lastStep.title)
    ? lastStep.title
    : "Thinking";

  const headerLabel = streaming
    ? `${activeVerb}…`
    : secsLabel
      ? `Thought for ${secsLabel}`
      : count > 0
        ? `Thought through ${count} step${count === 1 ? "" : "s"}`
        : "Thought process";

  const metaCount = !streaming && count > 1
    ? `${count} steps`
    : !streaming && count === 1 && cleanProse
      ? "1 step"
      : "";

  const copyPayload = [
    cleanProse,
    ...steps.map((s) => [s.title, s.tool ? `(${s.tool})` : "", s.detail ? `— ${s.detail}` : ""].filter(Boolean).join(" "))
  ].filter(Boolean).join("\n");

  const proseBlocks = cleanProse ? cleanProse.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean) : [];

  return (
    <div className={`nx-think${streaming ? " live" : ""}${hasError ? " is-error" : hasBlocked ? " is-blocked" : ""}`}>
      <div className="nx-think-head">
        <button
          type="button"
          className="nx-think-toggle"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          title="Toggle reasoning (Ctrl+O toggles all)"
        >
          <span className="nx-think-lead">
            {streaming ? (
              <span className="nx-think-orb" aria-hidden="true" />
            ) : hasError ? (
              <XCircle size={13} className="nx-think-ico err" />
            ) : hasBlocked ? (
              <Lock size={12.5} className="nx-think-ico warn" />
            ) : (
              <Sparkles size={12.5} className="nx-think-ico" />
            )}
            <span className={`nx-think-label${streaming ? " shimmer" : ""}`}>{headerLabel}</span>
            {streaming && secsLabel && <span className="nx-think-meta">{secsLabel}</span>}
            {!open && metaCount && <span className="nx-think-meta">· {metaCount}</span>}
            {!open && !streaming && hasError && <span className="nx-think-meta err">· issue</span>}
            {!open && !streaming && !hasError && hasBlocked && <span className="nx-think-meta warn">· paused</span>}
          </span>
          <ChevronRight size={13.5} className={`nx-think-chev${open ? " open" : ""}`} />
        </button>
        {open && copyPayload && (
          <button
            type="button"
            className="nx-think-copy"
            title="Copy thought summary"
            onClick={async (e) => {
              e.stopPropagation();
              await copyText(copyPayload);
              setCopiedThought(true);
              setTimeout(() => setCopiedThought(false), 1400);
            }}
          >
            {copiedThought ? <Check size={11.5} /> : <Copy size={11.5} />}
          </button>
        )}
      </div>

      <div className={`nx-trace-collapse${open ? " open" : ""}`}>
        <div className="nx-trace-inner">
          <div className="nx-think-rail">
            {proseBlocks.length > 0 && (
              <div className="nx-think-prose">
                {proseBlocks.map((para, idx) => (
                  <p key={idx}>{para}</p>
                ))}
              </div>
            )}

            {steps.length > 0 && (
              <div className="nx-think-steps">
                {steps.map((s, i) => {
                  const { Icon } = stepMeta(s);
                  const isLast = i === steps.length - 1;
                  const st = s.status || (streaming && isLast ? "running" : "done");
                  const dur = formatDuration(s.durationMs || s.terminal?.durationMs);
                  const hasMore = Boolean(s.raw) || (s.detail && s.detail.length > 100);
                  const isExp = expandedIdx === i;
                  return (
                    <div className={`nx-think-step st-${st}`} key={i}>
                      <span className="nx-think-step-ico">
                        {st === "running" ? (
                          <Loader2 size={11.5} className="nx-spin" />
                        ) : s.connector ? (
                          <ConnectorLogo id={s.connector} name={s.connector} size={15} />
                        ) : st === "error" ? (
                          <XCircle size={12} />
                        ) : st === "blocked" ? (
                          <Lock size={11.5} />
                        ) : (
                          <Icon size={12} />
                        )}
                      </span>
                      <div className="nx-think-step-body">
                        <div className="nx-think-step-head">
                          <span className="nx-think-step-title">{s.title || `Step ${i + 1}`}</span>
                          {s.tool && <code className="nx-think-tool">{s.tool}</code>}
                          {dur && <span className="nx-think-dur">{dur}</span>}
                        </div>
                        {s.detail && !s.terminal && (
                          <div
                            className={`nx-think-step-detail${hasMore ? " clickable" : ""}${isExp ? " expanded" : ""}`}
                            onClick={hasMore ? () => setExpandedIdx(isExp ? null : i) : undefined}
                          >
                            {s.detail}
                          </div>
                        )}
                        {isExp && s.raw && <pre className="nx-think-raw">{s.raw}</pre>}
                        {s.terminal && <TerminalRunBlock run={s.terminal} defaultOpen={showTerminalOutput} />}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export function McpAuthCard({
  connector,
  connectorName,
  authorizeUrl,
  lastError,
  onRetry,
  onBeforeNavigate,
  onOpenConnect
}: {
  connector?: string;
  connectorName?: string;
  authorizeUrl: string;
  lastError?: string;
  onRetry?: () => void;
  onBeforeNavigate?: () => void;
  onOpenConnect?: () => void;
}) {
  const id = connector || "connector";
  const label = connectorName || id.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase());
  return (
    <div className="nx-auth-app-card">
      <div className="nx-auth-app-top">
        <ConnectorLogo id={id} name={label} size={42} />
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="nx-auth-app-title">Connect {label}</div>
          <div className="nx-auth-app-sub">
            Sign in with {label} via OAuth 2.1 so NEXUS can run live actions for you. You&apos;ll return right back to chat.
          </div>
        </div>
      </div>
      {lastError && (
        <div className="nx-auth-app-err">
          Previous attempt: {lastError}
        </div>
      )}
      <div className="nx-row" style={{ gap: 8, flexWrap: "wrap" }}>
        <a
          href={authorizeUrl}
          className="nx-btn primary sm"
          style={{ textDecoration: "none" }}
          onClick={() => onBeforeNavigate?.()}
        >
          <ExternalLink size={13} /> Connect {label}
        </a>
        {onRetry && (
          <button className="nx-btn sm" onClick={onRetry}>
            <RotateCw size={13} /> I&apos;ve connected · Retry
          </button>
        )}
        {onOpenConnect && (
          <button className="nx-chip" onClick={onOpenConnect}>
            <MessageSquare size={11} /> Manage apps
          </button>
        )}
      </div>
    </div>
  );
}

export function McpConfirmCard({
  connector,
  connectorName,
  tool,
  args,
  onConfirm,
  onCancel,
}: {
  connector: string;
  connectorName?: string;
  tool: string;
  args?: Record<string, any>;
  onConfirm: () => Promise<{ ok: boolean; output: string }>;
  onCancel?: () => void;
}) {
  const [state, setState] = useState<"idle" | "running" | "done" | "error" | "cancelled">("idle");
  const [output, setOutput] = useState("");
  const label = connectorName || connector;
  return (
    <div className={`nx-auth-app-card nx-mcp-confirm${state === "done" ? " ok" : state === "error" ? " err" : ""}`}>
      <div className="nx-auth-app-top">
        <ConnectorLogo id={connector} name={label} size={38} />
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="nx-row" style={{ gap: 6, flexWrap: "wrap" }}>
            <span className="nx-auth-app-title">Confirm {label} action</span>
            <span className="nx-risk-badge destructive">Destructive</span>
          </div>
          <div className="nx-auth-app-sub">
            Tool <code>{tool}</code> may permanently modify or delete data. Review arguments before running.
          </div>
        </div>
      </div>
      {args && Object.keys(args).length > 0 && (
        <pre className="nx-pre" style={{ maxHeight: 130 }}>{JSON.stringify(args, null, 2)}</pre>
      )}
      {state === "idle" && (
        <div className="nx-row" style={{ gap: 8 }}>
          <button
            className="nx-btn sm danger"
            onClick={async () => {
              setState("running");
              const res = await onConfirm();
              setOutput(res.output);
              setState(res.ok ? "done" : "error");
            }}
          >
            Approve &amp; Run
          </button>
          <button
            className="nx-btn sm"
            onClick={() => {
              setState("cancelled");
              onCancel?.();
            }}
          >
            Cancel
          </button>
        </div>
      )}
      {state === "running" && <div className="nx-muted" style={{ fontSize: 12 }}>Running {tool}…</div>}
      {state === "cancelled" && <div className="nx-muted" style={{ fontSize: 12 }}>Action cancelled. Nothing was changed.</div>}
      {(state === "done" || state === "error") && output && (
        <pre className="nx-pre" style={{ maxHeight: 180 }}>{output}</pre>
      )}
    </div>
  );
}

function sourceMeta(url?: string, title?: string): { host: string; letter: string } {
  let host = "";
  if (url) {
    try { host = new URL(url).hostname.replace(/^www\./, ""); } catch {}
  }
  const label = host || title || "S";
  const letter = label.replace(/[^a-zA-Z0-9]/g, "").slice(0, 1).toUpperCase() || "S";
  return { host, letter };
}

export function SourcesStrip({ sources }: { sources: SourceItem[] }) {
  const [open, setOpen] = useState(false);
  if (!sources.length) return null;
  return (
    <div className="nx-col" style={{ gap: 6 }}>
      <div className="nx-row" style={{ gap: 6 }}>
        <button className="nx-src-trigger" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          <span className="nx-src-stack" aria-hidden="true">
            {sources.slice(0, 3).map((s, idx) => (
              <span key={idx} className="nx-src-stack-item">{sourceMeta(s.url, s.title).letter}</span>
            ))}
          </span>
          <span>{sources.length} Source{sources.length === 1 ? "" : "s"}</span>
          {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        </button>
        {!open &&
          sources.slice(0, 4).map((s, i) => {
            const { host, letter } = sourceMeta(s.url, s.title);
            return (
              <a
                key={i}
                className="nx-chip nx-src-pill"
                href={s.url || "#"}
                target="_blank"
                rel="noopener noreferrer"
                title={s.title || s.url || "Source"}
                style={{ textDecoration: "none" }}
              >
                <span className="nx-src-favicon">{letter}</span>
                <span>{host || (s.title || "Link").slice(0, 22)}</span>
                <span className="nx-src-idx">{i + 1}</span>
              </a>
            );
          })}
      </div>
      {open && (
        <div className="nx-grid-2" style={{ gap: 8 }}>
          {sources.map((s, i) => {
            const { host, letter } = sourceMeta(s.url, s.title);
            return (
              <a
                key={i}
                href={s.url || "#"}
                target="_blank"
                rel="noopener noreferrer"
                className="nx-item-card"
                style={{ textDecoration: "none", color: "inherit", gap: 5 }}
              >
                <div className="nx-row-nowrap" style={{ justifyContent: "space-between", gap: 8 }}>
                  <div className="nx-row-nowrap" style={{ gap: 6, minWidth: 0 }}>
                    <span className="nx-src-favicon">{letter}</span>
                    <span style={{ fontSize: 11.5, fontWeight: 600, color: "var(--accent)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {host || "Web"}
                    </span>
                    <span className="nx-badge" style={{ padding: "1px 5px", fontSize: 10 }}>[{i + 1}]</span>
                  </div>
                  <ExternalLink size={12} color="var(--text-muted)" />
                </div>
                <strong style={{ fontSize: 12.8, lineHeight: 1.35 }}>{s.title || host || "Source"}</strong>
                {s.snippet && <div className="nx-muted" style={{ fontSize: 12, lineHeight: 1.4 }}>{s.snippet.slice(0, 150)}</div>}
              </a>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function CouncilGrid({
  agents,
  disagreements,
  confidence
}: {
  agents: CouncilAgent[];
  disagreements?: string[];
  confidence?: number;
}) {
  if (!agents.length) return null;
  return (
    <div className="nx-col" style={{ gap: 8 }}>
      <div className="nx-row" style={{ gap: 8 }}>
        <span className="nx-badge accent"><Scale size={11} /> 4-Agent Council</span>
        {typeof confidence === "number" && (
          <span className="nx-badge ok">{Math.round(confidence * 100)}% confidence</span>
        )}
      </div>
      <div className="nx-grid-3">
        {agents.map((a, i) => (
          <div className="nx-item-card" key={i}>
            <div style={{ fontWeight: 600, fontSize: 13 }}>{a.label || a.role || `Specialist ${i + 1}`}</div>
            <div className="nx-muted" style={{ fontSize: 11 }}>NEXUS Specialist</div>
            <div style={{ fontSize: 12.8, lineHeight: 1.5, color: "var(--text-secondary)" }}>
              {a.perspective}
            </div>
          </div>
        ))}
      </div>
      {disagreements && disagreements.length > 0 && (
        <div className="nx-muted" style={{ fontSize: 12 }}>
          <strong>Key differences:</strong> {disagreements.join(" · ")}
        </div>
      )}
    </div>
  );
}

export function ActionCardWidget({ card }: { card: ActionCardData }) {
  if (!card?.items?.length) return null;
  return (
    <div className="nx-col" style={{ gap: 8 }}>
      <div className="nx-row">
        <span className="nx-badge accent">{card.type?.toUpperCase() || "CARD"}</span>
        <strong style={{ fontSize: 13.5 }}>{card.title}</strong>
      </div>
      <div className="nx-grid-2" style={{ gap: 10 }}>
        {card.items.slice(0, 6).map((it, i) => (
          <div className="nx-item-card" key={it.id || i}>
            <div style={{ fontWeight: 600, fontSize: 13.5 }}>{it.name}</div>
            <div className="nx-muted nx-row" style={{ gap: 6, flexWrap: "wrap", alignItems: "center" }}>
              {[it.category, it.price, it.foundOn].filter(Boolean).join(" · ")}
              {it.rating ? (
                <span className="nx-row-nowrap" style={{ gap: 3, alignItems: "center", color: "var(--text-primary)", fontWeight: 550 }}>
                  <Star size={11} fill="currentColor" strokeWidth={1.8} /> {it.rating}
                </span>
              ) : null}
            </div>
            {it.address && (
              <div className="nx-row-nowrap nx-muted" style={{ fontSize: 12, gap: 4, alignItems: "flex-start" }}>
                <MapPin size={12} style={{ flexShrink: 0, marginTop: 2 }} /> <span>{it.address}</span>
              </div>
            )}
            {it.highlights?.length ? (
              <div className="nx-muted" style={{ fontSize: 12 }}>{it.highlights.slice(0, 2).join(" • ")}</div>
            ) : null}
            <div className="nx-row" style={{ gap: 6, marginTop: 2 }}>
              {it.mapsUrl && (
                <a className="nx-chip" href={it.mapsUrl} target="_blank" rel="noopener noreferrer">Maps</a>
              )}
              {it.osmUrl && (
                <a className="nx-chip" href={it.osmUrl} target="_blank" rel="noopener noreferrer">OSM</a>
              )}
              {it.stores?.map((s, si) => (
                <a key={si} className="nx-chip" href={s.url} target="_blank" rel="noopener noreferrer">{s.store}</a>
              ))}
              {!it.mapsUrl && !it.stores?.length && it.url && (
                <a className="nx-chip" href={it.url} target="_blank" rel="noopener noreferrer">Open</a>
              )}
            </div>
          </div>
        ))}
      </div>
      {card.budgetTip && <div className="nx-muted" style={{ fontSize: 12 }}>Tip: {card.budgetTip}</div>}
    </div>
  );
}

export function ClarifyWidget({
  questions,
  onSubmit
}: {
  questions: ClarifyQuestion[];
  onSubmit: (summary: string) => void;
}) {
  const [picks, setPicks] = useState<Record<number, string>>({});
  const [customAnswers, setCustomAnswers] = useState<Record<number, string>>({});
  if (!questions.length) return null;
  return (
    <div className="nx-panel" style={{ gap: 12 }}>
      <div className="nx-row-nowrap" style={{ gap: 6 }}>
        <Sparkles size={14} color="var(--accent)" />
        <strong style={{ fontSize: 13.5 }}>Quick clarifications</strong>
      </div>
      <div className="nx-muted" style={{ fontSize: 12 }}>Choose an option, write your own answer, or leave it to NEXUS.</div>
      {questions.map((q, qi) => (
        <section key={q.id || qi} className="nx-clarify-question" aria-labelledby={`nx-clarify-${qi}`}>
          <div id={`nx-clarify-${qi}`} style={{ fontSize: 13.2, fontWeight: 550 }}>{qi + 1}. {q.question}</div>
          <div className="nx-clarify-options" role="group" aria-label={`Options for question ${qi + 1}`}>
            {(Array.isArray(q.options) ? q.options : []).map((opt, oi) => (
              <button
                key={oi}
                type="button"
                className={`nx-chip${picks[qi] === opt && !customAnswers[qi] ? " active" : ""}`}
                aria-pressed={picks[qi] === opt && !customAnswers[qi]}
                onClick={() => {
                  setPicks((p) => ({ ...p, [qi]: opt }));
                  setCustomAnswers((p) => ({ ...p, [qi]: "" }));
                }}
              >
                {opt}
              </button>
            ))}
          </div>
          <label className="nx-clarify-custom">
            <span className="nx-muted" style={{ fontSize: 11.5 }}>Your answer (optional)</span>
            <input
              className="nx-input"
              value={customAnswers[qi] || ""}
              onChange={(e) => {
                const value = e.target.value;
                setCustomAnswers((p) => ({ ...p, [qi]: value }));
                if (value.trim()) setPicks((p) => ({ ...p, [qi]: "" }));
              }}
              placeholder="Add a different preference…"
              aria-label={`Your answer for question ${qi + 1}`}
            />
          </label>
        </section>
      ))}
      <button
        type="button"
        className="nx-btn primary sm"
        style={{ alignSelf: "flex-start" }}
        onClick={() => {
          const text = questions.map((q, i) => `${q.question}: ${customAnswers[i]?.trim() || picks[i] || "Choose the best default for me"}`).join("\n");
          onSubmit(text);
        }}
      >
        Continue with answers
      </button>
    </div>
  );
}

export function PremiumUpgradeCard({
  reason,
  onViewPlans,
  onDismiss
}: {
  reason: string;
  onViewPlans: () => void;
  onDismiss: () => void;
}) {
  return (
    <section className="nx-premium-offer" aria-label="Plan options">
      <div className="nx-premium-offer-icon"><CreditCard size={17} /></div>
      <div className="nx-premium-offer-copy">
        <strong>Keep going with a plan that fits</strong>
        <span>{reason}</span>
      </div>
      <div className="nx-premium-offer-actions">
        <button type="button" className="nx-btn primary sm" onClick={onViewPlans}>View plans</button>
        <button type="button" className="nx-btn sm" onClick={onDismiss}>Dismiss</button>
      </div>
    </section>
  );
}

export function RealPhotoGrid({
  photos
}: {
  photos: Array<{
    id?: string;
    thumbnail?: string;
    medium?: string;
    full?: string;
    hd?: string;
    description?: string;
    user?: string;
    pageUrl?: string;
    source?: string;
  }>;
}) {
  const [zoomIdx, setZoomIdx] = useState<number | null>(null);
  const valid = photos.filter((p) => p && (p.medium || p.thumbnail || p.full)).slice(0, 6);
  if (!valid.length) return null;
  const active = zoomIdx !== null ? valid[zoomIdx] : null;
  return (
    <div className="nx-photo-wrap">
      <div className="nx-photo-grid">
        {valid.map((p, i) => {
          const src = p.medium || p.thumbnail || p.full || "";
          const label = p.description || p.user || p.source || "Photo";
          return (
            <button
              key={p.id || i}
              type="button"
              className="nx-photo-card"
              onClick={() => setZoomIdx(i)}
              title={label}
            >
              <img src={src} alt={label} loading="lazy" referrerPolicy="no-referrer" />
              <span className="nx-photo-badge">{p.source || p.user || "Web"}</span>
            </button>
          );
        })}
      </div>
      {active && (
        <div className="nx-photo-lightbox" onClick={() => setZoomIdx(null)} role="dialog" aria-label="Photo preview">
          <div className="nx-photo-lightbox-inner" onClick={(e) => e.stopPropagation()}>
            <img src={active.full || active.hd || active.medium || active.thumbnail} alt={active.description || "Photo"} referrerPolicy="no-referrer" />
            <div className="nx-photo-lightbox-bar">
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 13.5, fontWeight: 600, color: "var(--text-primary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {active.description || "Verified photo"}
                </div>
                <div className="nx-muted" style={{ fontSize: 11.5 }}>{active.user || active.source || "Source"}</div>
              </div>
              <div className="nx-row-nowrap" style={{ gap: 6 }}>
                {(active.pageUrl || active.full) && (
                  <a href={active.pageUrl || active.full} target="_blank" rel="noopener noreferrer" className="nx-btn sm" style={{ textDecoration: "none" }}>
                    <ExternalLink size={12} /> Open Source
                  </a>
                )}
                <button type="button" className="nx-btn sm primary" onClick={() => setZoomIdx(null)}>Close</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function FlashcardsWidget({ cards }: { cards: FlashcardItem[] }) {
  const [idx, setIdx] = useState(0);
  const [flipped, setFlipped] = useState(false);
  if (!cards.length) return null;
  const c = cards[idx % cards.length];
  return (
    <div className="nx-col" style={{ gap: 8 }}>
      <div className="nx-flashcard" onClick={() => setFlipped((f) => !f)}>
        <span className="nx-badge">{flipped ? "Answer" : "Question"} · {idx + 1} / {cards.length}</span>
        <div style={{ fontSize: 15, fontWeight: flipped ? 450 : 600, maxWidth: 520 }}>
          {flipped ? c.back : c.front}
        </div>
        <span className="nx-muted" style={{ fontSize: 11.5 }}>Click card to flip</span>
      </div>
      <div className="nx-row" style={{ justifyContent: "space-between" }}>
        <button className="nx-btn sm" onClick={() => { setIdx((idx - 1 + cards.length) % cards.length); setFlipped(false); }}>Prev</button>
        <button className="nx-btn sm" onClick={() => setFlipped((f) => !f)}><RotateCw size={13} /> Flip</button>
        <button className="nx-btn sm" onClick={() => { setIdx((idx + 1) % cards.length); setFlipped(false); }}>Next</button>
      </div>
    </div>
  );
}

export function QuizWidget({ questions }: { questions: QuizQuestion[] }) {
  const [chosen, setChosen] = useState<Record<number, number>>({});
  if (!questions.length) return null;
  const answered = Object.keys(chosen).length;
  const score = questions.reduce((acc, q, i) => {
    const correct = q.answer ?? q.correctIndex ?? 0;
    return acc + (chosen[i] === correct ? 1 : 0);
  }, 0);
  return (
    <div className="nx-panel" style={{ gap: 14 }}>
      <div className="nx-row" style={{ justifyContent: "space-between" }}>
        <strong style={{ fontSize: 13.5 }}>Interactive Quiz</strong>
        <span className="nx-badge ok">Score: {score} / {answered || questions.length}</span>
      </div>
      {questions.map((q, qi) => {
        const correct = q.answer ?? q.correctIndex ?? 0;
        const pick = chosen[qi];
        return (
          <div key={qi} className="nx-col" style={{ gap: 6 }}>
            <div style={{ fontSize: 13.5, fontWeight: 550 }}>{qi + 1}. {q.question}</div>
            <div className="nx-col" style={{ gap: 5 }}>
              {q.options.map((opt, oi) => {
                const isPick = pick === oi;
                const isRight = pick !== undefined && oi === correct;
                const isWrong = isPick && oi !== correct;
                return (
                  <button
                    key={oi}
                    className="nx-btn sm"
                    style={{
                      justifyContent: "flex-start",
                      textAlign: "left",
                      borderColor: isRight ? "var(--ok)" : isWrong ? "var(--err)" : undefined,
                      background: isRight ? "var(--ok-soft)" : isWrong ? "var(--err-soft)" : undefined
                    }}
                    onClick={() => pick === undefined && setChosen((c) => ({ ...c, [qi]: oi }))}
                  >
                    {isRight && <CheckCircle2 size={14} color="var(--ok)" />}
                    {isWrong && <XCircle size={14} color="var(--err)" />}
                    <span>{opt}</span>
                  </button>
                );
              })}
            </div>
            {pick !== undefined && q.explanation && (
              <div className="nx-muted" style={{ fontSize: 12 }}>{q.explanation}</div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function DiffBlock({ diff, stats }: { diff: string; stats?: { additions: number; deletions: number } }) {
  return (
    <div className="nx-code-block">
      <div className="nx-code-head">
        <span>Unified Diff</span>
        {stats && (
          <span className="nx-row-nowrap" style={{ gap: 8 }}>
            <span style={{ color: "var(--ok)" }}>+{stats.additions}</span>
            <span style={{ color: "var(--err)" }}>-{stats.deletions}</span>
          </span>
        )}
      </div>
      <div style={{ padding: "8px 0", overflowX: "auto" }}>
        {diff.split("\n").map((line, i) => {
          const cls = line.startsWith("+") && !line.startsWith("+++")
            ? "nx-diff-line nx-diff-add"
            : line.startsWith("-") && !line.startsWith("---")
              ? "nx-diff-line nx-diff-del"
              : "nx-diff-line";
          return <div key={i} className={cls}>{line || " "}</div>;
        })}
      </div>
    </div>
  );
}

export function FileDownloadCard({ url, fileName, sizeBytes }: { url: string; fileName?: string; sizeBytes?: number }) {
  const safeName = fileName || "nexus-document";
  const extMatch = safeName.match(/\.([a-z0-9]{2,5})$/i);
  const ext = (extMatch ? extMatch[1] : "FILE").toUpperCase();
  const isBlob = url.startsWith("blob:") || url.startsWith("data:");
  return (
    <a
      href={url}
      download={safeName}
      target={isBlob ? undefined : "_blank"}
      rel={isBlob ? undefined : "noopener noreferrer"}
      className="nx-file-card"
    >
      <div className="nx-row-nowrap" style={{ gap: 11, minWidth: 0, flex: 1 }}>
        <span className={`nx-file-badge ext-${ext.toLowerCase()}`}>{ext}</span>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 620, fontSize: 13.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {safeName}
          </div>
          <div className="nx-muted" style={{ fontSize: 11.5 }}>
            {formatBytes(sizeBytes) || "Binary document"} · Ready to download
          </div>
        </div>
      </div>
      <span className="nx-btn sm primary" style={{ flexShrink: 0 }}>
        <Download size={13} /> Download
      </span>
    </a>
  );
}

export function TelegramActionCard({
  card,
  onOpenConnect,
  onPrefillChat,
  toast
}: {
  card: TelegramActionCardData;
  onOpenConnect?: () => void;
  onPrefillChat?: (prompt: string) => void;
  toast?: (msg: string, kind?: "ok" | "err" | "info") => void;
}) {
  const [liveCandidates, setLiveCandidates] = useState<TelegramCandidate[]>(card.candidates || []);
  const [selected, setSelected] = useState<TelegramCandidate | null>(card.selectedContact || (card.candidates || [])[0] || null);
  const [draft, setDraft] = useState(card.messageText || "");
  const [scheduleOn, setScheduleOn] = useState(false);
  const [scheduleValue, setScheduleValue] = useState("");
  const [status, setStatus] = useState<"idle" | "busy" | "sent" | "loaded" | "error" | "cancelled">("idle");
  const [note, setNote] = useState("");
  const [sentMeta, setSentMeta] = useState<{ to: string; messageId?: number; scheduled?: boolean } | null>(null);
  const [loadedMsgs, setLoadedMsgs] = useState(card.messages || []);
  const [syncing, setSyncing] = useState(false);

  const handleSend = async () => {
    if (!selected || !draft.trim() || status === "busy") return;
    let scheduleAtIso: string | undefined;
    if (scheduleOn && scheduleValue) {
      const parsed = new Date(scheduleValue);
      if (Number.isNaN(parsed.getTime()) || parsed.getTime() <= Date.now()) {
        setStatus("error");
        setNote("Schedule time must be in the future.");
        return;
      }
      scheduleAtIso = parsed.toISOString();
    }
    setStatus("busy");
    setNote("");
    const params: Record<string, any> = { chatId: String(selected.id), text: draft.trim() };
    if (scheduleAtIso) params.scheduleAt = scheduleAtIso;
    const d = await api({
      action: "execute_plugin",
      app: "telegram",
      pluginAction: "send_message",
      params
    });
    if (d && d.success !== false) {
      setStatus("sent");
      const targetName = String(d?.sentTo || selected.title);
      setSentMeta({ to: targetName, messageId: d?.messageId, scheduled: Boolean(scheduleAtIso) });
      setNote(scheduleAtIso ? `Scheduled for ${targetName}` : `Sent to ${targetName}`);
      toast?.(scheduleAtIso ? `Scheduled on Telegram for ${targetName}` : `Sent on Telegram to ${targetName}`, "ok");
    } else if (Array.isArray(d?.candidates) && d.candidates.length) {
      // Bridge v4 409 conflict: surface candidates directly for 1-tap disambiguation
      const mapped = d.candidates.map((c: any) => ({
        id: c.chatId ?? c.id,
        title: String(c.name || c.title || "Contact"),
        username: c.username || undefined,
        phoneLast4: c.phoneLast4 || undefined,
        type: c.type || "user"
      }));
      setLiveCandidates(mapped);
      setSelected(mapped[0] || null);
      setStatus("idle");
      setNote(d?.error || "Multiple matching contacts found — pick the right one above.");
    } else {
      const waitHint = d?.retryAfterSeconds ? ` (retry in ${d.retryAfterSeconds}s)` : "";
      setStatus("error");
      setNote(`${d?.error || "Failed to send Telegram message"}${waitHint}`);
      toast?.(`${d?.error || "Telegram send failed"}${waitHint}`, "err");
    }
  };

  const handleReadMessages = async (target: TelegramCandidate) => {
    setSelected(target);
    setStatus("busy");
    setNote("");
    const params: Record<string, any> = { chatId: String(target.id), limit: 20 };
    if (card.searchQuery) params.search = card.searchQuery;
    const d = await api({
      action: "execute_plugin",
      app: "telegram",
      pluginAction: "get_messages",
      params
    });
    if (d && d.success !== false) {
      const raw = Array.isArray(d?.messages) ? d.messages : (Array.isArray(d?.data?.messages) ? d.data.messages : (Array.isArray(d?.data) ? d.data : []));
      setLoadedMsgs(raw.slice(0, 12).map((m: any) => ({
        id: m?.id,
        sender: m?.out || m?.fromMe ? "You" : String(m?.senderName || m?.sender || target.title),
        text: String(m?.text || m?.message || "[media]"),
        out: Boolean(m?.out || m?.fromMe),
        hasMedia: Boolean(m?.hasMedia),
        date: m?.date || null
      })));
      setStatus("loaded");
      toast?.(`Loaded messages from ${target.title}`, "ok");
    } else {
      setStatus("error");
      setNote(d?.error || "Could not load messages");
    }
  };

  const handleSync = async () => {
    setSyncing(true);
    const d = await api({ action: "telegram_contacts_sync" });
    setSyncing(false);
    if (d && d.success !== false) {
      setNote(`Synced ${d.count ?? 0} Telegram friends & chats. Ask again anytime!`);
      toast?.(`Synced ${d.count ?? 0} Telegram friends`, "ok");
    } else {
      setNote(d?.error || "Sync failed");
      toast?.(d?.error || "Telegram sync failed", "err");
    }
  };

  return (
    <div className={`nx-tg-chat-card${status === "sent" ? " sent" : status === "error" ? " err" : ""}`}>
      <div className="nx-tg-chat-head">
        <ConnectorLogo id="telegram" name="Telegram" size={34} />
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="nx-tg-chat-title-row">
            <span className="nx-tg-chat-title">{card.title}</span>
            {(card.mode === "disambiguate" || liveCandidates.length > 1) && status === "idle" && (
              <span className="nx-tg-match-pill warn">Confirm person</span>
            )}
            {status === "sent" && <span className="nx-badge ok">{sentMeta?.scheduled ? "Scheduled" : "Sent"}</span>}
          </div>
          {card.subtitle && <div className="nx-tg-chat-sub">{card.subtitle}</div>}
        </div>
      </div>

      {/* Candidate Picker (Fuzzy "anju" -> "Anuj", Ambiguous, or v4 409 conflict candidates) */}
      {(card.mode === "disambiguate" || liveCandidates.length > 1) && status !== "sent" && status !== "cancelled" && (
        <div className="nx-tg-cand-list">
          {liveCandidates.map((c) => {
            const active = selected && String(selected.id) === String(c.id);
            return (
              <button
                key={String(c.id)}
                type="button"
                className={`nx-tg-cand-pill${active ? " active" : ""}`}
                onClick={() => {
                  if (card.pendingAction === "read_messages") {
                    void handleReadMessages(c);
                  } else {
                    setSelected(c);
                  }
                }}
              >
                <span className="nx-tg-cand-avatar">{(c.title || "T").slice(0, 1).toUpperCase()}</span>
                <span className="nx-tg-cand-meta">
                  <strong>{c.title}</strong>
                  <small>
                    {[
                      c.username ? `@${c.username}` : c.type,
                      c.phoneLast4 ? `••${c.phoneLast4}` : "",
                      c.confidence ? `${c.confidence}% match` : ""
                    ].filter(Boolean).join(" · ")}
                  </small>
                </span>
                {active && <Check size={14} />}
              </button>
            );
          })}
        </div>
      )}

      {/* Editable Message Draft + Optional Schedule + 1-Tap Send */}
      {(card.mode === "confirm_send" || (card.mode === "disambiguate" && card.pendingAction === "send_message")) && status !== "cancelled" && (
        <div className="nx-tg-send-box">
          {status !== "sent" ? (
            <>
              <textarea
                className="nx-tg-draft"
                rows={2}
                placeholder="Type your Telegram message…"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
              />
              {scheduleOn && (
                <input
                  type="datetime-local"
                  className="nx-input"
                  style={{ height: 34, fontSize: 12.2, borderRadius: 9 }}
                  value={scheduleValue}
                  onChange={(e) => setScheduleValue(e.target.value)}
                />
              )}
              <div className="nx-row" style={{ gap: 8, justifyContent: "space-between", flexWrap: "wrap" }}>
                <button
                  type="button"
                  className={`nx-chip${scheduleOn ? " active" : ""}`}
                  style={{ fontSize: 11.4, padding: "4px 9px" }}
                  onClick={() => setScheduleOn((s) => !s)}
                >
                  {scheduleOn ? "Scheduling ON" : "Schedule"}
                </button>
                <div className="nx-row" style={{ gap: 8, flexWrap: "wrap" }}>
                  <button className="nx-btn sm" disabled={status === "busy"} onClick={() => setStatus("cancelled")}>
                    Cancel
                  </button>
                  <button
                    className="nx-btn sm primary"
                    disabled={!selected || !draft.trim() || status === "busy"}
                    onClick={() => void handleSend()}
                  >
                    {status === "busy" ? <><Loader2 size={13} className="nx-spin" /> Sending…</> : <><Send size={13} /> {scheduleOn ? "Schedule for " : "Send to "}{selected?.title || "friend"}</>}
                  </button>
                </div>
              </div>
            </>
          ) : (
            <div className="nx-tg-sent-receipt">
              <CheckCircle2 size={15} />
              <span>
                {sentMeta?.scheduled ? "Scheduled for" : "Delivered to"} <strong>{sentMeta?.to || selected?.title}</strong>: “{draft.trim()}”
                {sentMeta?.messageId ? ` · #${sentMeta.messageId}` : ""}
              </span>
            </div>
          )}
        </div>
      )}

      {/* Live Messages Thread */}
      {(card.mode === "messages_view" || status === "loaded") && (
        <div className="nx-tg-msg-list">
          {loadedMsgs.length ? loadedMsgs.map((m, i) => (
            <div key={m.id ?? i} className={`nx-tg-msg-row${m.out ? " out" : ""}`}>
              <div className="nx-tg-msg-who">
                {m.sender}
                {m.hasMedia ? " · Media" : ""}
              </div>
              <div className="nx-tg-msg-text">{m.text}</div>
            </div>
          )) : <div className="nx-muted" style={{ fontSize: 12 }}>No recent text messages found.</div>}
        </div>
      )}

      {/* Synced Friends List */}
      {card.mode === "friends_list" && Array.isArray(card.contacts) && card.contacts.length > 0 && (
        <div className="nx-tg-mini-friends">
          {card.contacts.slice(0, 8).map((c) => (
            <div key={String(c.id)} className="nx-tg-mini-friend">
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="nx-tg-mini-name">
                  {c.title}
                  {c.confidence ? <span className="nx-tg-match-pill">{c.confidence}%</span> : null}
                </div>
                <div className="nx-tg-mini-sub">
                  {[c.username ? `@${c.username}` : c.type, c.phoneLast4 ? `••${c.phoneLast4}` : "", c.aliases?.length ? `alias: ${c.aliases.join(", ")}` : ""].filter(Boolean).join(" · ")}
                </div>
              </div>
              {onPrefillChat && (
                <button className="nx-btn sm" onClick={() => onPrefillChat(`Telegram pe ${c.title} ko message bhejo: `)}>
                  Message
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Not Found / Connect Required CTAs */}
      {card.mode === "not_found" && (
        <div className="nx-row" style={{ gap: 8, flexWrap: "wrap" }}>
          <button className="nx-btn sm primary" disabled={syncing} onClick={() => void handleSync()}>
            {syncing ? <><Loader2 size={13} className="nx-spin" /> Syncing…</> : <><RotateCw size={13} /> Sync Friends</>}
          </button>
          {onOpenConnect && (
            <button className="nx-btn sm" onClick={onOpenConnect}>Open Telegram</button>
          )}
        </div>
      )}
      {card.mode === "connect_required" && onOpenConnect && (
        <div className="nx-row" style={{ gap: 8 }}>
          <button className="nx-btn sm primary" onClick={onOpenConnect}>
            <ExternalLink size={13} /> Connect Telegram
          </button>
        </div>
      )}

      {status === "cancelled" && <div className="nx-muted" style={{ fontSize: 12 }}>Cancelled — no message sent.</div>}
      {note && status !== "sent" && (
        <div className={`nx-tg-card-note${status === "error" ? " err" : ""}`}>{note}</div>
      )}
    </div>
  );
}

export function ConnectorVisualCard({ visual }: { visual: ConnectorVisualData }) {
  const [mapOpen, setMapOpen] = useState(false);
  const [expandedDomains, setExpandedDomains] = useState<Record<string, boolean>>({});
  const logoId = visual.connector.startsWith("custom/") ? `custom:${visual.connector.slice(7)}` : visual.connector;
  const flowNodes = visual.flowNodes || [];

  useEffect(() => {
    if (!mapOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setMapOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mapOpen]);

  return (
    <div className="nx-cv-stack">
      {visual.cards.map((card, cardIdx) => {
        const domainsSec = card.sections?.find((s) => s.id === "domains");
        const triggersSec = card.sections?.find((s) => s.id === "triggers");
        const rightSec = card.sections?.find((s) => s.id === "bindings" || s.id === "details");
        const domItems = domainsSec?.items || [];
        const domExpanded = Boolean(expandedDomains[card.id]);
        const visibleDoms = domExpanded ? domItems : domItems.slice(0, 1);
        const hiddenDomCount = domItems.length - 1;
        const openUrl = card.url || visual.dashboardUrl;
        const hasTop = Boolean(domainsSec || triggersSec);

        return (
          <div key={card.id} className="nx-cv-unit">
            <div className="nx-cv-unit-brand">
              <ConnectorLogo id={logoId} name={visual.connectorName} size={18} />
              <span className="nx-cv-brand-name">{visual.connectorName}</span>
              <Info size={13} className="nx-cv-info" />
              {cardIdx === 0 && visual.totalEntities && visual.totalEntities > visual.cards.length && (
                <span className="nx-cv-count-pill">Showing {visual.cards.length} of {visual.totalEntities}</span>
              )}
            </div>

            <div className="nx-cv-card">
              <div className="nx-cv-card-head">
                <div className="nx-cv-actions">
                  {flowNodes.length >= 2 && (
                    <button type="button" className="nx-cv-btn" onClick={() => setMapOpen(true)}>
                      <Layers size={12.5} /> Full map
                    </button>
                  )}
                  {openUrl && (
                    <a
                      href={openUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="nx-cv-btn solid"
                    >
                      <ExternalLink size={12} /> Open in {visual.connectorName}
                    </a>
                  )}
                </div>
              </div>

              <div className="nx-cv-body">
                {hasTop && (
                  <div className={`nx-cv-row-top${domainsSec && triggersSec ? " two-col" : ""}`}>
                    {domainsSec && (
                      <div className="nx-cv-box nx-cv-top-box">
                        <div className="nx-cv-box-head">
                          <span className="nx-cv-box-title">
                            {domainsSec.label}
                            <span className="nx-cv-box-cnt">{domItems.length}</span>
                          </span>
                          {hiddenDomCount > 0 && (
                            <button
                              type="button"
                              className="nx-cv-more-btn"
                              onClick={() => setExpandedDomains((m) => ({ ...m, [card.id]: !m[card.id] }))}
                            >
                              {domExpanded ? "Less" : `+${hiddenDomCount} ▾`}
                            </button>
                          )}
                        </div>
                        <div className="nx-cv-pills-col">
                          {visibleDoms.map((it, idx) => (
                            <div key={idx} className="nx-cv-domain-row">
                              <span className="nx-cv-mono" title={it.label}>{it.label}</span>
                              <span className={`nx-cv-dot ${it.state || "on"}`}>
                                <i className={`nx-dot ${it.state || "on"}`} />
                                {it.state === "off" ? "Off" : "On"}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                    {triggersSec && (
                      <div className="nx-cv-box nx-cv-top-box">
                        <div className="nx-cv-box-head">
                          <span className="nx-cv-box-title">
                            {triggersSec.label}
                            <span className="nx-cv-box-cnt">{triggersSec.rows?.length || 0}</span>
                          </span>
                        </div>
                        <div className="nx-cv-kv-list">
                          {(triggersSec.rows || []).map((r, idx) => (
                            <div key={idx} className="nx-cv-kv-2">
                              <span className="nx-cv-k">{r.key}</span>
                              <span className="nx-cv-mono">{r.value}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {hasTop && <div className="nx-cv-pipes" aria-hidden="true"><span /><span /></div>}

                <div className={`nx-cv-row-main${rightSec ? " has-right" : ""}`}>
                  <div className="nx-cv-entity-box">
                    <div className="nx-cv-entity-title">
                      <span className="nx-cv-entity-glyph" />
                      <span title={card.title}>{card.title}</span>
                    </div>
                    {card.metaDots && card.metaDots.length > 0 && (
                      <div className="nx-cv-dots">
                        {card.metaDots.map((d, idx) => (
                          <span key={idx} className="nx-cv-dot-chip">
                            {d.label} <i className={`nx-dot ${d.state || "info"}`} /> {d.value}
                          </span>
                        ))}
                      </div>
                    )}
                    {card.subtitle && <div className="nx-cv-entity-sub">{card.subtitle}</div>}
                  </div>

                  {rightSec && (
                    <>
                      <span className="nx-cv-arrow" aria-hidden="true">
                        <ArrowRight size={14} />
                      </span>
                      <div className="nx-cv-box">
                        <div className="nx-cv-box-head">
                          <span className="nx-cv-box-title">
                            {rightSec.label}
                            <span className="nx-cv-box-cnt">{rightSec.rows?.length || 0}</span>
                          </span>
                        </div>
                        <div className={rightSec.kind === "binding" ? "nx-cv-bind-grid" : "nx-cv-kv-list"}>
                          {(rightSec.rows || []).map((r, idx) => (
                            rightSec.kind === "binding" ? (
                              <div key={idx} className="nx-cv-bind-row">
                                <span className="nx-cv-k">{r.key}</span>
                                <span className="nx-cv-bind-name" title={r.value}>{r.value}</span>
                                <span className={`nx-cv-bind-target${(r as any).isSecret ? " secret" : ""}`} title={r.target || ""}>
                                  {r.target ? `→ ${r.target}` : ""}
                                </span>
                              </div>
                            ) : (
                              <div key={idx} className="nx-cv-kv-2">
                                <span className="nx-cv-k">{r.key}</span>
                                <span className="nx-cv-mono" title={r.value}>{r.value}</span>
                              </div>
                            )
                          ))}
                        </div>
                      </div>
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })}

      {visual.sharedSummary && (
        <div className="nx-cv-shared-bar">
          <strong>{visual.sharedSummary.label}:</strong> {visual.sharedSummary.items.join(" · ")}
        </div>
      )}

      {mapOpen && (
        <div className="nx-modal-bg" onClick={() => setMapOpen(false)}>
          <div className="nx-modal nx-cv-map-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={`${visual.connectorName} Architecture Map`}>
            <div className="nx-tg-modal-head">
              <div className="nx-row-nowrap" style={{ gap: 10 }}>
                <ConnectorLogo id={logoId} name={visual.connectorName} size={28} />
                <div>
                  <strong style={{ fontSize: 15 }}>{visual.connectorName} Architecture Map</strong>
                  <div className="nx-muted" style={{ fontSize: 12 }}>
                    Live flow inferred from {visual.tool || "connected MCP tool"}
                  </div>
                </div>
              </div>
              <button className="nx-icon-btn" onClick={() => setMapOpen(false)} aria-label="Close">
                <X size={16} />
              </button>
            </div>
            <div className="nx-cv-flow-canvas">
              {flowNodes.map((node, idx) => (
                <div key={node.id} className="nx-cv-flow-step">
                  {idx > 0 && <div className="nx-cv-flow-edge" aria-hidden="true"><span /></div>}
                  <div className={`nx-cv-flow-node kind-${node.kind}`}>
                    <div className="nx-cv-flow-title">{node.title}</div>
                    {node.subtitle && <div className="nx-cv-flow-sub">{node.subtitle}</div>}
                  </div>
                </div>
              ))}
              {visual.sharedSummary && (
                <div className="nx-cv-flow-shared">
                  <div className="nx-cv-flow-title">{visual.sharedSummary.label} shared across nodes</div>
                  <div className="nx-cv-flow-sub">{visual.sharedSummary.items.join(" · ")}</div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
