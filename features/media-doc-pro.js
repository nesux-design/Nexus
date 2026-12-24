/**
 * NEXUS Media & Document Pro Pack:
 *   #23 Binary DOCX, XLSX, multi-page PDF, Unicode print-ready HTML, MD, CSV exports
 *   #32 Pure-JS PNG region mask generator + multi-ref image editing diagnostics
 *   #36 Active TTS router (ElevenLabs/Cartesia/Deepgram/CF Aura-2), 2-host Audio Overview & Web Audio SFX
 */

import {
  nowIso, uid, slugify, userOk, jsonRes, errRes, safeParseJson,
  escapeHtml, safeJsonForScript, sanitizeText, b64ToBytes, bytesToB64, stripDataUrlPrefix
} from "./utils.js";

// ── Pure-JS CRC32 + ZIP writer (zero dependencies, Workers + Node safe) ──
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  CRC_TABLE[i] = c >>> 0;
}

export function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

async function adler32(bytes) {
  let a = 1, b = 0;
  for (let i = 0; i < bytes.length; i++) {
    a = (a + bytes[i]) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

function u16le(v) { return [v & 0xff, (v >>> 8) & 0xff]; }
function u32le(v) { return [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff]; }
function u32be(v) { return [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff]; }

export function buildZipBytes(fileEntries) {
  const te = new TextEncoder();
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, content] of Object.entries(fileEntries)) {
    const nb = te.encode(name);
    const data = content instanceof Uint8Array ? content : te.encode(String(content));
    const crc = crc32(data);
    const lh = new Uint8Array([
      0x50, 0x4b, 0x03, 0x04, ...u16le(20), 0, 0, ...u16le(0), 0, 0, 0, 0,
      ...u32le(crc), ...u32le(data.length), ...u32le(data.length),
      ...u16le(nb.length), ...u16le(0)
    ]);
    const ch = new Uint8Array([
      0x50, 0x4b, 0x01, 0x02, ...u16le(20), ...u16le(20), 0, 0, ...u16le(0), 0, 0, 0, 0,
      ...u32le(crc), ...u32le(data.length), ...u32le(data.length),
      ...u16le(nb.length), ...u16le(0), ...u16le(0), ...u16le(0), ...u16le(0),
      ...u32le(0), ...u32le(offset)
    ]);
    locals.push(lh, nb, data);
    centrals.push(ch, nb);
    offset += lh.length + nb.length + data.length;
  }
  const cdLen = centrals.reduce((s, b) => s + b.length, 0);
  const count = Object.keys(fileEntries).length;
  const eocd = new Uint8Array([
    0x50, 0x4b, 0x05, 0x06, 0, 0, 0, 0, ...u16le(count), ...u16le(count),
    ...u32le(cdLen), ...u32le(offset), 0, 0
  ]);
  const total = offset + cdLen + eocd.length;
  const out = new Uint8Array(total);
  let p = 0;
  for (const part of [...locals, ...centrals, eocd]) { out.set(part, p); p += part.length; }
  return out;
}

