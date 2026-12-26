/**
 * NEXUS AI — First-Party Authentication, Sessions & OAuth Sign-In System
 * Zero external dependencies. Cloudflare Workers + Node 22 WebCrypto compatible.
 * Never calls KV.list(). Never stores plaintext passwords or raw session tokens.
 */

import { constantTimeEqual, errRes, escapeHtml, jsonRes, sanitizeText, uid } from "./utils.js";
import { getEmailProviderSummary, sendEmailWithFailover } from "./email-router.js";

export const SESSION_COOKIE_NAME = "nx_sess";
export const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days
const PBKDF2_ITERATIONS = 100000;
const MAX_LOGIN_ATTEMPTS = 6;
const LOCKOUT_SECONDS = 15 * 60;
const RESET_TTL_MS = 30 * 60 * 1000;
const VERIFY_TTL_MS = 15 * 60 * 1000;
const VERIFY_RESEND_COOLDOWN_SEC = 60;
const MAX_VERIFY_ATTEMPTS = 5;
const OAUTH_HANDOFF_TTL_MS = 60 * 1000;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

let __schemaReady = false;

export async function ensureAuthSchema(db) {
  if (!db || typeof db.prepare !== "function" || __schemaReady) return;
  const stmts = [
    `CREATE TABLE IF NOT EXISTS auth_accounts (
      user_id TEXT PRIMARY KEY,
      email TEXT,
      email_lower TEXT UNIQUE,
      email_verified INTEGER DEFAULT 0,
      password_hash TEXT,
      display_name TEXT,
      avatar_url TEXT,
      bio TEXT,
      providers TEXT DEFAULT '[]',
      created_at INTEGER,
      updated_at INTEGER,
      last_login_at INTEGER
    )`,
    `CREATE TABLE IF NOT EXISTS auth_oauth_links (
      provider TEXT NOT NULL,
      provider_user_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      email TEXT,
      created_at INTEGER,
      PRIMARY KEY (provider, provider_user_id)
    )`,
    `CREATE TABLE IF NOT EXISTS auth_sessions (
      id TEXT PRIMARY KEY,
      token_hash TEXT UNIQUE NOT NULL,
      user_id TEXT NOT NULL,
      provider TEXT DEFAULT 'email',
      device_label TEXT,
      ip_hash TEXT,
      created_at INTEGER,
      last_active_at INTEGER,
      expires_at INTEGER,
      revoked_at INTEGER
    )`,
    `CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions (user_id)`,
    `CREATE TABLE IF NOT EXISTS auth_reset_tokens (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      email_lower TEXT NOT NULL,
      kind TEXT DEFAULT 'reset',
      expires_at INTEGER,
      used_at INTEGER,
      created_at INTEGER
    )`,
    `CREATE TABLE IF NOT EXISTS auth_oauth_codes (
      code_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      session_token TEXT NOT NULL,
      provider TEXT,
      expires_at INTEGER,
      used_at INTEGER,
      created_at INTEGER
    )`
  ];
  for (const sql of stmts) {
    try {
      await db.prepare(sql).run();
    } catch (e) {
      // Allow re-attempt on next call if transient
      console.error("[auth] schema init error:", e?.message || e);
      return;
    }
  }
  __schemaReady = true;
}

export function resetAuthSchemaCacheForTests() {
  __schemaReady = false;
}

// ── Encoding & Crypto Helpers ───────────────────────────────────────────────

function bytesToBase64Url(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(str) {
  const b64 = String(str || "").replace(/-/g, "+").replace(/_/g, "/");
  const pad = b64.length % 4 ? "=".repeat(4 - (b64.length % 4)) : "";
  const bin = atob(b64 + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function sha256Hex(input) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(input ?? "")));
  return bytesToHex(new Uint8Array(buf));
}

export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(String(password)),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: PBKDF2_ITERATIONS, hash: "SHA-256" },
    key,
    256
  );
  return `pbkdf2_sha256$${PBKDF2_ITERATIONS}$${bytesToBase64Url(salt)}$${bytesToBase64Url(new Uint8Array(bits))}`;
}

export async function verifyPassword(password, storedHash) {
  if (!password || typeof storedHash !== "string") return false;
  const parts = storedHash.split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2_sha256") return false;
  const iterations = parseInt(parts[1], 10);
  if (!Number.isFinite(iterations) || iterations < 10000 || iterations > 500000) return false;
  let salt, expected;
  try {
    salt = base64UrlToBytes(parts[2]);
    expected = parts[3];
  } catch {
    return false;
  }
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(String(password)),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
    key,
    256
  );
  const actual = bytesToBase64Url(new Uint8Array(bits));
  return constantTimeEqual(actual, expected);
}

function generateOpaqueToken(prefix = "nxs_") {
  const raw = crypto.getRandomValues(new Uint8Array(32));
  return prefix + bytesToBase64Url(raw);
}

async function createPkcePair() {
  const verifier = bytesToBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  const challenge = bytesToBase64Url(new Uint8Array(digest));
  return { verifier, challenge };
}

// ── Cookie, UA & Validation Helpers ─────────────────────────────────────────

export function parseCookie(request, name = SESSION_COOKIE_NAME) {
  const raw = request.headers.get("Cookie") || "";
  if (!raw) return "";
  const pairs = raw.split(";");
  for (const part of pairs) {
    const idx = part.indexOf("=");
    if (idx < 0) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) return decodeURIComponent(part.slice(idx + 1).trim());
  }
  return "";
}

