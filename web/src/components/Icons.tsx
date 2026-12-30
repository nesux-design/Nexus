import { useId } from "react";

/**
 * NEXUS Main App Mark — Isometric carved cube inside a sleek dark squircle
 * with subtle studio lighting gradients and crisp bevel seams.
 */
export function NexusMark({ size = 20 }: { size?: number }) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true" className="nx-mark-svg">
      <defs>
        <linearGradient id={`bg-${uid}`} x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#1e2025" />
          <stop offset="48%" stopColor="#121316" />
          <stop offset="100%" stopColor="#090a0c" />
        </linearGradient>
        <radialGradient id={`glow-${uid}`} cx="50%" cy="18%" r="62%">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.16" />
          <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`rim-${uid}`} x1="10" y1="4" x2="54" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.28" />
          <stop offset="50%" stopColor="#ffffff" stopOpacity="0.06" />
          <stop offset="100%" stopColor="#ffffff" stopOpacity="0.12" />
        </linearGradient>
        <linearGradient id={`top-${uid}`} x1="14" y1="10" x2="50" y2="32" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="65%" stopColor="#eef1f5" />
          <stop offset="100%" stopColor="#dce1e8" />
        </linearGradient>
        <linearGradient id={`left-${uid}`} x1="13" y1="22" x2="32" y2="53" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#adb2ba" />
          <stop offset="100%" stopColor="#777d87" />
        </linearGradient>
        <linearGradient id={`right-${uid}`} x1="32" y1="22" x2="51" y2="53" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#5c616b" />
          <stop offset="100%" stopColor="#353941" />
        </linearGradient>
        <linearGradient id={`inL-${uid}`} x1="23" y1="24" x2="32" y2="36" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#464b54" />
          <stop offset="100%" stopColor="#262a31" />
        </linearGradient>
        <linearGradient id={`inR-${uid}`} x1="32" y1="24" x2="41" y2="36" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#9aa0a9" />
          <stop offset="100%" stopColor="#6c727c" />
        </linearGradient>
        <linearGradient id={`inF-${uid}`} x1="24" y1="34" x2="40" y2="41" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="100%" stopColor="#d9dee5" />
        </linearGradient>
      </defs>

      {/* Dark squircle base with subtle studio top light */}
      <rect x="1" y="1" width="62" height="62" rx="16.5" fill={`url(#bg-${uid})`} />
      <rect x="1" y="1" width="62" height="62" rx="16.5" fill={`url(#glow-${uid})`} />
      <rect x="1.5" y="1.5" width="61" height="61" rx="16" stroke={`url(#rim-${uid})`} strokeWidth="1" />

      {/* Outer isometric cube silhouettes with carved upper-front corner notch */}
      <g stroke="#111215" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round">
        {/* Top L-shaped bright face */}
        <path d="M32 10.5L51 21.5L40.6 27.5L32 22.5L23.4 27.5L13 21.5Z" fill={`url(#top-${uid})`} />
        {/* Outer left face (notch cut from top-right) */}
        <path d="M13 21.5L23.4 27.5V36.4L32 41.3V53.5L13 42.5Z" fill={`url(#left-${uid})`} />
        {/* Outer right face (notch cut from top-left) */}
        <path d="M51 21.5L40.6 27.5V36.4L32 41.3V53.5L51 42.5Z" fill={`url(#right-${uid})`} />
        {/* Recessed cutout back-left wall */}
        <path d="M23.4 27.5L32 22.5V31.5L23.4 36.4Z" fill={`url(#inL-${uid})`} />
        {/* Recessed cutout back-right wall */}
        <path d="M40.6 27.5L32 22.5V31.5L40.6 36.4Z" fill={`url(#inR-${uid})`} />
        {/* Recessed cutout bright floor diamond */}
        <path d="M32 31.5L40.6 36.4L32 41.3L23.4 36.4Z" fill={`url(#inF-${uid})`} />
      </g>
    </svg>
  );
}

/**
 * Temporary Chat Icon — minimalist rounded ghost outline with two soft oval eyes
 * and smooth 3-wave scalloped bottom edge.
 */
export function TempChatIcon({ size = 16, active = false }: { size?: number; active?: boolean }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={active ? "nx-temp-ghost active" : "nx-temp-ghost"}
    >
      <path
        d="M12 3.2C7.8 3.2 4.8 6.4 4.8 10.6V18.3C4.8 19.35 5.98 19.95 6.82 19.32C7.58 18.75 8.62 18.75 9.38 19.32C10.14 19.89 11.18 19.89 11.94 19.32C12.7 18.75 13.74 18.75 14.5 19.32C15.26 19.89 16.3 19.89 17.06 19.32C17.9 18.7 19.2 19.3 19.2 18.3V10.6C19.2 6.4 16.2 3.2 12 3.2Z"
        stroke="currentColor"
        strokeWidth="1.95"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill={active ? "currentColor" : "none"}
        fillOpacity={active ? "0.14" : "0"}
      />
      <ellipse cx="9.6" cy="11.4" rx="1.15" ry="1.55" fill="currentColor" />
      <ellipse cx="14.4" cy="11.4" rx="1.15" ry="1.55" fill="currentColor" />
    </svg>
  );
}

/**
 * NEXUS Agent Icon — sleek minimalist rounded computer screen with two vertical
 * pill eyes and a clean horizontal base line (used in sidebar, agent view, and terminal).
 */
export function AgentComputerIcon({ size = 16, className = "" }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={className ? `nx-agent-comp-icon ${className}` : "nx-agent-comp-icon"}
    >
      <rect
        x="4.2"
        y="4.8"
        width="15.6"
        height="11.2"
        rx="3.2"
        stroke="currentColor"
        strokeWidth="1.95"
        fill="currentColor"
        fillOpacity="0.06"
      />
      <rect x="9.1" y="8.45" width="1.9" height="3.9" rx="0.95" fill="currentColor" />
      <rect x="13" y="8.45" width="1.9" height="3.9" rx="0.95" fill="currentColor" />
      <path
        d="M3 19.2H21"
        stroke="currentColor"
        strokeWidth="1.95"
        strokeLinecap="round"
      />
    </svg>
  );
}
