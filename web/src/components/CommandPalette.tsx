import { useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  Bug,
  ClipboardList,
  FolderOpen,
  GitCompare,
  MessageSquare,
  Moon,
  Search,
  ShieldCheck,
  Sparkles,
  TestTube2,
  Wand2
} from "lucide-react";
import { api } from "../lib/api";
import type { CapabilityItem, NavSection } from "../lib/types";

interface Props {
  open: boolean;
  onClose: () => void;
  onNavigate: (sec: NavSection) => void;
  onPrompt: (prompt: string) => void;
  onToggleWorkspace?: () => void;
  onToggleTheme?: () => void;
}

interface PaletteEntry {
  key: string;
  group: "dev" | "spaces" | "caps" | "ask";
  title: string;
  desc: string;
  badge?: string;
  meta?: string;
  icon: "plan" | "review" | "debug" | "tdd" | "security" | "refactor" | "files" | "theme" | "space" | "cap" | "ask";
  run: () => void;
}

const NAV_COMMANDS: Array<{ id: NavSection; title: string; desc: string }> = [
  { id: "chat", title: "New Chat", desc: "Talk, stream, research, or run 4-agent council" },
  { id: "terminal", title: "Terminal & Sandbox", desc: "Integrated shell, Python 3.12 (numpy/pandas/matplotlib), JS & Cloud Linux runner" },
  { id: "discover", title: "Discover", desc: "Pulse feed, real places/shopping/travel cards, briefings" },
  { id: "library", title: "Library", desc: "Projects, shared threads, Living Wikis, RAG docs, live apps, memory" },
  { id: "automate", title: "Automate", desc: "@Bots, Skills 2.0, 8 Agent Packs, Outcomes, Dispatch, Workflows, Approvals" },
  { id: "studio", title: "Voice & Studio", desc: "DOCX/XLSX/PDF export, 2-host podcast, TTS, SFX, image studio, QR, YouTube" },
  { id: "lab", title: "Apex Lab", desc: "72 tools, Prompt Studio, Finance Calc, Dev Belt, SM-2" },
  { id: "connect", title: "Connect", desc: "MCP Gateway, OAuth plugins, custom MCPs, Telegram" },
  { id: "settings", title: "Plans, Diagnostics & Admin", desc: "Rolling 5h quotas, credentials, self-test, admin" }
];