export function buildSessionCookie(request, token, maxAge = SESSION_TTL_SECONDS) {
  let isHttps = true;
  try {
    isHttps = new URL(request.url).protocol === "https:";
  } catch {}
  const secure = isHttps ? "; Secure" : "";
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly${secure}; SameSite=Lax; Max-Age=${maxAge}`;
}

export function buildClearSessionCookie(request) {
  return buildSessionCookie(request, "", 0);
}

export function isSameOriginSafeForCookie(request) {
  const method = String(request.method || "GET").toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return true;
  const customHdr = request.headers.get("X-Nexus-Client") || "";
  if (customHdr === "web" || customHdr === "android") return true;
  let reqOrigin = "";
  try {
    reqOrigin = new URL(request.url).origin;
  } catch {
    return false;
  }
  const origin = request.headers.get("Origin") || "";
  if (origin) return origin === reqOrigin;
  const referer = request.headers.get("Referer") || "";
  if (referer) {
    try {
      return new URL(referer).origin === reqOrigin;
    } catch {
      return false;
    }
  }
  return false;
}

export function parseDeviceLabel(ua = "") {
  const s = String(ua || "");
  if (!s) return "Unknown device";
  let os = "Device";
  if (/android/i.test(s)) os = "Android";
  else if (/iphone|ipad|ipod/i.test(s)) os = "iOS";
  else if (/mac os x|macintosh/i.test(s)) os = "macOS";
  else if (/windows/i.test(s)) os = "Windows";
  else if (/linux/i.test(s)) os = "Linux";
  let app = "Browser";
  if (/nexus-android|okhttp/i.test(s)) app = "NEXUS Android";
  else if (/edg\//i.test(s)) app = "Edge";
  else if (/chrome|crios/i.test(s)) app = "Chrome";
  else if (/safari/i.test(s) && !/chrome/i.test(s)) app = "Safari";
  else if (/firefox|fxios/i.test(s)) app = "Firefox";
  else if (/curl/i.test(s)) app = "API Client";
  return `${app} · ${os}`;
}

function normalizeEmail(raw) {
  return String(raw || "").trim().toLowerCase();
}

function validatePassword(pw) {
  if (typeof pw !== "string") return "Password is required.";
  if (pw.length < 8) return "Password must be at least 8 characters.";
  if (pw.length > 128) return "Password must be 128 characters or fewer.";
  return null;
}

function sanitizeAvatarUrl(raw) {
  const s = String(raw || "").trim();
  if (!s) return null;
  if (/^https:\/\//i.test(s) && s.length <= 500) return s;
  return null;
}

function parseProviders(raw) {
  if (Array.isArray(raw)) return raw.filter(Boolean);
  try {
    const arr = JSON.parse(raw || "[]");
    return Array.isArray(arr) ? arr.filter(Boolean) : [];
  } catch {
    return [];
  }
}

function safeReturnPath(raw) {
  const s = String(raw || "/app").trim();
  if (s.startsWith("/") && !s.startsWith("//") && !s.includes("\\")) return s.slice(0, 200);
  return "/app";
}

export function resolveGoogleLoginCreds(env) {
  if (env?.GOOGLE_LOGIN_CLIENT_ID || env?.GOOGLE_LOGIN_CLIENT_SECRET) {
    return {
      clientId: String(env.GOOGLE_LOGIN_CLIENT_ID || "").trim(),
      clientSecret: String(env.GOOGLE_LOGIN_CLIENT_SECRET || "").trim(),
      usingDedicated: true
    };
  }
  return {
    clientId: String(env?.GOOGLE_CLIENT_ID || "").trim(),
    clientSecret: String(env?.GOOGLE_CLIENT_SECRET || "").trim(),
    usingDedicated: false
  };
}

export function resolveGitHubLoginCreds(env) {
  if (env?.GITHUB_LOGIN_CLIENT_ID || env?.GITHUB_LOGIN_CLIENT_SECRET) {
    return {
      clientId: String(env.GITHUB_LOGIN_CLIENT_ID || "").trim(),
      clientSecret: String(env.GITHUB_LOGIN_CLIENT_SECRET || "").trim(),
      usingDedicated: true
    };
  }
  return {
    clientId: String(env?.GITHUB_CLIENT_ID || "").trim(),
    clientSecret: String(env?.GITHUB_CLIENT_SECRET || "").trim(),
    usingDedicated: false
  };
}

function generate6DigitOtp() {
  const arr = new Uint32Array(1);
  while (true) {
    crypto.getRandomValues(arr);
    if (arr[0] < 4294000000) return String(arr[0] % 1000000).padStart(6, "0");
  }
}

export function getEmailProviderConfig(env) {
  return getEmailProviderSummary(env);
}

export async function sendAuthEmail(env, payload) {
  return await sendEmailWithFailover(env, payload);
}

async function issueEmailVerification(request, env, acct, workerUrl) {
  const emailLower = normalizeEmail(acct.email);
  const now = Date.now();
  const expiresAt = now + VERIFY_TTL_MS;
  // Invalidate prior unused verification codes/links for this user
  await env.DB.prepare(
    "UPDATE auth_reset_tokens SET used_at = ? WHERE user_id = ? AND kind IN ('verify_otp', 'verify_link') AND used_at IS NULL"
  ).bind(now, acct.user_id).run().catch(() => {});

  const otpCode = generate6DigitOtp();
  const rawLinkToken = generateOpaqueToken("nxv_");
  const otpHash = await sha256Hex(`${emailLower}|${otpCode}`);
  const linkHash = await sha256Hex(rawLinkToken);

  await env.DB.prepare(
    "INSERT INTO auth_reset_tokens (token_hash, user_id, email_lower, kind, expires_at, used_at, created_at) VALUES (?, ?, ?, 'verify_otp', ?, NULL, ?)"
  ).bind(otpHash, acct.user_id, emailLower, expiresAt, now).run();
  await env.DB.prepare(
    "INSERT INTO auth_reset_tokens (token_hash, user_id, email_lower, kind, expires_at, used_at, created_at) VALUES (?, ?, ?, 'verify_link', ?, NULL, ?)"
  ).bind(linkHash, acct.user_id, emailLower, expiresAt, now).run();

  const base = workerUrl || new URL(request.url).origin;
  const verifyLink = `${base}/app?verify=${encodeURIComponent(rawLinkToken)}`;
  const safeName = escapeHtml(acct.display_name || "there");
  const spacedOtp = `${otpCode.slice(0, 3)} ${otpCode.slice(3)}`;
  const html = `<div style="font-family:system-ui,-apple-system,sans-serif;max-width:480px;margin:0 auto;padding:28px 24px;background:#121215;color:#f4f4f5;border-radius:16px;border:1px solid rgba(255,255,255,0.1)">
    <div style="font-size:16px;font-weight:700;letter-spacing:-0.02em;margin-bottom:18px">NEXUS <span style="color:#d97757">Studio</span></div>
    <h2 style="margin:0 0 8px;font-size:20px">Verify your email address</h2>
    <p style="margin:0 0 18px;color:#a1a1aa;font-size:14px;line-height:1.5">Hi ${safeName}, enter this 6-digit code to activate your NEXUS account:</p>
    <div style="font-size:32px;font-weight:700;letter-spacing:0.22em;text-align:center;padding:16px;background:#1d1d22;border:1px solid rgba(217,119,87,0.35);border-radius:12px;color:#f4f4f5;margin-bottom:18px">${spacedOtp}</div>
    <p style="margin:0 0 16px;color:#a1a1aa;font-size:13px">Or tap the button below to verify directly:</p>
    <a href="${verifyLink}" style="display:inline-block;padding:11px 20px;border-radius:10px;background:#f4f4f5;color:#0c0c0e;font-weight:600;font-size:14px;text-decoration:none">Verify Email Address</a>
    <p style="margin:20px 0 0;color:#71717a;font-size:12px;line-height:1.5">This code and link expire in 15 minutes. If you didn't sign up for NEXUS, you can safely ignore this email.</p>
  </div>`;
  const text = `Hi ${acct.display_name || "there"},

Your NEXUS verification code is: ${otpCode}
Or open this link: ${verifyLink}

Expires in 15 minutes.`;
  return await sendAuthEmail(env, { to: acct.email, subject: `${otpCode} is your NEXUS verification code`, html, text });
}

export function getAuthPublicConfig(env) {
  const gCreds = resolveGoogleLoginCreds(env);
  const ghCreds = resolveGitHubLoginCreds(env);
  const emailCfg = getEmailProviderConfig(env);
  return {
    emailPassword: true,
    emailVerify: emailCfg.configured,
    emailReset: emailCfg.configured,
    emailProvider: emailCfg.provider,
    emailProviders: emailCfg.providers || [],
    emailProviderCount: emailCfg.count || 0,
    google: !!(gCreds.clientId && gCreds.clientSecret),
    github: !!(ghCreds.clientId && ghCreds.clientSecret),
    supabase: !!(env?.SUPABASE_URL && (env?.SUPABASE_ANON_KEY || env?.SUPABASE_SERVICE_ROLE_KEY)),
    guestAllowed: true,
    minPasswordLength: 8
  };
}

function formatPublicUser(acct, userRow = null) {
  if (!acct) return null;
  const providers = parseProviders(acct.providers);
  return {
    id: acct.user_id,
    email: acct.email || null,
    emailVerified: !!acct.email_verified,
    displayName: acct.display_name || (acct.email ? acct.email.split("@")[0] : "NEXUS User"),
    avatarUrl: acct.avatar_url || null,
    bio: acct.bio || "",
    providers,
    hasPassword: !!acct.password_hash,
    plan: userRow?.plan || "free",
    isPremium: !!userRow?.isPremium,
    createdAt: acct.created_at || null,
    lastLoginAt: acct.last_login_at || null
  };
}

// ── Rate Limiting / Lockout (Zero KV.list()) ────────────────────────────────

async function getAuthLockout(env, keySuffix) {
  if (!env?.KV) return { locked: false };
  const rec = await env.KV.get(`auth_rl:${keySuffix}`, { type: "json" }).catch(() => null);
  if (rec?.lockedUntil && Number(rec.lockedUntil) > Date.now()) {
    return { locked: true, retryAfter: Math.ceil((Number(rec.lockedUntil) - Date.now()) / 1000) };
  }
  return { locked: false };
}

async function recordAuthFailure(env, keySuffix) {
  if (!env?.KV) return { locked: false };
  const key = `auth_rl:${keySuffix}`;
  const prev = (await env.KV.get(key, { type: "json" }).catch(() => null)) || { attempts: 0 };
  const attempts = Number(prev.attempts || 0) + 1;
  const lockedUntil = attempts >= MAX_LOGIN_ATTEMPTS ? Date.now() + LOCKOUT_SECONDS * 1000 : null;
  await env.KV.put(key, JSON.stringify({ attempts, lockedUntil }), { expirationTtl: LOCKOUT_SECONDS * 2 }).catch(() => {});
  return { attempts, locked: !!lockedUntil, retryAfter: lockedUntil ? LOCKOUT_SECONDS : 0 };
}

async function clearAuthFailure(env, keySuffix) {
  if (env?.KV) await env.KV.delete(`auth_rl:${keySuffix}`).catch(() => {});
}

// ── Session Management ──────────────────────────────────────────────────────

async function ensureUserRow(db, userId) {
  const existing = await db.prepare("SELECT data FROM users WHERE id = ?").bind(userId).first().catch(() => null);
  if (existing?.data) {
    try {
      return JSON.parse(existing.data);
    } catch {}
  }
  const now = Date.now();
  const newUser = {
    id: userId,
    isPremium: false,
    isAdmin: false,
    plan: "free",
    premiumExpiry: null,
    paidFeatures: {},
    dailyUsage: { chat: 0, image: 0, voice: 0, search: 0 },
    preferences: { language: "en", theme: "dark", notifications: true },
    createdAt: now
  };
  await db.prepare("INSERT OR IGNORE INTO users (id, data, updated_at) VALUES (?, ?, ?)")
    .bind(userId, JSON.stringify(newUser), now)
    .run()
    .catch(() => {});
  return newUser;
}

export async function createSession(env, request, userId, provider = "email") {
  await ensureAuthSchema(env.DB);
  const rawToken = generateOpaqueToken("nxs_");
  const tokenHash = await sha256Hex(rawToken);
  const sessionId = uid("sess");
  const now = Date.now();
  const expiresAt = now + SESSION_TTL_SECONDS * 1000;
  const ip = request.headers.get("CF-Connecting-IP") || "local";
  const ipHash = (await sha256Hex(ip + "|nx-ip")).slice(0, 16);
  const deviceLabel = parseDeviceLabel(request.headers.get("User-Agent") || "");
  await env.DB.prepare(
    `INSERT INTO auth_sessions (id, token_hash, user_id, provider, device_label, ip_hash, created_at, last_active_at, expires_at, revoked_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
  ).bind(sessionId, tokenHash, userId, provider, deviceLabel, ipHash, now, now, expiresAt).run();
  return {
    token: rawToken,
    session: {
      id: sessionId,
      provider,
      deviceLabel,
      createdAt: now,
      lastActiveAt: now,
      expiresAt
    }
  };
}

