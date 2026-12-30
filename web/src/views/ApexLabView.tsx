import { useEffect, useState } from "react";
import { BarChart3, Calculator, Code2, Layers, Search, Sparkles, Terminal, Timer, Trash2, Wrench } from "lucide-react";
import { api } from "../lib/api";
import { requestConfirm } from "../lib/confirm";
import type { CapabilityItem, ToastFn } from "../lib/types";
import { DiffBlock, FlashcardsWidget } from "../components/ChatWidgets";
import { Markdown } from "../components/Markdown";

export function ApexLabView({ onRunInChat, toast }: { onRunInChat: (prompt: string) => void; toast: ToastFn }) {
  const [tab, setTab] = useState<"caps" | "prompts" | "calc" | "dev" | "diff" | "decks" | "telemetry">("caps");

  // Capabilities
  const [capQ, setCapQ] = useState("");
  const [caps, setCaps] = useState<CapabilityItem[]>([]);
  const [capTotal, setCapTotal] = useState(72);
  const [capSchema, setCapSchema] = useState<any>(null);

  // Prompts
  const [templates, setTemplates] = useState<any[]>([]);
  const [promptIn, setPromptIn] = useState("");
  const [promptTarget, setPromptTarget] = useState("chat");
  const [promptOut, setPromptOut] = useState("");

  // Smart Calc
  const [calcMode, setCalcMode] = useState("emi");
  const [calcAmt, setCalcAmt] = useState("1000000");
  const [calcRate, setCalcRate] = useState("8.5");
  const [calcYears, setCalcYears] = useState("10");
  const [fxFrom, setFxFrom] = useState("USD");
  const [fxTo, setFxTo] = useState("INR");
  const [calcOut, setCalcOut] = useState("");

  // Dev Tools & Sandbox
  const [devTool, setDevTool] = useState("cron_explain");
  const [devIn, setDevIn] = useState("0 9 * * 1-5");
  const [devPat, setDevPat] = useState("");
  const [devOut, setDevOut] = useState("");
  const [sbLang, setSbLang] = useState("python");
  const [sbCode, setSbCode] = useState("print(sum(range(1, 101)))");
  const [sbOut, setSbOut] = useState("");

  // Code Diff
  const [origCode, setOrigCode] = useState("function add(a, b) {\n  return a + b;\n}");
  const [editInstr, setEditInstr] = useState("Add input validation and TypeScript types");
  const [diffRes, setDiffRes] = useState<{ diff?: string; stats?: { additions: number; deletions: number } } | null>(null);

  // SM-2 Decks
  const [decks, setDecks] = useState<any[]>([]);
  const [dueCards, setDueCards] = useState<any[]>([]);

  // Telemetry & Focus
  const [insights, setInsights] = useState<any>(null);
  const [focusLabel, setFocusLabel] = useState("Deep Work");
  const [focusMin, setFocusMin] = useState("25");
  const [focusOut, setFocusOut] = useState("");

  const searchCaps = async (query?: string) => {
    const d = await api({ action: "capabilities_search", query: (query ?? capQ).trim() || "all", limit: 80 });
    if (d && d.success === false && !d.matches) {
      toast(d.error || "Failed to load capabilities", "err");
      return;
    }
    setCaps(d.matches || []);
    if (d.totalCatalogFeatures) setCapTotal(d.totalCatalogFeatures);
  };

  useEffect(() => {
    void searchCaps("all");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadTemplates = async () => {
    const d = await api({ action: "prompt_templates" });
    setTemplates(d.templates || []);
  };

  const runCalc = async () => {
    const amt = Number(calcAmt) || 0;
    const rate = Number(calcRate) || 0;
    const yrs = Number(calcYears) || 1;
    const payload =
      calcMode === "emi" ? { action: "smart_calc", mode: calcMode, principal: amt, annualRate: rate, tenureMonths: yrs * 12 }
        : calcMode === "sip" ? { action: "smart_calc", mode: calcMode, monthlyInvestment: amt, annualReturn: rate, years: yrs }
          : calcMode === "gst" ? { action: "smart_calc", mode: calcMode, amount: amt, rate: rate || 18 }
            : calcMode === "tax_india" ? { action: "smart_calc", mode: calcMode, annualIncome: amt, deductions80c: rate, otherDeductions: yrs }
              : calcMode === "goal" ? { action: "smart_calc", mode: calcMode, targetCorpus: amt, annualReturn: rate || 12, years: yrs }
                : calcMode === "currency" ? { action: "smart_calc", mode: calcMode, amount: amt || 1, from: fxFrom, to: fxTo }
                  : { action: "smart_calc", mode: calcMode, principal: amt, annualRate: rate || 7, years: yrs };
    const d = await api(payload);
    setCalcOut(d.response || JSON.stringify(d.result || d, null, 2));
  };

  const loadDecks = async () => {
    const [dl, due] = await Promise.all([api({ action: "deck_list" }), api({ action: "deck_due" })]);
    setDecks(dl.decks || []);
    setDueCards(due.cards || due.due || []);
  };

  const reviewCard = async (card: any, quality: number) => {
    const d = await api({
      action: "deck_review",
      deckId: card.deckId || card.deck_id,
      cardId: card.cardId || card.id,
      quality
    });
    if (d?.success !== false) {
      toast(`Reviewed (next in ${d.intervalDays ?? d.interval ?? 1}d)`, "ok");
      void loadDecks();
    } else toast(d?.error || "Review failed", "err");
  };

  const labels: Record<string, [string, string, string]> = {
    emi: ["Principal ₹", "Annual Rate %", "Years"],
    sip: ["Monthly ₹", "Return %", "Years"],
    gst: ["Amount ₹", "GST %", "Unused"],
    tax_india: ["Annual Income ₹", "80C Deduction ₹", "Other Ded ₹"],
    fd: ["Principal ₹", "Rate %", "Years"],
    goal: ["Target Corpus ₹", "Return %", "Years"],
    currency: ["Amount", "Unused", "Unused"]
  };
  const [l1, l2, l3] = labels[calcMode] || ["Amount", "Rate %", "Years"];

  return (
    <div className="nx-page">
      <div className="nx-page-inner">
        <div className="nx-page-header">
          <div>
            <h1 className="nx-page-title">Apex Lab</h1>
            <p className="nx-page-desc">Explore 72+ live superpowers, Prompt Studio, zero-hallucination India calculators, Dev Belt, Sandbox, Code Diff, SM-2 decks &amp; telemetry.</p>
          </div>
        </div>

        <div className="nx-subtabs">
          <button className={`nx-subtab${tab === "caps" ? " active" : ""}`} onClick={() => { setTab("caps"); void searchCaps("all"); }}>72 Superpowers</button>
          <button className={`nx-subtab${tab === "prompts" ? " active" : ""}`} onClick={() => { setTab("prompts"); void loadTemplates(); }}>Prompt Studio</button>
          <button className={`nx-subtab${tab === "calc" ? " active" : ""}`} onClick={() => setTab("calc")}>India Finance &amp; FX</button>
          <button className={`nx-subtab${tab === "dev" ? " active" : ""}`} onClick={() => setTab("dev")}>Dev Belt &amp; Sandbox</button>
          <button className={`nx-subtab${tab === "diff" ? " active" : ""}`} onClick={() => setTab("diff")}>Code Diff</button>
          <button className={`nx-subtab${tab === "decks" ? " active" : ""}`} onClick={() => { setTab("decks"); void loadDecks(); }}>SM-2 Decks</button>
          <button className={`nx-subtab${tab === "telemetry" ? " active" : ""}`} onClick={() => setTab("telemetry")}>Insights &amp; Focus</button>
        </div>

        {tab === "caps" && (
          <div className="nx-panel">
            <h3><Search size={15} color="var(--accent)" /> Live Capability Registry ({capTotal} tools)</h3>
            <div className="nx-row">
              <input className="nx-input" style={{ flex: 1 }} placeholder="Search English or Hinglish (e.g. podcast, excel, wiki, jwt, tax)…" value={capQ} onChange={(e) => setCapQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void searchCaps()} />
              <button className="nx-btn primary" onClick={() => void searchCaps()}>Search</button>
            </div>
            {capSchema && (
              <div className="nx-item-card">
                <div className="nx-row" style={{ justifyContent: "space-between" }}>
                  <strong>Schema: {capSchema.id || capSchema.title}</strong>
                  <button className="nx-chip" onClick={() => setCapSchema(null)}>Close</button>
                </div>
                <pre className="nx-pre">{JSON.stringify(capSchema, null, 2)}</pre>
              </div>
            )}
            <div className="nx-grid-3">
              {caps.map((c) => (
                <div className="nx-item-card" key={c.id}>
                  <div className="nx-row-nowrap" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
                    <strong style={{ fontSize: 13 }}>{c.title}</strong>
                    <span className="nx-badge" style={{ flexShrink: 0 }}>{c.creditCost ? `${c.creditCost} cr` : "free"}</span>
                  </div>
                  <div className="nx-muted" style={{ fontSize: 12 }}>{c.description}</div>
                  <div className="nx-row-nowrap" style={{ justifyContent: "space-between", marginTop: "auto", gap: 6 }}>
                    <button className="nx-chip" style={{ flexShrink: 0 }} onClick={() => api({ action: "capability_schema", id: c.id, actionId: c.id }).then((d) => { if (d?.success === false) toast(d.error || "Schema unavailable", "err"); else setCapSchema(d); })}>Schema</button>
                    <button className="nx-chip" style={{ flexShrink: 0 }} onClick={() => onRunInChat(`Use ${c.id} (${c.title})`)}>Try in Chat</button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === "prompts" && (
          <div className="nx-grid-2">
            <div className="nx-panel">
              <h3><Sparkles size={15} color="var(--accent)" /> Smart Prompt Enhancer</h3>
              <textarea className="nx-textarea" rows={5} placeholder="Rough idea to turn into a crisp mega-prompt…" value={promptIn} onChange={(e) => setPromptIn(e.target.value)} />
              <div className="nx-row">
                <select className="nx-select" value={promptTarget} onChange={(e) => setPromptTarget(e.target.value)}>
                  <option value="chat">Chat</option>
                  <option value="coding">Coding</option>
                  <option value="research">Research</option>
                  <option value="writing">Writing</option>
                  <option value="image">Image</option>
                </select>
                <button className="nx-btn primary" onClick={async () => {
                  if (!promptIn.trim()) return toast("Enter prompt first", "err");
                  const d = await api({ action: "prompt_enhance", prompt: promptIn.trim(), target: promptTarget });
                  setPromptOut(d.enhancedPrompt || d.error || "");
                }}>Enhance Prompt</button>
                {promptOut && <button className="nx-btn" onClick={() => onRunInChat(promptOut)}>Send to Chat</button>}
              </div>
              {promptOut && <pre className="nx-pre">{promptOut}</pre>}
            </div>
            <div className="nx-panel">
              <h3>12 India-First Templates ({templates.length})</h3>
              <button className="nx-btn sm" style={{ alignSelf: "flex-start" }} onClick={() => void loadTemplates()}>Load Templates</button>
              <div className="nx-col" style={{ maxHeight: 420, overflowY: "auto" }}>
                {templates.map((t) => (
                  <button key={t.id} className="nx-item-card" style={{ textAlign: "left", cursor: "pointer" }} onClick={() => setPromptIn(t.prompt)}>
                    <div className="nx-row" style={{ justifyContent: "space-between" }}>
                      <strong>{t.title}</strong>
                      <span className="nx-badge">{t.category}</span>
                    </div>
                    <div className="nx-muted" style={{ fontSize: 12 }}>{t.prompt.slice(0, 120)}…</div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {tab === "calc" && (
          <div className="nx-panel">
            <h3><Calculator size={15} color="var(--accent)" /> Exact Math Calculators (Zero Hallucination)</h3>
            <div className="nx-row">
              {(["emi", "sip", "gst", "tax_india", "fd", "goal", "currency"] as const).map((m) => (
                <button key={m} className={`nx-chip${calcMode === m ? " active" : ""}`} onClick={() => setCalcMode(m)}>
                  {m.toUpperCase().replace("_", " ")}
                </button>
              ))}
            </div>
            <div className="nx-row" style={{ alignItems: "flex-end" }}>
              <label className="nx-col" style={{ gap: 4, fontSize: 11.5 }}>
                <span className="nx-muted">{l1}</span>
                <input className="nx-input" style={{ width: 160 }} type="number" value={calcAmt} onChange={(e) => setCalcAmt(e.target.value)} />
              </label>
              {calcMode === "currency" ? (
                <>
                  <label className="nx-col" style={{ gap: 4, fontSize: 11.5 }}>
                    <span className="nx-muted">From</span>
                    <select className="nx-select" value={fxFrom} onChange={(e) => setFxFrom(e.target.value)}>
                      <option value="USD">USD</option><option value="INR">INR</option><option value="EUR">EUR</option><option value="GBP">GBP</option><option value="AED">AED</option>
                    </select>
                  </label>
                  <label className="nx-col" style={{ gap: 4, fontSize: 11.5 }}>
                    <span className="nx-muted">To</span>
                    <select className="nx-select" value={fxTo} onChange={(e) => setFxTo(e.target.value)}>
                      <option value="INR">INR</option><option value="USD">USD</option><option value="EUR">EUR</option><option value="GBP">GBP</option><option value="AED">AED</option>
                    </select>
                  </label>
                </>
              ) : (
                <>
                  <label className="nx-col" style={{ gap: 4, fontSize: 11.5 }}>
                    <span className="nx-muted">{l2}</span>
                    <input className="nx-input" style={{ width: 130 }} type="number" step="0.1" value={calcRate} onChange={(e) => setCalcRate(e.target.value)} />
                  </label>
                  {calcMode !== "gst" && (
                    <label className="nx-col" style={{ gap: 4, fontSize: 11.5 }}>
                      <span className="nx-muted">{l3}</span>
                      <input className="nx-input" style={{ width: 110 }} type="number" value={calcYears} onChange={(e) => setCalcYears(e.target.value)} />
                    </label>
                  )}
                </>
              )}
              <button className="nx-btn primary" onClick={() => void runCalc()}>Calculate</button>
            </div>
            {calcOut && <Markdown text={calcOut} toast={toast} />}
          </div>
        )}

        {tab === "dev" && (
          <div className="nx-grid-2">
            <div className="nx-panel">
              <h3><Wrench size={15} color="var(--accent)" /> Deterministic Developer Utility Belt</h3>
              <div className="nx-row">
                <select className="nx-select" value={devTool} onChange={(e) => setDevTool(e.target.value)}>
                  <option value="cron_explain">Cron Explain + IST</option>
                  <option value="json_format">JSON Format</option>
                  <option value="json_minify">JSON Minify</option>
                  <option value="jwt_decode">JWT Decode (unverified)</option>
                  <option value="sha256">SHA-256 Hash</option>
                  <option value="base64_encode">Base64 Encode</option>
                  <option value="base64_decode">Base64 Decode</option>
                  <option value="regex_test">Regex Tester</option>
                  <option value="timestamp">Timestamp / IST</option>
                  <option value="url_parse">URL Parser</option>
                </select>
                {devTool === "regex_test" && (
                  <input className="nx-input" style={{ width: 150 }} placeholder="Regex pattern" value={devPat} onChange={(e) => setDevPat(e.target.value)} />
                )}
                <button className="nx-btn primary" onClick={async () => {
                  const d = await api({ action: "dev_tools", tool: devTool, input: devIn, pattern: devPat || undefined });
                  setDevOut(d.result ? JSON.stringify(d.result, null, 2) : JSON.stringify(d, null, 2));
                }}>Run</button>
              </div>
              <textarea className="nx-textarea" rows={4} value={devIn} onChange={(e) => setDevIn(e.target.value)} />
              {devOut && <pre className="nx-pre">{devOut}</pre>}
            </div>

            <div className="nx-panel">
              <h3><Terminal size={15} color="var(--accent)" /> Code Sandbox Runner</h3>
              <p className="nx-muted" style={{ margin: 0, fontSize: 12 }}>Executes via configured <code>SANDBOX_RUNNER_URL</code> / <code>SANDBOX_PISTON_URL</code> (reports honest status when unset).</p>
              <div className="nx-row">
                <select className="nx-select" value={sbLang} onChange={(e) => setSbLang(e.target.value)}>
                  <option value="python">Python</option>
                  <option value="javascript">JavaScript</option>
                  <option value="typescript">TypeScript</option>
                  <option value="go">Go</option>
                </select>
                <button className="nx-btn primary" onClick={async () => {
                  const d = await api({ action: "sandbox_execute", language: sbLang, code: sbCode });
                  setSbOut(d.stdout || d.stderr ? `exit ${d.exitCode ?? "?"}\n${d.stdout || ""}${d.stderr || ""}` : JSON.stringify(d, null, 2));
                }}>Execute</button>
              </div>
              <textarea className="nx-textarea" rows={4} value={sbCode} onChange={(e) => setSbCode(e.target.value)} style={{ fontFamily: "var(--font-mono)", fontSize: 12.5 }} />
              {sbOut && <pre className="nx-pre">{sbOut}</pre>}
            </div>
          </div>
        )}

        {tab === "diff" && (
          <div className="nx-panel">
            <h3><Code2 size={15} color="var(--accent)" /> Inline Code Diff Editor</h3>
            <textarea className="nx-textarea" rows={6} value={origCode} onChange={(e) => setOrigCode(e.target.value)} style={{ fontFamily: "var(--font-mono)", fontSize: 12.5 }} />
            <div className="nx-row">
              <input className="nx-input" style={{ flex: 1 }} value={editInstr} onChange={(e) => setEditInstr(e.target.value)} placeholder="Describe the edit…" />
              <button className="nx-btn primary" onClick={async () => {
                toast("Generating unified diff…");
                const d = await api({ action: "code_edit", code: origCode, instruction: editInstr });
                if (d.diff) setDiffRes({ diff: d.diff, stats: d.stats });
                else toast(d.error || "Diff failed", "err");
              }}>Generate Diff</button>
            </div>
            {diffRes?.diff && <DiffBlock diff={diffRes.diff} stats={diffRes.stats} />}
          </div>
        )}

        {tab === "decks" && (
          <div className="nx-panel">
            <div className="nx-row" style={{ justifyContent: "space-between" }}>
              <h3><Layers size={15} color="var(--accent)" /> SM-2 Spaced-Repetition Decks ({decks.length})</h3>
              <button className="nx-btn sm" onClick={() => void loadDecks()}>Refresh</button>
            </div>
            {dueCards.length > 0 && (
              <div className="nx-col" style={{ gap: 10 }}>
                <FlashcardsWidget cards={dueCards.slice(0, 1).map((c) => ({ front: c.front || c.q || "", back: c.back || c.a || "" }))} />
                <div className="nx-row" style={{ gap: 6 }}>
                  <span className="nx-muted" style={{ fontSize: 12 }}>Rate top due card ({dueCards.length} due):</span>
                  <button className="nx-chip warn" onClick={() => void reviewCard(dueCards[0], 1)}>Again</button>
                  <button className="nx-chip" onClick={() => void reviewCard(dueCards[0], 3)}>Hard</button>
                  <button className="nx-chip active" onClick={() => void reviewCard(dueCards[0], 4)}>Good</button>
                  <button className="nx-chip" onClick={() => void reviewCard(dueCards[0], 5)}>Easy</button>
                </div>
              </div>
            )}
            <div className="nx-grid-3">
              {decks.map((d) => (
                <div className="nx-item-card" key={d.id}>
                  <div className="nx-row" style={{ justifyContent: "space-between" }}>
                    <strong>{d.title || d.name || d.id}</strong>
                    <button className="nx-icon-btn" title="Delete deck" onClick={() => requestConfirm({
                      title: "Delete flashcard deck?",
                      description: `Delete "${d.title || "this deck"}" permanently?`,
                      confirmLabel: "Delete",
                      onConfirm: async () => {
                        await api({ action: "deck_delete", deckId: d.id, id: d.id });
                        toast("Deck deleted", "info");
                        void loadDecks();
                      }
                    })}><Trash2 size={13} /></button>
                  </div>
                  <div className="nx-muted">{d.cardCount ?? d.cards?.length ?? 0} cards</div>
                </div>
              ))}
            </div>
            {!decks.length && !dueCards.length && <div className="nx-empty">Create flashcards from Chat or “Cards” button to build your SM-2 review queue.</div>}
          </div>
        )}

        {tab === "telemetry" && (
          <div className="nx-grid-2">
            <div className="nx-panel">
              <h3><BarChart3 size={15} color="var(--accent)" /> Adaptive Router Insights (7d)</h3>
              <button className="nx-btn primary sm" style={{ alignSelf: "flex-start" }} onClick={() => api({ action: "router_insights", days: 7 }).then(setInsights)}>Load Telemetry</button>
              {insights && (
                <div className="nx-col">
                  <div className="nx-muted">Total Votes: <strong>{insights.totalVotes ?? 0}</strong> · Satisfaction: <strong>{insights.overallSatisfaction ?? 0}%</strong> · Best: <strong>{String(insights.recommendedProvider || "NEXUS Core").startsWith("NEXUS") ? insights.recommendedProvider : "NEXUS Core"}</strong></div>
                  {(insights.providers || []).map((p: any) => (
                    <div className="nx-item-card" key={p.provider}>
                      <div className="nx-row" style={{ justifyContent: "space-between" }}>
                        <strong>{String(p.provider || "NEXUS Core").startsWith("NEXUS") ? p.provider : "NEXUS Core"}</strong>
                        <span className="nx-badge ok">{p.winRate ?? 0}% win</span>
                      </div>
                      <div className="nx-progress"><i style={{ width: `${p.winRate ?? 0}%` }} /></div>
                      <div className="nx-muted" style={{ fontSize: 11.5 }}>{p.up} up / {p.down} down · avg {p.avgLatencyMs ?? 0} ms</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="nx-panel">
              <h3><Timer size={15} color="var(--accent)" /> Deep-Work Focus Timer &amp; Streak</h3>
              <input className="nx-input" value={focusLabel} onChange={(e) => setFocusLabel(e.target.value)} placeholder="Session label" />
              <div className="nx-row">
                <input className="nx-input" style={{ width: 90 }} type="number" value={focusMin} onChange={(e) => setFocusMin(e.target.value)} />
                <button className="nx-btn primary" onClick={() => api({ action: "focus_session", op: "start", label: focusLabel, minutes: Number(focusMin) || 25 }).then((d) => setFocusOut(d.response || ""))}>Start</button>
                <button className="nx-btn" onClick={() => api({ action: "focus_session", op: "complete", label: focusLabel, minutes: Number(focusMin) || 25 }).then((d) => setFocusOut(d.response || ""))}>Complete</button>
                <button className="nx-btn" onClick={() => api({ action: "focus_session", op: "stats" }).then((d) => setFocusOut(d.response || ""))}>Stats</button>
              </div>
              {focusOut && <Markdown text={focusOut} toast={toast} />}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
