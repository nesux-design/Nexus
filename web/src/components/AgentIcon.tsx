import {
  Briefcase,
  Code2,
  Compass,
  Feather,
  GraduationCap,
  HeartPulse,
  Languages,
  LineChart,
  Microscope,
  Scale,
  SearchCode,
  Sigma,
  Sparkles,
  Target,
  Video,
  Wrench,
  Bot
} from "lucide-react";

interface AgentIconProps {
  id?: string;
  size?: number;
  className?: string;
}

const AGENT_ICON_MAP: Record<string, { Icon: typeof Bot; color: string }> = {
  "code-reviewer": { Icon: SearchCode, color: "#60a5fa" },
  "math-tutor": { Icon: Sigma, color: "#a78bfa" },
  "story-writer": { Icon: Feather, color: "#f472b6" },
  "data-analyst": { Icon: LineChart, color: "#34d399" },
  "career-coach": { Icon: Target, color: "#fb923c" },
  "health-advisor": { Icon: HeartPulse, color: "#f87171" },
  "language-tutor": { Icon: Languages, color: "#2dd4bf" },
  "business-mentor": { Icon: Briefcase, color: "#fbbf24" },
  coding_architect: { Icon: Wrench, color: "#60a5fa" },
  finance_analyst: { Icon: LineChart, color: "#34d399" },
  study_coach: { Icon: GraduationCap, color: "#a78bfa" },
  content_strategist: { Icon: Video, color: "#f472b6" },
  career_coach: { Icon: Target, color: "#fb923c" },
  research_analyst: { Icon: Microscope, color: "#38bdf8" },
  product_manager: { Icon: Compass, color: "#fbbf24" },
  legal_contract_reviewer: { Icon: Scale, color: "#94a3b8" },
  developer: { Icon: Code2, color: "#60a5fa" },
  assistant: { Icon: Sparkles, color: "#c96442" }
};

export function AgentIcon({ id = "", size = 15, className = "" }: AgentIconProps) {
  const key = String(id || "").toLowerCase().trim();
  const entry = AGENT_ICON_MAP[key] || { Icon: Bot, color: "var(--accent)" };
  const { Icon, color } = entry;
  const boxSize = Math.max(24, Math.round(size * 1.8));
  return (
    <span
      className={`nx-agent-badge-icon${className ? ` ${className}` : ""}`}
      style={{
        width: boxSize,
        height: boxSize,
        borderRadius: Math.max(7, Math.round(boxSize * 0.28)),
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
        color,
        background: `color-mix(in srgb, ${color} 14%, transparent)`,
        border: `1px solid color-mix(in srgb, ${color} 28%, transparent)`
      }}
      aria-hidden="true"
    >
      <Icon size={size} strokeWidth={2} />
    </span>
  );
}
