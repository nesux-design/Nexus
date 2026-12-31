import type { ClientCredentials, ChatMode, ResponseStyle, EffortLevel } from "./types";

const LS_UID = "nx_uid";
const LS_KEY = "nx_key";
const LS_ADM = "nx_adm";
const LS_THEME = "nx_theme";
const LS_SERIF = "nx_serif";
const LS_CHATS = "nx_local_chats_v3";

export function loadCredentials(): ClientCredentials {
  try {
    return {
      userId: localStorage.getItem(LS_UID) || "studio-user",
      apiKey: localStorage.getItem(LS_KEY) || "nexus-web",
      adminToken: localStorage.getItem(LS_ADM) || ""
    };
  } catch {
    return { userId: "studio-user", apiKey: "nexus-web", adminToken: "" };
  }
}

export function saveCredentials(c: ClientCredentials) {
  try {
    localStorage.setItem(LS_UID, c.userId.trim() || "studio-user");
    localStorage.setItem(LS_KEY, c.apiKey.trim() || "nexus-web");
    if (c.adminToken.trim()) localStorage.setItem(LS_ADM, c.adminToken.trim());
    else localStorage.removeItem(LS_ADM);
  } catch {}
}

export function loadTheme(): "dark" | "light" {
  try {
    const t = localStorage.getItem(LS_THEME);
    return t === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}

export function saveTheme(t: "dark" | "light") {
  try {
    localStorage.setItem(LS_THEME, t);
    document.documentElement.setAttribute("data-theme", t);
  } catch {}
}

export function loadSerifPref(): boolean {
  try {
    return localStorage.getItem(LS_SERIF) === "1";
  } catch {
    return false;
  }
}

export function saveSerifPref(v: boolean) {
  try {
    localStorage.setItem(LS_SERIF, v ? "1" : "0");
  } catch {}
}

function chatStorageKey(scope?: string | null): string {
  const clean = String(scope || "").trim();
  return clean && clean !== "guest" ? `${LS_CHATS}:${clean}` : LS_CHATS;
}

export function loadLocalChats<T>(scope?: string | null): T[] {
  try {
    const raw = localStorage.getItem(chatStorageKey(scope));
    return raw ? (JSON.parse(raw) as T[]) : [];
  } catch {
    return [];
  }
}

export function saveLocalChats(list: unknown[], scope?: string | null) {
  try {
    localStorage.setItem(chatStorageKey(scope), JSON.stringify(list.slice(0, 40)));
  } catch {}
}

export function buildHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const c = loadCredentials();
  const h: Record<string, string> = {
    "Content-Type": "application/json",
    "X-API-Key": c.apiKey,
    "X-User-ID": c.userId,
    "X-Nexus-Client": "web",
    ...extra
  };
  if (c.adminToken) h["X-Admin-Token"] = c.adminToken;
  return h;
}

export function cleanErrorText(raw: string, status: number): string {
  const s = String(raw || "").trim();
  if (!s) return `Server returned HTTP ${status}`;
  if (/<!doctype|<html|error code:\s*1101/i.test(s)) {
    return status === 500
      ? "Backend quota/runtime error (HTTP 500) — check Live Diagnostics"
      : `Temporary server error (HTTP ${status})`;
  }
  return s.slice(0, 260);
}

export class NexusApiError extends Error {
  code?: string;
  status: number;
  payload: any;

  constructor(message: string, status: number, payload: any = {}) {
    super(message);
    this.name = "NexusApiError";
    this.code = typeof payload?.code === "string" ? payload.code : undefined;
    this.status = status;
    this.payload = payload;
  }
}

export async function api<T = any>(payload: Record<string, any>, signal?: AbortSignal): Promise<T> {
  try {
    const res = await fetch("/api", {
      method: "POST",
      credentials: "include",
      headers: buildHeaders(),
      body: JSON.stringify(payload),
      signal
    });
    const text = await res.text();
    let data: any = null;
    try {
      data = JSON.parse(text);
    } catch {
      data = { success: false, error: cleanErrorText(text, res.status), status: res.status };
    }
    if (!res.ok && data && typeof data === "object" && data.error === undefined) {
      data.error = `HTTP ${res.status}`;
      data.success = false;
    }
    return data as T;
  } catch (e: any) {
    if (e?.name === "AbortError") throw e;
    return { success: false, error: e?.message || "Network error" } as T;
  }
}

