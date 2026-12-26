import assert from "node:assert/strict";
import test from "node:test";
import {
  hashPassword,
  verifyPassword,
  sha256Hex,
  resetAuthSchemaCacheForTests,
  handleAuthRegister,
  handleAuthLogin,
  handleAuthVerifyEmail,
  handleAuthResendVerification,
  handleAuthSessionsList,
  handleAuthProfileUpdate,
  handleAuthPasswordChange,
  handleAuthForgotPassword,
  handleAuthAccountDelete,
  verifyNexusSession,
  startOAuthSignIn
} from "../features/auth-system.js";
import { resolveVerifiedAdmin } from "../features/premium-admin-security.js";

function makeMemoryKV() {
  const map = new Map();
  return {
    async get(k, opts) {
      const v = map.get(k);
      if (v === undefined) return null;
      return opts?.type === "json" ? JSON.parse(v) : v;
    },
    async put(k, v) { map.set(k, String(v)); },
    async delete(k) { map.delete(k); },
    _raw: map
  };
}

function makeMemoryDB() {
  const accounts = new Map();
  const sessions = new Map();
  const users = new Map();
  const links = new Map();
  const resets = new Map();

  return {
    _accounts: accounts,
    _sessions: sessions,
    _resets: resets,
    prepare(sql) {
      const q = sql.replace(/\s+/g, " ").trim();
      return {
        bind(...args) {
          return {
            async run() {
              if (q.startsWith("CREATE ")) return { meta: { changes: 0 } };
              if (q.startsWith("INSERT INTO auth_accounts")) {
                const [user_id, email, email_lower, password_hash, display_name, created_at, updated_at, last_login_at] = args;
                accounts.set(user_id, {
                  user_id, email, email_lower, email_verified: 0, password_hash,
                  display_name, avatar_url: null, bio: "", providers: '["email"]',
                  created_at, updated_at, last_login_at
                });
                return { meta: { changes: 1 } };
              }
              if (q.startsWith("INSERT OR IGNORE INTO users")) {
                const [id, data, updated_at] = args;
                if (!users.has(id)) users.set(id, { id, data, updated_at });
                return { meta: { changes: 1 } };
              }
              if (q.startsWith("INSERT INTO auth_sessions")) {
                const [id, token_hash, user_id, provider, device_label, ip_hash, created_at, last_active_at, expires_at] = args;
                sessions.set(id, {
                  id, token_hash, user_id, provider, device_label, ip_hash,
                  created_at, last_active_at, expires_at, revoked_at: null
                });
                return { meta: { changes: 1 } };
              }
              if (q.startsWith("INSERT INTO auth_reset_tokens")) {
                const kindMatch = q.match(/'(verify_otp|verify_link|reset)'/);
                const [token_hash, user_id, email_lower, expires_at, created_at] = args;
                resets.set(token_hash, {
                  token_hash, user_id, email_lower,
                  kind: kindMatch ? kindMatch[1] : "reset",
                  expires_at, used_at: null, created_at
                });
                return { meta: { changes: 1 } };
              }
              if (q.startsWith("UPDATE auth_reset_tokens SET used_at = ? WHERE user_id = ?")) {
                const [used_at, user_id] = args;
                for (const r of resets.values()) {
                  if (r.user_id === user_id && (r.kind === "verify_otp" || r.kind === "verify_link") && !r.used_at) {
                    r.used_at = used_at;
                  }
                }
                return { meta: { changes: 1 } };
              }
              if (q.startsWith("UPDATE auth_reset_tokens SET used_at = ? WHERE email_lower = ?")) {
                const [used_at, email_lower] = args;
                for (const r of resets.values()) {
                  if (r.email_lower === email_lower && (r.kind === "verify_otp" || r.kind === "verify_link") && !r.used_at) {
                    r.used_at = used_at;
                  }
                }
                return { meta: { changes: 1 } };
              }
              if (q.startsWith("UPDATE auth_accounts SET email_verified = 1")) {
                const [last_login_at, updated_at, user_id] = args;
                const a = accounts.get(user_id);
                if (a) { a.email_verified = 1; a.last_login_at = last_login_at; a.updated_at = updated_at; }
                return { meta: { changes: a ? 1 : 0 } };
              }
              if (q.startsWith("UPDATE auth_accounts SET last_login_at")) {
                const [last_login_at, updated_at, user_id] = args;
                const a = accounts.get(user_id);
                if (a) { a.last_login_at = last_login_at; a.updated_at = updated_at; }
                return { meta: { changes: a ? 1 : 0 } };
              }
              if (q.startsWith("UPDATE auth_accounts SET display_name")) {
                const [display_name, bio, avatar_url, updated_at, user_id] = args;
                const a = accounts.get(user_id);
                if (a) { a.display_name = display_name; a.bio = bio; a.avatar_url = avatar_url; a.updated_at = updated_at; }
                return { meta: { changes: a ? 1 : 0 } };
              }
              if (q.startsWith("UPDATE auth_accounts SET password_hash")) {
                const [password_hash, providers, updated_at, user_id] = args;
                const a = accounts.get(user_id);
                if (a) { a.password_hash = password_hash; a.providers = providers; a.updated_at = updated_at; }
                return { meta: { changes: a ? 1 : 0 } };
              }
              if (q.startsWith("UPDATE auth_sessions SET last_active_at")) {
                const [last_active_at, id] = args;
                const s = sessions.get(id);
                if (s) s.last_active_at = last_active_at;
                return { meta: { changes: s ? 1 : 0 } };
              }
              if (q.startsWith("UPDATE auth_sessions SET revoked_at = ? WHERE id = ? AND user_id = ?")) {
                const [revoked_at, id, user_id] = args;
                const s = sessions.get(id);
                if (s && s.user_id === user_id && !s.revoked_at) { s.revoked_at = revoked_at; return { meta: { changes: 1 } }; }
                return { meta: { changes: 0 } };
              }
              if (q.startsWith("UPDATE auth_sessions SET revoked_at = ? WHERE user_id = ? AND id != ?")) {
                const [revoked_at, user_id, keepId] = args;
                let ch = 0;
                for (const s of sessions.values()) {
                  if (s.user_id === user_id && s.id !== keepId && !s.revoked_at) { s.revoked_at = revoked_at; ch++; }
                }
                return { meta: { changes: ch } };
              }
              if (q.startsWith("DELETE FROM auth_sessions")) {
                for (const [id, s] of sessions) if (s.user_id === args[0]) sessions.delete(id);
                return { meta: { changes: 1 } };
              }
              if (q.startsWith("DELETE FROM auth_oauth_links")) { links.clear(); return { meta: { changes: 0 } }; }
              if (q.startsWith("DELETE FROM auth_reset_tokens WHERE user_id")) {
                for (const [h, r] of resets) if (r.user_id === args[0]) resets.delete(h);
                return { meta: { changes: 1 } };
              }
              if (q.startsWith("DELETE FROM auth_accounts")) { accounts.delete(args[0]); return { meta: { changes: 1 } }; }
              if (q.startsWith("DELETE FROM users")) { users.delete(args[0]); return { meta: { changes: 1 } }; }
              return { meta: { changes: 0 } };
            },
            async first() {
              if (q.startsWith("SELECT user_id, email_verified FROM auth_accounts WHERE email_lower")) {
                for (const a of accounts.values()) if (a.email_lower === args[0]) return { user_id: a.user_id, email_verified: a.email_verified };
                return null;
              }
              if (q.startsWith("SELECT user_id, email, display_name, email_verified FROM auth_accounts WHERE email_lower")) {
                for (const a of accounts.values()) if (a.email_lower === args[0]) return { user_id: a.user_id, email: a.email, display_name: a.display_name, email_verified: a.email_verified };
                return null;
              }
              if (q.startsWith("SELECT * FROM auth_accounts WHERE email_lower")) {
                for (const a of accounts.values()) if (a.email_lower === args[0]) return { ...a };
                return null;
              }
              if (q.startsWith("SELECT * FROM auth_accounts WHERE user_id")) {
                const a = accounts.get(args[0]);
                return a ? { ...a } : null;
              }
              if (q.startsWith("SELECT * FROM auth_reset_tokens WHERE token_hash")) {
                const r = resets.get(args[0]);
                return r ? { ...r } : null;
              }
              if (q.startsWith("SELECT data FROM users WHERE id")) {
                const u = users.get(args[0]);
                return u ? { data: u.data } : null;
              }
              if (q.startsWith("SELECT id, provider, device_label")) {
                const s = sessions.get(args[0]);
                return s ? { ...s } : null;
              }
              if (q.includes("FROM auth_sessions s JOIN auth_accounts a")) {
                for (const s of sessions.values()) {
                  if (s.token_hash === args[0]) {
                    const a = accounts.get(s.user_id);
                    if (!a) return null;
                    return {
                      id: s.id, user_id: s.user_id, provider: s.provider, device_label: s.device_label,
                      created_at: s.created_at, last_active_at: s.last_active_at, expires_at: s.expires_at, revoked_at: s.revoked_at,
                      email: a.email, email_verified: a.email_verified, display_name: a.display_name,
                      avatar_url: a.avatar_url, bio: a.bio, providers: a.providers, password_hash: a.password_hash,
                      acct_created_at: a.created_at, last_login_at: a.last_login_at
                    };
                  }
                }
                return null;
              }
              return null;
            },
            async all() {
              if (q.includes("FROM auth_sessions WHERE user_id = ?")) {
                const [uid, now] = args;
                const results = Array.from(sessions.values())
                  .filter((s) => s.user_id === uid && !s.revoked_at && s.expires_at > now)
                  .sort((a, b) => b.last_active_at - a.last_active_at);
                return { results };
              }
              return { results: [] };
            }
          };
        },
        async run() { return { meta: { changes: 0 } }; }
      };
    }
  };
}

