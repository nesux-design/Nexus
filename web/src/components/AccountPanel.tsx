import { useEffect, useMemo, useState } from "react";
import {
  CheckCircle2, KeyRound, Laptop, LogIn, LogOut, ShieldCheck,
  Smartphone, Trash2, UserCheck
} from "lucide-react";
import { api } from "../lib/api";
import type { AuthConfig, AuthSession, AuthUser, ToastFn } from "../lib/types";
import { passwordScore } from "./AuthScreen";

interface Props {
  authUser: AuthUser | null;
  authConfig: AuthConfig | null;
  onOpenAuth: () => void;
  onUserUpdated: (user: AuthUser) => void;
  onSignOut: () => void;
  toast: ToastFn;
}

function timeAgo(ms?: number) {
  if (!ms) return "just now";
  const diff = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diff < 60) return "Active now";
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

export function AccountPanel({
  authUser, authConfig, onOpenAuth, onUserUpdated, onSignOut, toast
}: Props) {
  const [displayName, setDisplayName] = useState(authUser?.displayName || "");
  const [bio, setBio] = useState(authUser?.bio || "");
  const [profileBusy, setProfileBusy] = useState(false);

  const [curPw, setCurPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [pwBusy, setPwBusy] = useState(false);

  const [sessions, setSessions] = useState<AuthSession[]>([]);
  const [sessBusy, setSessBusy] = useState(false);

  const [delConfirm, setDelConfirm] = useState("");
  const [delPw, setDelPw] = useState("");
  const [delBusy, setDelBusy] = useState(false);

  const pwInfo = useMemo(() => passwordScore(newPw), [newPw]);

  useEffect(() => {
    setDisplayName(authUser?.displayName || "");
    setBio(authUser?.bio || "");
  }, [authUser]);

  const loadSessions = async () => {
    if (!authUser) return;
    setSessBusy(true);
    const d = await api({ action: "auth_sessions_list" });
    if (Array.isArray(d?.sessions)) setSessions(d.sessions);
    setSessBusy(false);
  };

  useEffect(() => {
    if (authUser) void loadSessions();
  }, [authUser?.id]);

  if (!authUser) {
    return (
      <div className="nx-panel">
        <h3><UserCheck size={15} color="var(--accent)" /> You&apos;re browsing as a guest</h3>
        <p className="nx-muted" style={{ margin: 0, lineHeight: 1.55 }}>
          Sign in or create a free NEXUS account to sync your chats, memory vault, projects, and active devices securely across web and Android.
        </p>
        <div className="nx-row" style={{ gap: 8, marginTop: 4 }}>
          <button className="nx-btn primary" onClick={onOpenAuth}>
            <LogIn size={14} /> Sign in / Create account
          </button>
        </div>
        <div className="nx-row" style={{ gap: 6, marginTop: 2 }}>
          <span className="nx-badge ok">Email &amp; Password</span>
          {authConfig?.google && <span className="nx-badge ok">Google OAuth</span>}
          {authConfig?.github && <span className="nx-badge ok">GitHub OAuth</span>}
        </div>
      </div>
    );
  }

  const saveProfile = async () => {
    setProfileBusy(true);
    const d = await api({ action: "auth_profile_update", displayName: displayName.trim(), bio: bio.trim() });
    setProfileBusy(false);
    if (d?.success && d.user) {
      onUserUpdated(d.user);
      toast("Profile updated", "ok");
    } else {
      toast(d?.error || "Could not update profile", "err");
    }
  };

  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPw.length < 8) {
      toast("New password must be at least 8 characters", "err");
      return;
    }
    setPwBusy(true);
    const d = await api({ action: "auth_password_change", currentPassword: curPw, newPassword: newPw });
    setPwBusy(false);
    if (d?.success) {
      setCurPw("");
      setNewPw("");
      onUserUpdated({ ...authUser, hasPassword: true, providers: Array.from(new Set([...(authUser.providers || []), "email"])) });
      void loadSessions();
      toast("Password saved — other devices signed out", "ok");
    } else {
      toast(d?.error || "Could not update password", "err");
    }
  };

  const revokeSession = async (id: string, isCurrent?: boolean) => {
    const d = await api({ action: "auth_session_revoke", sessionId: id });
    if (d?.success) {
      if (isCurrent) onSignOut();
      else {
        setSessions((prev) => prev.filter((s) => s.id !== id));
        toast("Device signed out", "ok");
      }
    } else {
      toast(d?.error || "Failed to revoke session", "err");
    }
  };

  const logoutOthers = async () => {
    const d = await api({ action: "auth_logout_all", keepCurrent: true });
    if (d?.success) {
      void loadSessions();
      toast("Signed out of all other devices", "ok");
    } else {
      toast(d?.error || "Could not sign out other devices", "err");
    }
  };

  const deleteAccount = async () => {
    if (delConfirm.trim() !== "DELETE") {
      toast("Type DELETE in uppercase to confirm", "err");
      return;
    }
    setDelBusy(true);
    const d = await api({ action: "auth_account_delete", confirm: "DELETE", password: delPw });
    setDelBusy(false);
    if (d?.success) {
      toast("Account permanently deleted", "ok");
      onSignOut();
    } else {
      toast(d?.error || "Could not delete account", "err");
    }
  };

  return (
    <div className="nx-col" style={{ gap: 14 }}>
      {/* Profile Identity Card */}
      <div className="nx-panel">
        <div className="nx-acct-hero">
          <div className="nx-acct-avatar-lg">
            {authUser.avatarUrl ? (
              <img className="nx-avatar-img" src={authUser.avatarUrl} alt={authUser.displayName} />
            ) : (
              (authUser.displayName || "U").slice(0, 1).toUpperCase()
            )}
          </div>
          <div style={{ flex: 1, minWidth: 180 }}>
            <div className="nx-row" style={{ gap: 8 }}>
              <strong style={{ fontSize: 16 }}>{authUser.displayName}</strong>
              {authUser.emailVerified && (
                <span className="nx-badge ok"><CheckCircle2 size={11} /> Verified</span>
              )}
              <span className="nx-badge">{(authUser.plan || "free").toUpperCase()}</span>
            </div>
            <div className="nx-muted" style={{ fontSize: 12.8, marginTop: 2 }}>{authUser.email || authUser.id}</div>
            <div className="nx-row" style={{ gap: 5, marginTop: 6 }}>
              {(authUser.providers || []).map((p) => (
                <span className="nx-auth-mini-chip" key={p} style={{ textTransform: "capitalize" }}>{p}</span>
              ))}
            </div>
          </div>
          <button className="nx-btn sm" onClick={onSignOut}><LogOut size={13} /> Sign out</button>
        </div>

        <div className="nx-col" style={{ gap: 8, marginTop: 6 }}>
          <label className="nx-col" style={{ gap: 4 }}>
            <span className="nx-muted">Display Name</span>
            <input className="nx-input" value={displayName} onChange={(e) => setDisplayName(e.target.value)} maxLength={80} />
          </label>
          <label className="nx-col" style={{ gap: 4 }}>
            <span className="nx-muted">Short Bio / Role</span>
            <input className="nx-input" placeholder="e.g. Full-stack engineer building AI products" value={bio} onChange={(e) => setBio(e.target.value)} maxLength={240} />
          </label>
          <button className="nx-btn primary sm" style={{ alignSelf: "flex-start" }} disabled={profileBusy} onClick={() => void saveProfile()}>
            {profileBusy ? "Saving…" : "Save Profile"}
          </button>
        </div>
      </div>

      {/* Password & Sign-In */}
      <div className="nx-panel">
        <h3><KeyRound size={15} color="var(--accent)" /> {authUser.hasPassword ? "Change Password" : "Add Email Password"}</h3>
        <form className="nx-col" style={{ gap: 8 }} onSubmit={changePassword}>
          {authUser.hasPassword && (
            <input
              className="nx-input"
              type="password"
              autoComplete="current-password"
              placeholder="Current password"
              value={curPw}
              onChange={(e) => setCurPw(e.target.value)}
              required
            />
          )}
          <input
            className="nx-input"
            type="password"
            autoComplete="new-password"
            placeholder="New password (min. 8 characters)"
            value={newPw}
            onChange={(e) => setNewPw(e.target.value)}
            required
          />
          {newPw.length > 0 && (
            <div className="nx-pw-meter">
              <div className="nx-pw-bars">
                {[1, 2, 3, 4].map((lvl) => (
                  <span key={lvl} className={`nx-pw-bar${pwInfo.score >= lvl ? ` s${pwInfo.score}` : ""}`} />
                ))}
              </div>
              <div className="nx-pw-hint"><span>Strength: <strong>{pwInfo.label}</strong></span></div>
            </div>
          )}
          <button className="nx-btn primary sm" type="submit" style={{ alignSelf: "flex-start" }} disabled={pwBusy}>
            {pwBusy ? "Updating…" : authUser.hasPassword ? "Update Password" : "Set Password"}
          </button>
        </form>
      </div>

      {/* Active Devices & Sessions */}
      <div className="nx-panel">
        <div className="nx-row" style={{ justifyContent: "space-between" }}>
          <h3><ShieldCheck size={15} color="var(--accent)" /> Active Devices ({sessions.length})</h3>
          {sessions.length > 1 && (
            <button className="nx-btn sm" onClick={() => void logoutOthers()}>Sign out other devices</button>
          )}
        </div>
        {sessBusy && !sessions.length && <div className="nx-muted">Loading active sessions…</div>}
        <div className="nx-col" style={{ gap: 8 }}>
          {sessions.map((s) => {
            const isMobile = /android|ios/i.test(s.deviceLabel || "");
            const DevIcon = isMobile ? Smartphone : Laptop;
            return (
              <div className={`nx-session-row${s.isCurrent ? " current" : ""}`} key={s.id}>
                <div className="nx-row-nowrap" style={{ gap: 10, minWidth: 0 }}>
                  <DevIcon size={16} color={s.isCurrent ? "var(--accent)" : "var(--text-secondary)"} />
                  <div style={{ minWidth: 0 }}>
                    <div className="nx-row" style={{ gap: 6 }}>
                      <strong style={{ fontSize: 13 }}>{s.deviceLabel}</strong>
                      {s.isCurrent && <span className="nx-badge ok">This device</span>}
                    </div>
                    <div className="nx-muted" style={{ fontSize: 11.5, textTransform: "capitalize" }}>
                      {s.provider} · {timeAgo(s.lastActiveAt)}
                    </div>
                  </div>
                </div>
                <button className="nx-btn sm danger" onClick={() => void revokeSession(s.id, s.isCurrent)}>
                  {s.isCurrent ? "Sign out" : "Revoke"}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* Danger Zone */}
      <div className="nx-panel" style={{ borderColor: "color-mix(in srgb, var(--err) 30%, transparent)" }}>
        <h3 style={{ color: "var(--err)" }}><Trash2 size={15} /> Delete Account</h3>
        <p className="nx-muted" style={{ margin: 0 }}>
          Permanently removes your account, OAuth links, and all active sessions. Type <code>DELETE</code> to confirm.
        </p>
        <div className="nx-row" style={{ gap: 8 }}>
          <input
            className="nx-input"
            style={{ flex: 1, minWidth: 140 }}
            placeholder="Type DELETE"
            value={delConfirm}
            onChange={(e) => setDelConfirm(e.target.value)}
          />
          {authUser.hasPassword && (
            <input
              className="nx-input"
              style={{ flex: 1, minWidth: 150 }}
              type="password"
              placeholder="Current password"
              value={delPw}
              onChange={(e) => setDelPw(e.target.value)}
            />
          )}
          <button className="nx-btn sm danger" disabled={delBusy} onClick={() => void deleteAccount()}>
            {delBusy ? "Deleting…" : "Delete Account"}
          </button>
        </div>
      </div>
    </div>
  );
}
