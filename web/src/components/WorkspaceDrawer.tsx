import { useCallback, useEffect, useState } from "react";
import {
  Download,
  FileCode2,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  MessageSquarePlus,
  RefreshCw,
  Search,
  Trash2,
  X
} from "lucide-react";
import { downloadTextFile } from "../lib/api";
import { type FsEntry } from "../lib/browserShell";
import { sharedBrowserShell } from "../lib/terminalBridge";
import type { ArtifactPayload, ToastFn } from "../lib/types";

interface Props {
  open: boolean;
  onClose: () => void;
  onOpenArtifact: (art: ArtifactPayload) => void;
  onInjectFileToChat: (path: string, content: string) => void;
  refreshSignal?: number;
  toast: ToastFn;
}

function inferKindAndLang(path: string): { kind: ArtifactPayload["kind"]; lang: string } {
  const ext = (path.split(".").pop() || "").toLowerCase();
  if (ext === "html" || ext === "htm") return { kind: "html", lang: "html" };
  if (ext === "svg") return { kind: "svg", lang: "svg" };
  if (ext === "md" || ext === "markdown") return { kind: "markdown", lang: "markdown" };
  if (ext === "diff" || ext === "patch") return { kind: "diff", lang: "diff" };
  return { kind: "code", lang: ext || "txt" };
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function WorkspaceDrawer({
  open,
  onClose,
  onOpenArtifact,
  onInjectFileToChat,
  refreshSignal,
  toast
}: Props) {
  const [entries, setEntries] = useState<FsEntry[]>([]);
  const [filter, setFilter] = useState("");
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [loading, setLoading] = useState(false);

  const loadFiles = useCallback(async () => {
    setLoading(true);
    try {
      await sharedBrowserShell.init();
      const list = sharedBrowserShell.fs.listWorkspaceEntries("/workspace");
      setEntries(list);
    } catch {
      setEntries([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) void loadFiles();
  }, [open, refreshSignal, loadFiles]);

  if (!open) return null;

  const q = filter.trim().toLowerCase();
  const visible = entries.filter((e) => !q || e.path.toLowerCase().includes(q));
  const fileCount = entries.filter((e) => e.type === "file").length;

  const handleOpen = (entry: FsEntry) => {
    if (entry.type !== "file") return;
    const content = sharedBrowserShell.fs.readFile(entry.path) ?? "";
    const { kind, lang } = inferKindAndLang(entry.path);
    const name = entry.path.split("/").pop() || entry.path;
    onOpenArtifact({
      id: entry.path,
      title: name,
      kind,
      language: lang,
      content
    });
  };

  const handleInject = (entry: FsEntry) => {
    const content = sharedBrowserShell.fs.readFile(entry.path) ?? "";
    onInjectFileToChat(entry.path, content);
    toast(`Attached ${entry.path} to chat`, "ok");
  };

  const handleDelete = (entry: FsEntry) => {
    const res = sharedBrowserShell.fs.deletePath(entry.path, true);
    if (res.ok) {
      toast(`Deleted ${entry.path}`, "info");
      void loadFiles();
    } else {
      toast(res.error || "Could not delete", "err");
    }
  };

  const handleCreate = () => {
    const clean = newName.trim().replace(/^\/+/, "");
    if (!clean) return;
    const fullPath = clean.startsWith("workspace/") ? `/${clean}` : `/workspace/${clean}`;
    sharedBrowserShell.fs.writeFile(fullPath, "");
    setNewName("");
    setCreating(false);
    toast(`Created ${fullPath}`, "ok");
    void loadFiles();
    const { kind, lang } = inferKindAndLang(fullPath);
    onOpenArtifact({
      id: fullPath,
      title: fullPath.split("/").pop() || fullPath,
      kind,
      language: lang,
      content: ""
    });
  };

  return (
    <aside className="nx-ws-drawer" aria-label="Workspace file explorer">
      <div className="nx-ws-head">
        <div className="nx-row-nowrap" style={{ gap: 7, minWidth: 0 }}>
          <FolderOpen size={15} color="var(--accent)" />
          <strong style={{ fontSize: 13 }}>Workspace</strong>
          <span className="nx-badge">{fileCount}</span>
        </div>
        <div className="nx-row-nowrap" style={{ gap: 2 }}>
          <button className="nx-icon-btn" title="New file in /workspace" onClick={() => setCreating((c) => !c)}>
            <FilePlus2 size={14} />
          </button>
          <button className="nx-icon-btn" title="Refresh workspace" onClick={() => void loadFiles()}>
            <RefreshCw size={13} className={loading ? "nx-spin" : undefined} />
          </button>
          <button className="nx-icon-btn" title="Close explorer" onClick={onClose}>
            <X size={15} />
          </button>
        </div>
      </div>

      <div className="nx-ws-search">
        <Search size={13} color="var(--text-muted)" />
        <input
          placeholder="Filter /workspace files…"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          aria-label="Filter workspace files"
        />
      </div>

      {creating && (
        <div className="nx-ws-create">
          <input
            autoFocus
            placeholder="e.g. app.py or src/index.html"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleCreate();
              if (e.key === "Escape") setCreating(false);
            }}
          />
          <button className="nx-btn sm primary" onClick={handleCreate}>Add</button>
        </div>
      )}

      <div className="nx-ws-list" role="list">
        {visible.length === 0 ? (
          <div className="nx-ws-empty">
            <FileCode2 size={22} color="var(--text-muted)" />
            <div>No files in <code>/workspace</code> yet.</div>
            <div className="nx-muted" style={{ fontSize: 11.5 }}>
              Save any code block from chat or run scripts in Terminal to populate your workspace.
            </div>
          </div>
        ) : (
          visible.map((entry) => {
            const rel = entry.path.replace(/^\/workspace\/?/, "");
            const depth = Math.max(0, rel.split("/").length - 1);
            const name = entry.path.split("/").pop() || rel;
            const isCode = /\.(ts|tsx|js|jsx|py|html|css|json|sh|sql|kt|go|rs|c|cpp)$/i.test(name);
            return (
              <div
                key={entry.path}
                role="listitem"
                className={`nx-ws-item${entry.type === "dir" ? " is-dir" : ""}`}
                style={{ paddingLeft: 10 + depth * 12 }}
              >
                <button
                  className="nx-ws-item-main"
                  onClick={() => handleOpen(entry)}
                  title={entry.path}
                  disabled={entry.type === "dir"}
                >
                  {entry.type === "dir" ? (
                    <Folder size={13} color="var(--accent)" />
                  ) : isCode ? (
                    <FileCode2 size={13} color="var(--text-secondary)" />
                  ) : (
                    <FileText size={13} color="var(--text-muted)" />
                  )}
                  <span className="nx-ws-item-name">{name}</span>
                  {entry.type === "file" && (
                    <span className="nx-ws-item-size">{formatSize(entry.size)}</span>
                  )}
                </button>
                {entry.type === "file" && (
                  <div className="nx-ws-item-acts">
                    <button
                      className="nx-icon-btn"
                      title="Attach file to chat prompt"
                      onClick={() => handleInject(entry)}
                    >
                      <MessageSquarePlus size={12} />
                    </button>
                    <button
                      className="nx-icon-btn"
                      title="Download file"
                      onClick={() => {
                        const c = sharedBrowserShell.fs.readFile(entry.path) ?? "";
                        downloadTextFile(name, c);
                      }}
                    >
                      <Download size={12} />
                    </button>
                    <button
                      className="nx-icon-btn"
                      title="Delete file"
                      onClick={() => handleDelete(entry)}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