export async function verifyNexusSession(request, env) {
  if (!env?.DB) return null;
  const authHeader = request.headers.get("Authorization") || "";
  let token = "";
  let source = "";
  if (authHeader.startsWith("Bearer nxs_")) {
    token = authHeader.slice(7).trim();
    source = "bearer";
  } else {
    const cookieTok = parseCookie(request, SESSION_COOKIE_NAME);
    if (cookieTok && cookieTok.startsWith("nxs_")) {
      token = cookieTok;
      source = "cookie";
    }
  }
  if (!token || token.length < 24 || token.length > 160) return null;
  if (source === "cookie" && !isSameOriginSafeForCookie(request)) {
    return { csrfBlocked: true };
  }
  await ensureAuthSchema(env.DB);
  const tokenHash = await sha256Hex(token);
  const row = await env.DB.prepare(
    `SELECT s.id, s.user_id, s.provider, s.device_label, s.created_at, s.last_active_at, s.expires_at, s.revoked_at,
            a.email, a.email_verified, a.display_name, a.avatar_url, a.bio, a.providers, a.password_hash, a.created_at AS acct_created_at, a.last_login_at
     FROM auth_sessions s
     JOIN auth_accounts a ON a.user_id = s.user_id
     WHERE s.token_hash = ?`
  ).bind(tokenHash).first().catch(() => null);
  if (!row || row.revoked_at || Number(row.expires_at) < Date.now()) return null;

  // Throttle last_active_at DB writes to at most once every 5 minutes
  const now = Date.now();
  if (now - Number(row.last_active_at || 0) > 5 * 60 * 1000) {
    env.DB.prepare("UPDATE auth_sessions SET last_active_at = ? WHERE id = ?")
      .bind(now, row.id)
      .run()
      .catch(() => {});
  }

  const userRow = await ensureUserRow(env.DB, row.user_id);
  const userObj = formatPublicUser({
    user_id: row.user_id,
    email: row.email,
    email_verified: row.email_verified,
    display_name: row.display_name,
    avatar_url: row.avatar_url,
    bio: row.bio,
    providers: row.providers,
    password_hash: row.password_hash,
    created_at: row.acct_created_at,
    last_login_at: row.last_login_at
  }, userRow);
  const isPremium = !!(userRow?.isPremium && (!userRow.premiumExpiry || Number(userRow.premiumExpiry) > now));
  return {
    authenticated: true,
    method: "nexus_session",
    sessionSource: source,
    sessionId: row.id,
    sessionProvider: row.provider || "email",
    userId: row.user_id,
    email: row.email || null,
    emailVerified: !!row.email_verified,
    verifiedOAuth: row.provider === "google" || row.provider === "github",
    userData: userObj,
    isPremium,
    plan: isPremium ? (userRow?.plan || "go") : "free",
    premiumExpiry: userRow?.premiumExpiry || null,
    token
  };
}

// ── Account API Actions ─────────────────────────────────────────────────────

export async function handleAuthRegister(request, env, body, workerUrl) {
  if (!env?.DB) return errRes("DB_UNAVAILABLE", "Database binding not available.", 503);
  if (!getEmailProviderConfig(env).configured) {
    return errRes(
      "EMAIL_VERIFICATION_UNAVAILABLE",
      "Email sign-up requires email verification to be enabled (add EMAIL_FROM + any provider key (RESEND_API_KEY, ZEPTOMAIL_API_KEY, BREVO_API_KEY, MAILTRAP_API_KEY, MAILJET_API_KEY+SECRET, or MAILGUN_API_KEY+DOMAIN)). Please use Google or GitHub sign-in right now.",
      503
    );
  }
  await ensureAuthSchema(env.DB);
  const ip = request.headers.get("CF-Connecting-IP") || "local";
  const lk = await getAuthLockout(env, `reg:${ip}`);
  if (lk.locked) return errRes("AUTH_LOCKED", `Too many attempts. Try again in ${lk.retryAfter}s.`, 429);

  const email = normalizeEmail(body?.email);
  if (!EMAIL_RE.test(email)) return errRes("INVALID_EMAIL", "Please enter a valid email address.", 400);
  const pwErr = validatePassword(body?.password);
  if (pwErr) return errRes("WEAK_PASSWORD", pwErr, 400);
  const displayName = sanitizeText(body?.name || body?.displayName || email.split("@")[0], 80);

  const existing = await env.DB.prepare("SELECT user_id, email_verified FROM auth_accounts WHERE email_lower = ?").bind(email).first().catch(() => null);
  if (existing) {
    await recordAuthFailure(env, `reg:${ip}`);
    if (!existing.email_verified) {
      return errRes(
        "EMAIL_EXISTS_UNVERIFIED",
        "This email is already registered but not verified yet. Enter your verification code or resend a new one.",
        409,
        { requiresEmailVerification: true, email }
      );
    }
    return errRes("EMAIL_EXISTS", "An account with this email already exists. Try signing in instead.", 409);
  }

  const userId = `usr_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const passwordHash = await hashPassword(body.password);
  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO auth_accounts (user_id, email, email_lower, email_verified, password_hash, display_name, avatar_url, bio, providers, created_at, updated_at, last_login_at)
     VALUES (?, ?, ?, 0, ?, ?, NULL, '', '["email"]', ?, ?, ?)`
  ).bind(userId, email, email, passwordHash, displayName, now, now, now).run();

  const sent = await issueEmailVerification(request, env, { user_id: userId, email, display_name: displayName }, workerUrl);
  if (!sent.ok) {
    // Roll back unverified row so users are never stranded
    await env.DB.prepare("DELETE FROM auth_reset_tokens WHERE user_id = ?").bind(userId).run().catch(() => {});
    await env.DB.prepare("DELETE FROM auth_accounts WHERE user_id = ?").bind(userId).run().catch(() => {});
    return errRes("EMAIL_SEND_FAILED", sent.error || "Could not send verification email.", 502);
  }

  if (env?.KV) {
    const emailHash = (await sha256Hex(email)).slice(0, 20);
    await env.KV.put(`verify_cd:${emailHash}`, String(Date.now() + VERIFY_RESEND_COOLDOWN_SEC * 1000), { expirationTtl: VERIFY_RESEND_COOLDOWN_SEC + 10 }).catch(() => {});
  }

  return jsonRes(
    {
      success: true,
      action: "auth_register",
      requiresEmailVerification: true,
      email,
      resendCooldownSec: VERIFY_RESEND_COOLDOWN_SEC,
      message: "We sent a 6-digit code and verification link to your email.",
      schemaVersion: 2
    },
    202
  );
}

