import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Clock, Loader2, Sparkles, X } from "lucide-react";
import { ConnectorLogo } from "./ConnectorLogo";

const STACK_LOGOS = [
  { id: "gmail", name: "Gmail" },
  { id: "github", name: "GitHub" },
  { id: "slack", name: "Slack" },
  { id: "notion", name: "Notion" },
  { id: "telegram", name: "Telegram" },
  { id: "cloudflare", name: "Cloudflare" },
  { id: "dropbox", name: "Dropbox" },
  { id: "linear", name: "Linear" },
  { id: "netlify", name: "Netlify" },
  { id: "figma", name: "Figma" }
];

export function ComputerUpgradeModal({
  open,
  onClose,
  onUpgrade
}: {
  open: boolean;
  onClose: () => void;
  onUpgrade: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const node = (
    <div className="nx-ppx-modal-backdrop nx-fade-in" role="dialog" aria-modal="true" aria-label="Get more done with Computer" onClick={onClose}>
      <div className="nx-comp-upg-modal nx-scale-in" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="nx-ppx-modal-close" onClick={onClose} aria-label="Close">
          <X size={15} />
        </button>

        <div className="nx-comp-upg-hero">
          <h2>Get more done with Computer</h2>
          <p>NEXUS Computer orchestrates agents that research, build, and ship polished deliverables around the clock.</p>
          <div className="nx-comp-upg-mock">
            <div className="nx-comp-mock-row">
              <Clock size={12} />
              <span>Send morning market brief</span>
            </div>
            <div className="nx-comp-mock-row active">
              <Loader2 size={12} className="nx-spin" />
              <span>Building web app preview</span>
            </div>
            <div className="nx-comp-mock-row done">
              <Check size={12} />
              <span>Analyze experiment data</span>
            </div>
          </div>
        </div>

        <div className="nx-comp-upg-grid">
          <div className="nx-comp-upg-cell">
            <strong>Works inside your stack</strong>
            <p>Reads, edits, and takes safe actions across your connected apps.</p>
            <div className="nx-comp-logo-grid">
              {STACK_LOGOS.map((l) => (
                <span key={l.id} className="nx-comp-logo-tile">
                  <ConnectorLogo id={l.id} name={l.name} size={22} />
                </span>
              ))}
            </div>
          </div>
          <div className="nx-comp-upg-cell">
            <strong>Set it and forget it</strong>
            <p>Schedule recurring workflows on any cadence you want.</p>
            <div className="nx-comp-sched-mini">
              <div><Clock size={12} /> Monday Morning Brief</div>
              <div><Clock size={12} /> Weekly Code Audit</div>
            </div>
          </div>
        </div>

        <button type="button" className="nx-comp-upg-cta" onClick={() => { onClose(); onUpgrade(); }}>
          Upgrade to Pro
        </button>
      </div>
    </div>
  );
  return typeof document !== "undefined" ? createPortal(node, document.body) : node;
}

const STORYBOARDS = [
  {
    id: "oncall",
    badge: "On-call Engineer",
    themeClass: "scene-cyan",
    prompt: "Take my on-call shift tonight. When an alert fires, pull logs and traces, find the root cause, and prepare a PR with a rollback plan. Only ping me if approval is needed.",
    steps: [
      "Connecting to production monitors",
      "Reading your last 20 merged PRs",
      "Setting up alert routing for tonight",
      "Preparing rollback plan template",
      "Watching monitors, 6pm to 8am IST"
    ],
    finishLine: "On call until 8am. I'll only page you for approval or unresolved incidents."
  },
  {
    id: "legal",
    badge: "Legal Research Assistant",
    themeClass: "scene-violet",
    prompt: "Keep my cases current. Watch new rulings in our jurisdictions, flag anything changing our position, and update research memos before I ask. Draft, don't file.",
    steps: [
      "Indexing your open case files",
      "Watching dockets in 3 jurisdictions",
      "Reading overnight filings",
      "Cross-checking cited precedents",
      "Drafting concise memo updates"
    ],
    finishLine: "Dockets monitored daily. Draft memos ready ahead of every hearing."
  },
  {
    id: "storefront",
    badge: "Storefront Manager",
    themeClass: "scene-amber",
    prompt: "Compare our store assortment to similar brands with top sellers. Send a weekly update on categories to grow with sourcing costs and revenue forecasts.",
    steps: [
      "Pulling your live product catalog",
      "Ranking top-selling items",
      "Scanning competitor assortments",
      "Sourcing suppliers and MOQs",
      "Modeling landed cost and margin",
      "Scheduling the Friday brief"
    ],
    finishLine: "Baseline report arrives Monday. Weekly updates Fridays at 9am."
  }
];

export function TeammateUpgradeModal({
  open,
  onClose,
  onUpgrade,
  onComparePlans
}: {
  open: boolean;
  onClose: () => void;
  onUpgrade: () => void;
  onComparePlans: () => void;
}) {
  const [storyState, setStoryState] = useState({ sceneIdx: 0, stepCount: 0 });
  const { sceneIdx, stepCount } = storyState;

  useEffect(() => {
    if (!open) return;
    setStoryState({ sceneIdx: 0, stepCount: 0 });
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    const timer = setInterval(() => {
      setStoryState((cur) => {
        const total = STORYBOARDS[cur.sceneIdx].steps.length;
        if (cur.stepCount >= total + 2) {
          return { sceneIdx: (cur.sceneIdx + 1) % STORYBOARDS.length, stepCount: 0 };
        }
        return { sceneIdx: cur.sceneIdx, stepCount: cur.stepCount + 1 };
      });
    }, 950);
    return () => clearInterval(timer);
  }, [open]);

  if (!open) return null;
  const scene = STORYBOARDS[sceneIdx];
  const isFinished = stepCount > scene.steps.length;

  const modalNode = (
    <div className="nx-ppx-modal-backdrop nx-fade-in" role="dialog" aria-modal="true" aria-label="Upgrade to access Teammate" onClick={onClose}>
      <div className="nx-tm-upg-modal nx-scale-in" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="nx-ppx-modal-close" onClick={onClose} aria-label="Close">
          <X size={15} />
        </button>

        <div className={`nx-tm-scene ${scene.themeClass}`} key={scene.id}>
          <div className="nx-tm-scene-glow" aria-hidden="true" />
          <div className="nx-tm-scene-inner">
            <span className="nx-tm-scene-badge">
              <Sparkles size={11} /> {scene.badge}
            </span>
            <div className="nx-tm-scene-prompt">{scene.prompt}</div>
            <div className="nx-tm-scene-status">
              <span className={`nx-tm-dot${isFinished ? " done" : ""}`} />
              <span>{stepCount === 0 ? "Thinking…" : isFinished ? "Finished" : "Working…"}</span>
            </div>
            <ul className="nx-tm-scene-steps">
              {scene.steps.slice(0, Math.min(scene.steps.length, stepCount)).map((label, i) => {
                const done = i < stepCount - 1 || isFinished;
                return (
                  <li key={label} className={done ? "done" : "running"}>
                    {done ? <Check size={12} /> : <Loader2 size={11} className="nx-spin" />}
                    <span>{label}</span>
                  </li>
                );
              })}
            </ul>
            {isFinished && <p className="nx-tm-scene-finish">{scene.finishLine}</p>}
          </div>
          <div className="nx-tm-scene-dots" aria-label="Storyboards">
            {STORYBOARDS.map((s, idx) => (
              <button
                key={s.id}
                type="button"
                className={idx === sceneIdx ? "active" : ""}
                aria-label={s.badge}
                onClick={() => setStoryState({ sceneIdx: idx, stepCount: 0 })}
              />
            ))}
          </div>
        </div>

        <div className="nx-tm-upg-right">
          <h2>Upgrade to access Teammate</h2>
          <div className="nx-tm-price-card">
            <div className="nx-tm-price-row">
              <strong>₹1,999</strong>
              <small>per month<br />highest limits</small>
            </div>
            <div className="nx-tm-list-hdr">Everything in Pro and:</div>
            <ul className="nx-tm-perks">
              <li className="hi"><Check size={13} /> Maximum NEXUS Computer usage</li>
              <li className="hi"><Check size={13} /> Early access to persistent Teammates</li>
              <li className="hi"><Check size={13} /> +2,500 bonus monthly credits</li>
              <li><Check size={13} /> Expert-level deep research</li>
              <li><Check size={13} /> Frontier reasoning &amp; Council</li>
              <li><Check size={13} /> Priority access to new features</li>
            </ul>
          </div>
          <button type="button" className="nx-comp-upg-cta" onClick={() => { onClose(); onUpgrade(); }}>
            Get Ultra
          </button>
          <button type="button" className="nx-tm-compare-link" onClick={() => { onClose(); onComparePlans(); }}>
            Compare plans
          </button>
        </div>
      </div>
    </div>
  );
  return typeof document !== "undefined" ? createPortal(modalNode, document.body) : modalNode;
}
