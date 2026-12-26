import { useEffect, useState } from "react";
import { ArrowRight, MessageSquare, Search, Sparkles } from "lucide-react";
import { api } from "../lib/api";
import type { CapabilityItem, NavSection } from "../lib/types";

interface Props {
  open: boolean;
  onClose: () => void;
  onNavigate: (sec: NavSection) => void;
  onPrompt: (prompt: string) => void;
}

const NAV_COMMANDS: Array<{ id: NavSection; title: string; desc: string }> = [
  { id: "chat", title: "New Chat", desc: "Talk, stream, research, or run 4-agent council" },
  { id: "discover", title: "Discover", desc: "Pulse feed, real places/shopping/travel cards, briefings" },
  { id: "library", title: "Library", desc: "Projects, shared threads, Living Wikis, RAG docs, live apps, memory" },
  { id: "automate", title: "Automate", desc: "@Bots, Skills 2.0, 8 Agent Packs, Outcomes, Dispatch, Workflows, Approvals" },
  { id: "studio", title: "Voice & Studio", desc: "DOCX/XLSX/PDF export, 2-host podcast, TTS, SFX, image studio, QR, YouTube" },
  { id: "terminal", title: "Terminal", desc: "Free unlimited Browser shell + Pyodide Python 3.12 + AI agent + Cloud Linux runner" },
  { id: "lab", title: "Apex Lab", desc: "72 tools, Prompt Studio, Finance Calc, Dev Belt, SM-2" },
  { id: "connect", title: "Connect", desc: "MCP Gateway, OAuth plugins, custom MCPs, Telegram" },
  { id: "settings", title: "Plans, Diagnostics & Admin", desc: "Rolling 5h quotas, credentials, self-test, admin" }
];

export function CommandPalette({ open, onClose, onNavigate, onPrompt }: Props) {
  const [q, setQ] = useState("");
  const [caps, setCaps] = useState<CapabilityItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [errMsg, setErrMsg] = useState("");

  useEffect(() => {
    if (!open) return;
    setQ("");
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

  if (!open) return null;

  const needle = q.trim().toLowerCase();
  const navMatches = NAV_COMMANDS.filter(
    (n) => !needle || `${n.title} ${n.desc}`.toLowerCase().includes(needle)
  );
  const capMatches = caps
    .filter((c) => !needle || `${c.id} ${c.title} ${c.description} ${c.category}`.toLowerCase().includes(needle))
    .slice(0, needle ? 18 : 10);

  return (
    <div className="nx-modal-bg" onClick={onClose}>
      <div className="nx-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Command palette">
        <div className="nx-row-nowrap" style={{ paddingLeft: 14, borderBottom: "1px solid var(--border)" }}>
          <Search size={16} color="var(--text-muted)" />
          <input
            autoFocus
            className="nx-modal-input"
            style={{ borderBottom: "none", paddingLeft: 8 }}
            placeholder="Jump to a workspace or search 72+ superpowers..."
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") onClose();
              if (e.key === "Enter" && q.trim()) {
                onPrompt(q.trim());
                onClose();
              }
            }}
          />
        </div>
        <div className="nx-modal-list">
          {navMatches.length > 0 && (
            <>
              <div className="nx-nav-label">Spaces</div>
              {navMatches.map((n) => (
                <button
                  key={n.id}
                  className="nx-slash-item"
                  onClick={() => {
                    onNavigate(n.id);
                    onClose();
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 550, fontSize: 13.5, color: "var(--text-primary)" }}>{n.title}</div>
                    <div className="nx-muted" style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                      {n.desc}
                    </div>
                  </div>
                  <ArrowRight size={14} color="var(--text-muted)" />
                </button>
              ))}
            </>
          )}

          <div className="nx-nav-label" style={{ marginTop: 8 }}>
            Live Superpowers {loading ? "(loading…)" : errMsg ? "(unavailable)" : `(${caps.length})`}
          </div>
          {errMsg && (
            <div className="nx-muted" style={{ padding: "6px 10px", color: "var(--err)", fontSize: 12 }}>
              {errMsg}
            </div>
          )}
          {capMatches.map((c) => (
            <button
              key={c.id}
              className="nx-slash-item"
              onClick={() => {
                onPrompt(`Use ${c.id}: ${c.title}`);
                onClose();
              }}
            >
              <div className="nx-row-nowrap" style={{ minWidth: 0 }}>
                <Sparkles size={14} color="var(--accent)" />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 13.2, fontWeight: 500, color: "var(--text-primary)" }}>
                    {c.title} <span className="nx-badge">{c.id}</span>
                  </div>
                  <div className="nx-muted" style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: 420 }}>
                    {c.description}
                  </div>
                </div>
              </div>
              <span className="nx-muted" style={{ flexShrink: 0 }}>{c.creditCost ? `${c.creditCost} cr` : "free"}</span>
            </button>
          ))}

          {q.trim() && (
            <button
              className="nx-slash-item"
              onClick={() => {
                onPrompt(q.trim());
                onClose();
              }}
            >
              <div className="nx-row-nowrap">
                <MessageSquare size={14} color="var(--text-secondary)" />
                <span style={{ fontSize: 13.2 }}>Ask NEXUS: “{q.trim()}”</span>
              </div>
              <ArrowRight size={14} color="var(--text-muted)" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