export async function handleAuthLogin(request, env, body) {
  if (!env?.DB) return errRes("DB_UNAVAILABLE", "Database binding not available.", 503);
  await ensureAuthSchema(env.DB);
  const ip = request.headers.get("CF-Connecting-IP") || "local";
  const email = normalizeEmail(body?.email);
  if (!EMAIL_RE.test(email) || typeof body?.password !== "string" || !body.password) {
    return errRes("INVALID_CREDENTIALS", "Enter a valid email and password.", 400);
  }

  const emailHash = (await sha256Hex(email)).slice(0, 20);
  const [ipLock, emLock] = await Promise.all([
    getAuthLockout(env, `ip:${ip}`),
    getAuthLockout(env, `em:${emailHash}`)
  ]);
  if (ipLock.locked || emLock.locked) {
    const retry = Math.max(ipLock.retryAfter || 0, emLock.retryAfter || 0);
    return errRes("AUTH_LOCKED", `Too many failed sign-in attempts. Try again in ${Math.ceil(retry / 60)} min.`, 429, { retryAfter: retry });
  }

  const acct = await env.DB.prepare("SELECT * FROM auth_accounts WHERE email_lower = ?").bind(email).first().catch(() => null);
  if (!acct) {
    await Promise.all([recordAuthFailure(env, `ip:${ip}`), recordAuthFailure(env, `em:${emailHash}`)]);
    return errRes("INVALID_CREDENTIALS", "Incorrect email or password.", 401);
  }
  if (!acct.password_hash) {
    const provs = parseProviders(acct.providers).filter((p) => p !== "email");
    const hint = provs.length ? ` This account uses ${provs.join(" / ")} sign-in.` : "";
    return errRes("OAUTH_ONLY_ACCOUNT", `No password is set for this account.${hint}`, 401);
  }

  const ok = await verifyPassword(body.password, acct.password_hash);
  if (!ok) {
    await Promise.all([recordAuthFailure(env, `ip:${ip}`), recordAuthFailure(env, `em:${emailHash}`)]);
    return errRes("INVALID_CREDENTIALS", "Incorrect email or password.", 401);
  }

  await Promise.all([clearAuthFailure(env, `ip:${ip}`), clearAuthFailure(env, `em:${emailHash}`)]);
  if (!acct.email_verified) {
    return errRes(
      "EMAIL_NOT_VERIFIED",
      "Please verify your email address before signing in. Check your inbox for the verification code or link.",
      403,
      {
        requiresEmailVerification: true,
        email: acct.email,
        emailVerifyEnabled: getEmailProviderConfig(env).configured
      }
    );
  }
  const now = Date.now();
  await env.DB.prepare("UPDATE auth_accounts SET last_login_at = ?, updated_at = ? WHERE user_id = ?").bind(now, now, acct.user_id).run().catch(() => {});
  const userRow = await ensureUserRow(env.DB, acct.user_id);
  const { token, session } = await createSession(env, request, acct.user_id, "email");
  return jsonRes(
    {
      success: true,
      action: "auth_login",
      user: formatPublicUser({ ...acct, last_login_at: now }, userRow),
      session,
      sessionToken: token,
      schemaVersion: 2
    },
    200,
    { "Set-Cookie": buildSessionCookie(request, token) }
  );
}

export async function handleAuthMe(env, auth) {
  if (!auth?.authenticated || (auth.method !== "nexus_session" && auth.method !== "supabase_jwt")) {
    return jsonRes({
      success: true,
      action: "auth_me",
      authenticated: false,
      method: auth?.method || "anonymous",
      user: null,
      session: null,
      isVerifiedAdmin: !!auth?.isVerifiedAdmin,
      config: getAuthPublicConfig(env),
      schemaVersion: 2
    });
  }
  let user = auth.userData || null;
  let session = null;
  if (auth.method === "nexus_session" && env?.DB) {
    await ensureAuthSchema(env.DB);
    const [acct, userRow, sRow] = await Promise.all([
      env.DB.prepare("SELECT * FROM auth_accounts WHERE user_id = ?").bind(auth.userId).first().catch(() => null),
      ensureUserRow(env.DB, auth.userId),
      auth.sessionId ? env.DB.prepare("SELECT id, provider, device_label, created_at, last_active_at, expires_at FROM auth_sessions WHERE id = ?").bind(auth.sessionId).first().catch(() => null) : null
    ]);
    if (acct) user = formatPublicUser(acct, userRow);
    if (sRow) {
      session = {
        id: sRow.id,
        provider: sRow.provider,
        deviceLabel: sRow.device_label,
        createdAt: sRow.created_at,
        lastActiveAt: sRow.last_active_at,
        expiresAt: sRow.expires_at,
        isCurrent: true
      };
    }
  } else if (auth.method === "supabase_jwt") {
    user = {
      id: auth.userId,
      email: auth.email || null,
      emailVerified: true,
      displayName: auth.userData?.name || (auth.email ? auth.email.split("@")[0] : "NEXUS User"),
      avatarUrl: auth.userData?.avatar_url || null,
      bio: "",
      providers: ["supabase"],
      hasPassword: false,
      plan: auth.plan || "free",
      isPremium: !!auth.isPremium
    };
  }
  return jsonRes({
    success: true,
    action: "auth_me",
    authenticated: true,
    method: auth.method,
    user,
    session,
    isVerifiedAdmin: !!auth.isVerifiedAdmin,
    config: getAuthPublicConfig(env),
    schemaVersion: 2
  });
}

export async function handleAuthLogout(request, env, auth) {
  if (env?.DB && auth?.method === "nexus_session" && auth?.sessionId) {
    await ensureAuthSchema(env.DB);
    await env.DB.prepare("UPDATE auth_sessions SET revoked_at = ? WHERE id = ? AND user_id = ?")
      .bind(Date.now(), auth.sessionId, auth.userId)
      .run()
      .catch(() => {});
  } else if (env?.DB) {
    const raw = parseCookie(request, SESSION_COOKIE_NAME);
    if (raw.startsWith("nxs_")) {
      await ensureAuthSchema(env.DB);
      const hash = await sha256Hex(raw);
      await env.DB.prepare("UPDATE auth_sessions SET revoked_at = ? WHERE token_hash = ?")
        .bind(Date.now(), hash)
        .run()
        .catch(() => {});
    }
  }
  return jsonRes(
    { success: true, action: "auth_logout", loggedOut: true, schemaVersion: 2 },
    200,
    { "Set-Cookie": buildClearSessionCookie(request) }
  );
}

