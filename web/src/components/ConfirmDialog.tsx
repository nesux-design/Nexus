import { useEffect } from "react";
import { AlertTriangle, X } from "lucide-react";

export interface ConfirmState {
  title: string;
  description: string;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => void | Promise<void>;
}

export function ConfirmDialog({
  state,
  onClose
}: {
  state: ConfirmState | null;
  onClose: () => void;
}) {
  useEffect(() => {
    if (!state) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [state, onClose]);

  if (!state) return null;

  return (
    <div className="nx-modal-bg" onClick={onClose} role="dialog" aria-modal="true" aria-label={state.title}>
      <div className="nx-modal nx-confirm-modal" onClick={(e) => e.stopPropagation()}>
        <div className="nx-row-nowrap" style={{ justifyContent: "space-between", alignItems: "flex-start", gap: 10 }}>
          <div className="nx-row-nowrap" style={{ gap: 10, alignItems: "center" }}>
            <span className={`nx-confirm-icon${state.danger !== false ? " danger" : ""}`}>
              <AlertTriangle size={16} />
            </span>
            <strong style={{ fontSize: 15 }}>{state.title}</strong>
          </div>
          <button type="button" className="nx-icon-btn" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <p className="nx-muted" style={{ fontSize: 13.2, lineHeight: 1.5, margin: 0 }}>
          {state.description}
        </p>
        <div className="nx-row" style={{ justifyContent: "flex-end", gap: 8 }}>
          <button type="button" className="nx-btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className={`nx-btn${state.danger !== false ? " danger solid" : " primary"}`}
            onClick={() => {
              const fn = state.onConfirm;
              onClose();
              void fn();
            }}
          >
            {state.confirmLabel || "Confirm"}
          </button>
        </div>
      </div>
    </div>
  );
}
