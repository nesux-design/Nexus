import { useState } from "react";
import { Bot, Check, Play, Plus, ShieldAlert, Sparkles, Trash2, Workflow, X } from "lucide-react";
import { api } from "../lib/api";
import type { ToastFn } from "../lib/types";
import { Markdown } from "../components/Markdown";

export function AutomateView({ toast }: { toast: ToastFn }) {
  const [tab, setTab] = useState<"bots" | "skills" | "outcomes" | "approvals">("bots");

  // Bots
  const [bots, setBots] = useState<any[]>([]);
  const [bName, setBName] = useState("");
  const [bHandle, setBHandle] = useState("");
  const [bInstr, setBInstr] = useState("");
  const [bChat, setBChat] = useState("");
  const [bOut, setBOut] = useState("");

  // Skills & Packs
  const [skills, setSkills] = useState<any[]>([]);
  const [packs, setPacks] = useState<any[]>([]);
  const [skPrompt, setSkPrompt] = useState("");

  // Outcomes & Dispatch
  const [goal, setGoal] = useState("");
  const [outMd, setOutMd] = useState("");
  const [dispatches, setDispatches] = useState<any[]>([]);

  // Approvals & Workflows
  const [approvals, setApprovals] = useState<any[]>([]);
  const [workflows, setWorkflows] = useState<any[]>([]);
  const [remText, setRemText] = useState("");

  const loadBots = async () => setBots((await api({ action: "bot_list" })).bots || []);
  const loadSkills = async () => {
    const [s, p] = await Promise.all([api({ action: "skill_list" }), api({ action: "agent_packs_list" })]);
    setSkills(s.skills || []);
    setPacks(p.packs || []);
  };
  const loadDispatches = async () => setDispatches((await api({ action: "dispatch_list" })).jobs || (await api({ action: "dispatch_list" })).dispatches || []);
  const loadApprovals = async () => {
    const [a, w] = await Promise.all([api({ action: "approvals_list" }), api({ action: "workflow_list" })]);
    setApprovals(a.approvals || []);
    setWorkflows(w.workflows || []);
  };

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
                const d = await api({ action: "bot_create", name: bName, handle: bHandle, instructions: bInstr });
                toast(d.success !== false ? "Bot created" : d.error || "Failed", d.success !== false ? "ok" : "err");
                setBName(""); setBHandle(""); setBInstr(""); void loadBots();
              }}><Plus size={14} /> Save Bot</button>
            </div>
            <div className="nx-panel">
              <div className="nx-row" style={{ justifyContent: "space-between" }}>
                <h3>My Bots ({bots.length})</h3>
                <button className="nx-btn sm" onClick={() => void loadBots()}>Load</button>
              </div>
              {bots.map((b) => (
                <div className="nx-item-card" key={b.id}>
                  <div className="nx-row" style={{ justifyContent: "space-between" }}>
                    <strong>{b.name} <span className="nx-badge">@{b.handle}</span></strong>
                    <button className="nx-icon-btn" onClick={() => api({ action: "bot_delete", botId: b.id, id: b.id }).then(() => void loadBots())}><Trash2 size={14} /></button>
                  </div>
                  <div className="nx-muted">{b.instructions}</div>
                  <div className="nx-row">
                    <input className="nx-input" style={{ flex: 1 }} placeholder={`Ask @${b.handle}…`} value={bChat} onChange={(e) => setBChat(e.target.value)} />
                    <button className="nx-btn sm primary" onClick={() => api({ action: "bot_chat", botId: b.id, message: bChat }).then((d) => setBOut(d.response || JSON.stringify(d)))}>Send</button>
                  </div>
                </div>
              ))}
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
                  const d = await api({ action: "skill_from_prompt", prompt: skPrompt });
                  toast(d.success !== false ? "Skill generated & saved" : d.error || "Failed", d.success !== false ? "ok" : "err");
                  setSkPrompt(""); void loadSkills();
                }}>Create Skill</button>
                <button className="nx-btn" onClick={() => void loadSkills()}>Refresh</button>
              </div>
              {skills.length > 0 && (
                <div className="nx-grid-3">
                  {skills.map((s) => (
                    <div className="nx-item-card" key={s.id}>
                      <strong>{s.name}</strong>
                      <div className="nx-muted">{s.description || ""}</div>
                      <button className="nx-chip" onClick={() => api({ action: "skill_delete", id: s.id }).then(() => void loadSkills())}>Delete</button>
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
          <div className="nx-panel">
            <h3><Play size={15} color="var(--accent)" /> Self-Verifying Outcome Loop</h3>
            <div className="nx-row">
              <input className="nx-input" style={{ flex: 1 }} placeholder="Goal (e.g. Write a launch checklist with measurable KPIs)" value={goal} onChange={(e) => setGoal(e.target.value)} />
              <button className="nx-btn primary" onClick={async () => {
                if (!goal.trim()) return toast("Goal required", "err");
                toast("Running rubric verification loop…");
                const d = await api({ action: "outcome_run", goal: goal.trim() });
                setOutMd(d.response || JSON.stringify(d, null, 2));
              }}>Run Outcome</button>
              <button className="nx-btn" onClick={() => void loadDispatches()}>Dispatch Jobs</button>
            </div>
            {outMd && <Markdown text={outMd} toast={toast} />}
            {dispatches.map((j) => (
              <div className="nx-item-card" key={j.id}>
                <strong>{j.title || j.goal || j.id}</strong>
                <div className="nx-muted">{j.status}</div>
              </div>
            ))}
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
                  const d = await api({ action: "reminder", message: remText, text: remText });
                  toast(d.response || "Reminder set", "ok");
                  setRemText("");
                }}>Set Reminder</button>
              </div>
              {workflows.map((w) => (
                <div className="nx-item-card" key={w.id}>
                  <strong>{w.name || w.title}</strong>
                  <button className="nx-btn sm" style={{ alignSelf: "flex-start" }} onClick={() => api({ action: "workflow_run", id: w.id }).then(() => toast("Workflow started", "ok"))}>Run</button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