export async function getJson<T = any>(path: string): Promise<T> {
  const res = await fetch(path, { credentials: "include", headers: buildHeaders() });
  return (await res.json()) as T;
}

export interface StreamCallbacks {
  onDelta: (fullText: string) => void;
  onThinking?: (step: string | import("./types").ThinkingStep) => void;
  onThinkingText?: (thoughtText: string) => void;
  onCard?: (cardType: string, payload: any) => void;
  onImage?: (payload: any) => void;
  onFinal?: (payload: any) => void;
}

/**
 * Separates inline <think>...</think>, <thought>...</thought>, or <reasoning>...</reasoning>
 * blocks (including unclosed streaming tags) from the visible assistant answer.
 */
export function splitThinkingFromText(raw: string): { answer: string; thinking: string } {
  const input = String(raw || "");
  if (!/<(?:think|thought|reasoning)\b/i.test(input)) {
    return { answer: input, thinking: "" };
  }
  const thoughts: string[] = [];
  let answer = input.replace(/<(think|thought|reasoning)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_, _tag, inner) => {
    const clean = String(inner || "").trim();
    if (clean) thoughts.push(clean);
    return "";
  });
  const openMatch = answer.match(/<(think|thought|reasoning)\b[^>]*>([\s\S]*)$/i);
  if (openMatch) {
    const tail = String(openMatch[2] || "").trim();
    if (tail) thoughts.push(tail);
    answer = answer.slice(0, openMatch.index);
  }
  return {
    answer: answer.replace(/^\s+/, ""),
    thinking: thoughts.join("\n\n").trim()
  };
}

export function extractImageFromPayload(d: any): string | undefined {
  if (typeof d?.imageUrl === "string" && (d.imageUrl.startsWith("http") || d.imageUrl.startsWith("data:image"))) {
    return d.imageUrl;
  }
  if (typeof d?.image === "string" && d.image.startsWith("data:image")) return d.image;
  if (typeof d?.dataUrl === "string" && d.dataUrl.startsWith("data:image")) return d.dataUrl;
  if (typeof d?.base64 === "string" && d.base64.length > 64 && !d?.action?.includes("doc") && d?.intent !== "doc_export" && !d?.fileName) {
    const mime = typeof d?.mimeType === "string" && d.mimeType.startsWith("image/") ? d.mimeType : "image/png";
    return d.base64.startsWith("data:image") ? d.base64 : `data:${mime};base64,${d.base64}`;
  }
  const photos = d?.photos;
  if (Array.isArray(photos) && photos[0]?.url) return photos[0].url;
  return undefined;
}