export async function handleAuthLogoutAll(request, env, auth, body) {
  if (!auth?.authenticated || auth.method !== "nexus_session") {
    return errRes("AUTH_REQUIRED", "Sign in required.", 401);
  }
  await ensureAuthSchema(env.DB);
  const keepCurrent = body?.keepCurrent !== false;
  const now = Date.now();
  if (keepCurrent && auth.sessionId) {
    await env.DB.prepare("UPDATE auth_sessions SET revoked_at = ? WHERE user_id = ? AND id != ? AND revoked_at IS NULL")
      .bind(now, auth.userId, auth.sessionId)
      .run();
  } else {
    await env.DB.prepare("UPDATE auth_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL")
      .bind(now, auth.userId)
      .run();
  }
  const extra = keepCurrent ? {} : { "Set-Cookie": buildClearSessionCookie(request) };
  return jsonRes({ success: true, action: "auth_logout_all", keepCurrent, schemaVersion: 2 }, 200, extra);
}

export async function handleAuthSessionsList(env, auth) {
  if (!auth?.authenticated || auth.method !== "nexus_session") {
    return errRes("AUTH_REQUIRED", "Sign in required to manage active sessions.", 401);
  }
  await ensureAuthSchema(env.DB);
  const res = await env.DB.prepare(
    `SELECT id, provider, device_label, created_at, last_active_at, expires_at
     FROM auth_sessions
     WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?
     ORDER BY last_active_at DESC LIMIT 30`
  ).bind(auth.userId, Date.now()).all();
  const sessions = (res?.results || []).map((r) => ({
    id: r.id,
    provider: r.provider || "email",
    deviceLabel: r.device_label || "Device",
    createdAt: r.created_at,
    lastActiveAt: r.last_active_at,
    expiresAt: r.expires_at,
    isCurrent: r.id === auth.sessionId
  }));
  return jsonRes({ success: true, action: "auth_sessions_list", sessions, schemaVersion: 2 });
}

export async function handleAuthSessionRevoke(request, env, auth, body) {
  if (!auth?.authenticated || auth.method !== "nexus_session") {
    return errRes("AUTH_REQUIRED", "Sign in required.", 401);
  }
  const targetId = sanitizeText(body?.sessionId || "", 80);
  if (!targetId) return errRes("SESSION_ID_REQUIRED", "sessionId is required.", 400);
  await ensureAuthSchema(env.DB);
  const res = await env.DB.prepare("UPDATE auth_sessions SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL")
    .bind(Date.now(), targetId, auth.userId)
    .run();
  const isCurrent = targetId === auth.sessionId;
  const extra = isCurrent ? { "Set-Cookie": buildClearSessionCookie(request) } : {};
  return jsonRes({
    success: true,
    action: "auth_session_revoke",
    revoked: targetId,
    revokedCurrent: isCurrent,
    changed: res?.meta?.changes ?? 0,
    schemaVersion: 2
  }, 200, extra);
}

export async function handleAuthProfileUpdate(env, auth, body) {
  if (!auth?.authenticated || auth.method !== "nexus_session") {
    return errRes("AUTH_REQUIRED", "Sign in required to edit profile.", 401);
  }
  await ensureAuthSchema(env.DB);
  const acct = await env.DB.prepare("SELECT * FROM auth_accounts WHERE user_id = ?").bind(auth.userId).first();
  if (!acct) return errRes("NOT_FOUND", "Account not found.", 404);
  const displayName = body?.displayName !== undefined ? sanitizeText(body.displayName, 80) : acct.display_name;
  const bio = body?.bio !== undefined ? sanitizeText(body.bio, 240) : (acct.bio || "");
  const avatarUrl = body?.avatarUrl !== undefined ? (body.avatarUrl ? sanitizeAvatarUrl(body.avatarUrl) : null) : acct.avatar_url;
  if (body?.avatarUrl && !avatarUrl) {
    return errRes("INVALID_AVATAR", "Avatar URL must use https://.", 400);
  }
  const now = Date.now();
  await env.DB.prepare(
    "UPDATE auth_accounts SET display_name = ?, bio = ?, avatar_url = ?, updated_at = ? WHERE user_id = ?"
  ).bind(displayName || acct.display_name, bio, avatarUrl, now, auth.userId).run();
  const userRow = await ensureUserRow(env.DB, auth.userId);
  return jsonRes({
    success: true,
    action: "auth_profile_update",
    user: formatPublicUser({ ...acct, display_name: displayName || acct.display_name, bio, avatar_url: avatarUrl }, userRow),
    schemaVersion: 2
  });
}

export async function handleAuthPasswordChange(env, auth, body) {
  if (!auth?.authenticated || auth.method !== "nexus_session") {
    return errRes("AUTH_REQUIRED", "Sign in required.", 401);
  }
  await ensureAuthSchema(env.DB);
  const acct = await env.DB.prepare("SELECT * FROM auth_accounts WHERE user_id = ?").bind(auth.userId).first();
  if (!acct) return errRes("NOT_FOUND", "Account not found.", 404);
  if (acct.password_hash) {
    const ok = await verifyPassword(String(body?.currentPassword || ""), acct.password_hash);
    if (!ok) return errRes("INVALID_PASSWORD", "Current password is incorrect.", 401);
  }
  const pwErr = validatePassword(body?.newPassword);
  if (pwErr) return errRes("WEAK_PASSWORD", pwErr, 400);
  const newHash = await hashPassword(body.newPassword);
  const providers = Array.from(new Set([...parseProviders(acct.providers), "email"]));
  const now = Date.now();
  await env.DB.prepare("UPDATE auth_accounts SET password_hash = ?, providers = ?, updated_at = ? WHERE user_id = ?")
    .bind(newHash, JSON.stringify(providers), now, auth.userId)
    .run();
  // Revoke other devices on password change
  if (auth.sessionId) {
    await env.DB.prepare("UPDATE auth_sessions SET revoked_at = ? WHERE user_id = ? AND id != ? AND revoked_at IS NULL")
      .bind(now, auth.userId, auth.sessionId)
      .run()
      .catch(() => {});
  }
  return jsonRes({ success: true, action: "auth_password_change", hasPassword: true, otherSessionsRevoked: true, schemaVersion: 2 });
}

export async function handleAuthVerifyEmail(request, env, body) {
  if (!env?.DB) return errRes("DB_UNAVAILABLE", "Database unavailable.", 503);
  await ensureAuthSchema(env.DB);
  const rawToken = String(body?.token || "").trim();
  const email = normalizeEmail(body?.email);
  const code = String(body?.code || "").replace(/\D/g, "");
  let row = null;

  if (rawToken) {
    if (!rawToken.startsWith("nxv_")) return errRes("INVALID_TOKEN", "Invalid verification link.", 400);
    const tokenHash = await sha256Hex(rawToken);
    row = await env.DB.prepare("SELECT * FROM auth_reset_tokens WHERE token_hash = ?").bind(tokenHash).first().catch(() => null);
    if (!row || row.kind !== "verify_link" || row.used_at || Number(row.expires_at) < Date.now()) {
      return errRes("INVALID_TOKEN", "This verification link is invalid or has expired.", 400);
    }
  } else {
    if (!EMAIL_RE.test(email) || code.length !== 6) {
      return errRes("INVALID_CODE", "Enter your email and the 6-digit verification code.", 400);
    }
    const emailHash = (await sha256Hex(email)).slice(0, 20);
    const lk = await getAuthLockout(env, `vrf:${emailHash}`);
    if (lk.locked) {
      return errRes("VERIFY_LOCKED", "Too many wrong codes. Request a new verification code.", 429);
    }
    const otpHash = await sha256Hex(`${email}|${code}`);
    row = await env.DB.prepare("SELECT * FROM auth_reset_tokens WHERE token_hash = ?").bind(otpHash).first().catch(() => null);
    if (!row || row.kind !== "verify_otp" || row.used_at || Number(row.expires_at) < Date.now()) {
      const f = await recordAuthFailure(env, `vrf:${emailHash}`);
      if (f.attempts >= MAX_VERIFY_ATTEMPTS) {
        await env.DB.prepare(
          "UPDATE auth_reset_tokens SET used_at = ? WHERE email_lower = ? AND kind IN ('verify_otp', 'verify_link') AND used_at IS NULL"
        ).bind(Date.now(), email).run().catch(() => {});
        return errRes("VERIFY_LOCKED", "Too many wrong codes. Please request a fresh verification code.", 429);
      }
      return errRes("INVALID_CODE", "Incorrect or expired 6-digit code.", 400);
    }
    await clearAuthFailure(env, `vrf:${emailHash}`);
  }

  const now = Date.now();
  const acct = await env.DB.prepare("SELECT * FROM auth_accounts WHERE user_id = ?").bind(row.user_id).first();
  if (!acct) return errRes("NOT_FOUND", "Account not found.", 404);

  // Mark all pending verification codes/links used & flip email_verified = 1
  await env.DB.prepare(
    "UPDATE auth_reset_tokens SET used_at = ? WHERE user_id = ? AND kind IN ('verify_otp', 'verify_link') AND used_at IS NULL"
  ).bind(now, row.user_id).run();
  await env.DB.prepare("UPDATE auth_accounts SET email_verified = 1, last_login_at = ?, updated_at = ? WHERE user_id = ?")
    .bind(now, now, row.user_id).run();

  const userRow = await ensureUserRow(env.DB, row.user_id);
  const { token, session } = await createSession(env, request, row.user_id, "email");
  return jsonRes(
    {
      success: true,
      action: "auth_verify_email",
      user: formatPublicUser({ ...acct, email_verified: 1, last_login_at: now }, userRow),
      session,
      sessionToken: token,
      schemaVersion: 2
    },
    200,
    { "Set-Cookie": buildSessionCookie(request, token) }
  );
}

