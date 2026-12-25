import React, { useMemo, useState } from "react";
import { Check, Copy, PanelRightOpen } from "lucide-react";
import { copyText, extractArtifactFromCode } from "../lib/api";
import type { ArtifactPayload, SourceItem, ToastFn } from "../lib/types";

interface Props {
  text: string;
  serif?: boolean;
  sources?: SourceItem[];
  onOpenArtifact?: (art: ArtifactPayload) => void;
  toast?: ToastFn;
}

function safeHref(raw: string): string {
  const s = raw.trim();
  if (/^(https?:|mailto:|\/)/i.test(s)) return s;
  return "#";
}

function domainOf(url?: string): string {
  if (!url) return "";
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return ""; }
}

function stripDuplicateTrailingSources(text: string, sources?: SourceItem[]): string {
  if (!sources || !sources.length) return text;
  // Remove trailing plain-text "Sources\n[1] ..." block since real clickable source cards render below
  return text.replace(/\n{1,2}(?:#{1,4}\s*|\*\*)?Sources:?(?:\*\*)?\s*\n(?:\s*(?:\[\d+\]|[-*]\s*\[\d+\])[^\n]*(?:\n|$)){1,12}\s*$/i, "").trimEnd();
}

function renderInline(line: string, keyPrefix: string, sources?: SourceItem[]): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  const re = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*|~~[^~]+~~|\[[^\]]+\]\([^)\s]+\)|\[\d{1,2}\])/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(line)) !== null) {
    if (m.index > last) out.push(line.slice(last, m.index));
    const tok = m[0];
    const key = `${keyPrefix}-${i++}`;
    if (tok.startsWith("`")) {
      out.push(<code key={key}>{tok.slice(1, -1)}</code>);
    } else if (tok.startsWith("**")) {
      out.push(<strong key={key}>{tok.slice(2, -2)}</strong>);
    } else if (tok.startsWith("~~")) {
      out.push(<del key={key}>{tok.slice(2, -2)}</del>);
    } else if (tok.startsWith("*")) {
      out.push(<em key={key}>{tok.slice(1, -1)}</em>);
    } else if (/^\[\d{1,2}\]$/.test(tok)) {
      const idx = Number(tok.slice(1, -1));
      const src = sources && sources[idx - 1];
      if (src && src.url) {
        const host = domainOf(src.url);
        out.push(
          <a
            key={key}
            className="nx-cite-pill"
            href={safeHref(src.url)}
            target="_blank"
            rel="noopener noreferrer"
            title={`${host ? host + " — " : ""}${src.title || src.url}`}
          >
            {idx}
          </a>
        );
      } else {
        out.push(tok);
      }
    } else if (tok.startsWith("[")) {
      const lm = tok.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
      if (lm) {
        out.push(
          <a key={key} href={safeHref(lm[2])} target="_blank" rel="noopener noreferrer">
            {lm[1]}
          </a>
        );
      } else {
        out.push(tok);
      }
    }
    last = m.index + tok.length;
  }
  if (last < line.length) out.push(line.slice(last));
  return out;
}

function CodeBlock({
  lang,
  code,
  onOpenArtifact,
  toast
}: {
  lang: string;
  code: string;
  onOpenArtifact?: (art: ArtifactPayload) => void;
  toast?: ToastFn;
}) {
  const [copied, setCopied] = useState(false);
  const handleCopy = async () => {
    await copyText(code);
    setCopied(true);
    toast?.("Copied code", "ok");
    setTimeout(() => setCopied(false), 1600);
  };
  return (
    <div className="nx-code-block">
      <div className="nx-code-head">
        <span>{lang || "code"}</span>
        <div className="nx-code-head-btns">
          {onOpenArtifact && (
            <button
              className="nx-chip"
              style={{ padding: "2px 8px", fontSize: 11 }}
              onClick={() => onOpenArtifact(extractArtifactFromCode(code, lang))}
              title="Open in Artifact pane"
            >
              <PanelRightOpen size={12} /> Preview
            </button>
          )}
          <button
            className="nx-chip"
            style={{ padding: "2px 8px", fontSize: 11 }}
            onClick={handleCopy}
          >
            {copied ? <Check size={12} /> : <Copy size={12} />} {copied ? "Copied" : "Copy"}
          </button>
        </div>
      </div>
      <pre>
        <code>{code}</code>
      </pre>
    </div>
  );
}

type Block =
  | { type: "code"; lang: string; content: string }
  | { type: "heading"; level: number; text: string }
  | { type: "hr" }
  | { type: "quote"; lines: string[] }
  | { type: "ul"; items: string[] }
  | { type: "ol"; items: string[] }
  | { type: "table"; headers: string[]; rows: string[][] }
  | { type: "p"; lines: string[] };

