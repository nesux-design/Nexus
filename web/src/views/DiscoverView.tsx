import { useEffect, useState } from "react";
import { BellRing, Compass, ExternalLink, MapPin, Play, Plus, RefreshCw, Sparkles, Trash2 } from "lucide-react";
import { api } from "../lib/api";
import { requestConfirm } from "../lib/confirm";
import type { ActionCardData, ToastFn } from "../lib/types";
import { ActionCardWidget } from "../components/ChatWidgets";
import { AgentIcon } from "../components/AgentIcon";
import { Markdown } from "../components/Markdown";

export function DiscoverView({
  onRunInChat,
  toast
}: {
  onRunInChat?: (prompt: string) => void;
  toast: ToastFn;
}) {
  const [tab, setTab] = useState<"pulse" | "cards" | "briefings">("cards");

  // Cards
  const [cardType, setCardType] = useState<"places" | "shopping" | "travel" | "compare">("places");
  const [cardQ, setCardQ] = useState("");
  const [cardLoc, setCardLoc] = useState("Bengaluru");
  const [cardBudget, setCardBudget] = useState("");
  const [card, setCard] = useState<ActionCardData | null>(null);
  const [savedCards, setSavedCards] = useState<any[]>([]);
  const [agents, setAgents] = useState<Array<{ id: string; name: string; icon?: string; blurb?: string }>>([]);
  const [busy, setBusy] = useState(false);

  // Pulse
  const [pulseItems, setPulseItems] = useState<any[]>([]);
  const [pulseText, setPulseText] = useState("");

  // Briefings
  const [briefings, setBriefings] = useState<any[]>([]);
  const [inbox, setInbox] = useState<any[]>([]);
  const [bTitle, setBTitle] = useState("");
  const [bPrompt, setBPrompt] = useState("");
  const [bFreq, setBFreq] = useState("daily");

  const runCard = async () => {
    if (!cardQ.trim()) return toast("Enter a query first", "err");
    setBusy(true);
    setCard(null);
    const d = await api({
      action: "action_card",
      type: cardType,
      query: cardQ.trim(),
      location: cardLoc.trim() || undefined,
      budget: cardBudget ? Number(cardBudget) : undefined
    });
    setBusy(false);
    if (d.card) {
      setCard(d.card);
      toast(`Verified via ${(d.dataSourcesUsed || []).join(", ") || "live web"}`, "ok");
    } else toast(d.error || "Card failed", "err");
  };

  const loadSaved = async (showToast = true) => {
    const d = await api({ action: "card_saved_list" });
    if (d && d.success === false) {
      if (showToast) toast(d.error || "Failed to load saved cards", "err");
      return;
    }
    const list = d.cards || d.items || [];
    setSavedCards(list);
    if (showToast) toast(`Loaded ${list.length} saved cards`, "ok");
  };

  const loadPulse = async (generate = false) => {
    setBusy(true);
    const d = await api({ action: generate ? "pulse_generate" : "pulse_feed" });
    setBusy(false);
    if (d && d.success === false) return toast(d.error || "Pulse failed", "err");
    setPulseItems(d.items || d.cards || d.feed || []);
    if (d.response) setPulseText(d.response);
    toast(generate ? "Fresh Pulse feed generated" : "Loaded Pulse feed", "ok");
  };

  const loadBriefings = async () => {
    const [b, ib] = await Promise.all([
      api({ action: "briefing_list" }),
      api({ action: "briefing_inbox" })
    ]);
    if (b?.success === false) toast(b.error || "Could not load briefings", "err");
    setBriefings(b.briefings || b.items || []);
    setInbox(ib.items || ib.messages || ib.inbox || []);
  };

  useEffect(() => {
    void loadSaved(false);
    api({ action: "agents_list" })
      .then((d) => {
        if (Array.isArray(d?.catalog)) setAgents(d.catalog);
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const createBriefing = async () => {
    if (!bPrompt.trim()) return toast("Prompt is required", "err");
    const d = await api({ action: "briefing_create", title: bTitle.trim() || "Daily Briefing", prompt: bPrompt.trim(), frequency: bFreq });
    if (d.success !== false) {
      setBTitle("");
      setBPrompt("");
      toast("Briefing scheduled", "ok");
      void loadBriefings();
    } else toast(d.error || "Failed to schedule briefing", "err");
  };

  return (
    <div className="nx-page">
      <div className="nx-page-inner">
        <div className="nx-page-header">
          <div>
            <h1 className="nx-page-title">Discover</h1>
            <p className="nx-page-desc">Live verified places, shopping &amp; travel cards, Specialist Agents, Pulse feed, and scheduled briefings.</p>
          </div>
        </div>

        <div className="nx-subtabs">
          <button className={`nx-subtab${tab === "cards" ? " active" : ""}`} onClick={() => setTab("cards")}>Action Cards</button>
          <button className={`nx-subtab${tab === "pulse" ? " active" : ""}`} onClick={() => { setTab("pulse"); void loadPulse(false); }}>Pulse Feed</button>
          <button className={`nx-subtab${tab === "briefings" ? " active" : ""}`} onClick={() => { setTab("briefings"); void loadBriefings(); }}>Scheduled Briefings</button>
        </div>

        {tab === "cards" && (
          <div className="nx-col" style={{ gap: 14 }}>
            <div className="nx-panel">
              <h3><MapPin size={15} color="var(--accent)" /> Live Action Card Builder</h3>
              <div className="nx-row">
                {(["places", "shopping", "travel", "compare"] as const).map((t) => (
                  <button key={t} className={`nx-chip${cardType === t ? " active" : ""}`} onClick={() => setCardType(t)}>
                    {t}
                  </button>
                ))}
              </div>
              <div className="nx-row">
                <input className="nx-input" style={{ flex: 2, minWidth: 200 }} placeholder="e.g. specialty cafe, wireless earbuds, Jaipur" value={cardQ} onChange={(e) => setCardQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void runCard()} />
                <input className="nx-input" style={{ flex: 1, minWidth: 130 }} placeholder="City" value={cardLoc} onChange={(e) => setCardLoc(e.target.value)} />
                {cardType === "shopping" && (
                  <input className="nx-input" style={{ width: 120 }} placeholder="Budget ₹" value={cardBudget} onChange={(e) => setCardBudget(e.target.value)} />
                )}
                <button className="nx-btn primary" disabled={busy} onClick={() => void runCard()}>{busy ? "Fetching…" : "Generate"}</button>
                <button className="nx-btn" onClick={() => void loadSaved(true)}>Saved ({savedCards.length})</button>
              </div>
              {card && <ActionCardWidget card={card} />}
            </div>

            {agents.length > 0 && (
              <div className="nx-panel">
                <h3><Sparkles size={15} color="var(--accent)" /> Specialist Agents ({agents.length})</h3>
                <div className="nx-grid-3">
                  {agents.map((ag) => (
                    <div className="nx-item-card" key={ag.id}>
                      <div className="nx-row-nowrap" style={{ gap: 9, alignItems: "center" }}>
                        <AgentIcon id={ag.id} size={14} />
                        <strong>{ag.name}</strong>
                      </div>
                      <div className="nx-muted" style={{ fontSize: 12 }}>{ag.blurb || "Built-in specialist agent"}</div>
                      <button
                        className="nx-chip active"
                        style={{ alignSelf: "flex-start" }}
                        onClick={() => {
                          if (onRunInChat) onRunInChat(`Act as ${ag.name} and ask me what I want to work on first.`);
                          else toast(`Open Automate → Specialist Agents to run ${ag.name}`, "info");
                        }}
                      >
                        <Play size={11} /> Launch
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {savedCards.length > 0 && (
              <div className="nx-panel">
                <h3>Saved Cards ({savedCards.length})</h3>
                <div className="nx-grid-2">
                  {savedCards.map((c, i) => (
                    <div className="nx-item-card" key={c.id || i}>
                      <div className="nx-row" style={{ justifyContent: "space-between" }}>
                        <strong>{c.name || c.title || "Saved Card"}</strong>
                        {c.type && <span className="nx-badge">{c.type}</span>}
                      </div>
                      {c.address && <div className="nx-muted" style={{ fontSize: 12 }}>{c.address}</div>}
                      {c.summary && <div className="nx-muted" style={{ fontSize: 12 }}>{c.summary}</div>}
                      {(c.mapsUrl || c.url) && (
                        <a href={c.mapsUrl || c.url} target="_blank" rel="noopener noreferrer" className="nx-chip" style={{ alignSelf: "flex-start", textDecoration: "none" }}>
                          Open Link <ExternalLink size={11} />
                        </a>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {tab === "pulse" && (
          <div className="nx-panel">
            <div className="nx-row" style={{ justifyContent: "space-between" }}>
              <h3><Compass size={15} color="var(--accent)" /> Proactive Pulse</h3>
              <div className="nx-row">
                <button className="nx-btn sm" disabled={busy} onClick={() => void loadPulse(false)}><RefreshCw size={13} /> Refresh</button>
                <button className="nx-btn sm primary" disabled={busy} onClick={() => void loadPulse(true)}><Sparkles size={13} /> Generate Fresh</button>
              </div>
            </div>
            {pulseItems.length > 0 ? (
              <div className="nx-grid-2">
                {pulseItems.map((it, i) => (
                  <div className="nx-item-card" key={it.id || i}>
                    <div style={{ fontWeight: 600 }}>{it.title || it.headline || it.topic || `Brief ${i + 1}`}</div>
                    <div className="nx-muted">{it.summary || it.content || ""}</div>
                    {it.id && (
                      <div className="nx-row" style={{ gap: 6 }}>
                        <button className="nx-chip" onClick={() => api({ action: "pulse_feedback", id: it.id, feedback: "boost" }).then((d) => toast(d?.success !== false ? "Boosted topic" : d.error || "Failed", d?.success !== false ? "ok" : "err"))}>More like this</button>
                        <button className="nx-chip" onClick={() => api({ action: "pulse_feedback", id: it.id, feedback: "mute" }).then((d) => toast(d?.success !== false ? "Muted topic" : d.error || "Failed", d?.success !== false ? "ok" : "err"))}>Mute</button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            ) : pulseText ? (
              <Markdown text={pulseText} toast={toast} />
            ) : (
              <div className="nx-empty">No Pulse items yet. Click “Generate Fresh” to curate today’s digest.</div>
            )}
          </div>
        )}

        {tab === "briefings" && (
          <div className="nx-grid-2">
            <div className="nx-panel">
              <h3><BellRing size={15} color="var(--accent)" /> Schedule a Briefing</h3>
              <input className="nx-input" placeholder="Title (e.g. Morning AI News)" value={bTitle} onChange={(e) => setBTitle(e.target.value)} />
              <textarea className="nx-textarea" placeholder="What should NEXUS research and deliver automatically?" value={bPrompt} onChange={(e) => setBPrompt(e.target.value)} />
              <div className="nx-row">
                <select className="nx-select" value={bFreq} onChange={(e) => setBFreq(e.target.value)}>
                  <option value="hourly">Hourly</option>
                  <option value="daily">Daily</option>
                  <option value="weekly">Weekly</option>
                </select>
                <button className="nx-btn primary" onClick={() => void createBriefing()}><Plus size={14} /> Schedule</button>
              </div>
              <div className="nx-col" style={{ marginTop: 6 }}>
                {briefings.map((b) => (
                  <div className="nx-item-card" key={b.id}>
                    <div className="nx-row" style={{ justifyContent: "space-between" }}>
                      <strong>{b.title}</strong>
                      <div className="nx-row" style={{ gap: 4 }}>
                        <button className="nx-icon-btn" title="Run now" onClick={() => api({ action: "briefing_run", id: b.id }).then((d) => { toast(d?.success !== false ? "Briefing executed" : d?.error || "Failed", d?.success !== false ? "ok" : "err"); void loadBriefings(); })}><Play size={14} /></button>
                        <button className="nx-icon-btn" title="Delete" onClick={() => requestConfirm({
                          title: "Delete briefing?",
                          description: `Remove "${b.title || "this briefing"}" permanently?`,
                          confirmLabel: "Delete",
                          onConfirm: async () => {
                            await api({ action: "briefing_delete", id: b.id });
                            toast("Deleted", "ok");
                            void loadBriefings();
                          }
                        })}><Trash2 size={14} /></button>
                      </div>
                    </div>
                    <div className="nx-muted">{[b.frequency || "daily", b.prompt].filter(Boolean).join(" · ")}</div>
                  </div>
                ))}
                {!briefings.length && <div className="nx-empty">No scheduled briefings yet.</div>}
              </div>
            </div>

            <div className="nx-panel">
              <h3>Briefings Inbox ({inbox.length})</h3>
              {inbox.length > 0 ? inbox.map((m, i) => (
                <div className="nx-item-card" key={m.id || i}>
                  <strong>{m.title || "Briefing"}</strong>
                  <div className="nx-muted">{m.summary || m.content || m.response || ""}</div>
                </div>
              )) : (
                <div className="nx-empty">Delivered briefings appear here automatically via cron.</div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