export async function handleAuthResendVerification(request, env, body, workerUrl) {
  if (!env?.DB) return errRes("DB_UNAVAILABLE", "Database unavailable.", 503);
  if (!getEmailProviderConfig(env).configured) {
    return errRes(
      "EMAIL_VERIFICATION_UNAVAILABLE",
      "Email verification requires RESEND_API_KEY or BREVO_API_KEY + EMAIL_FROM in Cloudflare secrets.",
      503
    );
  }
  await ensureAuthSchema(env.DB);
  const email = normalizeEmail(body?.email);
  if (!EMAIL_RE.test(email)) return errRes("INVALID_EMAIL", "Enter a valid email address.", 400);
  const emailHash = (await sha256Hex(email)).slice(0, 20);
  if (env?.KV) {
    const until = Number(await env.KV.get(`verify_cd:${emailHash}`).catch(() => "0")) || 0;
    if (until > Date.now()) {
      const retryAfter = Math.ceil((until - Date.now()) / 1000);
      return errRes("RESEND_COOLDOWN", `Please wait ${retryAfter}s before requesting another code.`, 429, { retryAfter });
    }
  }
  const acct = await env.DB.prepare("SELECT user_id, email, display_name, email_verified FROM auth_accounts WHERE email_lower = ?").bind(email).first().catch(() => null);
  if (acct && !acct.email_verified) {
    const sent = await issueEmailVerification(request, env, acct, workerUrl);
    if (!sent.ok) return errRes("EMAIL_SEND_FAILED", sent.error || "Could not send verification email.", 502);
    await clearAuthFailure(env, `vrf:${emailHash}`);
    if (env?.KV) {
      await env.KV.put(`verify_cd:${emailHash}`, String(Date.now() + VERIFY_RESEND_COOLDOWN_SEC * 1000), { expirationTtl: VERIFY_RESEND_COOLDOWN_SEC + 10 }).catch(() => {});
    }
  }
  return jsonRes({
    success: true,
    action: "auth_resend_verification",
    resendCooldownSec: VERIFY_RESEND_COOLDOWN_SEC,
    message: "If that email is registered and unverified, a fresh 6-digit code and link have been sent.",
    schemaVersion: 2
  });
}

export async function handleAuthForgotPassword(request, env, body, workerUrl) {
  if (!env?.DB) return errRes("DB_UNAVAILABLE", "Database unavailable.", 503);
  if (!getEmailProviderConfig(env).configured) {
    return errRes(
      "EMAIL_PROVIDER_NOT_CONFIGURED",
      "Email password reset requires RESEND_API_KEY or BREVO_API_KEY + EMAIL_FROM in Cloudflare secrets. If you signed up with Google or GitHub, use that button to sign in.",
      503
    );
  }
  await ensureAuthSchema(env.DB);
  const email = normalizeEmail(body?.email);
  if (!EMAIL_RE.test(email)) return errRes("INVALID_EMAIL", "Enter a valid email address.", 400);
  const acct = await env.DB.prepare("SELECT user_id, email, display_name FROM auth_accounts WHERE email_lower = ?").bind(email).first().catch(() => null);
  // Neutral response prevents account enumeration
  if (acct) {
    const rawToken = generateOpaqueToken("nxr_");
    const tokenHash = await sha256Hex(rawToken);
    const now = Date.now();
    await env.DB.prepare(
      "INSERT INTO auth_reset_tokens (token_hash, user_id, email_lower, kind, expires_at, used_at, created_at) VALUES (?, ?, ?, 'reset', ?, NULL, ?)"
    ).bind(tokenHash, acct.user_id, email, now + RESET_TTL_MS, now).run();
    const base = workerUrl || new URL(request.url).origin;
    const resetLink = `${base}/app?reset=${encodeURIComponent(rawToken)}`;
    const safeName = escapeHtml(acct.display_name || "there");
    await sendAuthEmail(env, {
      to: acct.email,
      subject: "Reset your NEXUS AI password",
      html: `<div style="font-family:system-ui,-apple-system,sans-serif;max-width:480px;margin:0 auto;padding:28px 24px;background:#121215;color:#f4f4f5;border-radius:16px;border:1px solid rgba(255,255,255,0.1)"><div style="font-size:16px;font-weight:700;margin-bottom:16px">NEXUS <span style="color:#d97757">Studio</span></div><h2 style="margin:0 0 8px;font-size:20px">Reset your password</h2><p style="color:#a1a1aa;font-size:14px;line-height:1.5">Hi ${safeName}, click below to choose a new password (valid for 30 minutes):</p><a href="${resetLink}" style="display:inline-block;margin:12px 0;padding:11px 20px;border-radius:10px;background:#f4f4f5;color:#0c0c0e;font-weight:600;font-size:14px;text-decoration:none">Reset Password</a><p style="color:#71717a;font-size:12px">If you didn't request this, ignore this email.</p></div>`,
      text: `Hi ${acct.display_name || "there"},

Reset your NEXUS AI password (valid 30 minutes): ${resetLink}`
    });
  }
  return jsonRes({
    success: true,
    action: "auth_forgot_password",
    message: "If an account exists for that email, a reset link has been sent.",
    schemaVersion: 2
  });
}

export async function handleAuthResetPassword(request, env, body) {
  if (!env?.DB) return errRes("DB_UNAVAILABLE", "Database unavailable.", 503);
  await ensureAuthSchema(env.DB);
  const rawToken = String(body?.token || "").trim();
  if (!rawToken.startsWith("nxr_")) return errRes("INVALID_TOKEN", "Invalid or expired reset link.", 400);
  const pwErr = validatePassword(body?.newPassword);
  if (pwErr) return errRes("WEAK_PASSWORD", pwErr, 400);
  const tokenHash = await sha256Hex(rawToken);
  const row = await env.DB.prepare("SELECT * FROM auth_reset_tokens WHERE token_hash = ?").bind(tokenHash).first().catch(() => null);
  if (!row || row.kind !== "reset" || row.used_at || Number(row.expires_at) < Date.now()) {
    return errRes("INVALID_TOKEN", "This reset link is invalid or has expired.", 400);
  }
  const now = Date.now();
  const newHash = await hashPassword(body.newPassword);
  const acct = await env.DB.prepare("SELECT * FROM auth_accounts WHERE user_id = ?").bind(row.user_id).first();
  if (!acct) return errRes("NOT_FOUND", "Account not found.", 404);
  const providers = Array.from(new Set([...parseProviders(acct.providers), "email"]));
  await env.DB.prepare("UPDATE auth_reset_tokens SET used_at = ? WHERE token_hash = ?").bind(now, tokenHash).run();
  await env.DB.prepare("UPDATE auth_accounts SET password_hash = ?, email_verified = 1, providers = ?, updated_at = ? WHERE user_id = ?")
    .bind(newHash, JSON.stringify(providers), now, row.user_id).run();
  await env.DB.prepare("UPDATE auth_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL").bind(now, row.user_id).run();
  const userRow = await ensureUserRow(env.DB, row.user_id);
  const { token, session } = await createSession(env, request, row.user_id, "email");
  return jsonRes(
    {
      success: true,
      action: "auth_reset_password",
      user: formatPublicUser({ ...acct, email_verified: 1, password_hash: newHash, providers: JSON.stringify(providers) }, userRow),
      session,
      sessionToken: token,
      schemaVersion: 2
    },
    200,
    { "Set-Cookie": buildSessionCookie(request, token) }
  );
}