function xmlEsc(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function colName(idx) {
  let n = idx + 1, out = "";
  while (n > 0) { const r = (n - 1) % 26; out = String.fromCharCode(65 + r) + out; n = Math.floor((n - 1) / 26); }
  return out;
}

export function generateDocxBytes({ title = "NEXUS Document", paragraphs = [], tables = [] }) {
  const body = [];
  body.push(`<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="36"/></w:rPr><w:t xml:space="preserve">${xmlEsc(title)}</w:t></w:r></w:p>`);
  for (const p of paragraphs) {
    const txt = String(p || "");
    if (/^##\s+/.test(txt)) {
      body.push(`<w:p><w:r><w:rPr><w:b/><w:sz w:val="28"/></w:rPr><w:t xml:space="preserve">${xmlEsc(txt.replace(/^##\s+/, ""))}</w:t></w:r></w:p>`);
    } else if (/^[-*]\s+/.test(txt)) {
      body.push(`<w:p><w:r><w:t xml:space="preserve">• ${xmlEsc(txt.replace(/^[-*]\s+/, ""))}</w:t></w:r></w:p>`);
    } else {
      body.push(`<w:p><w:r><w:t xml:space="preserve">${xmlEsc(txt)}</w:t></w:r></w:p>`);
    }
  }
  for (const tbl of tables) {
    const allRows = [tbl.headers || [], ...(tbl.rows || [])];
    const rowsXml = allRows.map((row, ri) => {
      const cells = row.map((cell) =>
        `<w:tc><w:p><w:r>${ri === 0 ? "<w:rPr><w:b/></w:rPr>" : ""}<w:t xml:space="preserve">${xmlEsc(cell)}</w:t></w:r></w:p></w:tc>`
      ).join("");
      return `<w:tr>${cells}</w:tr>`;
    }).join("");
    body.push(`<w:tbl><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4" w:color="CBD5E1"/><w:bottom w:val="single" w:sz="4" w:color="CBD5E1"/><w:insideH w:val="single" w:sz="4" w:color="E2E8F0"/></w:tblBorders></w:tblPr>${rowsXml}</w:tbl>`);
  }
  body.push(`<w:sectPr><w:pgSz w:w="12240" w:h="15840"/></w:sectPr>`);

  return buildZipBytes({
    "[Content_Types].xml": `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
    "_rels/.rels": `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
    "word/document.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body.join("")}</w:body></w:document>`
  });
}

export function generateXlsxBytes({ sheetName = "Sheet1", headers = [], rows = [] }) {
  const safeSheet = xmlEsc(String(sheetName || "Sheet1").slice(0, 31));
  const allRows = headers.length ? [headers, ...rows] : rows;
  const rowsXml = allRows.map((row, ri) => {
    const rNum = ri + 1;
    const cells = row.map((val, ci) => {
      const ref = `${colName(ci)}${rNum}`;
      const styleAttr = ri === 0 ? ` s="1"` : "";
      if (typeof val === "string" && val.startsWith("=")) {
        return `<c r="${ref}"${styleAttr}><f>${xmlEsc(val.slice(1))}</f></c>`;
      }
      if (typeof val === "number" && Number.isFinite(val)) {
        return `<c r="${ref}"${styleAttr}><v>${val}</v></c>`;
      }
      return `<c r="${ref}" t="inlineStr"${styleAttr}><is><t xml:space="preserve">${xmlEsc(val)}</t></is></c>`;
    }).join("");
    return `<row r="${rNum}">${cells}</row>`;
  }).join("");

  return buildZipBytes({
    "[Content_Types].xml": `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    "_rels/.rels": `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/_rels/workbook.xml.rels": `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    "xl/workbook.xml": `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${safeSheet}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/styles.xml": `<?xml version="1.0" encoding="UTF-8"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="1"><fill><patternFill patternType="none"/></fill></fills><borders count="1"><border/></borders><cellXfs count="2"><xf fontId="0" fillId="0" borderId="0"/><xf fontId="1" fillId="0" borderId="0" applyFont="1"/></cellXfs></styleSheet>`,
    "xl/worksheets/sheet1.xml": `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowsXml}</sheetData></worksheet>`
  });
}

function pdfEsc(s) {
  return String(s || "").replace(/[^\x20-\x7E]/g, "?").replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

function wrapPdfLines(text, maxChars = 84) {
  const out = [];
  for (const para of String(text || "").replace(/\r\n/g, "\n").split("\n")) {
    if (!para.trim()) { out.push(""); continue; }
    let cur = "";
    for (const w of para.split(/\s+/)) {
      if ((cur + " " + w).trim().length > maxChars) {
        if (cur) out.push(cur);
        cur = w;
      } else {
        cur = (cur ? cur + " " : "") + w;
      }
    }
    if (cur) out.push(cur);
  }
  return out;
}

export function generateMultiPagePdfBytes(title, bodyText) {
  const lines = wrapPdfLines(bodyText, 86);
  const perPage = 44;
  const pages = [];
  for (let i = 0; i < Math.max(1, lines.length); i += perPage) pages.push(lines.slice(i, i + perPage));

  const objects = [];
  const addObj = (str) => { objects.push(str); return objects.length; };
  const catalogId = addObj("");
  const pagesId = addObj("");
  const fontId = addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const fontBoldId = addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>");
  const pageIds = [];

  pages.forEach((pgLines, pi) => {
    const ops = [
      "BT", `/F2 16 Tf`, "50 755 Td", `(${pdfEsc(title)}) Tj`, "ET",
      "BT", `/F1 10 Tf`, "50 725 Td", "14 TL"
    ];
    for (const ln of pgLines) ops.push(`(${pdfEsc(ln)}) Tj T*`);
    ops.push("ET", "BT", `/F1 8 Tf`, "50 32 Td", `(NEXUS Document Export  |  Page ${pi + 1} of ${pages.length}) Tj`, "ET");
    const stream = ops.join("\n");
    const contentId = addObj(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    const pid = addObj(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontId} 0 R /F2 ${fontBoldId} 0 R >> >> /Contents ${contentId} 0 R >>`);
    pageIds.push(pid);
  });

  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`;

  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefPos = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;
  return new TextEncoder().encode(pdf);
}

export function renderUnicodePrintHtml({ title, content, tables = [] }) {
  const tblHtml = tables.map((t) => {
    const hdr = (t.headers || []).map((h) => `<th>${escapeHtml(h)}</th>`).join("");
    const rows = (t.rows || []).map((r) => `<tr>${r.map((c) => `<td>${escapeHtml(c)}</td>`).join("")}</tr>`).join("");
    return `<table><thead><tr>${hdr}</tr></thead><tbody>${rows}</tbody></table>`;
  }).join("");
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
body{margin:0;padding:36px 28px;font-family:system-ui,-apple-system,"Noto Sans Devanagari",sans-serif;color:#0f172a;max-width:860px;margin:auto;line-height:1.65;background:#fff}
h1{font-size:28px;border-bottom:2px solid #4f46e5;padding-bottom:8px;margin-top:0}
table{width:100%;border-collapse:collapse;margin:18px 0}th,td{border:1px solid #cbd5e1;padding:8px 10px;text-align:left;font-size:13px}th{background:#f1f5f9}
.bar{display:flex;justify-content:space-between;align-items:center;margin-bottom:20px;font-size:12px;color:#475569}
button{background:#4f46e5;color:#fff;border:0;border-radius:8px;padding:7px 14px;cursor:pointer;font-weight:600}
pre{white-space:pre-wrap;font-family:inherit;font-size:15px}
@media print{.noprint{display:none}body{padding:0}}
</style></head><body>
<div class="bar noprint"><span>NEXUS Unicode Print Report (Hindi/Emoji safe)</span><button onclick="window.print()">Print / Save PDF</button></div>
<h1>${escapeHtml(title)}</h1>
<pre>${escapeHtml(content)}</pre>${tblHtml}</body></html>`;
}

function parseStructuredRowsFromText(content) {
  const lines = String(content || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return { headers: [], rows: [] };

  // 1) Markdown table: | Col1 | Col2 |
  const mdLines = lines.filter((l) => /^\|.*\|$/.test(l));
  if (mdLines.length >= 2) {
    const clean = mdLines.filter((l) => !/^\|[\s:|\-]+\|$/.test(l)).map((l) => l.slice(1, -1).split("|").map((c) => c.trim()));
    if (clean.length >= 2) return { headers: clean[0], rows: clean.slice(1) };
  }
  // 2) CSV or TSV
  const sep = lines.every((l) => l.includes("\t")) ? "\t" : (lines.filter((l) => l.includes(",")).length >= Math.min(2, lines.length) ? "," : null);
  if (sep) {
    const parsed = lines.map((l) => l.split(sep).map((c) => c.trim().replace(/^"|"$/g, "")));
    if (parsed[0]?.length >= 2) return { headers: parsed[0], rows: parsed.slice(1) };
  }
  // 3) Key: Value / Key - Number (e.g. Rent: 18000)
  const kv = lines.map((l) => l.match(/^([^:–\-]{2,40})[:–\-]\s*(?:₹|INR|Rs\.?)?\s*([0-9][0-9,.\s]*)$/i)).filter(Boolean);
  if (kv.length >= 2) {
    const rows = kv.map((m) => [m[1].trim(), Number(m[2].replace(/[,\s]/g, ""))]);
    return { headers: ["Item", "Amount"], rows };
  }
  return { headers: ["#", "Content"], rows: lines.map((l, i) => [i + 1, l]) };
}

export async function handleDocExport(env, auth, body, workerBase = "https://nexus-a1.apikeyakhilka.workers.dev") {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const format = String(body.format || "docx").toLowerCase().trim();
  const title = sanitizeText(body.title || "NEXUS Document", 100);
  const content = String(body.content || body.text || (body._fromMetaTool ? body.message : "") || "").slice(0, 100000);
  const parsedTbl = (!Array.isArray(body.headers) || !body.headers.length) && (!Array.isArray(body.rows) || !body.rows.length)
    ? parseStructuredRowsFromText(content)
    : { headers: [], rows: [] };
  const headers = Array.isArray(body.headers) && body.headers.length ? body.headers : parsedTbl.headers;
  const rows = Array.isArray(body.rows) && body.rows.length ? body.rows : parsedTbl.rows;
  const tables = Array.isArray(body.tables) && body.tables.length
    ? body.tables
    : (headers.length && rows.length && (format === "docx" || format === "html_print" || format === "html") && headers[0] !== "#"
      ? [{ headers, rows }]
      : []);
  const slug = slugify(title, 40);

  let bytes = null;
  let mime = "application/octet-stream";
  let ext = format;
  let textHtml = null;

  if (format === "docx") {
    bytes = generateDocxBytes({ title, paragraphs: content.split(/\r?\n/), tables });
    mime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  } else if (format === "xlsx") {
    let finalRows = rows.length ? rows.map((r) => r.map((cell) => {
      if (typeof cell === "string" && /^-?\d+(\.\d+)?$/.test(cell.trim()) && cell.trim().length <= 15) {
        return Number(cell.trim());
      }
      return cell;
    })) : [];
    // Add live Excel =SUM formula row when column 2 is numeric across 2+ rows
    if (finalRows.length >= 2 && headers.length >= 2 && finalRows.every((r) => typeof r[1] === "number" && Number.isFinite(r[1]))) {
      finalRows.push(["TOTAL", `=SUM(B2:B${finalRows.length + 1})`]);
    }
    bytes = generateXlsxBytes({ sheetName: body.sheetName || title.slice(0, 24) || "Sheet1", headers: headers.length ? headers : ["Item", "Value"], rows: finalRows });
    mime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  } else if (format === "pdf") {
    bytes = generateMultiPagePdfBytes(title, content || rows.map((r) => r.join(" | ")).join("\n"));
    mime = "application/pdf";
  } else if (format === "csv") {
    const csvRows = [headers, ...rows].filter((r) => r.length).map((r) => r.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
    bytes = new TextEncoder().encode(csvRows || content);
    mime = "text/csv; charset=utf-8";
  } else if (format === "md") {
    bytes = new TextEncoder().encode(`# ${title}\n\n${content}`);
    mime = "text/markdown; charset=utf-8";
  } else if (format === "html_print" || format === "html") {
    textHtml = renderUnicodePrintHtml({ title, content, tables });
    mime = "text/html; charset=utf-8";
    ext = "html";
  } else {
    return errRes("INVALID_FORMAT", "format must be docx | xlsx | pdf | html_print | csv | md", 400);
  }

  const docToken = uid("doc");
  const fileName = `${slug}.${ext}`;
  const b64 = textHtml ? null : bytesToB64(bytes);
  let kvStored = true;
  try {
    await env.KV.put(`export_doc:${docToken}`, JSON.stringify({ fileName, mime, b64, html: textHtml }), { expirationTtl: 86400 });
  } catch {
    kvStored = false;
  }
  return jsonRes({
    success: true,
    action: "doc_export",
    format,
    fileName,
    mimeType: mime,
    sizeBytes: textHtml ? textHtml.length : bytes.length,
    downloadUrl: kvStored ? `${workerBase}/doc/${docToken}` : null,
    kvStored,
    ...(b64 && (b64.length < 200000 || !kvStored) ? { base64: b64 } : {}),
    unicodeSafe: format !== "pdf",
    schemaVersion: 2
  });
}

export async function handleDocRoute(env, token) {
  const rec = await env.KV.get(`export_doc:${token}`, { type: "json" }).catch(() => null);
  if (!rec) return new Response("Document expired or not found", { status: 404 });
  if (rec.html) {
    return new Response(rec.html, {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'",
        "X-Content-Type-Options": "nosniff"
      }
    });
  }
  return new Response(b64ToBytes(rec.b64), {
    headers: {
      "Content-Type": rec.mime,
      "Content-Disposition": `attachment; filename="${String(rec.fileName || "document").replace(/[^a-zA-Z0-9._-]/g, "_")}"`,
      "X-Content-Type-Options": "nosniff"
    }
  });
}

// ── #32 Pure-JS Binary PNG Region Mask Generator + Multi-Ref Image Diagnostics ──
function pngChunk(type, data) {
  const tb = new TextEncoder().encode(type);
  const combined = new Uint8Array(4 + data.length);
  combined.set(tb, 0);
  combined.set(data, 4);
  const crc = crc32(combined);
  const out = new Uint8Array(12 + data.length);
  out.set(u32be(data.length), 0);
  out.set(tb, 4);
  out.set(data, 8);
  out.set(u32be(crc), 8 + data.length);
  return out;
}

/** Generates a spec-valid grayscale PNG mask (white=edit region, black=preserve). */
export async function buildRegionMaskPng(width = 512, height = 512, region = { x: 25, y: 25, width: 50, height: 50, unit: "percent" }) {
  const w = Math.min(Math.max(Math.round(width), 32), 1024);
  const h = Math.min(Math.max(Math.round(height), 32), 1024);
  const isPct = region.unit === "percent" || (region.x <= 100 && region.y <= 100 && region.width <= 100 && region.height <= 100 && region.unit !== "px");
  const rx = isPct ? Math.round((region.x / 100) * w) : Math.round(region.x);
  const ry = isPct ? Math.round((region.y / 100) * h) : Math.round(region.y);
  const rw = isPct ? Math.round((region.width / 100) * w) : Math.round(region.width);
  const rh = isPct ? Math.round((region.height / 100) * h) : Math.round(region.height);

  // Raw scanlines: 1 filter byte (0) + w bytes grayscale per row
  const raw = new Uint8Array(h * (1 + w));
  for (let y = 0; y < h; y++) {
    const rowStart = y * (1 + w);
    raw[rowStart] = 0;
    const inY = y >= ry && y < ry + rh;
    for (let x = 0; x < w; x++) {
      raw[rowStart + 1 + x] = (inY && x >= rx && x < rx + rw) ? 255 : 0;
    }
  }
  // zlib-wrapped deflate using Web CompressionStream("deflate")
  const cs = new CompressionStream("deflate");
  const writer = cs.writable.getWriter();
  writer.write(raw);
  writer.close();
  const idat = new Uint8Array(await new Response(cs.readable).arrayBuffer());

  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = new Uint8Array([...u32be(w), ...u32be(h), 8, 0, 0, 0, 0]);
  const c1 = pngChunk("IHDR", ihdr);
  const c2 = pngChunk("IDAT", idat);
  const c3 = pngChunk("IEND", new Uint8Array(0));
  const out = new Uint8Array(sig.length + c1.length + c2.length + c3.length);
  out.set(sig, 0);
  out.set(c1, sig.length);
  out.set(c2, sig.length + c1.length);
  out.set(c3, sig.length + c1.length + c2.length);
  return out;
}

export async function handleImageEditPro(env, auth, body, deps) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const mode = String(body.mode || "edit").toLowerCase();
  const instruction = sanitizeText(body.instruction || body.prompt || "", 1500) || (mode === "remove_bg" ? "Remove background cleanly onto studio white." : "");
  if (!instruction) return errRes("INSTRUCTION_REQUIRED", "instruction is required", 400);

  const rawList = [];
  if (body.image || body.imageBase64 || body.base64 || body.imageId) rawList.push(body.image || body.imageBase64 || body.base64 || body.imageId);
  if (Array.isArray(body.referenceImages)) rawList.push(...body.referenceImages);
  if (!rawList.length) return errRes("IMAGE_REQUIRED", "At least one image or referenceImages[] required", 400);

  const refs = [];
  for (const r of rawList.slice(0, 5)) {
    const s = String(r || "").trim();
    if (/^[a-zA-Z0-9_-]{6,64}$/.test(s) && !s.startsWith("data:") && deps.getImageFromKV) {
      const stored = await deps.getImageFromKV(env, s).catch(() => null);
      if (stored) {
        const buf = stored instanceof ArrayBuffer ? stored : await stored.arrayBuffer();
        refs.push({ mimeType: "image/png", base64: bytesToB64(new Uint8Array(buf)) });
        continue;
      }
    }
    if (s.length > 40) refs.push(stripDataUrlPrefix(s));
  }
  if (!refs.length) return errRes("IMAGE_LOAD_FAILED", "Could not load reference images", 400);

  const diagnostics = { attemptedProviders: [], maskGenerated: false, referenceCount: refs.length, mode };
  let maskBytes = null;
  if (body.mask) {
    maskBytes = b64ToBytes(body.mask);
  } else if (body.region && typeof body.region === "object") {
    maskBytes = await buildRegionMaskPng(body.width || 512, body.height || 512, body.region);
    diagnostics.maskGenerated = true;
  }

  let out = null;
  // 1) Try Gemini native image editing models
  const gemKey = deps.getNextKey ? deps.getNextKey("gemini") : null;
  if (gemKey) {
    const models = ["gemini-2.5-flash-image", "gemini-2.5-flash-image-preview", "gemini-2.0-flash-exp-image-generation"];
    const parts = [{ text: `${mode !== "edit" ? `[Mode: ${mode}] ` : ""}${instruction}` }];
    for (const ref of refs) parts.push({ inline_data: { mime_type: ref.mimeType, data: ref.base64 } });
    for (const m of models) {
      diagnostics.attemptedProviders.push(m);
      try {
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent?key=${gemKey}`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ contents: [{ parts }], generationConfig: { responseModalities: ["IMAGE", "TEXT"] } })
        });
        if (!res.ok) continue;
        const j = await res.json();
        const imgPart = (j?.candidates?.[0]?.content?.parts || []).find((p) => p?.inlineData?.data || p?.inline_data?.data);
        const b64 = imgPart?.inlineData?.data || imgPart?.inline_data?.data;
        if (b64) { out = { base64: b64, provider: m, mimeType: "image/png", usedNativeMultiRef: refs.length > 1, regionApplied: !!(body.region || body.mask) }; break; }
      } catch {}
    }
  }

  // 2) Try CF Workers AI inpainting with real PNG mask when region/mask provided
  if (!out && env?.AI && maskBytes) {
    diagnostics.attemptedProviders.push("@cf/runwayml/stable-diffusion-v1-5-inpainting");
    try {
      const r = await env.AI.run("@cf/runwayml/stable-diffusion-v1-5-inpainting", {
        prompt: instruction, image: [...b64ToBytes(refs[0].base64)], mask: [...maskBytes], num_steps: 20, strength: Number(body.strength) || 0.85
      });
      if (r instanceof Uint8Array || r?.image) {
        out = { base64: r?.image || bytesToB64(r), provider: "sd-v1-5-inpainting", mimeType: "image/png", usedNativeMultiRef: false, regionApplied: true };
      }
    } catch {}
  }

  // 3) Vision multi-ref prompt synthesis + CF Flux fallback
  if (!out && env?.AI) {
    let synth = instruction;
    if (refs.length > 1 && deps.analyzeImage) {
      const descs = [];
      for (let i = 0; i < Math.min(refs.length, 3); i++) {
        try {
          const d = await deps.analyzeImage(`data:${refs[i].mimeType};base64,${refs[i].base64}`, "Describe main subject, colors, lighting, and style in 1 concise sentence.");
          if (d) descs.push(`Ref ${i + 1}: ${String(d).slice(0, 180)}`);
        } catch {}
      }
      if (descs.length) synth = `${instruction}. Combine: ${descs.join(" | ")}`;
    }
    diagnostics.attemptedProviders.push("@cf/black-forest-labs/flux-1-schnell");
    try {
      const r = await env.AI.run("@cf/black-forest-labs/flux-1-schnell", { prompt: synth.slice(0, 500), width: 1024, height: 1024, num_steps: 4 });
      if (r?.image) out = { base64: r.image, provider: "flux-1-schnell", mimeType: "image/png", usedNativeMultiRef: false, regionApplied: false };
    } catch {}
  }

  if (!out) return errRes("IMAGE_EDIT_PRO_FAILED", "No image editing backend succeeded", 502, { diagnostics });
  const blob = new Blob([b64ToBytes(out.base64)], { type: out.mimeType });
  const imageId = deps.generateId ? deps.generateId() : uid("img");
  if (deps.saveImageToKV) await deps.saveImageToKV(env, imageId, blob);
  if (deps.saveImageMeta) await deps.saveImageMeta(env, imageId, auth.userId, instruction, out.provider);
  const url = `${deps.workerUrl || "https://nexus-a1.apikeyakhilka.workers.dev"}/image/${imageId}`;
  return jsonRes({ success: true, action: "image_edit_v2", imageId, url, ...out, diagnostics, schemaVersion: 2 });
}

// ── #36 Active TTS Router (CF Aura-2), 2-Host Audio Overview & Web Audio SFX ──
async function synthesizeSpeechBytes(env, text, speaker = "asteria") {
  // 1) ElevenLabs if configured
  const elKey = String(env?.ELEVENLABS_API_KEYS || "").split(",")[0]?.trim();
  if (elKey) {
    try {
      const voiceId = speaker === "male" || speaker === "orion" ? "pNInz6obpgDQGcFmaJgB" : "21m00Tcm4TlvDq8ikWAM";
      const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`, {
        method: "POST", headers: { "xi-api-key": elKey, "Content-Type": "application/json", Accept: "audio/mpeg" },
        body: JSON.stringify({ text: text.slice(0, 1000), model_id: "eleven_turbo_v2_5" })
      });
      if (r.ok) return { bytes: new Uint8Array(await r.arrayBuffer()), mime: "audio/mpeg", provider: "elevenlabs" };
    } catch {}
  }
  // 2) Active Cloudflare Workers AI Deepgram Aura-2 / Aura-1 (no external API key needed!)
  if (env?.AI) {
    for (const model of ["@cf/deepgram/aura-2-en", "@cf/deepgram/aura-1"]) {
      try {
        const res = await env.AI.run(model, { text: text.slice(0, 800), speaker: speaker === "male" || speaker === "orion" ? "orion" : "asteria" });
        if (res instanceof ReadableStream) {
          const buf = await new Response(res).arrayBuffer();
          if (buf.byteLength > 100) return { bytes: new Uint8Array(buf), mime: "audio/mpeg", provider: model };
        } else if (res instanceof Uint8Array || res instanceof ArrayBuffer) {
          const u8 = res instanceof Uint8Array ? res : new Uint8Array(res);
          if (u8.byteLength > 100) return { bytes: u8, mime: "audio/mpeg", provider: model };
        } else if (res?.audio) {
          return { bytes: b64ToBytes(res.audio), mime: "audio/mpeg", provider: model };
        }
      } catch {}
    }
  }
  return null;
}

export async function handleTtsSpeak(env, auth, body, workerBase = "https://nexus-a1.apikeyakhilka.workers.dev") {
  const text = sanitizeText(body.text || body.message || "", 1500);
  if (!text) return errRes("TEXT_REQUIRED", "text is required", 400);
  const syn = await synthesizeSpeechBytes(env, text, body.voice || body.speaker || "asteria");
  if (!syn) return jsonRes({ success: true, action: "tts_speak", provider: "client_speech_synthesis", fallback: true, text, note: "Server TTS unavailable; play via device SpeechSynthesis.", schemaVersion: 2 });
  const token = uid("aud");
  await env.KV.put(`audio_bin:${token}`, JSON.stringify({ mime: syn.mime, b64: bytesToB64(syn.bytes) }), { expirationTtl: 86400 });
  return jsonRes({ success: true, action: "tts_speak", provider: syn.provider, mimeType: syn.mime, url: `${workerBase}/audio/${token}`, sizeBytes: syn.bytes.length, schemaVersion: 2 });
}

export async function handleAudioOverview(env, auth, body, deps) {
  const topic = sanitizeText(body.topic || body.title || body.content || "", 3000);
  if (!topic) return errRes("TOPIC_REQUIRED", "topic or content is required", 400);
  const lang = String(body.language || "hinglish").toLowerCase();
  const prompt = `Create a lively, insightful 2-host podcast script (6-8 short turns, max 90 words total per turn) explaining: ${topic}\nHosts: Aarav (curious analyst, male) and Meera (sharp explainer, female).\nLanguage: ${lang === "hinglish" ? "natural Hinglish (Roman script)" : "English"}.\nReturn JSON array ONLY: [{"speaker":"Aarav","gender":"male","text":"..."},{"speaker":"Meera","gender":"female","text":"..."}].`;
  const aiOut = await deps.runLLM(prompt, [{ role: "user", content: prompt }], { webSearch: body.useWebSearch === true, priority: "quality" });
  let script = safeParseJson(aiOut?.response, null);
  if (!Array.isArray(script) || !script.length) {
    script = [
      { speaker: "Aarav", gender: "male", text: `Aaj baat karte hain ${topic.slice(0, 80)} ke baare mein.` },
      { speaker: "Meera", gender: "female", text: `Bilkul! Isko simple points mein samajhte hain.` }
    ];
  }
  const maxTurns = String(body.duration || "").toLowerCase() === "short" ? 4 : 6;
  script = script.slice(0, maxTurns);

  // Synthesize audio clips in parallel with bounded timeout so Cloudflare stays responsive
  const synthWithTimeout = async (turn) => {
    let timer;
    try {
      return await Promise.race([
        synthesizeSpeechBytes(env, turn.text, turn.gender === "male" ? "orion" : "asteria"),
        new Promise((resolve) => { timer = setTimeout(() => resolve(null), 12000); })
      ]);
    } catch {
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  };
  const clipResults = await Promise.all(script.map(async (turn) => {
    const syn = await synthWithTimeout(turn);
    if (syn) {
      return { ...turn, audioDataUrl: `data:${syn.mime};base64,${bytesToB64(syn.bytes)}`, provider: syn.provider };
    }
    return { ...turn, audioDataUrl: null };
  }));
  const serverAudio = clipResults.some((c) => !!c.audioDataUrl);
  const clips = clipResults;
  const token = uid("pod");
  const title = sanitizeText(body.title || `Audio Overview: ${topic.slice(0, 50)}`, 80);
  const ambient = ["rain", "lofi", "none"].includes(String(body.ambient || "none")) ? String(body.ambient || "none") : "none";
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title>
<style>body{margin:0;background:#070b14;color:#e2e8f0;font-family:system-ui,sans-serif;padding:22px}.wrap{max-width:720px;margin:auto}h1{font-size:22px;margin:0 0 8px}.ctrl{display:flex;gap:8px;flex-wrap:wrap;margin:14px 0}button{background:#4f46e5;color:#fff;border:0;border-radius:10px;padding:9px 16px;font-weight:600;cursor:pointer}button.alt{background:#1e293b}.turn{padding:12px 14px;border-radius:12px;background:#111827;border:1px solid #1f2937;margin:8px 0}.turn.active{border-color:#6366f1;background:#1e1b4b}.spk{font-size:12px;font-weight:700;color:#818cf8;margin-bottom:4px}</style></head><body>
<div class="wrap"><h1>🎙️ ${escapeHtml(title)}</h1><div style="color:#94a3b8;font-size:13px">${serverAudio ? "Powered by Workers AI Aura-2 + synced transcript" : "Synced transcript player (device voice fallback)"} · Ambient: ${escapeHtml(ambient)}</div>
<div class="ctrl"><button onclick="playAll()">▶ Play Podcast</button><button class="alt" onclick="stopAll()">■ Stop</button><button class="alt" onclick="toggleSpeed()" id="spd">1.0x</button></div>
<div id="list"></div></div>
<script>
const turns=${safeJsonForScript(clips)};
let rate=1.0, idx=0, stopped=true, curAudio=null;
const list=document.getElementById("list");
turns.forEach((t,i)=>{const d=document.createElement("div");d.className="turn";d.id="t"+i;const s=document.createElement("div");s.className="spk";s.textContent=t.speaker;const p=document.createElement("div");p.textContent=t.text;d.append(s,p);list.appendChild(d);});
function hi(i){document.querySelectorAll(".turn").forEach((el,k)=>el.classList.toggle("active",k===i));}
function toggleSpeed(){rate=rate===1?1.25:rate===1.25?1.5:1;document.getElementById("spd").textContent=rate.toFixed(2).replace(/\\.00$/,".0")+"x";if(curAudio)curAudio.playbackRate=rate;}
function stopAll(){stopped=true;if(curAudio){curAudio.pause();curAudio=null;}if(window.speechSynthesis)speechSynthesis.cancel();hi(-1);}
function playNext(){if(stopped||idx>=turns.length){hi(-1);return;}hi(idx);const t=turns[idx++];if(t.audioDataUrl){curAudio=new Audio(t.audioDataUrl);curAudio.playbackRate=rate;curAudio.onended=playNext;curAudio.onerror=playNext;curAudio.play();}else if(window.speechSynthesis){const u=new SpeechSynthesisUtterance(t.text);u.rate=rate;u.pitch=t.gender==="female"?1.15:0.95;u.onend=playNext;speechSynthesis.speak(u);}else{setTimeout(playNext,1500);}}
function playAll(){stopAll();stopped=false;idx=0;playNext();}
</script></body></html>`;
  await env.KV.put(`audio_page:${token}`, html, { expirationTtl: 86400 * 7 });
  const baseUrl = deps.workerUrl || "https://nexus-a1.apikeyakhilka.workers.dev";
  return jsonRes({ success: true, action: "audio_overview", title, serverAudio, url: `${baseUrl}/audio/${token}`, turns: script, schemaVersion: 2 });
}

export async function handleAudioSfx(env, auth, body, workerBase = "https://nexus-a1.apikeyakhilka.workers.dev") {
  const preset = ["rain", "ocean", "brown_noise", "lofi_pad", "focus_binaural", "chime"].includes(String(body.preset || "rain").toLowerCase())
    ? String(body.preset || "rain").toLowerCase()
    : "rain";
  const token = uid("sfx");
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>NEXUS Sound Studio — ${escapeHtml(preset)}</title>
<style>body{margin:0;background:#070b14;color:#e2e8f0;font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh}.card{background:#111827;border:1px solid #1f2937;border-radius:18px;padding:24px;width:min(420px,92vw);text-align:center}button{background:#4f46e5;color:#fff;border:0;border-radius:10px;padding:10px 18px;margin:6px;font-weight:600;cursor:pointer}button.alt{background:#1e293b}select,input{width:100%;margin:8px 0;padding:8px;border-radius:8px;background:#0f172a;color:#e2e8f0;border:1px solid #334155}</style></head><body>
<div class="card"><h2>🔊 NEXUS Sound Studio</h2><p style="color:#94a3b8;font-size:13px">Zero-API procedural Web Audio soundscape</p>
<select id="preset"><option value="rain">Rain</option><option value="ocean">Ocean Waves</option><option value="brown_noise">Brown Noise</option><option value="lofi_pad">Lo-Fi Pad</option><option value="focus_binaural">Focus Binaural (40Hz)</option><option value="chime">Warm Chime</option></select>
<input id="vol" type="range" min="0" max="1" step="0.05" value="0.35">
<div><button onclick="start()">▶ Play</button><button class="alt" onclick="stop()">■ Stop</button></div></div>
<script>
document.getElementById("preset").value=${safeJsonForScript(preset)};
let ctx=null,gain=null,src=null;
function stop(){if(ctx){ctx.close();ctx=null;}}
function start(){stop();const p=document.getElementById("preset").value;ctx=new (window.AudioContext||window.webkitAudioContext)();gain=ctx.createGain();gain.gain.value=+document.getElementById("vol").value;gain.connect(ctx.destination);
document.getElementById("vol").oninput=e=>{if(gain)gain.gain.value=+e.target.value;};
if(p==="rain"||p==="brown_noise"||p==="ocean"){const len=ctx.sampleRate*2,buf=ctx.createBuffer(1,len,ctx.sampleRate),d=buf.getChannelData(0);let last=0;for(let i=0;i<len;i++){const w=Math.random()*2-1;d[i]=p==="brown_noise"?(last=(last+0.02*w)/1.02)*3.5:w*0.5;}src=ctx.createBufferSource();src.buffer=buf;src.loop=true;const flt=ctx.createBiquadFilter();flt.type=p==="rain"?"bandpass":"lowpass";flt.frequency.value=p==="rain"?1200:p==="ocean"?320:420;src.connect(flt);flt.connect(gain);src.start();}
else if(p==="focus_binaural"){const o1=ctx.createOscillator(),o2=ctx.createOscillator();o1.frequency.value=200;o2.frequency.value=240;o1.connect(gain);o2.connect(gain);o1.start();o2.start();}
else{const freqs=p==="lofi_pad"?[220,261.63,329.63,392]:[523.25,659.25,783.99];freqs.forEach(f=>{const o=ctx.createOscillator();o.type="sine";o.frequency.value=f;const g=ctx.createGain();g.gain.value=0.12;o.connect(g);g.connect(gain);o.start();if(p==="chime")g.gain.exponentialRampToValueAtTime(0.001,ctx.currentTime+2.5);});}}
</script></body></html>`;
  await env.KV.put(`audio_page:${token}`, html, { expirationTtl: 86400 * 7 });
  return jsonRes({ success: true, action: "audio_sfx", preset, url: `${workerBase}/audio/${token}`, schemaVersion: 2 });
}

export async function handleAudioRoute(env, token) {
  const page = await env.KV.get(`audio_page:${token}`).catch(() => null);
  if (page) {
    return new Response(page, {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; media-src data: blob: 'self'",
        "X-Content-Type-Options": "nosniff"
      }
    });
  }
  const bin = await env.KV.get(`audio_bin:${token}`, { type: "json" }).catch(() => null);
  if (bin?.b64) {
    return new Response(b64ToBytes(bin.b64), { headers: { "Content-Type": bin.mime || "audio/mpeg", "Cache-Control": "public, max-age=3600" } });
  }
  return new Response("Audio expired or not found", { status: 404 });
}