export async function downloadMediaUrl(url: string, filename = "nexus-image.png") {
  try {
    if (url.startsWith("data:")) {
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      return;
    }
    const res = await fetch(url);
    const blob = await res.blob();
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = objUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(objUrl), 1500);
  } catch {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

export function formatNexusModel(raw?: string): string {
  const s = String(raw || "").trim().toLowerCase();
  if (!s) return "";
  if (s.includes("vision") || s.includes("llava")) return "NEXUS Vision";
  if (s.includes("flux") || s.includes("sdxl") || s.includes("lucid") || s.includes("phoenix") || s.includes("agnes") || s.includes("image")) return "NEXUS Studio";
  if (s.includes("aura") || s.includes("eleven") || s.includes("deepgram") || s.includes("cartesia") || s.includes("whisper") || s.includes("tts") || s.includes("voice")) return "NEXUS Voice";
  if (s.includes("groq") || s.includes("cerebras") || s.includes("flash")) return "NEXUS Fast";
  if (s.includes("council") || s.includes("pro") || s.includes("think") || s.includes("big_brain")) return "NEXUS Pro";
  if (s.includes("mcp")) return "NEXUS Connected";
  if (s.includes("plugin")) return "NEXUS App";
  if (s.includes("nexus")) return raw && raw.startsWith("NEXUS") ? raw : "NEXUS";
  if (s.includes("gemini") || s.includes("sambanova") || s.includes("openrouter") || s.includes("mimo") || s.includes("gemma") || s.includes("llama") || s.includes("mistral") || s.includes("nemotron") || s.includes("glm") || s.includes("deepseek") || s.includes("gpt") || s.includes("claude")) return "NEXUS Core";
  return "NEXUS";
}

export function speakBrowserFallback(text: string): boolean {
  try {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return false;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(String(text || "").slice(0, 1200));
    u.rate = 1.02;
    u.lang = /[\u0900-\u097F]/.test(text) ? "hi-IN" : "en-IN";
    window.speechSynthesis.speak(u);
    return true;
  } catch {
    return false;
  }
}

export async function streamChatSSE(
  opts: {
    message: string;
    sessionId?: string | null;
    conversationId?: string | null;
    mode: ChatMode;
    style: ResponseStyle;
    effort: EffortLevel;
    temporary: boolean;
    rag: boolean;
    targetLanguage?: string;
    noCache?: boolean;
    projectId?: string | null;
    skillId?: string;
    image?: string | null;
    telegramAttachment?: { name: string; mime: string; base64?: string } | null;
    conversationHistory?: Array<{ role: "user" | "assistant"; content: string }>;
    searchMode?: "fusion" | "fast" | "deep";
    searchRegion?: "in" | "global";
    speedMode?: "standard" | "fast" | "ultrafast";
    orchestrator?: boolean;
    mcpConnector?: string;
    mcpConnectorName?: string;
  },
  cb: StreamCallbacks,
  signal?: AbortSignal
): Promise<any> {
  const sid = opts.temporary ? uid("tmp") : (opts.sessionId || opts.conversationId || "default");
  if (opts.mode !== "chat" && !opts.image) {
    const payload =
      opts.mode === "council"
        ? { action: "council", question: opts.message, message: opts.message }
        : opts.mode === "deeper_search"
          ? { action: "deeper_search", query: opts.message, message: opts.message, searchMode: opts.searchMode || "deep", searchRegion: opts.searchRegion || "in" }
          : opts.mode === "deep_research"
            ? { action: "deep_research", message: opts.message, searchMode: opts.searchMode || "deep", searchRegion: opts.searchRegion || "in" }
            : { action: "big_brain", message: opts.message, effort: "xhigh" };
    const data = await api(payload, signal);
    const full = data?.consensus || data?.response || data?.error || "";
    if (full) cb.onDelta(full);
    cb.onFinal?.(data);
    return data;
  }

  const body: Record<string, any> = {
    action: "chat",
    message: opts.message,
    stream: true,
    style: opts.style,
    effort: opts.effort,
    sessionId: sid,
    searchMode: opts.searchMode || "fusion",
    searchRegion: opts.searchRegion || "in"
  };
  if (opts.speedMode && opts.speedMode !== "standard") body.speedMode = opts.speedMode;
  if (opts.orchestrator) body.orchestrator = true;
  if (opts.image) body.image = opts.image;
  if (opts.telegramAttachment) body.telegramAttachment = opts.telegramAttachment;
  if (opts.conversationHistory?.length) body.conversationHistory = opts.conversationHistory;
  if (!opts.temporary && opts.conversationId) body.conversationId = opts.conversationId;
  if (opts.temporary) body.temporary = true;
  if (opts.rag) body.rag = true;
  if (opts.noCache) body.noCache = true;
  if (opts.targetLanguage && opts.targetLanguage !== "auto") body.targetLanguage = opts.targetLanguage;
  if (opts.projectId) body.projectId = opts.projectId;
  if (opts.skillId) body.skillId = opts.skillId;
  if (opts.mcpConnector) body.mcpConnector = opts.mcpConnector;
  if (opts.mcpConnectorName) body.mcpConnectorName = opts.mcpConnectorName;

  const extraHdr: Record<string, string> = {
    Accept: "text/event-stream, application/json",
    "X-Stream-Mode": "sse",
    "X-Session-ID": sid,
    "X-Search-Mode": opts.searchMode || "fusion",
    "X-Search-Region": opts.searchRegion || "in",
    ...(opts.speedMode && opts.speedMode !== "standard" ? { "X-Speed-Mode": opts.speedMode } : {})
  };
  if (opts.targetLanguage && opts.targetLanguage !== "auto") extraHdr["X-Target-Language"] = opts.targetLanguage;

  const res = await fetch("/api", {
    method: "POST",
    credentials: "include",
    headers: buildHeaders(extraHdr),
    body: JSON.stringify(body),
    signal
  });

  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    let obj: any = { error: cleanErrorText(txt, res.status) };
    try { obj = JSON.parse(txt); } catch {}
    throw new NexusApiError(obj.error || obj.message || `HTTP ${res.status}`, res.status, obj);
  }

  const ct = res.headers.get("Content-Type") || "";
  if (ct.startsWith("image/")) {
    const blob = await res.blob();
    const objUrl = URL.createObjectURL(blob);
    const provider = formatNexusModel(res.headers.get("X-Provider") || "image");
    const textResp = (() => {
      try { return decodeURIComponent(res.headers.get("X-Text-Response") || ""); } catch { return ""; }
    })() || "Here is your AI-generated image.";
    const out = { success: true, response: textResp, imageUrl: objUrl, provider, intent: "image_generate", mimeType: ct };
    cb.onImage?.(out);
    cb.onDelta(textResp);
    cb.onFinal?.(out);
    return out;
  }
  if (!ct.includes("event-stream") || !res.body) {
    const data = await res.json();
    const full = data?.response || data?.analysis || data?.consensus || data?.error || "";
    if (extractImageFromPayload(data)) cb.onImage?.(data);
    if (full) cb.onDelta(full);
    cb.onFinal?.(data);
    return data;
  }

  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let acc = "";
  let sawToken = false;
  let finalPayload: any = null;
  let imagePayload: any = null;

  const processLine = (rawLine: string) => {
    const line = rawLine.trim();
    if (!line || line.startsWith(":")) return;
    const raw = line.startsWith("data:") ? line.slice(5).trim() : line;
    if (!raw || raw === "[DONE]") return;
    try {
      const evt = JSON.parse(raw);
      if (evt.type === "thinking" && (evt.reason || evt.content || evt.title)) {
        if (evt.title || evt.connector || evt.tool || typeof evt.durationMs === "number") {
          cb.onThinking?.({
            title: String(evt.title || evt.reason || "Step"),
            detail: evt.detail ? String(evt.detail) : (evt.content ? String(evt.content) : ""),
            status: evt.status ? String(evt.status) : undefined,
            durationMs: typeof evt.durationMs === "number" ? evt.durationMs : undefined,
            connector: evt.connector ? String(evt.connector) : undefined,
            tool: evt.tool ? String(evt.tool) : undefined,
            tag: evt.tag ? String(evt.tag) : undefined,
            raw: evt.raw ? String(evt.raw) : undefined
          });
        } else {
          cb.onThinking?.(String(evt.reason || evt.content));
        }
      } else if (evt.type === "thinking_delta" && typeof (evt.text ?? evt.thought ?? evt.content) === "string") {
        cb.onThinkingText?.(String(evt.text ?? evt.thought ?? evt.content));
      } else if (evt.type === "image") {
        imagePayload = evt;
        cb.onImage?.(evt);
      } else if (evt.type === "card" || evt.type === "auto_route") {
        cb.onCard?.(evt.cardType || evt.route || evt.type, evt);
      } else if (evt.type === "token" && typeof evt.text === "string" && evt.text.length) {
        sawToken = true;
        acc += evt.text;
        const split = splitThinkingFromText(acc);
        if (split.thinking) cb.onThinkingText?.(split.thinking);
        cb.onDelta(split.answer);
      } else if (evt.type === "chunk" && !sawToken && typeof (evt.text ?? evt.content) === "string") {
        acc += String(evt.text ?? evt.content);
        const split = splitThinkingFromText(acc);
        if (split.thinking) cb.onThinkingText?.(split.thinking);
        cb.onDelta(split.answer);
      } else if (typeof evt.delta === "string" && evt.delta.length) {
        acc += evt.delta;
        const split = splitThinkingFromText(acc);
        if (split.thinking) cb.onThinkingText?.(split.thinking);
        cb.onDelta(split.answer);
      } else if (typeof evt.token === "string" && evt.token.length) {
        acc += evt.token;
        const split = splitThinkingFromText(acc);
        if (split.thinking) cb.onThinkingText?.(split.thinking);
        cb.onDelta(split.answer);
      } else if (evt.type === "done" || evt.type === "complete" || evt.type === "final" || evt.done === true) {
        const meta = evt.metadata && typeof evt.metadata === "object" ? evt.metadata : {};
        const rawFull = typeof evt.fullResponse === "string" ? evt.fullResponse : (typeof evt.response === "string" ? evt.response : (typeof meta.response === "string" ? meta.response : acc));
        const split = splitThinkingFromText(rawFull);
        const combinedThinking = [typeof evt.thinking === "string" ? evt.thinking : (typeof meta.thinking === "string" ? meta.thinking : ""), split.thinking].filter(Boolean).join("\n\n").trim();
        if (combinedThinking) cb.onThinkingText?.(combinedThinking);
        finalPayload = {
          ...(imagePayload || {}),
          ...meta,
          ...evt,
          response: split.answer,
          ...(combinedThinking ? { thinking: combinedThinking } : {}),
          latency: evt.stats?.time || meta.latency
        };
        if (split.answer) {
          acc = rawFull;
          cb.onDelta(split.answer);
        }
      } else if (typeof evt.response === "string" && !evt.delta) {
        const split = splitThinkingFromText(evt.response);
        const combinedThinking = [typeof evt.thinking === "string" ? evt.thinking : "", split.thinking].filter(Boolean).join("\n\n").trim();
        if (combinedThinking) cb.onThinkingText?.(combinedThinking);
        finalPayload = { ...(imagePayload || {}), ...evt, response: split.answer, ...(combinedThinking ? { thinking: combinedThinking } : {}) };
        if (!acc) {
          acc = evt.response;
          cb.onDelta(split.answer);
        }
      }
    } catch {
      // Ignore non-JSON SSE keepalives
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const lines = buf.split("\n");
    buf = lines.pop() || "";
    for (const rawLine of lines) processLine(rawLine);
  }
  buf += dec.decode();
  if (buf.trim()) processLine(buf);

  const fallbackSplit = splitThinkingFromText(acc);
  const out = finalPayload
    ? { ...(imagePayload || {}), ...finalPayload, response: finalPayload.response || fallbackSplit.answer }
    : { ...(imagePayload || {}), response: fallbackSplit.answer, ...(fallbackSplit.thinking ? { thinking: fallbackSplit.thinking } : {}) };
  cb.onFinal?.(out);
  return out;
}

export function uid(prefix = "id"): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

export function extractArtifactFromCode(code: string, lang: string, title?: string) {
  const l = (lang || "").toLowerCase();
  if (l === "html" || l === "htm" || /<(!DOCTYPE|html|body|script|style)/i.test(code)) {
    return { kind: "html" as const, language: "html", title: title || "Interactive Preview", content: code };
  }
  if (l === "svg" || code.trim().startsWith("<svg")) {
    return { kind: "svg" as const, language: "svg", title: title || "SVG Graphic", content: code };
  }
  return { kind: "code" as const, language: l || "text", title: title || `${(l || "code").toUpperCase()} Snippet`, content: code };
}

export function copyText(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(text).then(() => true).catch(() => false);
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return Promise.resolve(ok);
  } catch {
    return Promise.resolve(false);
  }
}

export function formatBytes(n?: number): string {
  if (!n || n <= 0) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => {
      const res = String(r.result || "");
      const idx = res.indexOf(",");
      resolve(idx >= 0 ? res.slice(idx + 1) : res);
    };
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

export function downloadTextFile(name: string, content: string, mime = "text/plain;charset=utf-8") {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
