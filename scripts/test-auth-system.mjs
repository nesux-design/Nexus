import assert from "node:assert/strict";
import test from "node:test";
import {
  hashPassword,
  verifyPassword,
  sha256Hex,
  resetAuthSchemaCacheForTests,
  handleAuthRegister,
  handleAuthLogin,
  handleAuthMe,
  handleAuthLogout,
  handleAuthSessionsList,
  handleAuthSessionRevoke,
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
  const codes = new Map();

  return {
    _accounts: accounts,
    _sessions: sessions,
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
              if (q.startsWith("DELETE FROM auth_reset_tokens")) { resets.clear(); return { meta: { changes: 0 } }; }
              if (q.startsWith("DELETE FROM auth_accounts")) { accounts.delete(args[0]); return { meta: { changes: 1 } }; }
              if (q.startsWith("DELETE FROM users")) { users.delete(args[0]); return { meta: { changes: 1 } }; }
              return { meta: { changes: 0 } };
            },
            async first() {
              if (q.startsWith("SELECT user_id FROM auth_accounts WHERE email_lower")) {
                for (const a of accounts.values()) if (a.email_lower === args[0]) return { user_id: a.user_id };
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

test("Full auth lifecycle: register, CSRF, sessions, profile, password change, lockout, delete", async () => {
  resetAuthSchemaCacheForTests();
  const env = { DB: makeMemoryDB(), KV: makeMemoryKV(), NEXUS_KV: makeMemoryKV() };
  const baseUrl = "https://nexus-a1.example.com/api";

  // Weak password rejected
  const weak = await handleAuthRegister(makeReq(baseUrl), env, { email: "a@b.co", password: "123" });
  assert.equal(weak.status, 400);

  // Register succeeds with HttpOnly Secure SameSite=Lax cookie
  const regRes = await handleAuthRegister(
    makeReq(baseUrl, { headers: { "User-Agent": "Mozilla/5.0 Chrome/131 Android" } }),
    env,
    { name: "Akhil", email: "Akhil@Example.com", password: "MyStrongPassword#9" }
  );
  assert.equal(regRes.status, 201);
  const cookieHdr = regRes.headers.get("Set-Cookie") || "";
  assert.match(cookieHdr, /nx_sess=nxs_/);
  assert.match(cookieHdr, /HttpOnly/);
  assert.match(cookieHdr, /Secure/);
  assert.match(cookieHdr, /SameSite=Lax/);
  const regData = await regRes.json();
  assert.equal(regData.user.email, "akhil@example.com");
  assert.equal(regData.user.password_hash, undefined);

  // Raw token never stored in D1; only SHA-256 hash
  const rawToken = regData.sessionToken;
  const savedSess = Array.from(env.DB._sessions.values())[0];
  assert.notEqual(savedSess.token_hash, rawToken);
  assert.equal(savedSess.token_hash, await sha256Hex(rawToken));

  // Duplicate email rejected
  const dup = await handleAuthRegister(makeReq(baseUrl), env, { email: "akhil@example.com", password: "AnotherStrongPassword!" });
  assert.equal(dup.status, 409);

  // Cross-origin cookie POST blocked by CSRF guard
  const csrfReq = makeReq(baseUrl, {
    headers: { Cookie: `nx_sess=${encodeURIComponent(rawToken)}`, Origin: "https://evil.example.net" }
  });
  const csrfCheck = await verifyNexusSession(csrfReq, env);
  assert.equal(csrfCheck?.csrfBlocked, true);

  // Same-origin cookie POST with X-Nexus-Client succeeds
  const okReq = makeReq(baseUrl, {
    headers: { Cookie: `nx_sess=${encodeURIComponent(rawToken)}`, "X-Nexus-Client": "web" }
  });
  const auth = await verifyNexusSession(okReq, env);
  assert.equal(auth?.authenticated, true);
  assert.equal(auth?.method, "nexus_session");

  // Profile update rejects javascript: avatar URL
  const badAvatar = await handleAuthProfileUpdate(env, auth, { avatarUrl: "javascript:alert(1)" });
  assert.equal(badAvatar.status, 400);
  const goodProf = await handleAuthProfileUpdate(env, auth, { displayName: "Akhil J", bio: "Builder" });
  assert.equal((await goodProf.json()).user.displayName, "Akhil J");

  // Login from second device + verify session list shows 2
  const login2 = await handleAuthLogin(
    makeReq(baseUrl, { headers: { "User-Agent": "Mozilla/5.0 Macintosh Safari/18" } }),
    env,
    { email: "akhil@example.com", password: "MyStrongPassword#9" }
  );
  assert.equal(login2.status, 200);
  const listRes = await (await handleAuthSessionsList(env, auth)).json();
  assert.equal(listRes.sessions.length, 2);

  // Password change revokes other session
  const pwChg = await handleAuthPasswordChange(env, auth, {
    currentPassword: "MyStrongPassword#9",
    newPassword: "NewUltraPassword#42"
  });
  assert.equal(pwChg.status, 200);
  const listAfter = await (await handleAuthSessionsList(env, auth)).json();
  assert.equal(listAfter.sessions.length, 1);

  // Brute force lockout after 6 failed logins
  for (let i = 0; i < 6; i++) {
    const bad = await handleAuthLogin(makeReq(baseUrl, { headers: { "CF-Connecting-IP": "1.2.3.4" } }), env, {
      email: "akhil@example.com", password: "wrong"
    });
    assert.equal(bad.status, 401);
  }
  const locked = await handleAuthLogin(makeReq(baseUrl, { headers: { "CF-Connecting-IP": "1.2.3.4" } }), env, {
    email: "akhil@example.com", password: "NewUltraPassword#42"
  });
  assert.equal(locked.status, 429);

  // Forgot password reports honest 503 when RESEND_API_KEY is unset
  const forgot = await handleAuthForgotPassword(makeReq(baseUrl), env, { email: "akhil@example.com" }, "https://nexus-a1.example.com");
  assert.equal(forgot.status, 503);

  // Account delete requires DELETE + valid password
  assert.equal((await handleAuthAccountDelete(okReq, env, auth, { confirm: "NO", password: "NewUltraPassword#42" })).status, 400);
  assert.equal((await handleAuthAccountDelete(okReq, env, auth, { confirm: "DELETE", password: "wrong" })).status, 401);
  const delOk = await handleAuthAccountDelete(okReq, env, auth, { confirm: "DELETE", password: "NewUltraPassword#42" });
  assert.equal(delOk.status, 200);
  assert.equal(env.DB._accounts.size, 0);
  assert.equal(env.DB._sessions.size, 0);
});

test("OAuth sign-in uses minimal scopes, PKCE S256 for Google, and reuses /auth/callback", async () => {
  const env = {
    NEXUS_KV: makeMemoryKV(),
    GOOGLE_CLIENT_ID: "gid", GOOGLE_CLIENT_SECRET: "gsec",
    GITHUB_CLIENT_ID: "ghid", GITHUB_CLIENT_SECRET: "ghsec"
  };
  const gRes = await startOAuthSignIn(makeReq("https://nexus-a1.example.com/auth/google", { method: "GET" }), env, "google", "https://nexus-a1.example.com");
  assert.equal(gRes.status, 302);
  const gLoc = new URL(gRes.headers.get("Location"));
  assert.equal(gLoc.searchParams.get("scope"), "openid email profile");
  assert.equal(gLoc.searchParams.get("code_challenge_method"), "S256");
  assert.equal(gLoc.searchParams.get("redirect_uri"), "https://nexus-a1.example.com/auth/callback");

  const ghRes = await startOAuthSignIn(makeReq("https://nexus-a1.example.com/auth/github", { method: "GET" }), env, "github", "https://nexus-a1.example.com");
  assert.equal(ghRes.status, 302);
  const ghLoc = new URL(ghRes.headers.get("Location"));
  assert.equal(ghLoc.searchParams.get("scope"), "read:user user:email");
  assert.equal(ghLoc.searchParams.get("redirect_uri"), "https://nexus-a1.example.com/auth/callback");

  // Dedicated GOOGLE_LOGIN_CLIENT_ID without GOOGLE_LOGIN_CLIENT_SECRET must NOT pair with connector GOOGLE_CLIENT_SECRET
  const halfDed = await startOAuthSignIn(
    makeReq("https://nexus-a1.example.com/auth/google", { method: "GET" }),
    { ...env, GOOGLE_LOGIN_CLIENT_ID: "login-gid" },
    "google",
    "https://nexus-a1.example.com"
  );
  assert.equal(halfDed.status, 302);
  assert.match(halfDed.headers.get("Location"), /reason=google_not_configured/);

  // Both dedicated vars set -> uses login client id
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
