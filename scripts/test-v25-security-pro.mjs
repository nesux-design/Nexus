/**
 * NEXUS v2.5 Security, Rolling Premium, Binary Docs, PNG Mask, Audio Studio & Council tests.
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  PREMIUM_TIERS_V2, listCanonicalPlans, resolveVerifiedAdmin,
  mintAdminToken, verifyAdminToken, handleAdminTokenIssue, handleAdminTokenRevoke,
  handleAdminGrantCredits, checkRollingMessageQuota, consumeCredits,
  verifyRazorpaySignature, verifyRazorpayWebhookSignature
} from "../features/premium-admin-security.js";
import { hmacSignHex, bytesToB64 } from "../features/utils.js";
import {
  generateDocxBytes, generateXlsxBytes, generateMultiPagePdfBytes,
  handleDocExport, handleDocRoute, buildRegionMaskPng, handleImageEditPro,
  handleTtsSpeak, handleAudioOverview, handleAudioSfx, handleAudioRoute
} from "../features/media-doc-pro.js";
import { parseDocxBase64, parseXlsxBase64 } from "../features/chatgpt-collab-rag.js";
import { handleCouncilAction, buildFeaturesManifest, renderWebConsoleHtml } from "../features/council-cards-app.js";

function makeKV() {
  const m = new Map();
  return {
    async get(k, o) { const v = m.get(k); if (v === undefined) return null; return o?.type === "json" ? JSON.parse(v) : v; },
    async put(k, v) { m.set(k, String(v)); },
    async delete(k) { m.delete(k); },
    list() { throw new Error("FORBIDDEN: KV.list()"); }
  };
}

function makeEnv(extra = {}) {
  return {
    KV: makeKV(),
    ENCRYPTION_KEY: "test-enc-key-at-least-32-chars-long-abc!",
    NEXUS_ADMIN_SECRET: "super-strong-admin-secret-at-least-32-chars!!",
    RAZORPAY_KEY_SECRET: "rzp_test_secret_1234567890",
    ...extra
  };
}

test("Security: Zero-Bypass Admin Auth rejects spoofed X-User-ID & locks brute-forcers", async () => {
  const env = makeEnv();
  // Spoofed X-User-ID: akhil / 8681361916 / admin without crypto secret MUST fail!
  for (const spoofId of ["akhil", "8681361916", "admin", "jaiswalanushi08"]) {
    const req = new Request("https://nexus.test/api", { headers: { "X-User-ID": spoofId, "CF-Connecting-IP": "1.2.3.4" } });
    const res = await resolveVerifiedAdmin(req, env, { authenticated: true, method: "legacy_api_key", userId: spoofId }, ["admin", "akhil", "8681361916"]);
    assert.equal(res.isVerifiedAdmin, false, `Spoofed ${spoofId} MUST NOT get admin!`);
  }

  // Valid Supabase-verified JWT matching allowlist DOES get admin
  const supaReq = new Request("https://nexus.test/api");
  const supaAdm = await resolveVerifiedAdmin(supaReq, env, { authenticated: true, method: "supabase_jwt", userId: "akhil" }, ["akhil"]);
  assert.equal(supaAdm.isVerifiedAdmin, true);

  // Valid X-Admin-Secret gets admin + mints revocable short-lived token
  const okReq = new Request("https://nexus.test/api", { headers: { "X-Admin-Secret": env.NEXUS_ADMIN_SECRET, "CF-Connecting-IP": "5.5.5.5" } });
  const okAdm = await resolveVerifiedAdmin(okReq, env, { authenticated: true, method: "legacy_api_key", userId: "owner" }, []);
  assert.equal(okAdm.isVerifiedAdmin, true);

  const minted = await mintAdminToken(env, "owner", 6);
  const vOk = await verifyAdminToken(env, minted.token);
  assert.equal(vOk.ok, true);
  assert.equal((await verifyAdminToken(env, minted.token + "x")).ok, false);
  await handleAdminTokenRevoke(env, { isVerifiedAdmin: true, tokenJti: minted.jti }, {});
  assert.equal((await verifyAdminToken(env, minted.token)).reason, "revoked");

  // 5 bad secret attempts trigger IP lockout
  for (let i = 0; i < 5; i++) {
    const bad = new Request("https://nexus.test/api", { headers: { "X-Admin-Secret": "wrong-guess-" + i, "CF-Connecting-IP": "9.9.9.9" } });
    const r = await resolveVerifiedAdmin(bad, env, {}, []);
    assert.equal(r.isVerifiedAdmin, false);
  }
  const locked = await resolveVerifiedAdmin(new Request("https://nexus.test/api", { headers: { "X-Admin-Secret": env.NEXUS_ADMIN_SECRET, "CF-Connecting-IP": "9.9.9.9" } }), env, {}, []);
  assert.equal(locked.locked, true);
  assert.equal(locked.isVerifiedAdmin, false);
  const issueDenied = await handleAdminTokenIssue(new Request("https://nexus.test/api", { headers: { "CF-Connecting-IP": "9.9.9.9" } }), env, { isVerifiedAdmin: false }, { adminSecret: env.NEXUS_ADMIN_SECRET });
  assert.equal(issueDenied.status, 429);
});

test("Premium v2: 15-20%+ cheaper tiers, rolling 5h soft-degrade, credits & Razorpay HMAC", async () => {
  const env = makeEnv();
  const plans = listCanonicalPlans();
  assert.equal(plans.find((p) => p.id === "go").priceMonthlyInr, 319);
  assert.equal(plans.find((p) => p.id === "pro").priceMonthlyInr, 1599);
  assert.equal(plans.find((p) => p.id === "ultra").priceMonthlyInr, 4999);
  assert.equal(PREMIUM_TIERS_V2.plus.price, 319);
  assert.equal(PREMIUM_TIERS_V2.enterprise.price, 4999);

  // Fill free 5h rolling window (20 msgs) -> soft-degrades to fast model instead of hard brick!
  const auth = { userId: "u1", plan: "free", isVerifiedAdmin: false };
  for (let i = 0; i < 20; i++) {
    const q = await checkRollingMessageQuota(env, auth, { plan: "free" });
    assert.equal(q.degraded, false);
  }
  const overflow = await checkRollingMessageQuota(env, auth, { plan: "free" });
  assert.equal(overflow.allowed, true);
  assert.equal(overflow.degraded, true);
  assert.equal(overflow.fallbackModel, "groq");

  // Credit wallet deduct + exhaustion + verified admin grant
  const c1 = await consumeCredits(env, auth, "council"); // 8 credits of 60
  assert.equal(c1.allowed, true);
  assert.equal(c1.remaining, 52);
  const tooMuch = await consumeCredits(env, auth, "custom", 999);
  assert.equal(tooMuch.allowed, false);
  assert.equal(tooMuch.code, "CREDITS_EXHAUSTED");

  // Spoofed admin CANNOT grant credits; verified admin CAN
  assert.equal((await handleAdminGrantCredits(env, { userId: "akhil", isVerifiedAdmin: false }, { userId: "u1", credits: 1000 })).status, 403);
  assert.equal((await handleAdminGrantCredits(env, { userId: "owner", isVerifiedAdmin: true }, { userId: "u1", credits: 500 })).status, 200);
  const afterGrant = await consumeCredits(env, auth, "custom", 200);
  assert.equal(afterGrant.allowed, true);

  // Razorpay real HMAC-SHA256 verification
  const validSig = await hmacSignHex(env.RAZORPAY_KEY_SECRET, "order_123|pay_456");
  assert.equal(await verifyRazorpaySignature(env.RAZORPAY_KEY_SECRET, "order_123", "pay_456", validSig), true);
  assert.equal(await verifyRazorpaySignature(env.RAZORPAY_KEY_SECRET, "order_123", "pay_456", "bad"), false);
  const whSig = await hmacSignHex("whsec_abc", '{"event":"payment.captured"}');
  assert.equal(await verifyRazorpayWebhookSignature("whsec_abc", '{"event":"payment.captured"}', whSig), true);
});

test("Docs Pro (#23): Round-trip real DOCX, XLSX (with formulas), Multi-page PDF & Unicode Print HTML", async () => {
  const docx = generateDocxBytes({
    title: "Q4 Strategy",
    paragraphs: ["## Goals", "- Ship Nexus v2.5", "Revenue target achieved."],
    tables: [{ headers: ["Region", "INR"], rows: [["India", "500000"], ["Global", "300000"]] }]
  });
  const docxParsed = await parseDocxBase64(bytesToB64(docx));
  assert.match(docxParsed.pages[0].text, /Q4 Strategy/);
  assert.equal(docxParsed.tables[0].rows[0][1], "500000");

  const xlsx = generateXlsxBytes({
    sheetName: "Budget",
    headers: ["Item", "Cost"],
    rows: [["Cloud", 1000], ["Total", "=SUM(B2:B2)"]]
  });
  const xlsxParsed = await parseXlsxBase64(bytesToB64(xlsx));
  assert.equal(xlsxParsed.tables[0].name, "Budget");
  assert.equal(xlsxParsed.tables[0].rows[0][0], "Cloud");
  assert.equal(xlsxParsed.tables[0].rows[0][1], "1000");

  const bigText = Array.from({ length: 65 }, (_, i) => `Line ${i + 1}: Nexus multi-page PDF check`).join("\n");
  const pdfStr = new TextDecoder().decode(generateMultiPagePdfBytes("Long Report", bigText));
  assert.match(pdfStr, /^%PDF-1\.4/);
  assert.match(pdfStr, /Page 2 of 2/);

  const env = makeEnv();
  const exp = await (await handleDocExport(env, { userId: "u1" }, { format: "html_print", title: "हिन्दी रिपोर्ट", content: "नमस्ते दुनिया" }, "https://nexus.test")).json();
  const token = exp.downloadUrl.split("/").pop();
  const page = await handleDocRoute(env, token);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /नमस्ते दुनिया/);
});

test("Image Edit Pro (#32): Real binary PNG mask generation + inpainting dispatch", async () => {
  const mask = await buildRegionMaskPng(64, 64, { x: 25, y: 25, width: 50, height: 50 });
  assert.deepEqual([...mask.slice(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]); // real PNG magic bytes!
  const maskStr = new TextDecoder("latin1").decode(mask);
  assert.ok(maskStr.includes("IHDR") && maskStr.includes("IDAT") && maskStr.includes("IEND"));

  let sawInpaintMask = false;
  const env = makeEnv({
    AI: {
      async run(model, input) {
        if (model.includes("inpainting") && Array.isArray(input.mask) && input.mask[0] === 137) {
          sawInpaintMask = true;
          return { image: bytesToB64(new Uint8Array([1, 2, 3, 4])) };
        }
        return { image: bytesToB64(new Uint8Array([1, 2, 3, 4])) };
      }
    }
  });
  const res = await (await handleImageEditPro(env, { userId: "u1" }, {
    mode: "region_edit", instruction: "Replace sky with aurora",
    image: "data:image/png;base64," + "A".repeat(80),
    region: { x: 10, y: 10, width: 80, height: 40 }
  }, { getNextKey: () => null, generateId: () => "img-mask-1", saveImageToKV: async () => {}, workerUrl: "https://nexus.test" })).json();
  assert.equal(res.diagnostics.maskGenerated, true);
  assert.equal(sawInpaintMask, true);
  assert.equal(res.provider, "sd-v1-5-inpainting");
});

test("Audio Studio (#36): Active CF Aura-2 TTS (no deprecated melotts), 2-Host Podcast & SFX", async () => {
  const modelsSeen = [];
  const env = makeEnv({
    AI: {
      async run(model) {
        modelsSeen.push(model);
        return new Uint8Array(256).fill(7);
      }
    }
  });
  const tts = await (await handleTtsSpeak(env, { userId: "u1" }, { text: "Hello from Nexus!" }, "https://nexus.test")).json();
  assert.equal(tts.provider, "@cf/deepgram/aura-2-en");
  assert.ok(!modelsSeen.some((m) => m.includes("melotts")));
  const binRes = await handleAudioRoute(env, tts.url.split("/").pop());
  assert.equal(binRes.status, 200);

  const pod = await (await handleAudioOverview(env, { userId: "u1" }, { topic: "AI Agents" }, {
    runLLM: async () => ({ response: JSON.stringify([{ speaker: "Aarav", gender: "male", text: "Hi!" }, { speaker: "Meera", gender: "female", text: "Hello!" }]) }),
    workerUrl: "https://nexus.test"
  })).json();
  assert.equal(pod.serverAudio, true);
  assert.match(await (await handleAudioRoute(env, pod.url.split("/").pop())).text(), /Aarav/);

  const sfx = await (await handleAudioSfx(env, { userId: "u1" }, { preset: "rain" }, "https://nexus.test")).json();
  assert.equal(sfx.preset, "rain");
  assert.equal((await handleAudioRoute(env, sfx.url.split("/").pop())).status, 200);
});

test("Council (#7) & Web Console / Manifest (#40)", async () => {
  const env = makeEnv();
  const res = await (await handleCouncilAction(env, { userId: "u1" }, { question: "D1 vs Postgres?" }, {
    search: async () => ({ content: "D1 is SQLite at the edge.", sources: [{ title: "D1", url: "https://developers.cloudflare.com/d1/" }] }),
    runLLM: async (p) => ({
      response: p.includes("Council Coordinator")
        ? JSON.stringify({ consensus: "Use D1 for edge read-heavy apps.", disagreements: ["Write scaling"], keyTakeaways: ["Zero egress"], confidence: 0.9 })
        : "Grounded technical view."
    })
  })).json();
  assert.equal(res.agents.length, 3);
  assert.equal(res.confidence, 0.9);
  assert.match(res.consensus, /D1/);

  const manifest = buildFeaturesManifest("https://nexus.test");
  assert.equal(manifest.plans.length, 4);
  assert.ok(manifest.actions.core.includes("council"));
  const html = renderWebConsoleHtml();
  assert.match(html, /NEXUS AI Command Console/);
});
