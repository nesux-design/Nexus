import { useEffect, useState } from "react";
import { Bot, Check, Download, Pause, Play, Plus, ShieldAlert, Sparkles, Trash2, Workflow, X } from "lucide-react";
import { api, downloadTextFile } from "../lib/api";
import type { ToastFn } from "../lib/types";
import { Markdown } from "../components/Markdown";

export function AutomateView({ toast }: { toast: ToastFn }) {
  const [tab, setTab] = useState<"bots" | "skills" | "outcomes" | "approvals">("bots");

  // Bots
  const [bots, setBots] = useState<any[]>([]);
  const [bName, setBName] = useState("");
  const [bHandle, setBHandle] = useState("");
  const [bInstr, setBInstr] = useState("");
  const [botMsgs, setBotMsgs] = useState<Record<string, string>>({});
  const [bOut, setBOut] = useState("");

  // Skills & Packs
  const [skills, setSkills] = useState<any[]>([]);
  const [packs, setPacks] = useState<any[]>([]);
  const [skPrompt, setSkPrompt] = useState("");

  // Outcomes & Dispatch
  const [goal, setGoal] = useState("");
  const [outMd, setOutMd] = useState("");
  const [dispTitle, setDispTitle] = useState("");
  const [dispGoal, setDispGoal] = useState("");
  const [dispatches, setDispatches] = useState<any[]>([]);

  // Approvals & Workflows
  const [approvals, setApprovals] = useState<any[]>([]);
  const [workflows, setWorkflows] = useState<any[]>([]);
  const [wfName, setWfName] = useState("");
  const [wfSteps, setWfSteps] = useState("");
  const [remText, setRemText] = useState("");

  const loadBots = async () => {
    const d = await api({ action: "bot_list" });
    if (d?.success === false) toast(d.error || "Failed to load bots", "err");
    setBots(d.bots || []);
  };
  const loadSkills = async () => {
    const [s, p] = await Promise.all([api({ action: "skill_list" }), api({ action: "agent_packs_list" })]);
    setSkills(s.skills || []);
    setPacks(p.packs || []);
  };
  const loadDispatches = async () => {
    const d = await api({ action: "dispatch_list" });
    if (d?.success === false) toast(d.error || "Failed to load dispatches", "err");
    setDispatches(d.jobs || d.dispatches || d.sessions || []);
  };
  const loadApprovals = async () => {
    const [a, w] = await Promise.all([api({ action: "approvals_list" }), api({ action: "workflow_list" })]);
    setApprovals(a.approvals || []);
    setWorkflows(w.workflows || []);
  };

  useEffect(() => {
    void loadBots();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="nx-page">
      <div className="nx-page-inner">
        <div className="nx-page-header">
          <div>
            <h1 className="nx-page-title">Automate</h1>
            <p className="nx-page-desc">Custom @Bots, Skills 2.0 &amp; 8 Domain Agent Packs, self-verifying Outcomes, Dispatch, Workflows &amp; Approvals.</p>
          </div>
        </div>

        <div className="nx-subtabs">
          <button className={`nx-subtab${tab === "bots" ? " active" : ""}`} onClick={() => { setTab("bots"); void loadBots(); }}>@Bots</button>
          <button className={`nx-subtab${tab === "skills" ? " active" : ""}`} onClick={() => { setTab("skills"); void loadSkills(); }}>Skills &amp; Packs</button>
          <button className={`nx-subtab${tab === "outcomes" ? " active" : ""}`} onClick={() => { setTab("outcomes"); void loadDispatches(); }}>Outcomes &amp; Dispatch</button>
          <button className={`nx-subtab${tab === "approvals" ? " active" : ""}`} onClick={() => { setTab("approvals"); void loadApprovals(); }}>Workflows &amp; Approvals</button>
        </div>

        {tab === "bots" && (
          <div className="nx-grid-2">
            <div className="nx-panel">
              <h3><Bot size={15} color="var(--accent)" /> Create Custom @Bot</h3>
              <input className="nx-input" placeholder="Bot name (e.g. SRE Reviewer)" value={bName} onChange={(e) => setBName(e.target.value)} />
              <input className="nx-input" placeholder="Handle (e.g. sre)" value={bHandle} onChange={(e) => setBHandle(e.target.value)} />
              <textarea className="nx-textarea" placeholder="Persona & strict system instructions…" value={bInstr} onChange={(e) => setBInstr(e.target.value)} />
              <button className="nx-btn primary" onClick={async () => {
                if (!bName.trim() || !bInstr.trim()) return toast("Name and instructions required", "err");
                const d = await api({ action: "bot_create", name: bName.trim(), handle: bHandle.trim() || bName.toLowerCase().replace(/\s+/g, ""), instructions: bInstr.trim() });
                toast(d.success !== false ? "Bot created" : d.error || "Failed", d.success !== false ? "ok" : "err");
                if (d.success !== false) { setBName(""); setBHandle(""); setBInstr(""); void loadBots(); }
              }}><Plus size={14} /> Save Bot</button>
            </div>
            <div className="nx-panel">
              <div className="nx-row" style={{ justifyContent: "space-between" }}>
                <h3>My Bots ({bots.length})</h3>
                <button className="nx-btn sm" onClick={() => void loadBots()}>Refresh</button>
              </div>
              {bots.map((b) => (
                <div className="nx-item-card" key={b.id}>
                  <div className="nx-row" style={{ justifyContent: "space-between" }}>
                    <strong>{b.name} <span className="nx-badge">@{b.handle}</span></strong>
                    <div className="nx-row" style={{ gap: 4 }}>
                      <button className="nx-chip" onClick={() => api({ action: "bot_history", botId: b.id, id: b.id }).then((d) => setBOut("```json\n" + JSON.stringify(d.history || d.versions || d, null, 2) + "\n```"))}>History</button>
                      <button className="nx-icon-btn" title="Delete bot" onClick={() => api({ action: "bot_delete", botId: b.id, id: b.id }).then(() => { toast("Deleted bot", "ok"); void loadBots(); })}><Trash2 size={14} /></button>
                    </div>
                  </div>
                  <div className="nx-muted">{b.instructions}</div>
                  <div className="nx-row">
                    <input
                      className="nx-input"
                      style={{ flex: 1 }}
                      placeholder={`Ask @${b.handle}…`}
                      value={botMsgs[b.id] || ""}
                      onChange={(e) => setBotMsgs((prev) => ({ ...prev, [b.id]: e.target.value }))}
                    />
                    <button className="nx-btn sm primary" onClick={async () => {
                      const q = (botMsgs[b.id] || "").trim();
                      if (!q) return toast("Message required", "err");
                      const d = await api({ action: "bot_chat", botId: b.id, message: q });
                      if (d?.response) {
                        setBOut(d.response);
                        setBotMsgs((prev) => ({ ...prev, [b.id]: "" }));
                      } else toast(d?.error || "Bot reply failed", "err");
                    }}>Send</button>
                  </div>
                </div>
              ))}
              {!bots.length && <div className="nx-empty">Create your first specialized @Bot persona on the left.</div>}
              {bOut && <Markdown text={bOut} toast={toast} />}
            </div>
          </div>
        )}

        {tab === "skills" && (
          <div className="nx-col" style={{ gap: 14 }}>
            <div className="nx-panel">
              <h3><Sparkles size={15} color="var(--accent)" /> Generate Skill from Prompt</h3>
              <div className="nx-row">
                <input className="nx-input" style={{ flex: 1 }} placeholder="Describe a reusable workflow skill…" value={skPrompt} onChange={(e) => setSkPrompt(e.target.value)} />
                <button className="nx-btn primary" onClick={async () => {
                  if (!skPrompt.trim()) return toast("Describe the skill first", "err");
                  const d = await api({ action: "skill_from_prompt", prompt: skPrompt.trim() });
                  toast(d.success !== false ? "Skill generated & saved" : d.error || "Failed", d.success !== false ? "ok" : "err");
                  if (d.success !== false) { setSkPrompt(""); void loadSkills(); }
                }}>Create Skill</button>
                <button className="nx-btn" onClick={() => void loadSkills()}>Refresh</button>
              </div>
              {skills.length > 0 && (
                <div className="nx-grid-3">
                  {skills.map((s) => (
                    <div className="nx-item-card" key={s.id}>
                      <strong>{s.name}</strong>
                      <div className="nx-muted">{s.description || ""}</div>
                      <div className="nx-row" style={{ gap: 6 }}>
                        <button className="nx-chip" onClick={async () => {
                          const d = await api({ action: "skill_export", id: s.id, skillId: s.id });
                          if (d?.skill || d?.markdown || d?.content) {
                            downloadTextFile(`${(s.name || "skill").toLowerCase().replace(/\s+/g, "-")}.json`, JSON.stringify(d, null, 2), "application/json");
                            toast("Skill exported", "ok");
                          } else toast(d?.error || "Export failed", "err");
                        }}><Download size={11} /> Export</button>
                        <button className="nx-chip" onClick={() => api({ action: "skill_delete", id: s.id }).then(() => void loadSkills())}>Delete</button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="nx-panel">
              <h3>8 Domain Agent Packs ({packs.length})</h3>
              <div className="nx-grid-3">
                {packs.map((p) => (
                  <div className="nx-item-card" key={p.id}>
                    <strong>{p.name}</strong>
                    <div className="nx-muted">{p.description}</div>
                    <button className="nx-btn sm" onClick={() => api({ action: "agent_pack_install", packId: p.id, id: p.id }).then((d) => toast(d.success !== false ? `Installed ${p.name}` : d.error || "Failed", d.success !== false ? "ok" : "err"))}>Install Pack</button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {tab === "outcomes" && (
          <div className="nx-grid-2">
            <div className="nx-panel">
              <h3><Play size={15} color="var(--accent)" /> Self-Verifying Outcome Loop</h3>
              <div className="nx-row">
                <input className="nx-input" style={{ flex: 1 }} placeholder="Goal (e.g. Write a launch checklist with measurable KPIs)" value={goal} onChange={(e) => setGoal(e.target.value)} />
                <button className="nx-btn primary" onClick={async () => {
                  if (!goal.trim()) return toast("Goal required", "err");
                  toast("Running rubric verification loop…");
                  const d = await api({ action: "outcome_run", goal: goal.trim() });
                  if (d?.success === false) return toast(d.error || "Outcome failed", "err");
                  setOutMd(d.response || d.bestOutput || JSON.stringify(d, null, 2));
                }}>Run Outcome</button>
              </div>
              {outMd && <Markdown text={outMd} toast={toast} />}
            </div>

            <div className="nx-panel">
              <div className="nx-row" style={{ justifyContent: "space-between" }}>
                <h3>Background Dispatch Jobs ({dispatches.length})</h3>
                <button className="nx-btn sm" onClick={() => void loadDispatches()}>Refresh</button>
              </div>
              <input className="nx-input" placeholder="Job title" value={dispTitle} onChange={(e) => setDispTitle(e.target.value)} />
              <div className="nx-row">
                <input className="nx-input" style={{ flex: 1 }} placeholder="Multi-step autonomous goal…" value={dispGoal} onChange={(e) => setDispGoal(e.target.value)} />
                <button className="nx-btn sm primary" onClick={async () => {
                  if (!dispGoal.trim()) return toast("Goal required", "err");
                  const d = await api({ action: "dispatch_create", title: dispTitle.trim() || dispGoal.slice(0, 40), goal: dispGoal.trim() });
                  toast(d?.success !== false ? "Dispatch created" : d?.error || "Failed", d?.success !== false ? "ok" : "err");
                  if (d?.success !== false) { setDispTitle(""); setDispGoal(""); void loadDispatches(); }
                }}><Plus size={13} /> Dispatch</button>
              </div>
              {dispatches.map((j) => (
                <div className="nx-item-card" key={j.id}>
                  <div className="nx-row" style={{ justifyContent: "space-between" }}>
                    <strong>{j.title || j.goal || j.id}</strong>
                    <span className="nx-badge">{j.status || "queued"}</span>
                  </div>
                  <div className="nx-row" style={{ gap: 5 }}>
                    <button className="nx-chip" onClick={() => api({ action: "dispatch_pause", id: j.id }).then(() => void loadDispatches())}><Pause size={11} /> Pause</button>
                    <button className="nx-chip" onClick={() => api({ action: "dispatch_resume", id: j.id }).then(() => void loadDispatches())}><Play size={11} /> Resume</button>
                    <button className="nx-chip" onClick={() => api({ action: "dispatch_cancel", id: j.id }).then(() => void loadDispatches())}>Cancel</button>
                    <button className="nx-chip" onClick={() => api({ action: "dispatch_delete", id: j.id }).then(() => void loadDispatches())}>Delete</button>
                  </div>
                </div>
              ))}
              {!dispatches.length && <div className="nx-empty">No dispatch jobs yet.</div>}
            </div>
          </div>
        )}

        {tab === "approvals" && (
          <div className="nx-grid-2">
            <div className="nx-panel">
              <h3><ShieldAlert size={15} color="var(--accent)" /> Human-in-the-Loop Approvals ({approvals.length})</h3>
              <button className="nx-btn sm" style={{ alignSelf: "flex-start" }} onClick={() => void loadApprovals()}>Refresh Queue</button>
              {approvals.map((a) => (
                <div className="nx-item-card" key={a.id}>
                  <strong>{a.title || a.tool}</strong>
                  <div className="nx-muted">{a.status || "pending"} · Risk: {a.risk || "medium"}</div>
                  <div className="nx-row">
                    <button className="nx-btn sm primary" onClick={() => api({ action: "approval_decide", id: a.id, decision: "approve" }).then(() => void loadApprovals())}><Check size={13} /> Approve</button>
                    <button className="nx-btn sm danger" onClick={() => api({ action: "approval_decide", id: a.id, decision: "reject" }).then(() => void loadApprovals())}><X size={13} /> Reject</button>
                  </div>
                </div>
              ))}
              {!approvals.length && <div className="nx-empty">No pending approvals.</div>}
            </div>
            <div className="nx-panel">
              <h3><Workflow size={15} color="var(--accent)" /> Workflows &amp; Reminders</h3>
              <div className="nx-row">
                <input className="nx-input" style={{ flex: 1 }} placeholder="Remind me in 30m to deploy…" value={remText} onChange={(e) => setRemText(e.target.value)} />
                <button className="nx-btn primary sm" onClick={async () => {
                  if (!remText.trim()) return toast("Reminder text required", "err");
                  const d = await api({ action: "reminder", message: remText.trim(), text: remText.trim() });
                  toast(d.response || d.error || "Reminder set", d?.success !== false ? "ok" : "err");
                  setRemText("");
                }}>Set Reminder</button>
              </div>
              <input className="nx-input" placeholder="New workflow name (e.g. Morning Brief)" value={wfName} onChange={(e) => setWfName(e.target.value)} />
              <div className="nx-row">
                <input className="nx-input" style={{ flex: 1 }} placeholder="Steps / prompt instructions…" value={wfSteps} onChange={(e) => setWfSteps(e.target.value)} />
                <button className="nx-btn sm primary" onClick={async () => {
                  if (!wfName.trim()) return toast("Workflow name required", "err");
                  const d = await api({ action: "workflow_create", name: wfName.trim(), description: wfSteps.trim(), steps: [{ title: wfName.trim(), prompt: wfSteps.trim() || wfName.trim() }] });
                  toast(d?.success !== false ? "Workflow created" : d?.error || "Failed", d?.success !== false ? "ok" : "err");
                  if (d?.success !== false) { setWfName(""); setWfSteps(""); void loadApprovals(); }
                }}><Plus size={13} /> Add</button>
              </div>
              {workflows.map((w) => (
                <div className="nx-item-card" key={w.id}>
                  <div className="nx-row" style={{ justifyContent: "space-between" }}>
                    <strong>{w.name || w.title}</strong>
                    <div className="nx-row" style={{ gap: 4 }}>
                      <button className="nx-chip" onClick={() => api({ action: "workflow_run", id: w.id }).then((d) => toast(d?.success !== false ? "Workflow started" : d?.error || "Failed", d?.success !== false ? "ok" : "err"))}>Run</button>
                      <button className="nx-icon-btn" onClick={() => api({ action: "workflow_delete", id: w.id }).then(() => void loadApprovals())}><Trash2 size={13} /></button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
