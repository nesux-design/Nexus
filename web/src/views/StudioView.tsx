import { useEffect, useRef, useState } from "react";
import {
  Download, FileSpreadsheet, Headphones, Image as ImageIcon, Languages,
  Mic, QrCode, Upload, Volume2, Wand2, Youtube
} from "lucide-react";
import { api, downloadMediaUrl, extractImageFromPayload, fileToBase64, formatNexusModel, speakBrowserFallback } from "../lib/api";
import type { ToastFn } from "../lib/types";
import { FileDownloadCard } from "../components/ChatWidgets";
import { InlineAudioBar } from "../components/InlineAudioBar";
import { Markdown } from "../components/Markdown";

interface Props {
  initialEditImage?: string | null;
  clearInitialEditImage?: () => void;
  toast: ToastFn;
}

export function StudioView({ initialEditImage, clearInitialEditImage, toast }: Props) {
  const [tab, setTab] = useState<"docs" | "audio" | "media">("docs");

  // Docs
  const [docTitle, setDocTitle] = useState("Monthly Budget");
  const [docFmt, setDocFmt] = useState("xlsx");
  const [docContent, setDocContent] = useState("Rent: 18000\nFood: 7000\nTravel: 3000");
  const [docOut, setDocOut] = useState<{ url: string; fileName?: string; sizeBytes?: number } | null>(null);
  const [busy, setBusy] = useState(false);

  // Audio
  const [podTopic, setPodTopic] = useState("");
  const [podLang, setPodLang] = useState("hinglish");
  const [ttsText, setTtsText] = useState("");
  const [sfxPre, setSfxPre] = useState("rain");
  const [voiceNotes, setVoiceNotes] = useState("");
  const [audioUrl, setAudioUrl] = useState("");
  const [audioMeta, setAudioMeta] = useState<{ kind: string; label: string; at: string } | null>(null);
  const [notesOut, setNotesOut] = useState("");
  const [notesMeta, setNotesMeta] = useState<{ label: string; at: string } | null>(null);
  const audioFileRef = useRef<HTMLInputElement | null>(null);

  // Media — Generate / Edit / Gallery
  const [imgPrompt, setImgPrompt] = useState("");
  const [imgEngine, setImgEngine] = useState("auto");
  const [imgSrc, setImgSrc] = useState("");
  const [imgMeta, setImgMeta] = useState<{ provider?: string; mimeType?: string; kvSaved?: boolean } | null>(null);
  const [editSrc, setEditSrc] = useState("");
  const [editInstr, setEditInstr] = useState("");
  const [editMode, setEditMode] = useState<"edit" | "remove_bg" | "enhance">("edit");
  const [editOut, setEditOut] = useState("");
  const [gallery, setGallery] = useState<any[]>([]);
  const [photos, setPhotos] = useState<any[]>([]);
  const [qrText, setQrText] = useState("");
  const [qrSrc, setQrSrc] = useState("");
  const [ytUrl, setYtUrl] = useState("");
  const [ytOut, setYtOut] = useState("");
  const [trText, setTrText] = useState("");
  const [trLang, setTrLang] = useState("hi");
  const editFileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (initialEditImage) {
      setTab("media");
      setEditSrc(initialEditImage);
      clearInitialEditImage?.();
      toast("Loaded image into Image Editor", "ok");
    }
  }, [initialEditImage, clearInitialEditImage, toast]);

  const loadGallery = async () => {
    const d = await api({ action: "image_gallery" });
    if (d && d.success === false) return toast(d.error || "Could not load gallery", "err");
    setGallery(d.images || d.items || d.gallery || []);
    toast(`Loaded ${(d.images || d.items || d.gallery || []).length} saved images`, "ok");
  };

  const handleAudioUpload = async (file?: File) => {
    if (!file) return;
    if (file.size > 6 * 1024 * 1024) return toast("Audio too large (max 6 MB)", "err");
    setBusy(true);
    setNotesOut("");
    setNotesMeta(null);
    toast(`Transcribing & summarizing ${file.name}…`);
    const b64 = await fileToBase64(file);
    const d = await api({ action: "voice_notes", audio_base64: b64, mime: file.type || "audio/webm", saveDeck: true });
    setBusy(false);
    if (d?.success !== false && (d?.response || d?.summary)) {
      setNotesOut(d.response || d.summary);
      setNotesMeta({ label: file.name, at: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) });
      toast("Audio notes summarized!", "ok");
    } else toast(d?.error || "Audio analysis failed", "err");
  };

  return (
    <div className="nx-page">
      <div className="nx-page-inner">
        <div className="nx-page-header">
          <div>
            <h1 className="nx-page-title">Voice &amp; Studio</h1>
            <p className="nx-page-desc">Generate Office files, 2-host NEXUS Voice podcasts, ambient soundscapes, AI art, edits, QR PNGs, and video summaries.</p>
          </div>
        </div>

        <div className="nx-subtabs">
          <button className={`nx-subtab${tab === "docs" ? " active" : ""}`} onClick={() => setTab("docs")}>Documents &amp; Sheets</button>
          <button className={`nx-subtab${tab === "audio" ? " active" : ""}`} onClick={() => setTab("audio")}>Podcast, TTS &amp; SFX</button>
          <button className={`nx-subtab${tab === "media" ? " active" : ""}`} onClick={() => setTab("media")}>Images, Edit, QR &amp; Video</button>
        </div>

        {tab === "docs" && (
          <div className="nx-panel">
            <h3><FileSpreadsheet size={15} color="var(--accent)" /> Office Export (DOCX / XLSX / PDF / Hindi Print)</h3>
            <div className="nx-row">
              <input className="nx-input" style={{ flex: 1 }} placeholder="Document title" value={docTitle} onChange={(e) => setDocTitle(e.target.value)} />
              <select className="nx-select" value={docFmt} onChange={(e) => setDocFmt(e.target.value)}>
                <option value="xlsx">Excel (.xlsx + =SUM)</option>
                <option value="docx">Word (.docx)</option>
                <option value="pdf">PDF (.pdf)</option>
                <option value="html_print">Hindi / Unicode Print</option>
                <option value="csv">CSV</option>
                <option value="md">Markdown</option>
              </select>
              <button className="nx-btn primary" disabled={busy} onClick={async () => {
                setBusy(true);
                setDocOut(null);
                const d = await api({ action: "doc_export", format: docFmt, title: docTitle, content: docContent });
                setBusy(false);
                let dlUrl = d.downloadUrl;
                if (!dlUrl && d.base64) {
                  try {
                    const bin = Uint8Array.from(atob(d.base64), (c) => c.charCodeAt(0));
                    dlUrl = URL.createObjectURL(new Blob([bin], { type: d.mimeType || "application/octet-stream" }));
                  } catch {}
                }
                if (dlUrl) {
                  setDocOut({ url: dlUrl, fileName: d.fileName, sizeBytes: d.sizeBytes });
                  toast(`Exported ${d.fileName || "file"}`, "ok");
                } else toast(d.error || "Export failed", "err");
              }}>{busy ? "Building…" : "Export File"}</button>
            </div>
            <textarea className="nx-textarea" rows={6} placeholder="Paste prose, Markdown table, CSV, or Item: Amount lines…" value={docContent} onChange={(e) => setDocContent(e.target.value)} />
            {docOut && <FileDownloadCard url={docOut.url} fileName={docOut.fileName} sizeBytes={docOut.sizeBytes} />}
          </div>
        )}

        {tab === "audio" && (
          <div className="nx-grid-2">
            <div className="nx-panel">
              <h3><Headphones size={15} color="var(--accent)" /> 2-Host Audio Overview Podcast</h3>
              <input className="nx-input" placeholder="Podcast topic (e.g. Why edge AI is faster)" value={podTopic} onChange={(e) => setPodTopic(e.target.value)} />
              <div className="nx-row">
                <select className="nx-select" value={podLang} onChange={(e) => setPodLang(e.target.value)}>
                  <option value="hinglish">Hinglish (Aarav &amp; Meera)</option>
                  <option value="en">English</option>
                </select>
                <button className="nx-btn primary" disabled={busy} onClick={async () => {
                  if (!podTopic.trim()) return toast("Topic required", "err");
                  setBusy(true);
                  setAudioUrl("");
                  setAudioMeta(null);
                  toast("Synthesizing 2-host podcast…");
                  const topic = podTopic.trim();
                  const d = await api({ action: "audio_overview", topic, language: podLang, duration: "short" });
                  setBusy(false);
                  if (d.url || d.audioUrl) {
                    setAudioUrl(d.url || d.audioUrl);
                    setAudioMeta({ kind: "Podcast", label: topic.slice(0, 40), at: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) });
                    toast("New podcast ready below!", "ok");
                  } else toast(d.error || "Podcast failed", "err");
                }}>Generate Podcast</button>
              </div>
              <h3 style={{ marginTop: 10 }}><Volume2 size={15} color="var(--accent)" /> Text-to-Speech &amp; Ambient SFX</h3>
              <div className="nx-row">
                <input className="nx-input" style={{ flex: 1 }} placeholder="Text to read aloud…" value={ttsText} onChange={(e) => setTtsText(e.target.value)} />
                <button className="nx-btn sm" disabled={busy} onClick={async () => {
                  if (!ttsText.trim()) return toast("Text required", "err");
                  setBusy(true);
                  setAudioUrl("");
                  setAudioMeta(null);
                  const d = await api({ action: "tts_speak", text: ttsText });
                  setBusy(false);
                  if (d.url || d.audioUrl) {
                    setAudioUrl(d.url || d.audioUrl);
                    setAudioMeta({ kind: "TTS", label: ttsText.trim().slice(0, 34), at: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) });
                    toast("New audio ready below!", "ok");
                  } else if (d.fallback && speakBrowserFallback(ttsText)) {
                    toast("Speaking with device voice", "ok");
                  } else toast(d.error || "TTS failed", "err");
                }}>Speak</button>
              </div>
              <div className="nx-row">
                {(["rain", "ocean", "brown_noise", "lofi_pad", "focus_binaural"] as const).map((p) => (
                  <button key={p} className={`nx-chip${sfxPre === p ? " active" : ""}`} onClick={() => setSfxPre(p)}>{p.replace(/_/g, " ")}</button>
                ))}
                <button className="nx-btn sm primary" disabled={busy} onClick={async () => {
                  setBusy(true);
                  setAudioUrl("");
                  setAudioMeta(null);
                  const d = await api({ action: "audio_sfx", preset: sfxPre });
                  setBusy(false);
                  if (d.url) {
                    setAudioUrl(d.url);
                    setAudioMeta({ kind: "SFX", label: sfxPre.replace(/_/g, " "), at: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) });
                    toast("New soundscape ready below!", "ok");
                  } else toast(d.error || "SFX failed", "err");
                }}>Generate SFX</button>
              </div>
              {busy && !audioUrl && (
                <div className="nx-muted" style={{ fontSize: 12.2 }}>Creating fresh audio…</div>
              )}
              {audioUrl && (
                <div className="nx-col" style={{ gap: 6 }}>
                  {audioMeta && (
                    <div className="nx-row-nowrap" style={{ gap: 6 }}>
                      <span className="nx-badge ok">NEW · {audioMeta.kind}</span>
                      <span className="nx-muted" style={{ fontSize: 11.4 }}>{audioMeta.label} · {audioMeta.at}</span>
                    </div>
                  )}
                  <InlineAudioBar url={audioUrl} title={audioMeta ? `${audioMeta.kind} - ${audioMeta.label}` : "NEXUS Audio"} />
                </div>
              )}
            </div>

            <div className="nx-panel">
              <div className="nx-row" style={{ justifyContent: "space-between" }}>
                <h3><Mic size={15} color="var(--accent)" /> Voice Notes Summarizer</h3>
                <div className="nx-row-nowrap" style={{ gap: 6 }}>
                  {(notesOut || voiceNotes) && (
                    <button className="nx-btn sm" onClick={() => { setVoiceNotes(""); setNotesOut(""); setNotesMeta(null); }}>New</button>
                  )}
                  <input ref={audioFileRef} type="file" hidden accept="audio/*,.mp3,.wav,.m4a,.webm" onChange={(e) => { void handleAudioUpload(e.target.files?.[0]); e.target.value = ""; }} />
                  <button className="nx-btn sm" disabled={busy} onClick={() => audioFileRef.current?.click()}><Upload size={13} /> Upload Audio</button>
                </div>
              </div>
              <textarea className="nx-textarea" rows={6} placeholder="Paste meeting/voice transcript OR upload an audio file above…" value={voiceNotes} onChange={(e) => setVoiceNotes(e.target.value)} />
              <button className="nx-btn primary" disabled={busy} onClick={async () => {
                if (!voiceNotes.trim()) return toast("Transcript required", "err");
                setBusy(true);
                setNotesOut("");
                setNotesMeta(null);
                const d = await api({ action: "voice_notes", transcript: voiceNotes.trim(), saveDeck: true });
                setBusy(false);
                if (d?.success !== false && d?.response) {
                  setNotesOut(d.response);
                  setNotesMeta({ label: voiceNotes.trim().slice(0, 32), at: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) });
                  toast("New summary & flashcards ready!", "ok");
                } else toast(d?.error || "Summarizer failed", "err");
              }}>Summarize &amp; Extract Actions</button>
              {notesOut && (
                <div className="nx-col" style={{ gap: 8 }}>
                  {notesMeta && (
                    <div className="nx-row-nowrap" style={{ gap: 6 }}>
                      <span className="nx-badge ok">NEW Summary</span>
                      <span className="nx-muted" style={{ fontSize: 11.4 }}>{notesMeta.label} · {notesMeta.at}</span>
                    </div>
                  )}
                  <Markdown text={notesOut} toast={toast} />
                </div>
              )}
            </div>
          </div>
        )}

        {tab === "media" && (
          <div className="nx-col" style={{ gap: 14 }}>
            <div className="nx-grid-2">
              <div className="nx-panel">
                <div className="nx-row" style={{ justifyContent: "space-between" }}>
                  <h3><ImageIcon size={15} color="var(--accent)" /> AI Image Generator</h3>
                  <button className="nx-btn sm" onClick={() => void loadGallery()}>Gallery</button>
                </div>
                <input className="nx-input" placeholder="Describe an image (e.g. matte black supercar in neon Tokyo)…" value={imgPrompt} onChange={(e) => setImgPrompt(e.target.value)} />
                <div className="nx-row">
                  <select className="nx-select" value={imgEngine} onChange={(e) => setImgEngine(e.target.value)}>
                    <option value="auto">Auto Best</option>
                    <option value="flux">Ultra-Fast</option>
                    <option value="sdxl">Photorealistic</option>
                    <option value="lucid">Artistic HD</option>
                    <option value="phoenix">Cinematic Pro</option>
                    <option value="agnes">Creative V2</option>
                  </select>
                  <button className="nx-btn primary" disabled={busy} onClick={async () => {
                    if (!imgPrompt.trim()) return toast("Prompt required", "err");
                    setBusy(true);
                    toast("Generating AI artwork…");
                    const d = await api({ action: "image_generate", prompt: imgPrompt.trim(), engine: imgEngine === "auto" ? undefined : imgEngine, format: "json" });
                    setBusy(false);
                    const src = extractImageFromPayload(d);
                    if (d?.success !== false && src) {
                      setImgSrc(src);
                      setImgMeta({ provider: formatNexusModel(d.provider || "image"), mimeType: d.mimeType, kvSaved: d.kvSaved });
                      toast("Image generated!", "ok");
                    } else toast(d?.error || "Image generation failed", "err");
                  }}>{busy ? "Generating…" : "Generate Art"}</button>
                  <button className="nx-btn" onClick={async () => {
                    if (!imgPrompt.trim()) return toast("Search query required", "err");
                    const d = await api({ action: "real_photo", query: imgPrompt.trim() });
                    setPhotos(d.photos || []);
                    toast(`Found ${(d.photos || []).length} real photos`, d.photos?.length ? "ok" : "info");
                  }}>Real Photos</button>
                </div>
                {imgSrc && (
                  <div className="nx-col" style={{ gap: 8 }}>
                    <img src={imgSrc} alt="Generated" style={{ width: "100%", borderRadius: 12, border: "1px solid var(--border)" }} />
                    <div className="nx-row" style={{ gap: 6 }}>
                      {imgMeta?.provider && <span className="nx-badge ok">{imgMeta.provider}</span>}
                      <button className="nx-btn sm" onClick={() => void downloadMediaUrl(imgSrc, `nexus-art-${Date.now()}.${(imgMeta?.mimeType || "").includes("jpeg") ? "jpg" : "png"}`)}>
                        <Download size={13} /> Download
                      </button>
                      <button className="nx-btn sm" onClick={() => { setEditSrc(imgSrc); toast("Loaded into Image Editor", "ok"); }}>
                        <Wand2 size={13} /> Use in Editor
                      </button>
                    </div>
                  </div>
                )}
                {photos.length > 0 && (
                  <div className="nx-grid-3">
                    {photos.slice(0, 6).map((p, i) => (
                      <a key={i} href={p.url} target="_blank" rel="noopener noreferrer">
                        <img src={p.thumbnail || p.url} alt={p.title || "Photo"} style={{ width: "100%", height: 110, objectFit: "cover", borderRadius: 10 }} />
                      </a>
                    ))}
                  </div>
                )}
              </div>

              <div className="nx-panel">
                <h3><Wand2 size={15} color="var(--accent)" /> Image Editor (Edit / Remove BG / Enhance)</h3>
                <div className="nx-row">
                  <input ref={editFileRef} type="file" hidden accept="image/*" onChange={async (e) => {
                    const f = e.target.files?.[0];
                    e.target.value = "";
                    if (!f) return;
                    const b64 = await fileToBase64(f);
                    setEditSrc(`data:${f.type || "image/png"};base64,${b64}`);
                    toast(`Loaded ${f.name}`, "ok");
                  }} />
                  <button className="nx-btn sm" onClick={() => editFileRef.current?.click()}><Upload size={13} /> Upload Image</button>
                  <select className="nx-select" value={editMode} onChange={(e) => setEditMode(e.target.value as any)}>
                    <option value="edit">Prompt Edit</option>
                    <option value="remove_bg">Remove Background</option>
                    <option value="enhance">Enhance Quality</option>
                  </select>
                </div>
                {editSrc && (
                  <img src={editSrc} alt="Source" style={{ maxHeight: 160, objectFit: "contain", borderRadius: 10, border: "1px solid var(--border)", alignSelf: "flex-start" }} />
                )}
                <input className="nx-input" placeholder="Edit instruction (e.g. change background to sunset beach)" value={editInstr} onChange={(e) => setEditInstr(e.target.value)} />
                <button className="nx-btn primary" disabled={busy || !editSrc} onClick={async () => {
                  if (!editInstr.trim() && editMode === "edit") return toast("Edit instruction required", "err");
                  setBusy(true);
                  toast("Editing image…");
                  const d = await api({
                    action: "image_edit",
                    image: editSrc,
                    instruction: editInstr.trim() || editMode,
                    mode: editMode,
                    format: "json"
                  });
                  setBusy(false);
                  const out = extractImageFromPayload(d);
                  if (d?.success !== false && out) {
                    setEditOut(out);
                    toast("Image edited!", "ok");
                  } else toast(d?.error || "Image edit failed", "err");
                }}>Apply Edit</button>
                {editOut && (
                  <div className="nx-col" style={{ gap: 8 }}>
                    <img src={editOut} alt="Edited" style={{ width: "100%", borderRadius: 12, border: "1px solid var(--border)" }} />
                    <button className="nx-btn sm" style={{ alignSelf: "flex-start" }} onClick={() => void downloadMediaUrl(editOut, `nexus-edited-${Date.now()}.png`)}>
                      <Download size={13} /> Download Edited
                    </button>
                  </div>
                )}
              </div>
            </div>

            {gallery.length > 0 && (
              <div className="nx-panel">
                <h3>Saved Image Gallery ({gallery.length})</h3>
                <div className="nx-grid-3">
                  {gallery.slice(0, 9).map((g, i) => (
                    <div className="nx-item-card" key={g.imageId || g.id || i}>
                      {g.url && <img src={g.url} alt={g.prompt || "Saved"} style={{ width: "100%", height: 120, objectFit: "cover", borderRadius: 8 }} />}
                      <div className="nx-muted" style={{ fontSize: 11.5 }}>{(g.prompt || "").slice(0, 60)}</div>
                      {g.url && <button className="nx-chip" onClick={() => setEditSrc(g.url)}>Edit</button>}
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="nx-panel">
              <h3><QrCode size={15} color="var(--accent)" /> QR Code, YouTube &amp; Translate</h3>
              <div className="nx-row">
                <input className="nx-input" style={{ flex: 1 }} placeholder="URL / UPI / text for QR…" value={qrText} onChange={(e) => setQrText(e.target.value)} />
                <button className="nx-btn sm primary" onClick={async () => {
                  if (!qrText.trim()) return toast("Enter text or URL for QR", "err");
                  const d = await api({ action: "qr_generate", text: qrText.trim(), format: "json" });
                  if (d?.dataUrl) { setQrSrc(d.dataUrl); toast("QR code ready!", "ok"); }
                  else toast(d?.error || "QR failed", "err");
                }}>Generate QR</button>
              </div>
              {qrSrc && (
                <div className="nx-row" style={{ alignItems: "center", gap: 12 }}>
                  <img src={qrSrc} alt="QR Code" style={{ width: 150, height: 150, background: "#fff", padding: 8, borderRadius: 10, border: "1px solid var(--border)" }} />
                  <button className="nx-btn sm" onClick={() => void downloadMediaUrl(qrSrc, "nexus-qr.png")}><Download size={13} /> Download QR</button>
                </div>
              )}
              <div className="nx-row">
                <Youtube size={15} color="var(--text-muted)" />
                <input className="nx-input" style={{ flex: 1 }} placeholder="https://youtube.com/watch?v=..." value={ytUrl} onChange={(e) => setYtUrl(e.target.value)} />
                <button className="nx-btn sm" onClick={async () => {
                  if (!ytUrl.trim()) return toast("YouTube URL required", "err");
                  toast("Summarizing video…");
                  const d = await api({ action: "youtube", url: ytUrl.trim() });
                  if (d?.summary || d?.response) setYtOut(d.summary || d.response);
                  else toast(d?.error || "YouTube summary failed", "err");
                }}>Summarize</button>
              </div>
              <div className="nx-row">
                <Languages size={15} color="var(--text-muted)" />
                <input className="nx-input" style={{ flex: 1 }} placeholder="Text to translate…" value={trText} onChange={(e) => setTrText(e.target.value)} />
                <select className="nx-select" value={trLang} onChange={(e) => setTrLang(e.target.value)}>
                  <option value="hi">Hindi</option>
                  <option value="en">English</option>
                  <option value="bn">Bengali</option>
                  <option value="ta">Tamil</option>
                  <option value="te">Telugu</option>
                  <option value="mr">Marathi</option>
                  <option value="gu">Gujarati</option>
                  <option value="es">Spanish</option>
                  <option value="fr">French</option>
                  <option value="ja">Japanese</option>
                </select>
                <button className="nx-btn sm" onClick={async () => {
                  if (!trText.trim()) return toast("Text required", "err");
                  const d = await api({ action: "translate", text: trText.trim(), targetLanguage: trLang, language: trLang });
                  if (d?.translation || d?.response) setYtOut(d.translation || d.response);
                  else toast(d?.error || "Translation failed", "err");
                }}>Translate</button>
              </div>
              {ytOut && <Markdown text={ytOut} toast={toast} />}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
