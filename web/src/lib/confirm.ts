import type { ConfirmState } from "../components/ConfirmDialog";

export function requestConfirm(opts: ConfirmState) {
  if (typeof window === "undefined") {
    void opts.onConfirm();
    return;
  }
  window.dispatchEvent(new CustomEvent<ConfirmState>("nx-confirm", { detail: opts }));
}
