import { useState } from "react";
import { Check, Code2, Copy, Download, ExternalLink, Eye, X } from "lucide-react";
import { copyText, downloadTextFile } from "../lib/api";
import type { ArtifactPayload, ToastFn } from "../lib/types";
import { Markdown } from "./Markdown";

interface Props {
  artifact: ArtifactPayload;
  onClose: () => void;
  toast: ToastFn;
}

export function ArtifactPane({ artifact, onClose, toast }: Props) {
  const canPreview = artifact.kind === "html" || artifact.kind === "svg" || artifact.kind === "markdown" || !!artifact.url;
  const [tab, setTab] = useState<"preview" | "code">(canPreview ? "preview" : "code");
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    await copyText(artifact.content || artifact.url || "");
    setCopied(true);
    toast("Artifact copied", "ok");
    setTimeout(() => setCopied(false), 1600);
  };

  const handleDownload = () => {
    const ext = artifact.kind === "html" ? "html" : artifact.kind === "svg" ? "svg" : artifact.kind === "markdown" ? "md" : artifact.language || "txt";
    const slug = (artifact.title || "artifact").toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 36);
    downloadTextFile(`${slug}.${ext}`, artifact.content || "");
    toast(`Downloaded ${slug}.${ext}`, "ok");
  };

  const previewHtml =
    artifact.kind === "svg"
      ? `<!doctype html><html><body style="margin:0;display:flex;align-items:center;justify-content:center;min-height:100vh;background:#111">${artifact.content}</body></html>`
      : artifact.content;

  return (
    <aside className="nx-artifact-pane" aria-label="Artifact preview pane">
      <div className="nx-artifact-head">
        <div className="nx-row-nowrap" style={{ minWidth: 0, flex: 1 }}>
          <span className="nx-badge accent">{artifact.kind.toUpperCase()}</span>
          <strong style={{ fontSize: 13.5, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            {artifact.title}
          </strong>
        </div>
        <div className="nx-row-nowrap" style={{ gap: 4 }}>
          {canPreview && (
            <div className="nx-mode-pills">
              <button className={`nx-mode-pill${tab === "preview" ? " active" : ""}`} onClick={() => setTab("preview")}>
                <Eye size={13} /> Preview
              </button>
              <button className={`nx-mode-pill${tab === "code" ? " active" : ""}`} onClick={() => setTab("code")}>
                <Code2 size={13} /> Code
              </button>
            </div>
          )}
          <button className="nx-icon-btn" onClick={handleCopy} title="Copy">
            {copied ? <Check size={15} /> : <Copy size={15} />}
          </button>
          {artifact.content && (
            <button className="nx-icon-btn" onClick={handleDownload} title="Download">
              <Download size={15} />
            </button>
          )}
          {artifact.url && (
            <a className="nx-icon-btn" href={artifact.url} target="_blank" rel="noopener noreferrer" title="Open in new tab">
              <ExternalLink size={15} />
            </a>
          )}
          <button className="nx-icon-btn" onClick={onClose} title="Close artifact pane">
            <X size={16} />
          </button>
        </div>
      </div>

      <div className="nx-artifact-body">
        {tab === "preview" && artifact.url && !artifact.content ? (
          <iframe
            className="nx-artifact-frame"
            src={artifact.url}
            title={artifact.title}
            sandbox="allow-scripts allow-forms allow-same-origin"
          />
        ) : tab === "preview" && (artifact.kind === "html" || artifact.kind === "svg") ? (
          <iframe
            className="nx-artifact-frame"
            srcDoc={previewHtml}
            title={artifact.title}
            sandbox="allow-scripts"
          />
        ) : tab === "preview" && artifact.kind === "markdown" ? (
          <div className="nx-panel">
            <Markdown text={artifact.content || ""} toast={toast} />
          </div>
        ) : (
          <pre className="nx-pre" style={{ maxHeight: "100%", height: "100%" }}>
            {artifact.content || ""}
          </pre>
        )}
      </div>
    </aside>
  );
}