export function CommandPalette({
  open,
  onClose,
  onNavigate,
  onPrompt,
  onToggleWorkspace,
  onToggleTheme
}: Props) {
  const [q, setQ] = useState("");
  const [caps, setCaps] = useState<CapabilityItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [errMsg, setErrMsg] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);

  useEffect(() => {
    if (!open) return;
    setQ("");
    setActiveIdx(0);
    setErrMsg("");
    setLoading(true);
    api({ action: "capabilities_search", query: "all", limit: 80 })
      .then((d) => {
        if (d && d.success === false && !d.matches) setErrMsg(d.error || "Failed to load capabilities");
        setCaps(d?.matches || []);
      })
      .catch((e) => setErrMsg(e?.message || "Failed to load"))
      .finally(() => setLoading(false));
  }, [open]);

  const entries = useMemo<PaletteEntry[]>(() => {
    const needle = q.trim().toLowerCase();
    const list: PaletteEntry[] = [];

    const devActions: PaletteEntry[] = [
      {
        key: "dev-plan",
        group: "dev",
        title: "Plan Mode — Spec & Architecture First",
        desc: "Break down a feature into ordered tasks, files, risks, and verification steps",
        badge: "/plan",
        icon: "plan",
        run: () => onPrompt("/plan ")
      },
      {
        key: "dev-review",
        group: "dev",
        title: "Principal Code Review",
        desc: "Multi-axis review for correctness, security, performance, and maintainability",
        badge: "/review",
        icon: "review",
        run: () => onPrompt("/review ")
      },
      {
        key: "dev-debug",
        group: "dev",
        title: "Root-Cause Debugger",
        desc: "Reproduce, isolate root cause, apply minimal fix, and specify verification",
        badge: "/debug",
        icon: "debug",
        run: () => onPrompt("/debug ")
      },
      {
        key: "dev-tdd",
        group: "dev",
        title: "Test-Driven Development (Red-Green-Refactor)",
        desc: "Write failing tests first, then minimal implementation to pass",
        badge: "/tdd",
        icon: "tdd",
        run: () => onPrompt("/tdd ")
      },
      {
        key: "dev-sec",
        group: "dev",
        title: "Security & OWASP Audit",
        desc: "Harden auth, input validation, SQL/XSS, and secrets hygiene",
        badge: "/security",
        icon: "security",
        run: () => onPrompt("/security ")
      },
      {
        key: "dev-refactor",
        group: "dev",
        title: "Refactor & Simplify Code",
        desc: "Reduce nesting and complexity while preserving exact behavior",
        badge: "/refactor",
        icon: "refactor",
        run: () => onPrompt("/refactor ")
      },
      ...(onToggleWorkspace
        ? [
            {
              key: "dev-ws",
              group: "dev" as const,
              title: "Toggle Workspace File Explorer",
              desc: "Browse, edit, and attach files in /workspace",
              badge: "⌘⇧F",
              icon: "files" as const,
              run: onToggleWorkspace
            }
          ]
        : []),
      ...(onToggleTheme
        ? [
            {
              key: "dev-theme",
              group: "dev" as const,
              title: "Toggle Dark / Light Theme",
              desc: "Switch instantly between Obsidian dark and Parchment light",
              icon: "theme" as const,
              run: onToggleTheme
            }
          ]
        : [])
    ];

    for (const d of devActions) {
      if (!needle || `${d.title} ${d.desc} ${d.badge || ""}`.toLowerCase().includes(needle)) {
        list.push(d);
      }
    }

    for (const n of NAV_COMMANDS) {
      if (!needle || `${n.title} ${n.desc}`.toLowerCase().includes(needle)) {
        list.push({
          key: `nav-${n.id}`,
          group: "spaces",
          title: n.title,
          desc: n.desc,
          icon: "space",
          run: () => onNavigate(n.id)
        });
      }
    }

    const capMatches = caps
      .filter((c) => !needle || `${c.id} ${c.title} ${c.description} ${c.category}`.toLowerCase().includes(needle))
      .slice(0, needle ? 16 : 8);

    for (const c of capMatches) {
      list.push({
        key: `cap-${c.id}`,
        group: "caps",
        title: c.title,
        desc: c.description,
        badge: c.id,
        meta: c.creditCost ? `${c.creditCost} cr` : "free",
        icon: "cap",
        run: () => onPrompt(`Use ${c.id}: ${c.title}`)
      });
    }

    if (q.trim()) {
      list.push({
        key: "ask-direct",
        group: "ask",
        title: `Ask NEXUS: “${q.trim()}”`,
        desc: "Send directly to chat",
        icon: "ask",
        run: () => onPrompt(q.trim())
      });
    }

    return list;
  }, [q, caps, onNavigate, onPrompt, onToggleWorkspace, onToggleTheme]);

  useEffect(() => {
    setActiveIdx(0);
  }, [q, entries.length]);

  if (!open) return null;

  const renderIcon = (icon: PaletteEntry["icon"]) => {
    switch (icon) {
      case "plan": return <ClipboardList size={14} color="var(--accent)" />;
      case "review": return <GitCompare size={14} color="var(--accent)" />;
      case "debug": return <Bug size={14} color="var(--warn)" />;
      case "tdd": return <TestTube2 size={14} color="var(--ok)" />;
      case "security": return <ShieldCheck size={14} color="var(--err)" />;
      case "refactor": return <Wand2 size={14} color="var(--accent)" />;
      case "files": return <FolderOpen size={14} color="var(--accent)" />;
      case "theme": return <Moon size={14} color="var(--text-secondary)" />;
      case "cap": return <Sparkles size={14} color="var(--accent)" />;
      case "ask": return <MessageSquare size={14} color="var(--text-secondary)" />;
      default: return <ArrowRight size={14} color="var(--text-muted)" />;
    }
  };

  let lastGroup = "";

  return (
    <div className="nx-modal-bg" onClick={onClose}>
      <div className="nx-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Command palette">
        <div className="nx-row-nowrap" style={{ paddingLeft: 14, paddingRight: 12, borderBottom: "1px solid var(--border)" }}>
          <Search size={16} color="var(--text-muted)" />
          <input
            autoFocus
            className="nx-modal-input"
            style={{ borderBottom: "none", paddingLeft: 8 }}
            placeholder="Run a dev workflow, jump to a space, or search 72+ superpowers…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                onClose();
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                setActiveIdx((i) => Math.min(entries.length - 1, i + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActiveIdx((i) => Math.max(0, i - 1));
              } else if (e.key === "Enter") {
                e.preventDefault();
                const target = entries[activeIdx];
                if (target) {
                  target.run();
                  onClose();
                } else if (q.trim()) {
                  onPrompt(q.trim());
                  onClose();
                }
              }
            }}
          />
          <span className="nx-kbd">ESC</span>
        </div>

        <div className="nx-modal-list">
          {errMsg && (
            <div className="nx-muted" style={{ padding: "6px 10px", color: "var(--err)", fontSize: 12 }}>
              {errMsg}
            </div>
          )}

          {entries.map((entry, idx) => {
            const showHeader = entry.group !== lastGroup;
            lastGroup = entry.group;
            const headerLabel =
              entry.group === "dev"
                ? "Pro Dev Workflows (Codex × Claude Code)"
                : entry.group === "spaces"
                  ? "Spaces"
                  : entry.group === "caps"
                    ? `Live Superpowers ${loading ? "(loading…)" : `(${caps.length})`}`
                    : "Direct Prompt";

            return (
              <div key={entry.key}>
                {showHeader && (
                  <div className="nx-nav-label" style={{ marginTop: idx === 0 ? 0 : 8 }}>
                    {headerLabel}
                  </div>
                )}
                <button
                  className={`nx-slash-item${idx === activeIdx ? " is-active" : ""}`}
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={() => {
                    entry.run();
                    onClose();
                  }}
                >
                  <div className="nx-row-nowrap" style={{ minWidth: 0, gap: 9 }}>
                    {renderIcon(entry.icon)}
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 13.2, fontWeight: 550, color: "var(--text-primary)" }}>
                        {entry.title}{" "}
                        {entry.badge && <span className="nx-badge">{entry.badge}</span>}
                      </div>
                      <div className="nx-muted" style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: 440 }}>
                        {entry.desc}
                      </div>
                    </div>
                  </div>
                  {entry.meta ? (
                    <span className="nx-muted" style={{ flexShrink: 0, fontSize: 11.5 }}>{entry.meta}</span>
                  ) : (
                    <ArrowRight size={13} color="var(--text-muted)" />
                  )}
                </button>
              </div>
            );
          })}
        </div>

        <div className="nx-modal-foot">
          <span><kbd>↑</kbd><kbd>↓</kbd> navigate</span>
          <span><kbd>↵</kbd> run</span>
          <span><kbd>esc</kbd> close</span>
        </div>
      </div>
    </div>
  );
}