function makeReq(url, { method = "POST", headers = {} } = {}) {
  return new Request(url, { method, headers });
}

test("PBKDF2 password hashing uses random salt and constant-time verify", async () => {
  const h1 = await hashPassword("Sup3rS3cure!");
  const h2 = await hashPassword("Sup3rS3cure!");
  assert.notEqual(h1, h2);
  assert.match(h1, /^pbkdf2_sha256\$100000\$/);
  assert.equal(await verifyPassword("Sup3rS3cure!", h1), true);
  assert.equal(await verifyPassword("WrongPassword", h1), false);
  assert.equal(await verifyPassword("Sup3rS3cure!", h1.slice(0, -1) + (h1.endsWith("A") ? "B" : "A")), false);
});

test("Email signup fails closed without email provider, then enforces 6-digit OTP + login verification + full lifecycle", async () => {
  resetAuthSchemaCacheForTests();
  const baseUrl = "https://nexus-a1.example.com/api";

  // 1. Fail-closed when RESEND_API_KEY / BREVO_API_KEY is unset
  const noEmailEnv = { DB: makeMemoryDB(), KV: makeMemoryKV(), NEXUS_KV: makeMemoryKV() };
  const blocked = await handleAuthRegister(makeReq(baseUrl), noEmailEnv, {
    name: "Stranger", email: "victim@gmail.com", password: "ValidPassword#9"
  }, "https://nexus-a1.example.com");
  assert.equal(blocked.status, 503);
  assert.equal((await blocked.json()).code, "EMAIL_VERIFICATION_UNAVAILABLE");
  assert.equal(noEmailEnv.DB._accounts.size, 0);

  // 2. Intercept outgoing Resend email
  const sentEmails = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (String(url).includes("api.resend.com")) {
      sentEmails.push(JSON.parse(init.body));
      return new Response(JSON.stringify({ id: "em_1" }), { status: 200 });
    }
    return origFetch(url, init);
  };

  try {
    const env = {
      DB: makeMemoryDB(), KV: makeMemoryKV(), NEXUS_KV: makeMemoryKV(),
      RESEND_API_KEY: "re_test_key", EMAIL_FROM: "NEXUS AI <noreply@nexus.test>"
    };

    // Weak password rejected
    const weak = await handleAuthRegister(makeReq(baseUrl), env, { email: "a@b.co", password: "123" }, "https://nexus-a1.example.com");
    assert.equal(weak.status, 400);

    // Register returns 202 requiresEmailVerification and NO session cookie!
    const regRes = await handleAuthRegister(
      makeReq(baseUrl, { headers: { "User-Agent": "Mozilla/5.0 Chrome/131 Android" } }),
      env,
      { name: "Akhil", email: "Akhil@Example.com", password: "MyStrongPassword#9" },
      "https://nexus-a1.example.com"
    );
    assert.equal(regRes.status, 202);
    assert.equal(regRes.headers.get("Set-Cookie"), null);
    const regData = await regRes.json();
    assert.equal(regData.requiresEmailVerification, true);
    assert.equal(sentEmails.length, 1);

    // Login BEFORE verifying MUST fail with 403 EMAIL_NOT_VERIFIED
    const earlyLogin = await handleAuthLogin(makeReq(baseUrl), env, {
      email: "akhil@example.com", password: "MyStrongPassword#9"
    });
    assert.equal(earlyLogin.status, 403);
    assert.equal((await earlyLogin.json()).code, "EMAIL_NOT_VERIFIED");

    // Extract 6-digit OTP from sent email text
    const otpMatch = sentEmails[0].text.match(/\b(\d{6})\b/);
    assert.ok(otpMatch, "OTP code must be in email body");
    const otpCode = otpMatch[1];

    // Wrong OTP rejected
    const wrongOtp = await handleAuthVerifyEmail(makeReq(baseUrl), env, {
      email: "akhil@example.com", code: otpCode === "000000" ? "111111" : "000000"
    });
    assert.equal(wrongOtp.status, 400);

    // Resend enforces 60s cooldown
    const cdRes = await handleAuthResendVerification(makeReq(baseUrl), env, { email: "akhil@example.com" }, "https://nexus-a1.example.com");
    assert.equal(cdRes.status, 429);

    // Valid OTP verifies email & issues HttpOnly Secure SameSite=Lax cookie
    const vRes = await handleAuthVerifyEmail(
      makeReq(baseUrl, { headers: { "User-Agent": "Mozilla/5.0 Chrome/131 Android" } }),
      env,
      { email: "akhil@example.com", code: otpCode }
    );
    assert.equal(vRes.status, 200);
    const cookieHdr = vRes.headers.get("Set-Cookie") || "";
    assert.match(cookieHdr, /nx_sess=nxs_/);
    assert.match(cookieHdr, /HttpOnly/);
    assert.match(cookieHdr, /Secure/);
    assert.match(cookieHdr, /SameSite=Lax/);
    const vData = await vRes.json();
    assert.equal(vData.user.emailVerified, true);
    const rawToken = vData.sessionToken;

    // Duplicate verified email rejected
    const dup = await handleAuthRegister(makeReq(baseUrl), env, {
      email: "akhil@example.com", password: "AnotherStrongPassword!"
    }, "https://nexus-a1.example.com");
    assert.equal(dup.status, 409);

    // Raw token never stored in D1; only SHA-256 hash
    const savedSess = Array.from(env.DB._sessions.values())[0];
    assert.notEqual(savedSess.token_hash, rawToken);
    assert.equal(savedSess.token_hash, await sha256Hex(rawToken));

    // CSRF guard
    const csrfReq = makeReq(baseUrl, {
      headers: { Cookie: `nx_sess=${encodeURIComponent(rawToken)}`, Origin: "https://evil.example.net" }
    });
    assert.equal((await verifyNexusSession(csrfReq, env))?.csrfBlocked, true);

    const okReq = makeReq(baseUrl, {
      headers: { Cookie: `nx_sess=${encodeURIComponent(rawToken)}`, "X-Nexus-Client": "web" }
    });
    const auth = await verifyNexusSession(okReq, env);
    assert.equal(auth?.authenticated, true);

    // Profile update rejects javascript: avatar URL
    assert.equal((await handleAuthProfileUpdate(env, auth, { avatarUrl: "javascript:alert(1)" })).status, 400);
    assert.equal((await (await handleAuthProfileUpdate(env, auth, { displayName: "Akhil J", bio: "Builder" })).json()).user.displayName, "Akhil J");

    // Second device login + password change revokes other session
    const login2 = await handleAuthLogin(
      makeReq(baseUrl, { headers: { "User-Agent": "Mozilla/5.0 Macintosh Safari/18" } }),
      env,
      { email: "akhil@example.com", password: "MyStrongPassword#9" }
    );
    assert.equal(login2.status, 200);
    assert.equal((await (await handleAuthSessionsList(env, auth)).json()).sessions.length, 2);
    assert.equal((await handleAuthPasswordChange(env, auth, {
      currentPassword: "MyStrongPassword#9", newPassword: "NewUltraPassword#42"
    })).status, 200);
    assert.equal((await (await handleAuthSessionsList(env, auth)).json()).sessions.length, 1);

    // Brute force lockout after 6 failed logins
    for (let i = 0; i < 6; i++) {
      assert.equal((await handleAuthLogin(makeReq(baseUrl, { headers: { "CF-Connecting-IP": "1.2.3.4" } }), env, {
        email: "akhil@example.com", password: "wrong"
      })).status, 401);
    }
    assert.equal((await handleAuthLogin(makeReq(baseUrl, { headers: { "CF-Connecting-IP": "1.2.3.4" } }), env, {
      email: "akhil@example.com", password: "NewUltraPassword#42"
    })).status, 429);

    // Delete account
    assert.equal((await handleAuthAccountDelete(okReq, env, auth, { confirm: "NO", password: "NewUltraPassword#42" })).status, 400);
    assert.equal((await handleAuthAccountDelete(okReq, env, auth, { confirm: "DELETE", password: "wrong" })).status, 401);
    assert.equal((await handleAuthAccountDelete(okReq, env, auth, { confirm: "DELETE", password: "NewUltraPassword#42" })).status, 200);
    assert.equal(env.DB._accounts.size, 0);

    // Forgot password honest 503 when no email provider
    assert.equal((await handleAuthForgotPassword(makeReq(baseUrl), noEmailEnv, { email: "a@b.co" }, "https://nexus-a1.example.com")).status, 503);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("OAuth sign-in uses minimal scopes, PKCE S256 for Google, and keeps dedicated login IDs separate", async () => {
  const env = {
    NEXUS_KV: makeMemoryKV(),
    GOOGLE_CLIENT_ID: "gid", GOOGLE_CLIENT_SECRET: "gsec",
    GITHUB_CLIENT_ID: "ghid", GITHUB_CLIENT_SECRET: "ghsec"
  };
  const gRes = await startOAuthSignIn(makeReq("https://nexus-a1.example.com/auth/google", { method: "GET" }), env, "google", "https://nexus-a1.example.com");
  const gLoc = new URL(gRes.headers.get("Location"));
  assert.equal(gLoc.searchParams.get("scope"), "openid email profile");
  assert.equal(gLoc.searchParams.get("code_challenge_method"), "S256");
  assert.equal(gLoc.searchParams.get("redirect_uri"), "https://nexus-a1.example.com/auth/callback");

  const ghRes = await startOAuthSignIn(makeReq("https://nexus-a1.example.com/auth/github", { method: "GET" }), env, "github", "https://nexus-a1.example.com");
  const ghLoc = new URL(ghRes.headers.get("Location"));
  assert.equal(ghLoc.searchParams.get("scope"), "read:user user:email");
  assert.equal(ghLoc.searchParams.get("redirect_uri"), "https://nexus-a1.example.com/auth/callback");

  const halfDed = await startOAuthSignIn(
    makeReq("https://nexus-a1.example.com/auth/google", { method: "GET" }),
    { ...env, GOOGLE_LOGIN_CLIENT_ID: "login-gid" },
    "google",
    "https://nexus-a1.example.com"
  );
  assert.match(halfDed.headers.get("Location"), /reason=google_not_configured/);

  const fullDed = await startOAuthSignIn(
    makeReq("https://nexus-a1.example.com/auth/google", { method: "GET" }),
    { ...env, GOOGLE_LOGIN_CLIENT_ID: "login-gid", GOOGLE_LOGIN_CLIENT_SECRET: "login-gsec" },
    "google",
    "https://nexus-a1.example.com"
  );
  assert.equal(new URL(fullDed.headers.get("Location")).searchParams.get("client_id"), "login-gid");
});

test("resolveVerifiedAdmin rejects unverified email/password session and allows only verified OAuth admin email", async () => {
  const env = { NEXUS_ADMIN_IDS: "owner@example.com" };
  const req = makeReq("https://nexus-a1.example.com/api");
  const unverified = await resolveVerifiedAdmin(req, env, {
    authenticated: true, method: "nexus_session", email: "owner@example.com", emailVerified: false, verifiedOAuth: false
  });
  assert.equal(unverified.isVerifiedAdmin, false);

  const verified = await resolveVerifiedAdmin(req, env, {
    authenticated: true, method: "nexus_session", email: "owner@example.com", emailVerified: true, verifiedOAuth: true
  });
  assert.equal(verified.isVerifiedAdmin, true);
  assert.equal(verified.method, "nexus_oauth_admin");
});