function parseBlocks(src: string): Block[] {
  const lines = src.replace(/\r\n/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    const fence = line.match(/^```([\w.+-]*)\s*$/);
    if (fence) {
      const lang = fence[1] || "";
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push({ type: "code", lang, content: codeLines.join("\n") });
      continue;
    }
    if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(line.trim())) {
      blocks.push({ type: "hr" });
      i++;
      continue;
    }
    const h = line.match(/^(#{1,4})\s+(.+)$/);
    if (h) {
      blocks.push({ type: "heading", level: h[1].length, text: h[2] });
      i++;
      continue;
    }
    if (/^\|.*\|$/.test(line.trim()) && i + 1 < lines.length && /^\|[\s:|\-]+\|$/.test(lines[i + 1].trim())) {
      const parseRow = (r: string) =>
        r.trim().slice(1, -1).split("|").map((c) => c.trim());
      const headers = parseRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && /^\|.*\|$/.test(lines[i].trim())) {
        rows.push(parseRow(lines[i]));
        i++;
      }
      blocks.push({ type: "table", headers, rows });
      continue;
    }
    if (/^>\s?/.test(line)) {
      const ql: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        ql.push(lines[i].replace(/^>\s?/, ""));
        i++;
      }
      blocks.push({ type: "quote", lines: ql });
      continue;
    }
    if (/^\s*[-*•]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*•]\s+/, ""));
        i++;
      }
      blocks.push({ type: "ul", items });
      continue;
    }
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, ""));
        i++;
      }
      blocks.push({ type: "ol", items });
      continue;
    }
    const pl: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^```/.test(lines[i]) &&
      !/^(#{1,4})\s+/.test(lines[i]) &&
      !/^>\s?/.test(lines[i]) &&
      !/^\s*[-*•]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i]) &&
      !/^(-{3,}|\*{3,})\s*$/.test(lines[i].trim())
    ) {
      pl.push(lines[i]);
      i++;
    }
    if (pl.length) blocks.push({ type: "p", lines: pl });
  }
  return blocks;
}

export function Markdown({ text, serif, sources, onOpenArtifact, toast }: Props) {
  const cleaned = useMemo(() => stripDuplicateTrailingSources(text || "", sources), [text, sources]);
  const blocks = useMemo(() => parseBlocks(cleaned), [cleaned]);
  return (
    <div className={`nx-md${serif ? " serif" : ""}`}>
      {blocks.map((b, idx) => {
        if (b.type === "code") {
          return <CodeBlock key={idx} lang={b.lang} code={b.content} onOpenArtifact={onOpenArtifact} toast={toast} />;
        }
        if (b.type === "hr") return <hr key={idx} />;
        if (b.type === "heading") {
          const Tag = (`h${b.level}` as "h1" | "h2" | "h3" | "h4");
          return <Tag key={idx}>{renderInline(b.text, `h${idx}`, sources)}</Tag>;
        }
        if (b.type === "quote") {
          return (
            <blockquote key={idx}>
              {b.lines.map((l, li) => (
                <p key={li}>{renderInline(l, `q${idx}-${li}`, sources)}</p>
              ))}
            </blockquote>
          );
        }
        if (b.type === "ul") {
          return (
            <ul key={idx}>
              {b.items.map((it, ii) => (
                <li key={ii}>{renderInline(it, `ul${idx}-${ii}`, sources)}</li>
              ))}
            </ul>
          );
        }
        if (b.type === "ol") {
          return (
            <ol key={idx}>
              {b.items.map((it, ii) => (
                <li key={ii}>{renderInline(it, `ol${idx}-${ii}`, sources)}</li>
              ))}
            </ol>
          );
        }
        if (b.type === "table") {
          return (
            <div className="nx-table-wrap" key={idx}>
              <table className="nx-table">
                <thead>
                  <tr>
                    {b.headers.map((h, hi) => (
                      <th key={hi}>{renderInline(h, `th${idx}-${hi}`, sources)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {b.rows.map((r, ri) => (
                    <tr key={ri}>
                      {b.headers.map((_, ci) => (
                        <td key={ci}>{renderInline(r[ci] || "", `td${idx}-${ri}-${ci}`, sources)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }
        return (
          <p key={idx}>
            {b.lines.map((l, li) => (
              <React.Fragment key={li}>
                {li > 0 && <br />}
                {renderInline(l, `p${idx}-${li}`, sources)}
              </React.Fragment>
            ))}
          </p>
        );
      })}
    </div>
  );
}