const SYNCABLE_PREF_KEYS = new Set([
  "theme", "accent", "surfaceStyle", "proseFont", "density", "chatWidth", "motion",
  "codeWrap", "codeLigatures", "showTimestamps", "showModelTier",
  "defaultLanguage", "defaultStyle", "defaultEffort", "defaultMode",
  "searchMode", "searchRegion", "enterToSend", "autoOpenArtifacts", "expandThinking",
  "autoScrollStream", "showFollowUps", "defaultRag", "defaultTempChat",
  "useResponseCache", "completionChime", "voiceMode", "voiceRate", "voicePitch",
  "voiceAutoRead", "dictationLang", "displayName", "userRole", "customAbout",
  "customStyleNote", "trainingOptOut", "copyCodeFenced", "artifactAutoRun"
]);

export async function handleAuthPrefsGet(env, auth) {
  if (!auth?.authenticated || (auth.method !== "nexus_session" && auth.method !== "supabase_jwt")) {
    return errRes("AUTH_REQUIRED", "Sign in required to load synced preferences.", 401);
  }
  if (!env?.DB) return errRes("DB_UNAVAILABLE", "Database unavailable.", 503);
  const userRow = await ensureUserRow(env.DB, auth.userId);
  return jsonRes({
    success: true,
    action: "auth_prefs_get",
    prefs: userRow?.webPrefs && typeof userRow.webPrefs === "object" ? userRow.webPrefs : {},
    updatedAt: userRow?.webPrefsUpdatedAt || null,
    schemaVersion: 2
  });
}

export async function handleAuthPrefsSave(env, auth, body) {
  if (!auth?.authenticated || (auth.method !== "nexus_session" && auth.method !== "supabase_jwt")) {
    return errRes("AUTH_REQUIRED", "Sign in required to save synced preferences.", 401);
  }
  if (!env?.DB) return errRes("DB_UNAVAILABLE", "Database unavailable.", 503);
  const incoming = body?.prefs && typeof body.prefs === "object" ? body.prefs : {};
  const clean = {};
  for (const [k, v] of Object.entries(incoming)) {
    if (!SYNCABLE_PREF_KEYS.has(k)) continue;
    if (typeof v === "string") clean[k] = v.slice(0, 600);
    else if (typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v))) clean[k] = v;
  }
  const userRow = await ensureUserRow(env.DB, auth.userId);
  const mergedPrefs = { ...(userRow?.webPrefs || {}), ...clean };
  const now = Date.now();
  const nextUser = { ...userRow, webPrefs: mergedPrefs, webPrefsUpdatedAt: now, updatedAt: now };
  await env.DB.prepare("UPDATE users SET data = ?, updated_at = ? WHERE id = ?")
    .bind(JSON.stringify(nextUser), now, auth.userId)
    .run();
  return jsonRes({
    success: true,
    action: "auth_prefs_save",
    prefs: mergedPrefs,
    updatedAt: now,
    schemaVersion: 2
  });
}

export async function handleAuthAccountDelete(request, env, auth, body) {
  if (!auth?.authenticated || auth.method !== "nexus_session") {
    return errRes("AUTH_REQUIRED", "Sign in required.", 401);
  }
  if (String(body?.confirm || "").trim() !== "DELETE") {
    return errRes("CONFIRM_REQUIRED", "Type DELETE to confirm permanent account deletion.", 400);
  }
  await ensureAuthSchema(env.DB);
  const acct = await env.DB.prepare("SELECT * FROM auth_accounts WHERE user_id = ?").bind(auth.userId).first();
  if (!acct) return errRes("NOT_FOUND", "Account not found.", 404);
  if (acct.password_hash) {
    const ok = await verifyPassword(String(body?.password || ""), acct.password_hash);
    if (!ok) return errRes("INVALID_PASSWORD", "Password is incorrect.", 401);
  }
  await env.DB.prepare("DELETE FROM auth_sessions WHERE user_id = ?").bind(auth.userId).run();
  await env.DB.prepare("DELETE FROM auth_oauth_links WHERE user_id = ?").bind(auth.userId).run();
  await env.DB.prepare("DELETE FROM auth_reset_tokens WHERE user_id = ?").bind(auth.userId).run();
  await env.DB.prepare("DELETE FROM auth_accounts WHERE user_id = ?").bind(auth.userId).run();
  await env.DB.prepare("DELETE FROM users WHERE id = ?").bind(auth.userId).run().catch(() => {});
  return jsonRes(
    { success: true, action: "auth_account_delete", deleted: true, schemaVersion: 2 },
    200,
    { "Set-Cookie": buildClearSessionCookie(request) }
  );
}

// ── First-Party OAuth Sign-In (Google & GitHub, minimal scopes + PKCE) ──────

export async function startOAuthSignIn(request, env, provider, workerUrl) {
  const url = new URL(request.url);
  const returnTo = safeReturnPath(url.searchParams.get("returnTo") || "/app");
  const client = url.searchParams.get("client") === "android" ? "android" : "web";
  const redirectUri = `${workerUrl}/auth/callback`;
  const kv = env?.NEXUS_KV || env?.KV;
  if (!kv) return new Response("Auth state storage unavailable", { status: 503 });

  if (provider === "google") {
    const gCreds = resolveGoogleLoginCreds(env);
    if (!gCreds.clientId || !gCreds.clientSecret) {
      return Response.redirect(`${workerUrl}/app?auth=error&reason=google_not_configured`, 302);
    }
    const state = crypto.randomUUID();
    const { verifier, challenge } = await createPkcePair();
    await kv.put(`oauth_state:${state}`, JSON.stringify({
      provider: "google",
      mode: "login",
      codeVerifier: verifier,
      returnTo,
      client
    }), { expirationTtl: 600 });
    const params = new URLSearchParams({
      client_id: gCreds.clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: "openid email profile",
      state,
      code_challenge: challenge,
      code_challenge_method: "S256",
      prompt: "select_account"
    });
    return Response.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`, 302);
  }

  if (provider === "github") {
    const ghCreds = resolveGitHubLoginCreds(env);
    if (!ghCreds.clientId || !ghCreds.clientSecret) {
      return Response.redirect(`${workerUrl}/app?auth=error&reason=github_not_configured`, 302);
    }
    const state = crypto.randomUUID();
    await kv.put(`oauth_state:${state}`, JSON.stringify({
      provider: "github",
      mode: "login",
      returnTo,
      client
    }), { expirationTtl: 600 });
    const params = new URLSearchParams({
      client_id: ghCreds.clientId,
      redirect_uri: redirectUri,
      scope: "read:user user:email",
      state
    });
    return Response.redirect(`https://github.com/login/oauth/authorize?${params.toString()}`, 302);
  }

  return new Response("Unsupported sign-in provider", { status: 400 });
}

