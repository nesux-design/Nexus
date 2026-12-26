/**
 * NEXUS AI — Multi-Provider Transactional Email Router with Auto-Failover
 * Supports: Resend, ZeptoMail (India/Global), Brevo, Mailtrap, Mailjet, Mailgun.
 * Auto-rotates when a provider hits rate limits (429), quota (402), or 5xx/timeout,
 * placing it in a temporary KV cooldown (zero KV.list()).
 */

const COOLDOWN_TTL_SEC = 15 * 60; // 15 minutes
const TIMEOUT_MS = 8000;
const DEFAULT_ORDER = ["resend", "zeptomail", "brevo", "mailtrap", "mailjet", "mailgun"];

export function parseFromHeader(raw) {
  const s = String(raw || "").trim();
  const m = s.match(/^([^<]+)<([^>]+)>$/);
  if (m) return { name: m[1].trim().replace(/^"|"$/g, "") || "NEXUS AI", email: m[2].trim(), raw: s };
  return { name: "NEXUS AI", email: s, raw: s ? `NEXUS AI <${s}>` : "" };
}

function fromFor(env, providerId) {
  const envKey = `${providerId.toUpperCase()}_FROM`;
  return String(env?.[envKey] || env?.EMAIL_FROM || "").trim();
}

export function getConfiguredEmailProviders(env) {
  const orderRaw = String(env?.EMAIL_PROVIDER_ORDER || "").trim();
  const order = orderRaw
    ? orderRaw.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean)
    : DEFAULT_ORDER;
  const fullOrder = Array.from(new Set([...order, ...DEFAULT_ORDER]));

  const list = [];
  for (const id of fullOrder) {
    const from = fromFor(env, id);
    if (!from) continue;
    if (id === "resend" && env?.RESEND_API_KEY) {
      list.push({ id, from, name: "Resend" });
    } else if (id === "zeptomail" && env?.ZEPTOMAIL_API_KEY) {
      list.push({ id, from, name: "ZeptoMail" });
    } else if (id === "brevo" && env?.BREVO_API_KEY) {
      list.push({ id, from, name: "Brevo" });
    } else if (id === "mailtrap" && env?.MAILTRAP_API_KEY) {
      list.push({ id, from, name: "Mailtrap" });
    } else if (id === "mailjet" && env?.MAILJET_API_KEY && env?.MAILJET_API_SECRET) {
      list.push({ id, from, name: "Mailjet" });
    } else if (id === "mailgun" && env?.MAILGUN_API_KEY && env?.MAILGUN_DOMAIN) {
      list.push({ id, from, name: "Mailgun" });
    }
  }
  return list;
}

export function getEmailProviderSummary(env) {
  const providers = getConfiguredEmailProviders(env);
  return {
    configured: providers.length > 0,
    provider: providers[0]?.id || null,
    providers: providers.map((p) => p.id),
    count: providers.length
  };
}

function b64(str) {
  return btoa(String(str));
}

