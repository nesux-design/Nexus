import { useState } from "react";
import { Plug } from "lucide-react";

interface Props {
  id: string;
  name?: string;
  logoUrl?: string | null;
  size?: number;
}

const BRAND_COLORS: Record<string, { bg: string; fg: string }> = {
  cloudflare: { bg: "#F38020", fg: "#ffffff" },
  vercel: { bg: "#0A0A0A", fg: "#ffffff" },
  netlify: { bg: "#00C7B7", fg: "#053B38" },
  github: { bg: "#181717", fg: "#ffffff" },
  atlassian: { bg: "#0052CC", fg: "#ffffff" },
  microsoft: { bg: "#1F2937", fg: "#ffffff" },
  googleDeveloperKnowledge: { bg: "#4285F4", fg: "#ffffff" },
  googleDrive: { bg: "#FFFFFF", fg: "#1F2937" },
  googleCalendar: { bg: "#FFFFFF", fg: "#1A73E8" },
  gmail: { bg: "#FFFFFF", fg: "#EA4335" },
  notion: { bg: "#111111", fg: "#ffffff" },
  linear: { bg: "#5E6AD2", fg: "#ffffff" },
  asana: { bg: "#F06A6A", fg: "#ffffff" },
  figma: { bg: "#1E1E1E", fg: "#ffffff" },
  canva: { bg: "#00C4CC", fg: "#ffffff" },
  monday: { bg: "#FFFFFF", fg: "#1F2937" },
  hubspot: { bg: "#FF7A59", fg: "#ffffff" },
  intercom: { bg: "#1F8DED", fg: "#ffffff" },
  stripe: { bg: "#635BFF", fg: "#ffffff" },
  slack: { bg: "#4A154B", fg: "#ffffff" },
  dropbox: { bg: "#0061FF", fg: "#ffffff" },
  zapier: { bg: "#FF4F00", fg: "#ffffff" },
  airtable: { bg: "#18BFFF", fg: "#ffffff" },
  supabase: { bg: "#1C1C1C", fg: "#3ECF8E" },
  sentry: { bg: "#362D59", fg: "#ffffff" },
  youcom: { bg: "#2B3A67", fg: "#ffffff" },
  tinyfish: { bg: "#0EA5E9", fg: "#ffffff" },
  tinyfishApi: { bg: "#0284C7", fg: "#ffffff" },
  twitter: { bg: "#0A0A0A", fg: "#ffffff" },
  zoom: { bg: "#2D8CFF", fg: "#ffffff" },
  salesforce: { bg: "#00A1E0", fg: "#ffffff" },
  telegram: { bg: "#26A5E4", fg: "#ffffff" },
  discord: { bg: "#5865F2", fg: "#ffffff" },
  reddit: { bg: "#FF4500", fg: "#ffffff" },
  mailchimp: { bg: "#FFE01B", fg: "#241C15" },
  spotify: { bg: "#1DB954", fg: "#ffffff" },
  twitch: { bg: "#9146FF", fg: "#ffffff" },
  wolfram: { bg: "#DD1100", fg: "#ffffff" }
};

