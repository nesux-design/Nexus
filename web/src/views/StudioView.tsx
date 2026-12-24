import { useState } from "react";
import { FileSpreadsheet, Headphones, Image, Languages, Mic, QrCode, Volume2, Youtube } from "lucide-react";
import { api } from "../lib/api";
import type { ToastFn } from "../lib/types";
import { FileDownloadCard } from "../components/ChatWidgets";
import { Markdown } from "../components/Markdown";

export function StudioView({ toast }: { toast: ToastFn }) {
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
  const [notesOut, setNotesOut] = useState("");

  // Media
  const [imgPrompt, setImgPrompt] = useState("");
  const [imgSrc, setImgSrc] = useState("");
  const [photos, setPhotos] = useState<any[]>([]);
  const [qrText, setQrText] = useState("");
  const [ytUrl, setYtUrl] = useState("");
  const [ytOut, setYtOut] = useState("");
  const [trText, setTrText] = useState("");
  const [trLang, setTrLang] = useState("hi");

  return (
    <div className="nx-page">
      <div className="nx-page-inner">
        <div className="nx-page-header">
          <div>
            <h1 className="nx-page-title">Voice &amp; Studio</h1>
            <p className="nx-page-desc">Generate real Office files, 2-host Aura-2 podcasts, ambient soundscapes, images, QR codes, and video summaries.</p>
          </div>
        </div>

        <div className="nx-subtabs">
          <button className={`nx-subtab${tab === "docs" ? " active" : ""}`} onClick={() => setTab("docs")}>Documents &amp; Sheets</button>
          <button className={`nx-subtab${tab === "audio" ? " active" : ""}`} onClick={() => setTab("audio")}>Podcast, TTS &amp; SFX</button>
          <button className={`nx-subtab${tab === "media" ? " active" : ""}`} onClick={() => setTab("media")}>Images, QR, YouTube &amp; Translate</button>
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
                  toast(`Exported ${d.fileName || "file"}${d.kvStored === false ? " (local download)" : ""}`, "ok");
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
                  toast("Synthesizing 2-host podcast…");
                  const d = await api({ action: "audio_overview", topic: podTopic.trim(), language: podLang, duration: "short" });
                  setBusy(false);
                  if (d.url || d.audioUrl) { setAudioUrl(d.url || d.audioUrl); toast("Podcast ready!", "ok"); }
                  else toast(d.error || "Failed", "err");
                }}>Generate Podcast</button>
              </div>
              <h3 style={{ marginTop: 10 }}><Volume2 size={15} color="var(--accent)" /> Text-to-Speech &amp; Ambient SFX</h3>
              <div className="nx-row">
                <input className="nx-input" style={{ flex: 1 }} placeholder="Text to read aloud…" value={ttsText} onChange={(e) => setTtsText(e.target.value)} />
                <button className="nx-btn sm" onClick={async () => {
                  const d = await api({ action: "tts_speak", text: ttsText });
                  if (d.url || d.audioUrl) { setAudioUrl(d.url || d.audioUrl); toast("TTS audio ready!", "ok"); }
                  else toast(d.error || "TTS failed", "err");
                }}>Speak</button>
              </div>
              <div className="nx-row">
                {(["rain", "ocean", "brown_noise", "lofi_pad", "focus_binaural"] as const).map((p) => (
                  <button key={p} className={`nx-chip${sfxPre === p ? " active" : ""}`} onClick={() => setSfxPre(p)}>{p.replace(/_/g, " ")}</button>
                ))}
                <button className="nx-btn sm primary" onClick={() => api({ action: "audio_sfx", preset: sfxPre }).then((d) => { if (d.url) { setAudioUrl(d.url); toast("Soundscape ready", "ok"); } })}>Open SFX</button>
              </div>
              {audioUrl && (
                <a className="nx-btn accent" href={audioUrl} target="_blank" rel="noopener noreferrer" style={{ textDecoration: "none" }}>
                  Open Audio Player
                </a>
              )}
            </div>

            <div className="nx-panel">
              <h3><Mic size={15} color="var(--accent)" /> Voice Notes Summarizer</h3>
              <textarea className="nx-textarea" rows={6} placeholder="Paste meeting/voice transcript to extract summary, key points, action items, and flashcards…" value={voiceNotes} onChange={(e) => setVoiceNotes(e.target.value)} />
              <button className="nx-btn primary" onClick={async () => {
                if (!voiceNotes.trim()) return toast("Transcript required", "err");
                const d = await api({ action: "voice_notes", transcript: voiceNotes.trim(), saveDeck: true });
                setNotesOut(d.response || JSON.stringify(d, null, 2));
              }}>Summarize &amp; Extract Actions</button>
              {notesOut && <Markdown text={notesOut} toast={toast} />}
            </div>
          </div>
        )}

        {tab === "media" && (
          <div className="nx-grid-2">
            <div className="nx-panel">
              <h3><Image size={15} color="var(--accent)" /> AI Image &amp; Real Photo Search</h3>
              <input className="nx-input" placeholder="Describe an image or photo to find…" value={imgPrompt} onChange={(e) => setImgPrompt(e.target.value)} />
              <div className="nx-row">
                <button className="nx-btn primary" onClick={async () => {
                  toast("Generating image…");
                  const d = await api({ action: "image_generate", prompt: imgPrompt, format: "json" });
                  if (d.imageUrl || d.image) setImgSrc(d.imageUrl || d.image);
                  else toast(d.error || "Image failed", "err");
                }}>Generate AI Art</button>
                <button className="nx-btn" onClick={async () => {
                  const d = await api({ action: "real_photo", query: imgPrompt });
                  setPhotos(d.photos || []);
                  toast(`Found ${(d.photos || []).length} real photos`, "ok");
                }}>Real Photos</button>
              </div>
              {imgSrc && <img src={imgSrc} alt="Generated" style={{ width: "100%", borderRadius: 12, border: "1px solid var(--border)" }} />}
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
              <h3><QrCode size={15} color="var(--accent)" /> QR Code, YouTube &amp; Translate</h3>
              <div className="nx-row">
                <input className="nx-input" style={{ flex: 1 }} placeholder="URL / UPI / text for QR…" value={qrText} onChange={(e) => setQrText(e.target.value)} />
                <button className="nx-btn sm" onClick={() => api({ action: "qr_generate", text: qrText }).then((d) => setYtOut(d.response || JSON.stringify(d)))}>QR</button>
              </div>
              <div className="nx-row">
                <Youtube size={15} color="var(--text-muted)" />
                <input className="nx-input" style={{ flex: 1 }} placeholder="https://youtube.com/watch?v=..." value={ytUrl} onChange={(e) => setYtUrl(e.target.value)} />
                <button className="nx-btn sm" onClick={() => api({ action: "youtube", url: ytUrl }).then((d) => setYtOut(d.summary || d.response || JSON.stringify(d)))}>Summarize</button>
              </div>
              <div className="nx-row">
                <Languages size={15} color="var(--text-muted)" />
                <input className="nx-input" style={{ flex: 1 }} placeholder="Text to translate…" value={trText} onChange={(e) => setTrText(e.target.value)} />
                <select className="nx-select" value={trLang} onChange={(e) => setTrLang(e.target.value)}>
                  <option value="hi">Hindi</option>
                  <option value="en">English</option>
                  <option value="es">Spanish</option>
                  <option value="fr">French</option>
                  <option value="ja">Japanese</option>
                </select>
                <button className="nx-btn sm" onClick={() => api({ action: "translate", text: trText, targetLanguage: trLang, language: trLang }).then((d) => setYtOut(d.translation || d.response || JSON.stringify(d)))}>Translate</button>
              </div>
              {ytOut && <Markdown text={ytOut} toast={toast} />}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