async function fetchWithTimeout(url, init, timeoutMs = TIMEOUT_MS) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function sendViaProvider(env, provider, { to, subject, html, text }) {
  const sender = parseFromHeader(provider.from);
  if (!sender.email || !sender.email.includes("@")) {
    return { ok: false, status: 400, retryable: false, error: `Invalid sender address for ${provider.name}` };
  }

  if (provider.id === "resend") {
    const res = await fetchWithTimeout("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: provider.from, to: [to], subject, html, text })
    });
    if (res.ok) return { ok: true, provider: "resend", status: res.status };
    const body = await res.text().catch(() => "");
    return { ok: false, provider: "resend", status: res.status, retryable: res.status === 429 || res.status === 402 || res.status === 403 || res.status >= 500, error: body.slice(0, 180) };
  }

  if (provider.id === "brevo") {
    const res = await fetchWithTimeout("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "api-key": env.BREVO_API_KEY, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        sender: { name: sender.name, email: sender.email },
        to: [{ email: to }],
        subject,
        htmlContent: html,
        textContent: text
      })
    });
    if (res.ok) return { ok: true, provider: "brevo", status: res.status };
    const body = await res.text().catch(() => "");
    return { ok: false, provider: "brevo", status: res.status, retryable: res.status === 429 || res.status === 402 || res.status === 403 || res.status >= 500, error: body.slice(0, 180) };
  }

  if (provider.id === "zeptomail") {
    const endpoint = String(env.ZEPTOMAIL_URL || "https://api.zeptomail.in/v1.1/email").trim();
    const rawKey = String(env.ZEPTOMAIL_API_KEY || "").trim();
    const authVal = /^Zoho-enczapikey\s+/i.test(rawKey) ? rawKey : `Zoho-enczapikey ${rawKey}`;
    const res = await fetchWithTimeout(endpoint, {
      method: "POST",
      headers: { Authorization: authVal, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        from: { address: sender.email, name: sender.name },
        to: [{ email_address: { address: to } }],
        subject,
        htmlbody: html,
        textbody: text
      })
    });
    if (res.ok) return { ok: true, provider: "zeptomail", status: res.status };
    const body = await res.text().catch(() => "");
    return { ok: false, provider: "zeptomail", status: res.status, retryable: res.status === 429 || res.status === 402 || res.status === 403 || res.status >= 500, error: body.slice(0, 180) };
  }

  if (provider.id === "mailtrap") {
    const res = await fetchWithTimeout("https://send.api.mailtrap.io/api/send", {
      method: "POST",
      headers: { Authorization: `Bearer ${env.MAILTRAP_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: { email: sender.email, name: sender.name },
        to: [{ email: to }],
        subject,
        html,
        text
      })
    });
    if (res.ok) return { ok: true, provider: "mailtrap", status: res.status };
    const body = await res.text().catch(() => "");
    return { ok: false, provider: "mailtrap", status: res.status, retryable: res.status === 429 || res.status === 402 || res.status === 403 || res.status >= 500, error: body.slice(0, 180) };
  }

  if (provider.id === "mailjet") {
    const authVal = `Basic ${b64(`${env.MAILJET_API_KEY}:${env.MAILJET_API_SECRET}`)}`;
    const res = await fetchWithTimeout("https://api.mailjet.com/v3.1/send", {
      method: "POST",
      headers: { Authorization: authVal, "Content-Type": "application/json" },
      body: JSON.stringify({
        Messages: [{
          From: { Email: sender.email, Name: sender.name },
          To: [{ Email: to }],
          Subject: subject,
          HTMLPart: html,
          TextPart: text
        }]
      })
    });
    if (res.ok) return { ok: true, provider: "mailjet", status: res.status };
    const body = await res.text().catch(() => "");
    return { ok: false, provider: "mailjet", status: res.status, retryable: res.status === 429 || res.status === 402 || res.status === 403 || res.status >= 500, error: body.slice(0, 180) };
  }

  if (provider.id === "mailgun") {
    const host = String(env.MAILGUN_REGION || "").toLowerCase() === "eu" ? "api.eu.mailgun.net" : "api.mailgun.net";
    const domain = String(env.MAILGUN_DOMAIN || "").trim();
    const authVal = `Basic ${b64(`api:${env.MAILGUN_API_KEY}`)}`;
    const form = new URLSearchParams({
      from: sender.raw || sender.email,
      to,
      subject,
      text: text || "",
      html: html || ""
    });
    const res = await fetchWithTimeout(`https://${host}/v3/${encodeURIComponent(domain)}/messages`, {
      method: "POST",
      headers: { Authorization: authVal, "Content-Type": "application/x-www-form-urlencoded" },
      body: form
    });
    if (res.ok) return { ok: true, provider: "mailgun", status: res.status };
    const body = await res.text().catch(() => "");
    return { ok: false, provider: "mailgun", status: res.status, retryable: res.status === 429 || res.status === 402 || res.status === 403 || res.status >= 500, error: body.slice(0, 180) };
  }

  return { ok: false, provider: provider.id, status: 500, retryable: true, error: "Unsupported email provider" };
}

async function isOnCooldown(env, providerId) {
  if (!env?.KV) return false;
  const until = Number(await env.KV.get(`email_cd:${providerId}`).catch(() => "0")) || 0;
  return until > Date.now();
}

async function markCooldown(env, providerId, ttlSec = COOLDOWN_TTL_SEC) {
  if (!env?.KV) return;
  await env.KV.put(`email_cd:${providerId}`, String(Date.now() + ttlSec * 1000), { expirationTtl: ttlSec + 30 }).catch(() => {});
}

export async function sendEmailWithFailover(env, message) {
  const configured = getConfiguredEmailProviders(env);
  if (!configured.length) {
    return {
      ok: false,
      status: 503,
      tried: [],
      error: "No email provider configured. Add EMAIL_FROM (or per-provider *_FROM) and at least one key: RESEND_API_KEY, ZEPTOMAIL_API_KEY, BREVO_API_KEY, MAILTRAP_API_KEY, MAILJET_API_KEY+MAILJET_API_SECRET, or MAILGUN_API_KEY+MAILGUN_DOMAIN."
    };
  }

  // Try non-cooled-down providers first; if all are cooled down, fall back to retrying them in order
  const healthy = [];
  const cooling = [];
  for (const p of configured) {
    if (await isOnCooldown(env, p.id)) cooling.push(p);
    else healthy.push(p);
  }
  const queue = healthy.length ? [...healthy, ...cooling] : cooling;
  const tried = [];

  for (const provider of queue) {
    try {
      const r = await sendViaProvider(env, provider, message);
      if (r.ok) {
        return { ok: true, provider: provider.id, tried: [...tried, { provider: provider.id, ok: true, status: r.status }] };
      }
      tried.push({ provider: provider.id, ok: false, status: r.status, error: r.error });
      if (r.status === 429 || r.status === 402) {
        await markCooldown(env, provider.id, COOLDOWN_TTL_SEC);
      } else if (r.status >= 500) {
        await markCooldown(env, provider.id, 180);
      }
      // Continue trying next provider automatically!
    } catch (e) {
      const msg = e?.name === "AbortError" ? "timeout" : (e?.message || "network_error");
      tried.push({ provider: provider.id, ok: false, status: 504, error: msg });
      await markCooldown(env, provider.id, 120);
    }
  }

  const allRateLimited = tried.length > 0 && tried.every((t) => t.status === 429 || t.status === 402);
  const summary = tried.map((t) => `${t.provider}:${t.status}`).join(", ");
  return {
    ok: false,
    status: allRateLimited ? 429 : 502,
    tried,
    error: `All email providers failed (${summary}). Check sender verification or daily limits.`
  };
}