function BrandGlyph({ id }: { id: string }) {
  switch (id) {
    case "cloudflare":
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" width="66%" height="66%">
          <path d="M16.5 16.5H6.8a3.3 3.3 0 0 1-.4-6.57 4.6 4.6 0 0 1 8.83-.93 2.9 2.9 0 0 1 1.27 7.5Z" />
          <path d="M17.8 11.4c1.7 0 3.1 1.2 3.2 2.9 0 1.2-.9 2.2-2.2 2.2h-2.1" opacity=".8" />
        </svg>
      );
    case "vercel":
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" width="56%" height="56%">
          <path d="M12 4L21 20H3L12 4Z" />
        </svg>
      );
    case "netlify":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="64%" height="64%">
          <polygon points="12,3 21,12 12,21 3,12" />
          <path d="M8.5 12h7M12 8.5v7" strokeLinecap="round" />
        </svg>
      );
    case "github":
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" width="64%" height="64%">
          <path d="M12 2a10 10 0 0 0-3.16 19.49c.5.09.68-.22.68-.48v-1.7c-2.78.6-3.37-1.19-3.37-1.19-.45-1.16-1.11-1.47-1.11-1.47-.9-.62.07-.6.07-.6 1 .07 1.53 1.03 1.53 1.03.9 1.52 2.34 1.08 2.91.83.09-.65.35-1.08.64-1.33-2.22-.25-4.55-1.11-4.55-4.95 0-1.09.39-1.98 1.03-2.68-.1-.25-.45-1.27.1-2.65 0 0 .84-.27 2.75 1.02a9.5 9.5 0 0 1 5 0c1.9-1.29 2.74-1.02 2.74-1.02.55 1.38.2 2.4.1 2.65.64.7 1.03 1.59 1.03 2.68 0 3.85-2.34 4.7-4.57 4.94.36.31.68.92.68 1.85v2.74c0 .27.18.58.69.48A10 10 0 0 0 12 2Z" />
        </svg>
      );
    case "atlassian":
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" width="60%" height="60%">
          <path d="M8.2 11.4c-.4-.5-1.1-.4-1.3.2L3.1 19.2c-.2.5.1 1.1.7 1.1h5.5c.3 0 .6-.2.7-.5 1.1-2.3.5-5.7-1.8-8.4ZM12.3 3.7c-.8 1.3-1 3.1-.5 4.8l3.7 11.3c.1.3.4.5.7.5h4.2c.6 0 .9-.6.7-1.1L13.5 3.7c-.3-.5-1-.5-1.2 0Z" />
        </svg>
      );
    case "microsoft":
      return (
        <svg viewBox="0 0 24 24" width="58%" height="58%">
          <rect x="3" y="3" width="8.2" height="8.2" fill="#F25022" />
          <rect x="12.8" y="3" width="8.2" height="8.2" fill="#7FBA00" />
          <rect x="3" y="12.8" width="8.2" height="8.2" fill="#00A4EF" />
          <rect x="12.8" y="12.8" width="8.2" height="8.2" fill="#FFB900" />
        </svg>
      );
    case "googleDrive":
      return (
        <svg viewBox="0 0 24 24" width="62%" height="62%">
          <polygon points="8.5,4 15.5,4 21,14 14,14" fill="#FFBA00" />
          <polygon points="8.5,4 3,14 6.5,20 12,10" fill="#00AC47" />
          <polygon points="6.5,20 17.5,20 21,14 10,14" fill="#0066DA" />
        </svg>
      );
    case "googleCalendar":
      return (
        <svg viewBox="0 0 24 24" width="62%" height="62%">
          <rect x="4" y="4" width="16" height="16" rx="2.5" fill="#fff" stroke="#4285F4" strokeWidth="2.2" />
          <path d="M4 9h16" stroke="#34A853" strokeWidth="2.2" />
          <text x="12" y="17.2" textAnchor="middle" fontSize="8.5" fontWeight="700" fill="#1A73E8" fontFamily="system-ui">31</text>
        </svg>
      );
    case "gmail":
      return (
        <svg viewBox="0 0 24 24" width="64%" height="64%" fill="none">
          <path d="M4 7.5V17a1.5 1.5 0 0 0 1.5 1.5H7V11l5 3.8L17 11v7.5h1.5A1.5 1.5 0 0 0 20 17V7.5a1.8 1.8 0 0 0-2.9-1.4L12 10 6.9 6.1A1.8 1.8 0 0 0 4 7.5Z" fill="#EA4335" />
          <path d="M4 7.5V17a1.5 1.5 0 0 0 1.5 1.5H7V11L4 8.7Z" fill="#4285F4" />
          <path d="M20 7.5V17a1.5 1.5 0 0 1-1.5 1.5H17V11l3-2.3Z" fill="#34A853" />
        </svg>
      );
    case "googleDeveloperKnowledge":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" width="62%" height="62%">
          <polyline points="8 7 3 12 8 17" />
          <polyline points="16 7 21 12 16 17" />
          <line x1="13.5" y1="6" x2="10.5" y2="18" />
        </svg>
      );
    case "notion":
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" width="60%" height="60%">
          <path d="M5 5.8 15.8 4 19 6.2v12.4L8.2 20 5 17.8V5.8Zm2.8 1.8v9.1l1.8-.1v-5.7l4.2 5.4 1.9-.2V6.8l-1.8.2v5.3L9.8 7.3 7.8 7.6Z" />
        </svg>
      );
    case "linear":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" width="60%" height="60%">
          <circle cx="12" cy="12" r="8" />
          <path d="M6.5 15.5 15.5 6.5M9.5 18l8.5-8.5" strokeLinecap="round" />
        </svg>
      );
    case "asana":
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" width="62%" height="62%">
          <circle cx="12" cy="7.5" r="3.2" />
          <circle cx="7.4" cy="15.3" r="3.2" />
          <circle cx="16.6" cy="15.3" r="3.2" />
        </svg>
      );
    case "figma":
      return (
        <svg viewBox="0 0 24 24" width="58%" height="58%">
          <path d="M9 3h3v6H9a3 3 0 1 1 0-6Z" fill="#F24E1E" />
          <path d="M12 3h3a3 3 0 1 1 0 6h-3V3Z" fill="#FF7262" />
          <path d="M12 9h3a3 3 0 1 1 0 6h-3V9Z" fill="#1ABCFE" />
          <path d="M9 9h3v6H9a3 3 0 1 1 0-6Z" fill="#A259FF" />
          <path d="M9 15h3v3a3 3 0 1 1-3-3Z" fill="#0ACF83" />
        </svg>
      );
    case "canva":
      return (
        <svg viewBox="0 0 24 24" width="66%" height="66%">
          <text x="12" y="16" textAnchor="middle" fontSize="11.5" fontStyle="italic" fontWeight="700" fill="currentColor" fontFamily="Georgia, serif">C</text>
        </svg>
      );
    case "monday":
      return (
        <svg viewBox="0 0 24 24" width="66%" height="66%">
          <path d="M5 17 8.5 8" stroke="#FF3D57" strokeWidth="3.2" strokeLinecap="round" />
          <path d="M10.5 17 14 8" stroke="#FFCB00" strokeWidth="3.2" strokeLinecap="round" />
          <circle cx="17.5" cy="16.2" r="2.2" fill="#00CA72" />
        </svg>
      );
    case "hubspot":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" width="62%" height="62%">
          <circle cx="14" cy="12" r="3.6" />
          <circle cx="14" cy="5.5" r="1.6" fill="currentColor" stroke="none" />
          <line x1="14" y1="7.1" x2="14" y2="8.4" />
          <line x1="10.8" y1="13.8" x2="7.2" y2="16.5" />
          <circle cx="6.2" cy="17.2" r="1.8" fill="currentColor" stroke="none" />
        </svg>
      );
    case "intercom":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" width="62%" height="62%">
          <path d="M6 7v7M9.5 6v9M13 6v9M16.5 7v7M6 16.5c3.5 2.5 8.5 2.5 12 0" />
        </svg>
      );
    case "stripe":
      return (
        <svg viewBox="0 0 24 24" width="66%" height="66%">
          <text x="12" y="17.5" textAnchor="middle" fontSize="15" fontWeight="800" fill="currentColor" fontFamily="system-ui">S</text>
        </svg>
      );
    case "slack":
      return (
        <svg viewBox="0 0 24 24" width="62%" height="62%">
          <rect x="10.2" y="3.5" width="2.8" height="7" rx="1.4" fill="#36C5F0" />
          <rect x="13.8" y="10.2" width="7" height="2.8" rx="1.4" fill="#2EB67D" />
          <rect x="11" y="13.8" width="2.8" height="7" rx="1.4" fill="#ECB22E" />
          <rect x="3.5" y="11" width="7" height="2.8" rx="1.4" fill="#E01E5A" />
        </svg>
      );
    case "dropbox":
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" width="62%" height="62%">
          <polygon points="8,4 12,6.8 8,9.6 4,6.8" />
          <polygon points="16,4 20,6.8 16,9.6 12,6.8" />
          <polygon points="4,12.4 8,9.6 12,12.4 8,15.2" />
          <polygon points="20,12.4 16,9.6 12,12.4 16,15.2" />
          <polygon points="8,16.5 12,13.7 16,16.5 12,19.3" />
        </svg>
      );
    case "zapier":
      return (
        <svg viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" width="60%" height="60%">
          <line x1="12" y1="4" x2="12" y2="20" />
          <line x1="4" y1="12" x2="20" y2="12" />
          <line x1="6.3" y1="6.3" x2="17.7" y2="17.7" />
          <line x1="17.7" y1="6.3" x2="6.3" y2="17.7" />
        </svg>
      );
    case "airtable":
      return (
        <svg viewBox="0 0 24 24" width="64%" height="64%">
          <polygon points="12,4 21,8 12,11.8 3,8" fill="#FFD100" />
          <polygon points="12.5,12.8 21,9.3 21,16.6 12.5,20" fill="#FFFFFF" />
          <polygon points="11.5,12.8 3,9.3 3,16.6 11.5,20" fill="#F82B60" />
        </svg>
      );
    case "supabase":
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" width="60%" height="60%">
          <path d="M13.5 3 5 13.5h6.5L10.5 21 19 10.5h-6.5L13.5 3Z" />
        </svg>
      );
    case "sentry":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" width="62%" height="62%">
          <path d="M13.2 4.5 19.5 16a2 2 0 0 1-1.7 3H14" />
          <path d="M10.5 7.2 4.5 18a2 2 0 0 0 1.7 1h3.5a6.5 6.5 0 0 0-3-5.6" />
          <circle cx="12" cy="19" r="1.2" fill="currentColor" stroke="none" />
        </svg>
      );
    case "youcom":
      return (
        <svg viewBox="0 0 24 24" width="66%" height="66%">
          <text x="12" y="16.5" textAnchor="middle" fontSize="11" fontWeight="800" fill="currentColor" fontFamily="system-ui">You</text>
        </svg>
      );
    case "tinyfish":
    case "tinyfishApi":
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" width="64%" height="64%">
          <path d="M4 12s3.5-5 8.5-5c2.5 0 4.5 1.2 5.5 2.5L21 7v10l-3-2.5C17 15.8 15 17 12.5 17 7.5 17 4 12 4 12Z" />
          <circle cx="8.5" cy="11.2" r="1.1" fill="#0C4A6E" />
        </svg>
      );
    case "twitter":
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" width="54%" height="54%">
          <path d="M18.2 3h3l-6.6 7.5L22.3 21h-6.1l-4.8-6.2L5.9 21h-3l7-8L2.5 3h6.2l4.3 5.7L18.2 3Zm-1 16.2h1.7L7.8 4.7H6l11.2 14.5Z" />
        </svg>
      );
    case "zoom":
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" width="64%" height="64%">
          <rect x="3" y="7" width="12.5" height="10" rx="2.5" />
          <path d="M16.5 10.2 21 7.4v9.2l-4.5-2.8v-3.6Z" />
        </svg>
      );
    case "salesforce":
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" width="66%" height="66%">
          <path d="M17.5 17.5H7.2a3.4 3.4 0 0 1-.4-6.77A4.7 4.7 0 0 1 15.6 9a3.8 3.8 0 0 1 1.9 8.5Z" />
        </svg>
      );
    case "telegram":
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" width="60%" height="60%">
          <path d="M20.5 4.8 3.3 11.4c-1.1.4-1.1 1.1-.2 1.4l4.4 1.4 10.2-6.4c.5-.3.9-.1.6.2L10 15.5l-.3 4.2c.4 0 .6-.2.9-.4l2.1-2 4.4 3.2c.8.4 1.4.2 1.6-.8L21.6 6c.3-1.1-.4-1.6-1.1-1.2Z" />
        </svg>
      );
    case "discord":
    case "spotify":
    case "reddit":
    case "twitch":
    case "mailchimp":
    case "wolfram":
      return (
        <svg viewBox="0 0 24 24" width="66%" height="66%">
          <text x="12" y="17" textAnchor="middle" fontSize="13" fontWeight="800" fill="currentColor" fontFamily="system-ui">
            {id[0].toUpperCase()}
          </text>
        </svg>
      );
    default:
      return <Plug size="56%" />;
  }
}

