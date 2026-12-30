import { useEffect, useRef, useState } from "react";
import { Download, Pause, Play, Square, Volume2 } from "lucide-react";
import { downloadMediaUrl } from "../lib/api";

export function InlineAudioBar({
  url,
  title = "NEXUS Voice"
}: {
  url: string;
  title?: string;
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [duration, setDuration] = useState(0);
  const [err, setErr] = useState(false);

  useEffect(() => {
    setPlaying(false);
    setProgress(0);
    setDuration(0);
    setErr(false);
  }, [url]);

  const togglePlay = () => {
    const el = audioRef.current;
    if (!el) return;
    if (el.paused) {
      void el.play().catch(() => setErr(true));
    } else {
      el.pause();
    }
  };

  const stop = () => {
    const el = audioRef.current;
    if (!el) return;
    el.pause();
    el.currentTime = 0;
    setPlaying(false);
    setProgress(0);
  };

  const seek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const el = audioRef.current;
    if (!el || !duration) return;
    const next = Number(e.target.value);
    el.currentTime = (next / 100) * duration;
    setProgress(next);
  };

  const fmt = (sec: number) => {
    if (!Number.isFinite(sec) || sec <= 0) return "0:00";
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${String(s).padStart(2, "0")}`;
  };

  if (err) {
    return (
      <div className="nx-audio-bar">
        <Volume2 size={14} color="var(--muted)" />
        <span className="nx-muted" style={{ fontSize: 12, flex: 1 }}>Inline preview unavailable for this audio format.</span>
        <button type="button" className="nx-btn sm" onClick={() => void downloadMediaUrl(url, `${title}.mp3`)}>
          <Download size={12} /> Download
        </button>
      </div>
    );
  }

  return (
    <div className="nx-audio-bar">
      <audio
        ref={audioRef}
        src={url}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => { setPlaying(false); setProgress(0); }}
        onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
        onTimeUpdate={(e) => {
          const d = e.currentTarget.duration || duration;
          if (d > 0) setProgress(Math.min(100, (e.currentTarget.currentTime / d) * 100));
        }}
        onError={() => setErr(true)}
      />
      <button type="button" className="nx-audio-btn primary" onClick={togglePlay} aria-label={playing ? "Pause" : "Play"}>
        {playing ? <Pause size={13} /> : <Play size={13} />}
      </button>
      <button type="button" className="nx-audio-btn" onClick={stop} aria-label="Stop" title="Stop">
        <Square size={11} fill="currentColor" />
      </button>
      <div className="nx-audio-track">
        <div className="nx-audio-meta">
          <span className="nx-audio-title">{title}</span>
          <span className="nx-audio-time">
            {fmt((progress / 100) * duration)} / {fmt(duration)}
          </span>
        </div>
        <input
          type="range"
          min={0}
          max={100}
          step={0.5}
          value={progress}
          onChange={seek}
          className="nx-audio-scrub"
          aria-label="Audio progress"
        />
      </div>
      <button type="button" className="nx-icon-btn" onClick={() => void downloadMediaUrl(url, `${title}.mp3`)} title="Download audio">
        <Download size={13} />
      </button>
    </div>
  );
}

/** Inline controller for browser device speechSynthesis with Play/Pause/Resume/Stop. */
export function DeviceSpeechBar({
  text,
  paused,
  onPauseToggle,
  onStop
}: {
  text: string;
  paused: boolean;
  onPauseToggle: () => void;
  onStop: () => void;
}) {
  return (
    <div className="nx-audio-bar device">
      <button type="button" className="nx-audio-btn primary" onClick={onPauseToggle} aria-label={paused ? "Resume" : "Pause"}>
        {paused ? <Play size={13} /> : <Pause size={13} />}
      </button>
      <button type="button" className="nx-audio-btn" onClick={onStop} aria-label="Stop" title="Stop speaking">
        <Square size={11} fill="currentColor" />
      </button>
      <div className="nx-audio-track">
        <div className="nx-audio-meta">
          <span className="nx-audio-title">
            <Volume2 size={12} style={{ verticalAlign: "middle", marginRight: 5 }} />
            {paused ? "Voice paused" : "Speaking live…"}
          </span>
          <span className="nx-audio-time">{text.slice(0, 32)}{text.length > 32 ? "…" : ""}</span>
        </div>
      </div>
    </div>
  );
}