export async function completeOAuthSignIn(request, env, stateRecord, code, workerUrl) {
  const provider = stateRecord?.provider;
  const returnTo = safeReturnPath(stateRecord?.returnTo || "/app");
  const isAndroid = stateRecord?.client === "android";
  const redirectUri = `${workerUrl}/auth/callback`;
  const failRedirect = (reason) => isAndroid
    ? Response.redirect(`nexusai://auth/callback?error=${encodeURIComponent(reason)}`, 302)
    : Response.redirect(`${workerUrl}${returnTo}${returnTo.includes("?") ? "&" : "?"}auth=error&reason=${encodeURIComponent(reason)}`, 302);

  if (!env?.DB) return failRedirect("db_unavailable");
  if (!code) return failRedirect("missing_code");

  let providerUserId = "";
  let email = "";
  let emailVerified = false;
  let displayName = "";
  let avatarUrl = null;

  try {
    if (provider === "google") {
      const gCreds = resolveGoogleLoginCreds(env);
      const tokenBody = new URLSearchParams({
        code,
        client_id: gCreds.clientId,
        client_secret: gCreds.clientSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code"
      });
      if (stateRecord.codeVerifier) tokenBody.set("code_verifier", stateRecord.codeVerifier);
      const tRes = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: tokenBody
      });
      const tData = await tRes.json().catch(() => ({}));
      if (!tRes.ok || !tData.access_token) return failRedirect("google_token_failed");
      const uRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
        headers: { Authorization: `Bearer ${tData.access_token}` }
      });
      const info = await uRes.json().catch(() => ({}));
      providerUserId = String(info.sub || "");
      email = normalizeEmail(info.email || "");
      emailVerified = info.email_verified === true;
      displayName = sanitizeText(info.name || info.given_name || email.split("@")[0] || "NEXUS User", 80);
      avatarUrl = sanitizeAvatarUrl(info.picture);
    } else if (provider === "github") {
      const ghCreds = resolveGitHubLoginCreds(env);
      const tRes = await fetch("https://github.com/login/oauth/access_token", {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          code,
          client_id: ghCreds.clientId,
          client_secret: ghCreds.clientSecret,
          redirect_uri: redirectUri
        })
      });
      const tData = await tRes.json().catch(() => ({}));
      if (!tRes.ok || !tData.access_token) return failRedirect("github_token_failed");
      const ghHeaders = { Authorization: `Bearer ${tData.access_token}`, "User-Agent": "NEXUS-AI-Auth", Accept: "application/vnd.github+json" };
      const uRes = await fetch("https://api.github.com/user", { headers: ghHeaders });
      const info = await uRes.json().catch(() => ({}));
      providerUserId = String(info.id || "");
      displayName = sanitizeText(info.name || info.login || "GitHub User", 80);
      avatarUrl = sanitizeAvatarUrl(info.avatar_url);
      // Fetch verified primary email strictly from /user/emails
      const eRes = await fetch("https://api.github.com/user/emails", { headers: ghHeaders });
      const emails = await eRes.json().catch(() => []);
      if (Array.isArray(emails)) {
        const primaryVerified = emails.find((e) => e && e.primary && e.verified) || emails.find((e) => e && e.verified);
        if (primaryVerified?.email) {
          email = normalizeEmail(primaryVerified.email);
          emailVerified = true;
        }
      }
      if (!email && info.email) email = normalizeEmail(info.email);
    } else {
      return failRedirect("unsupported_provider");
    }

    if (!providerUserId) return failRedirect("missing_profile");
    if (!email || !emailVerified) return failRedirect("email_not_verified");

    await ensureAuthSchema(env.DB);
    const now = Date.now();
    let userId = "";

    const link = await env.DB.prepare(
      "SELECT user_id FROM auth_oauth_links WHERE provider = ? AND provider_user_id = ?"
    ).bind(provider, providerUserId).first().catch(() => null);

    if (link?.user_id) {
      userId = link.user_id;
      const acct = await env.DB.prepare("SELECT * FROM auth_accounts WHERE user_id = ?").bind(userId).first();
      if (acct) {
        const provs = Array.from(new Set([...parseProviders(acct.providers), provider]));
        await env.DB.prepare(
          "UPDATE auth_accounts SET email_verified = 1, avatar_url = COALESCE(avatar_url, ?), display_name = COALESCE(display_name, ?), providers = ?, last_login_at = ?, updated_at = ? WHERE user_id = ?"
        ).bind(avatarUrl, displayName, JSON.stringify(provs), now, now, userId).run();
      }
    } else {
      const existingByEmail = await env.DB.prepare("SELECT * FROM auth_accounts WHERE email_lower = ?").bind(email).first().catch(() => null);
      if (existingByEmail?.user_id) {
        // Verified OAuth email safely links to existing account
        userId = existingByEmail.user_id;
        const provs = Array.from(new Set([...parseProviders(existingByEmail.providers), provider]));
        await env.DB.prepare(
          "UPDATE auth_accounts SET email_verified = 1, avatar_url = COALESCE(avatar_url, ?), providers = ?, last_login_at = ?, updated_at = ? WHERE user_id = ?"
        ).bind(avatarUrl, JSON.stringify(provs), now, now, userId).run();
      } else {
        userId = `usr_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
        await env.DB.prepare(
          `INSERT INTO auth_accounts (user_id, email, email_lower, email_verified, password_hash, display_name, avatar_url, bio, providers, created_at, updated_at, last_login_at)
           VALUES (?, ?, ?, 1, NULL, ?, ?, '', ?, ?, ?, ?)`
        ).bind(userId, email, email, displayName, avatarUrl, JSON.stringify([provider]), now, now, now).run();
      }
      await env.DB.prepare(
        "INSERT OR REPLACE INTO auth_oauth_links (provider, provider_user_id, user_id, email, created_at) VALUES (?, ?, ?, ?, ?)"
      ).bind(provider, providerUserId, userId, email, now).run();
    }

    await ensureUserRow(env.DB, userId);
    const { token } = await createSession(env, request, userId, provider);

    if (isAndroid) {
      const oneTimeCode = generateOpaqueToken("nxc_");
      const codeHash = await sha256Hex(oneTimeCode);
      await env.DB.prepare(
        "INSERT INTO auth_oauth_codes (code_hash, user_id, session_token, provider, expires_at, used_at, created_at) VALUES (?, ?, ?, ?, ?, NULL, ?)"
      ).bind(codeHash, userId, token, provider, now + OAUTH_HANDOFF_TTL_MS, now).run();
      return Response.redirect(`nexusai://auth/callback?code=${encodeURIComponent(oneTimeCode)}&provider=${encodeURIComponent(provider)}`, 302);
    }

    const sep = returnTo.includes("?") ? "&" : "?";
    return new Response(null, {
      status: 302,
      headers: {
        Location: `${workerUrl}${returnTo}${sep}auth=success&provider=${encodeURIComponent(provider)}`,
        "Set-Cookie": buildSessionCookie(request, token),
        "Cache-Control": "no-store"
      }
    });
  } catch (e) {
    console.error("[auth] OAuth callback error:", e?.message || e);
    return failRedirect("oauth_exchange_error");
  }
}

export async function handleAuthOAuthExchange(request, env, body) {
  if (!env?.DB) return errRes("DB_UNAVAILABLE", "Database unavailable.", 503);
  await ensureAuthSchema(env.DB);
  const code = String(body?.code || "").trim();
  if (!code.startsWith("nxc_")) return errRes("INVALID_CODE", "Invalid exchange code.", 400);
  const codeHash = await sha256Hex(code);
  const row = await env.DB.prepare("SELECT * FROM auth_oauth_codes WHERE code_hash = ?").bind(codeHash).first().catch(() => null);
  if (!row || row.used_at || Number(row.expires_at) < Date.now()) {
    return errRes("INVALID_CODE", "Exchange code expired or already used.", 400);
  }
  await env.DB.prepare("UPDATE auth_oauth_codes SET used_at = ? WHERE code_hash = ?").bind(Date.now(), codeHash).run();
  const [acct, userRow] = await Promise.all([
    env.DB.prepare("SELECT * FROM auth_accounts WHERE user_id = ?").bind(row.user_id).first(),
    ensureUserRow(env.DB, row.user_id)
  ]);
  return jsonRes(
    {
      success: true,
      action: "auth_oauth_exchange",
      user: formatPublicUser(acct, userRow),
      sessionToken: row.session_token,
      provider: row.provider,
      schemaVersion: 2
    },
    200,
    { "Set-Cookie": buildSessionCookie(request, row.session_token) }
  );
}
