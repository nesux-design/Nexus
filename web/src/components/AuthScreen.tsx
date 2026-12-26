import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle, ArrowLeft, ArrowRight, Brain, CheckCircle2, Eye, EyeOff,
  Globe, Loader2, Lock, Mail, MailCheck, Plug, ShieldCheck, Sparkles, User, X
} from "lucide-react";
import { api } from "../lib/api";
import type { AuthConfig, AuthUser } from "../lib/types";
import { NexusMark } from "./Icons";

type AuthView = "signin" | "signup" | "verify" | "forgot" | "reset";

interface Props {
  mode?: "gate" | "modal";
  initialView?: AuthView;
  resetToken?: string | null;
  verifyToken?: string | null;
  oauthError?: string | null;
  config: AuthConfig | null;
  onSuccess: (user: AuthUser, provider: string) => void;
  onContinueGuest?: () => void;
  onClose?: () => void;
}

const SHOWCASE_SLIDES = [
  {
    icon: Globe,
    title: "Multi-Engine Live Search",
    desc: "Parallel fusion across TinySearch, Exa API, and live web sources with clickable citations.",
    chips: ["TinySearch", "Exa API", "Auto URL Reader", "Verified Sources"]
  },
  {
    icon: Brain,
    title: "Hybrid Memory Vault",
    desc: "Cross-session recall with contradiction checks, pinned facts, and a Dreaming review inbox.",
    chips: ["Cross-Chat Recall", "Smart Updates", "Sensitive Guard", "Exportable"]
  },
  {
    icon: Sparkles,
    title: "Interactive Artifacts Studio",
    desc: "Generate live HTML dashboards, slides, diffs, flashcards, and clean code right beside chat.",
    chips: ["Live Previews", "Code Diffs", "Study Decks", "Sandboxed Safe"]
  },
  {
    icon: Plug,
    title: "Connected MCP Gateway",
    desc: "One workspace for You.com, TinyFish, GitHub, Notion, Slack, Google, and custom MCP tools.",
    chips: ["You.com MCP", "TinyFish Agent", "OAuth 2.1", "Custom Servers"]
  }
];

const OAUTH_ERROR_TEXT: Record<string, string> = {
  google_not_configured: "Google sign-in is not configured on this server yet.",
  github_not_configured: "GitHub sign-in is not configured on this server yet.",
  email_not_verified: "Please verify your email address with your provider before signing in.",
  google_token_failed: "Google sign-in could not be completed. Please try again.",
  github_token_failed: "GitHub sign-in could not be completed. Please try again.",
  missing_code: "Sign-in was canceled before completion.",
  oauth_exchange_error: "Authentication handshake failed. Please try again.",
  db_unavailable: "Account service is temporarily unavailable."
};

function GoogleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z" />
      <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z" />
      <path fill="#FBBC05" d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z" />
      <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z" />
    </svg>
  );
}

function GitHubIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 .5C5.65.5.5 5.65.5 12a11.5 11.5 0 0 0 7.86 10.92c.58.11.79-.25.79-.55v-2.16c-3.2.7-3.87-1.36-3.87-1.36-.52-1.33-1.28-1.69-1.28-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.76 2.7 1.25 3.36.96.1-.75.4-1.25.73-1.54-2.55-.29-5.23-1.28-5.23-5.68 0-1.25.45-2.28 1.18-3.08-.12-.29-.51-1.46.11-3.04 0 0 .97-.31 3.16 1.18a10.9 10.9 0 0 1 5.76 0c2.2-1.49 3.16-1.18 3.16-1.18.62 1.58.23 2.75.11 3.04.74.8 1.18 1.83 1.18 3.08 0 4.41-2.69 5.39-5.25 5.67.41.36.78 1.06.78 2.13v3.16c0 .31.21.67.8.55A11.5 11.5 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5z" />
    </svg>
  );
}

