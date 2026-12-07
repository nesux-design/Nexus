#!/usr/bin/env python3
"""Phase 22 — QR format:json + shopping schemaVersion/apiError."""
from pathlib import Path
import sys
w = Path("worker.ts").read_text(encoding="utf-8")
if "PHASE22_QR_SHOP" in w:
    print("already"); sys.exit(0)
if "PLACEHOLDER" in w[:300]:
    print("BAD"); sys.exit(1)
old_qr = '''async function handleQRAction(body) {
  const text = body.text || body.data || body.message || body.content;
  if (!text)
    return new Response(JSON.stringify({ error: "Text required" }), { status: 400, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
  const qr = await generateQRCodeQuantum(text, body.size || 300);
  if (qr.success)
    return new Response(qr.blob, { headers: { "Content-Type": "image/png" } });
  return new Response(JSON.stringify({ error: "QR generation failed" }), { status: 500, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
}'''
new_qr = '''async function handleQRAction(body) {
  // PHASE22_QR_SHOP
  const text = body.text || body.data || body.message || body.content || body.url;
  if (!text) return apiError("TEXT_REQUIRED", "Text required for QR", 400);
  const size = Math.min(Math.max(Number(body.size) || 300, 100), 1000);
  const qr = await generateQRCodeQuantum(text, size);
  if (!qr.success) return apiError("QR_FAILED", "QR generation failed", 500);
  if (body.format === "json" || body.json === true) {
    const buf = await qr.blob.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let binary = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    const b64 = btoa(binary);
    return jsonResponse({
      success: true,
      contentType: "image/png",
      size,
      data: text.substring(0, 500),
      imageBase64: b64,
      dataUrl: "data:image/png;base64," + b64,
      schemaVersion: 2
    });
  }
  return new Response(qr.blob, { headers: { "Content-Type": "image/png", "X-QR-Size": String(size), ...CORS_HEADERS } });
}'''
if old_qr in w:
    w = w.replace(old_qr, new_qr, 1)
    print("qr ok")
else:
    print("MISS qr"); sys.exit(1)
start = w.find("async function handleShoppingAction(env2, auth, body) {")
end = w.find('__name(handleShoppingAction, "handleShoppingAction");', start)
if start < 0 or end < 0:
    print("MISS shop"); sys.exit(1)
new_shop = r'''async function handleShoppingAction(env2, auth, body) {
  // PHASE22_QR_SHOP
  const product = body.product || body.query || body.q || body.message;
  const budget = body.budget || body.maxPrice || null;
  if (!product) return apiError("PRODUCT_REQUIRED", "Product name required", 400);
  const result = await quantumShopping(product, budget);
  const response = (result.analysis || "") + "\n\n🔗 [View on Amazon](" + (result.searchLink || "") + ")";
  return jsonResponse({
    success: true,
    response,
    analysis: result.analysis,
    searchLink: result.searchLink,
    product: result.product || product,
    budget: result.budget || budget,
    schemaVersion: 2
  });
}
'''
w = w[:start] + new_shop + w[end:]
if "phase22_qr_shop" not in w:
    for m in ["phase21_translate_dx: true", "phase20_agents_dx: true", "phase19_integrations_dx: true"]:
        if m in w:
            w = w.replace(m, m + ",\n    phase22_qr_shop: true", 1)
            break
Path("worker.ts").write_text(w, encoding="utf-8")
print("DONE")
assert "PHASE22_QR_SHOP" in Path("worker.ts").read_text()
