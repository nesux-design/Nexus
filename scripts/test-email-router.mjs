import assert from "node:assert/strict";
import test from "node:test";
import { getEmailProviderSummary, sendEmailWithFailover } from "../features/email-router.js";

function makeKV() {
  const m = new Map();
  return {
    async get(k) { return m.has(k) ? m.get(k) : null; },
    async put(k, v) { m.set(k, String(v)); },
    async delete(k) { m.delete(k); },
    _m: m
  };
}

test("email-router detects all 6 providers and respects custom order", () => {
  const env = {
    EMAIL_FROM: "NEXUS AI <noreply@nexus.test>",
    EMAIL_PROVIDER_ORDER: "zeptomail,mailjet,resend",
    RESEND_API_KEY: "re_1",
    BREVO_API_KEY: "br_1",
    ZEPTOMAIL_API_KEY: "zm_1",
    MAILTRAP_API_KEY: "mt_1",
    MAILJET_API_KEY: "mj_k",
    MAILJET_API_SECRET: "mj_s",
    MAILGUN_API_KEY: "mg_k",
    MAILGUN_DOMAIN: "mg.nexus.test"
  };
  const summary = getEmailProviderSummary(env);
  assert.equal(summary.configured, true);
  assert.equal(summary.count, 6);
  assert.deepEqual(summary.providers, ["zeptomail", "mailjet", "resend", "brevo", "mailtrap", "mailgun"]);
});

test("email-router automatically fails over on 429 rate-limit and puts limited provider in cooldown", async () => {
  const kv = makeKV();
  const env = {
    KV: kv,
    EMAIL_FROM: "NEXUS AI <noreply@nexus.test>",
    RESEND_API_KEY: "re_1",
    ZEPTOMAIL_API_KEY: "zm_1",
    BREVO_API_KEY: "br_1"
  };
  const calls = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), auth: init.headers.Authorization || init.headers["api-key"] });
    if (String(url).includes("api.resend.com")) return new Response("rate limit", { status: 429 });
    if (String(url).includes("api.zeptomail.in")) return new Response("quota exceeded", { status: 402 });
    if (String(url).includes("api.brevo.com")) return new Response(JSON.stringify({ messageId: "ok" }), { status: 201 });
    return new Response("unexpected", { status: 500 });
  };
  try {
    const r1 = await sendEmailWithFailover(env, { to: "u@example.com", subject: "OTP", html: "<p>123456</p>", text: "123456" });
    assert.equal(r1.ok, true);
    assert.equal(r1.provider, "brevo");
    assert.equal(r1.tried.length, 3);
    assert.ok(kv._m.has("email_cd:resend"));
    assert.ok(kv._m.has("email_cd:zeptomail"));

    // Next email skips cooled-down Resend & ZeptoMail and hits Brevo directly!
    calls.length = 0;
    const r2 = await sendEmailWithFailover(env, { to: "u2@example.com", subject: "OTP", html: "<p>654321</p>", text: "654321" });
    assert.equal(r2.ok, true);
    assert.equal(r2.provider, "brevo");
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /api\.brevo\.com/);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("email-router delivers via Mailtrap, Mailjet, and Mailgun (EU region) with correct auth & payloads", async () => {
  const seen = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    seen.push({ url: String(url), headers: init.headers, body: init.body });
    return new Response("{}", { status: 200 });
  };
  try {
    const rMt = await sendEmailWithFailover({ EMAIL_FROM: "NEXUS <a@b.co>", MAILTRAP_API_KEY: "mt_tok" }, { to: "x@y.co", subject: "S", html: "H", text: "T" });
    assert.equal(rMt.ok, true);
    assert.equal(rMt.provider, "mailtrap");

    const rMj = await sendEmailWithFailover({ EMAIL_FROM: "NEXUS <a@b.co>", MAILJET_API_KEY: "mk", MAILJET_API_SECRET: "ms" }, { to: "x@y.co", subject: "S", html: "H", text: "T" });
    assert.equal(rMj.ok, true);
    assert.equal(rMj.provider, "mailjet");
    assert.match(seen[1].headers.Authorization, /^Basic /);

    const rMg = await sendEmailWithFailover({ EMAIL_FROM: "NEXUS <a@b.co>", MAILGUN_API_KEY: "gk", MAILGUN_DOMAIN: "mg.b.co", MAILGUN_REGION: "eu" }, { to: "x@y.co", subject: "S", html: "H", text: "T" });
    assert.equal(rMg.ok, true);
    assert.equal(rMg.provider, "mailgun");
    assert.match(seen[2].url, /^https:\/\/api\.eu\.mailgun\.net\/v3\/mg\.b\.co\/messages$/);
  } finally {
    globalThis.fetch = origFetch;
  }
});