export function ConnectorLogo({ id, name, logoUrl, size = 38 }: Props) {
  const [imgErr, setImgErr] = useState(false);
  const cleanId = String(id || "").replace(/^custom:/, "");
  const palette = BRAND_COLORS[cleanId];
  const radius = Math.max(8, Math.round(size * 0.28));

  if (!palette && logoUrl && !imgErr) {
    return (
      <span
        className="nx-conn-logo"
        style={{ width: size, height: size, borderRadius: radius, background: "var(--bg-elevated)", border: "1px solid var(--border)" }}
      >
        <img
          src={logoUrl}
          alt={name || cleanId}
          width={Math.round(size * 0.65)}
          height={Math.round(size * 0.65)}
          style={{ borderRadius: 4, objectFit: "contain" }}
          onError={() => setImgErr(true)}
        />
      </span>
    );
  }

  if (!palette) {
    const label = (name || cleanId || "M").trim();
    const initial = label.slice(0, 1).toUpperCase();
    const hue = [...label].reduce((acc, ch) => acc + ch.charCodeAt(0), 0) % 360;
    return (
      <span
        className="nx-conn-logo"
        style={{
          width: size,
          height: size,
          borderRadius: radius,
          background: `hsl(${hue} 52% 42%)`,
          color: "#ffffff",
          fontWeight: 700,
          fontSize: Math.round(size * 0.42)
        }}
      >
        {initial}
      </span>
    );
  }

  const isLightBg = palette.bg === "#FFFFFF" || palette.bg === "#FFE01B";
  return (
    <span
      className="nx-conn-logo"
      style={{
        width: size,
        height: size,
        borderRadius: radius,
        background: palette.bg,
        color: palette.fg,
        border: isLightBg ? "1px solid rgba(0,0,0,0.1)" : "1px solid rgba(255,255,255,0.08)"
      }}
    >
      <BrandGlyph id={cleanId} />
    </span>
  );
}