export function passwordScore(pw: string): { score: number; label: string } {
  if (!pw) return { score: 0, label: "" };
  let s = 0;
  if (pw.length >= 8) s++;
  if (pw.length >= 12) s++;
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) s++;
  if (/\d/.test(pw) && /[^A-Za-z0-9]/.test(pw)) s++;
  else if (/\d/.test(pw) || /[^A-Za-z0-9]/.test(pw)) s = Math.max(s, pw.length >= 10 ? 3 : 2);
  const clamped = Math.min(4, Math.max(1, s));
  return { score: clamped, label: ["", "Weak", "Fair", "Good", "Strong"][clamped] };
}

export function AuthScreen({
  mode = "gate",
  initialView = "signin",
  resetToken = null,
  verifyToken = null,
  oauthError = null,
  config,
  onSuccess,
  onContinueGuest,
  onClose
}: Props) {
  const [view, setView] = useState<AuthView>(resetToken ? "reset" : verifyToken ? "verify" : initialView);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [otpDigits, setOtpDigits] = useState<string[]>(["", "", "", "", "", ""]);
  const [cooldown, setCooldown] = useState(0);
  const [showPw, setShowPw] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const [busy, setBusy] = useState(false);
  const [oauthBusy, setOauthBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(
    oauthError ? (OAUTH_ERROR_TEXT[oauthError] || `Sign-in failed (${oauthError}).`) : null
  );
  const [okMsg, setOkMsg] = useState<string | null>(null);
  const [slideIdx, setSlideIdx] = useState(0);
  const [hoverDeck, setHoverDeck] = useState(false);
  const otpRefs = useRef<Array<HTMLInputElement | null>>([]);
  const verifyAutoRan = useRef(false);

  const pwInfo = useMemo(() => passwordScore(password), [password]);
  const googleReady = config ? config.google : true;
  const githubReady = config ? config.github : true;
  const emailVerifyReady = config ? config.emailVerify !== false : true;

  useEffect(() => {
    if (hoverDeck) return;
    const t = setInterval(() => setSlideIdx((i) => (i + 1) % SHOWCASE_SLIDES.length), 4600);
    return () => clearInterval(t);
  }, [hoverDeck]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && mode === "modal" && onClose) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode, onClose]);

  // Auto-verify magic link when landing from /app?verify=nxv_...
  useEffect(() => {
    if (!verifyToken || verifyAutoRan.current) return;
    verifyAutoRan.current = true;
    setBusy(true);
    setOkMsg("Verifying your email link…");
    api({ action: "auth_verify_email", token: verifyToken })
      .then((d) => {
        setBusy(false);
        if (d?.success && d.user) {
          onSuccess(d.user, "email");
        } else {
          setOkMsg(null);
          setErr(d?.error || "This verification link is invalid or has expired.");
        }
      })
      .catch(() => {
        setBusy(false);
        setOkMsg(null);
        setErr("Could not verify your email right now.");
      });
  }, [verifyToken, onSuccess]);

  const switchView = (next: AuthView) => {
    setView(next);
    setErr(null);
    setOkMsg(null);
  };

  const handleOAuth = (provider: "google" | "github") => {
    setErr(null);
    setOauthBusy(provider);
    window.location.href = `/auth/${provider}?returnTo=/app`;
  };

  const submitVerifyCode = async (rawCode: string) => {
    const cleanEmail = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
      setErr("Enter the email address you signed up with.");
      return;
    }
    if (rawCode.length !== 6) {
      setErr("Enter the full 6-digit verification code.");
      return;
    }
    setErr(null);
    setOkMsg(null);
    setBusy(true);
    const d = await api({ action: "auth_verify_email", email: cleanEmail, code: rawCode });
    setBusy(false);
    if (d?.success && d.user) {
      onSuccess(d.user, "email");
    } else {
      setErr(d?.error || "Incorrect or expired 6-digit code.");
    }
  };

  const handleOtpChange = (idx: number, raw: string) => {
    const digits = raw.replace(/\D/g, "");
    if (!digits) {
      const next = [...otpDigits];
      next[idx] = "";
      setOtpDigits(next);
      return;
    }
    if (digits.length > 1) {
      const next = ["", "", "", "", "", ""];
      digits.slice(0, 6).split("").forEach((ch, i) => { next[i] = ch; });
      setOtpDigits(next);
      const focusIdx = Math.min(5, digits.length - 1);
      otpRefs.current[focusIdx]?.focus();
      if (digits.length >= 6) void submitVerifyCode(digits.slice(0, 6));
      return;
    }
    const next = [...otpDigits];
    next[idx] = digits;
    setOtpDigits(next);
    if (idx < 5) otpRefs.current[idx + 1]?.focus();
    const joined = next.join("");
    if (joined.length === 6) void submitVerifyCode(joined);
  };

  const handleOtpKeyDown = (idx: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Backspace" && !otpDigits[idx] && idx > 0) {
      otpRefs.current[idx - 1]?.focus();
    } else if (e.key === "ArrowLeft" && idx > 0) {
      otpRefs.current[idx - 1]?.focus();
    } else if (e.key === "ArrowRight" && idx < 5) {
      otpRefs.current[idx + 1]?.focus();
    }
  };

  const handleResendCode = async () => {
    const cleanEmail = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
      setErr("Enter your email address first.");
      return;
    }
    setErr(null);
    setOkMsg(null);
    setBusy(true);
    const d = await api({ action: "auth_resend_verification", email: cleanEmail });
    setBusy(false);
    if (d?.success) {
      setCooldown(Number(d.resendCooldownSec) || 60);
      setOtpDigits(["", "", "", "", "", ""]);
      otpRefs.current[0]?.focus();
      setOkMsg("A fresh 6-digit code and verification link have been sent.");
    } else {
      if (d?.retryAfter) setCooldown(Number(d.retryAfter));
      setErr(d?.error || "Could not resend verification email.");
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setOkMsg(null);

    if (view === "verify") {
      await submitVerifyCode(otpDigits.join(""));
      return;
    }

    if (view === "forgot") {
      if (!email.trim().includes("@")) {
        setErr("Please enter a valid email address.");
        return;
      }
      setBusy(true);
      const d = await api({ action: "auth_forgot_password", email: email.trim() });
      setBusy(false);
      if (d?.success) {
        setOkMsg(d.message || "If an account exists for that email, a reset link has been sent.");
      } else {
        setErr(d?.error || "Could not send password reset email.");
      }
      return;
    }

    if (view === "reset") {
      if (password.length < 8) {
        setErr("Password must be at least 8 characters.");
        return;
      }
      setBusy(true);
      const d = await api({ action: "auth_reset_password", token: resetToken, newPassword: password });
      setBusy(false);
      if (d?.success && d.user) {
        onSuccess(d.user, "email");
      } else {
        setErr(d?.error || "Could not reset password. The link may have expired.");
      }
      return;
    }

    const cleanEmail = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
      setErr("Enter a valid email address.");
      return;
    }
    if (view === "signup" && password.length < 8) {
      setErr("Choose a password with at least 8 characters.");
      return;
    }
    if (!password) {
      setErr("Enter your password.");
      return;
    }

    setBusy(true);
    const payload =
      view === "signup"
        ? { action: "auth_register", name: name.trim(), email: cleanEmail, password }
        : { action: "auth_login", email: cleanEmail, password };
    const d = await api(payload);
    setBusy(false);

    if (d?.requiresEmailVerification) {
      setEmail(d.email || cleanEmail);
      setOtpDigits(["", "", "", "", "", ""]);
      setCooldown(Number(d.resendCooldownSec) || (d.code === "EMAIL_NOT_VERIFIED" ? 0 : 60));
      setView("verify");
      if (d.success) {
        setOkMsg("We sent a 6-digit verification code and link to your email.");
        setErr(null);
      } else {
        setErr(d.error || "Please verify your email address before signing in.");
      }
      setTimeout(() => otpRefs.current[0]?.focus(), 80);
      return;
    }

    if (d?.success && d.user) {
      onSuccess(d.user, "email");
    } else {
      setErr(d?.error || (view === "signup" ? "Could not create your account." : "Incorrect email or password."));
    }
  };

  const slide = SHOWCASE_SLIDES[slideIdx];
  const SlideIcon = slide.icon;

  return (
    <div className={`nx-auth-root${mode === "modal" ? " modal" : ""}`} role="dialog" aria-modal="true" aria-label="Sign in to NEXUS">
      {/* Left Editorial Showcase (Desktop) */}
      <aside className="nx-auth-showcase">
        <div className="nx-auth-brand">
          <NexusMark size={26} />
          <span>NEXUS</span>
          <span className="nx-auth-studio-pill">Studio</span>
        </div>

        <div className="nx-auth-hero">
          <h1 className="nx-auth-headline">
            Think deeper.<br />
            <em>Create faster.</em><br />
            Stay yours.
          </h1>
          <p className="nx-auth-sub">
            One calm workspace uniting live multi-engine search, hybrid long-term memory, interactive artifacts, and connected tools.
          </p>

          <div
            className="nx-auth-deck"
            onMouseEnter={() => setHoverDeck(true)}
            onMouseLeave={() => setHoverDeck(false)}
          >
            <div className="nx-auth-deck-body" key={slideIdx}>
              <div className="nx-auth-deck-head">
                <div className="nx-auth-deck-icon">
                  <SlideIcon size={16} strokeWidth={1.8} />
                </div>
                <div className="nx-auth-deck-title">{slide.title}</div>
              </div>
              <p className="nx-auth-deck-desc">{slide.desc}</p>
              <div className="nx-auth-deck-chips">
                {slide.chips.map((c) => (
                  <span className="nx-auth-mini-chip" key={c}>{c}</span>
                ))}
              </div>
            </div>
            <div className="nx-auth-deck-dots" role="tablist" aria-label="Feature highlights">
              {SHOWCASE_SLIDES.map((s, idx) => (
                <button
                  key={s.title}
                  type="button"
                  role="tab"
                  aria-selected={idx === slideIdx}
                  aria-label={s.title}
                  className={`nx-auth-dot${idx === slideIdx ? " active" : ""}`}
                  onClick={() => setSlideIdx(idx)}
                />
              ))}
            </div>
          </div>
        </div>

        <div className="nx-auth-trust">
          <ShieldCheck size={14} color="var(--accent)" />
          <span>Verified emails · HttpOnly sessions · PBKDF2-SHA256</span>
        </div>
      </aside>

      {/* Right Precision Auth Surface */}
      <main className="nx-auth-pane">
        {mode === "modal" && onClose && (
          <button className="nx-auth-close" type="button" aria-label="Close sign in" onClick={onClose}>
            <X size={17} />
          </button>
        )}

        <div className="nx-auth-mobile-brand">
          <NexusMark size={24} />
          <span>NEXUS</span>
          <span className="nx-auth-studio-pill">Studio</span>
        </div>

        <div className="nx-auth-card">
          <div className="nx-auth-head">
            <h2>
              {view === "signin" && "Welcome back"}
              {view === "signup" && "Create your account"}
              {view === "verify" && "Verify your email"}
              {view === "forgot" && "Reset password"}
              {view === "reset" && "Choose a new password"}
            </h2>
            <p>
              {view === "signin" && "Sign in to sync your chats, memory vault, and connected tools."}
              {view === "signup" && "Every email account is verified with a 6-digit code & link before access."}
              {view === "verify" && (email ? `Enter the 6-digit code sent to ${email} or tap the link in your inbox.` : "Confirm your email address to activate your account.")}
              {view === "forgot" && "We'll send a one-time reset link to your inbox."}
              {view === "reset" && "Set a strong password (minimum 8 characters) to continue."}
            </p>
          </div>

          {(view === "signin" || view === "signup") && (
            <>
              <div className="nx-auth-tabs" role="tablist">
                <span className={`nx-auth-tab-pill${view === "signup" ? " signup" : ""}`} aria-hidden="true" />
                <button
                  type="button"
                  role="tab"
                  aria-selected={view === "signin"}
                  className={`nx-auth-tab${view === "signin" ? " active" : ""}`}
                  onClick={() => switchView("signin")}
                >
                  Sign in
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={view === "signup"}
                  className={`nx-auth-tab${view === "signup" ? " active" : ""}`}
                  onClick={() => switchView("signup")}
                >
                  Create account
                </button>
              </div>

              {(googleReady || githubReady) && (
                <>
                  <div className="nx-auth-oauth">
                    {googleReady && (
                      <button
                        type="button"
                        className="nx-oauth-btn"
                        disabled={busy || !!oauthBusy}
                        onClick={() => handleOAuth("google")}
                      >
                        {oauthBusy === "google" ? <Loader2 size={17} className="nx-spin" /> : <GoogleIcon />}
                        <span>Continue with Google</span>
                      </button>
                    )}
                    {githubReady && (
                      <button
                        type="button"
                        className="nx-oauth-btn"
                        disabled={busy || !!oauthBusy}
                        onClick={() => handleOAuth("github")}
                      >
                        {oauthBusy === "github" ? <Loader2 size={17} className="nx-spin" /> : <GitHubIcon />}
                        <span>Continue with GitHub</span>
                      </button>
                    )}
                  </div>
                  <div className="nx-auth-divider">or continue with email</div>
                </>
              )}
            </>
          )}

          {view === "signup" && !emailVerifyReady && !err && (
            <div className="nx-auth-alert info" role="status">
              <MailCheck size={15} style={{ flexShrink: 0, marginTop: 1, color: "var(--accent)" }} />
              <span>Email sign-up needs email verification configured (Resend, ZeptoMail, Brevo, Mailtrap, Mailjet, or Mailgun). Use Google or GitHub for instant verified sign-in.</span>
            </div>
          )}

          {err && (
            <div className="nx-auth-alert err" role="alert">
              <AlertCircle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>{err}</span>
            </div>
          )}
          {okMsg && (
            <div className="nx-auth-alert ok" role="status">
              <CheckCircle2 size={15} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>{okMsg}</span>
            </div>
          )}

          <form className="nx-auth-form" onSubmit={handleSubmit} noValidate>
            {view === "verify" && (
              <>
                {!verifyToken && (
                  <>
                    <div className="nx-auth-field">
                      <div className="nx-auth-label-row">
                        <label htmlFor="nx-verify-email">Email address</label>
                      </div>
                      <div className="nx-auth-input-wrap">
                        <span className="nx-auth-input-icon"><Mail size={15} /></span>
                        <input
                          id="nx-verify-email"
                          className="nx-auth-input"
                          type="email"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="you@example.com"
                          required
                        />
                      </div>
                    </div>

                    <div className="nx-auth-field">
                      <div className="nx-auth-label-row">
                        <label>6-digit verification code</label>
                        <span style={{ color: "var(--text-muted)", fontSize: 11.2 }}>Expires in 15 min</span>
                      </div>
                      <div className="nx-otp-grid">
                        {otpDigits.map((digit, i) => (
                          <input
                            key={i}
                            ref={(el) => { otpRefs.current[i] = el; }}
                            className={`nx-otp-box${digit ? " filled" : ""}`}
                            type="text"
                            inputMode="numeric"
                            autoComplete={i === 0 ? "one-time-code" : "off"}
                            maxLength={6}
                            aria-label={`Digit ${i + 1}`}
                            value={digit}
                            onChange={(e) => handleOtpChange(i, e.target.value)}
                            onKeyDown={(e) => handleOtpKeyDown(i, e)}
                          />
                        ))}
                      </div>
                    </div>

                    <div className="nx-otp-foot">
                      <span>Didn&apos;t get the email? Check spam.</span>
                      <button
                        type="button"
                        className="nx-auth-link"
                        disabled={busy || cooldown > 0}
                        onClick={() => void handleResendCode()}
                      >
                        {cooldown > 0 ? `Resend in ${cooldown}s` : "Resend code"}
                      </button>
                    </div>
                  </>
                )}
              </>
            )}

            {view === "signup" && (
              <div className="nx-auth-field">
                <div className="nx-auth-label-row">
                  <label htmlFor="nx-auth-name">Full name</label>
                  <span style={{ color: "var(--text-muted)", fontWeight: 400, fontSize: 11.2 }}>Optional</span>
                </div>
                <div className="nx-auth-input-wrap">
                  <span className="nx-auth-input-icon"><User size={15} /></span>
                  <input
                    id="nx-auth-name"
                    className="nx-auth-input"
                    type="text"
                    autoComplete="name"
                    placeholder="Akhil Jaiswal"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </div>
              </div>
            )}

            {(view === "signin" || view === "signup" || view === "forgot") && (
              <div className="nx-auth-field">
                <div className="nx-auth-label-row">
                  <label htmlFor="nx-auth-email">Email address</label>
                </div>
                <div className="nx-auth-input-wrap">
                  <span className="nx-auth-input-icon"><Mail size={15} /></span>
                  <input
                    id="nx-auth-email"
                    className="nx-auth-input"
                    type="email"
                    autoComplete="email"
                    placeholder="you@example.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                  />
                </div>
              </div>
            )}

            {(view === "signin" || view === "signup" || view === "reset") && (
              <div className="nx-auth-field">
                <div className="nx-auth-label-row">
                  <label htmlFor="nx-auth-pw">{view === "reset" ? "New password" : "Password"}</label>
                  {view === "signin" && (
                    <button type="button" className="nx-auth-link" onClick={() => switchView("forgot")}>
                      Forgot password?
                    </button>
                  )}
                </div>
                <div className="nx-auth-input-wrap">
                  <span className="nx-auth-input-icon"><Lock size={15} /></span>
                  <input
                    id="nx-auth-pw"
                    className="nx-auth-input"
                    type={showPw ? "text" : "password"}
                    autoComplete={view === "signin" ? "current-password" : "new-password"}
                    placeholder={view === "signin" ? "Enter your password" : "Min. 8 characters"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    onKeyUp={(e) => setCapsLock(e.getModifierState?.("CapsLock") || false)}
                    required
                  />
                  <button
                    type="button"
                    className="nx-auth-eye"
                    aria-label={showPw ? "Hide password" : "Show password"}
                    onClick={() => setShowPw((v) => !v)}
                  >
                    {showPw ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>

                {(view === "signup" || view === "reset") && password.length > 0 && (
                  <div className="nx-pw-meter">
                    <div className="nx-pw-bars">
                      {[1, 2, 3, 4].map((lvl) => (
                        <span
                          key={lvl}
                          className={`nx-pw-bar${pwInfo.score >= lvl ? ` s${pwInfo.score}` : ""}`}
                        />
                      ))}
                    </div>
                    <div className="nx-pw-hint">
                      <span>Strength: <strong>{pwInfo.label}</strong></span>
                      {capsLock && <span className="nx-caps-warn">Caps Lock is ON</span>}
                    </div>
                  </div>
                )}

                {view === "signin" && capsLock && (
                  <span className="nx-caps-warn">Caps Lock is ON</span>
                )}
              </div>
            )}

            {!(view === "verify" && verifyToken) && (
              <button className="nx-auth-submit" type="submit" disabled={busy || !!oauthBusy}>
                {busy ? (
                  <>
                    <Loader2 size={16} className="nx-spin" />
                    <span>
                      {view === "signin" && "Signing in…"}
                      {view === "signup" && "Sending code…"}
                      {view === "verify" && "Verifying…"}
                      {view === "forgot" && "Sending link…"}
                      {view === "reset" && "Updating password…"}
                    </span>
                  </>
                ) : (
                  <>
                    <span>
                      {view === "signin" && "Sign in"}
                      {view === "signup" && "Continue & verify email"}
                      {view === "verify" && "Verify & continue"}
                      {view === "forgot" && "Send reset link"}
                      {view === "reset" && "Save & sign in"}
                    </span>
                    <ArrowRight size={15} />
                  </>
                )}
              </button>
            )}
          </form>

          {(view === "forgot" || view === "reset" || view === "verify") && (
            <button
              type="button"
              className="nx-auth-guest"
              onClick={() => switchView("signin")}
            >
              <ArrowLeft size={14} /> Back to sign in
            </button>
          )}

          {(view === "signin" || view === "signup") && onContinueGuest && (
            <button
              type="button"
              className="nx-auth-guest"
              onClick={onContinueGuest}
            >
              Continue as guest
            </button>
          )}

          <p className="nx-auth-fine">
            No unverified accounts allowed — every email must pass OTP or link verification.
          </p>
        </div>
      </main>
    </div>
  );
}
