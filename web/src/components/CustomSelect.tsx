import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  desc?: string;
}

export function CustomSelect<T extends string = string>({
  value,
  options,
  onChange,
  placeholder = "Select…",
  className = "",
  align = "left",
  size = "md",
  ariaLabel
}: {
  value: T;
  options: Array<SelectOption<T>>;
  onChange: (next: T) => void;
  placeholder?: string;
  className?: string;
  align?: "left" | "right";
  size?: "sm" | "md";
  ariaLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDocDown = (e: MouseEvent | TouchEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDocDown);
    document.addEventListener("touchstart", onDocDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      document.removeEventListener("touchstart", onDocDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const active = options.find((o) => o.value === value);

  return (
    <div className={`nx-csel-wrap ${size} ${className}`} ref={wrapRef}>
      <button
        type="button"
        className={`nx-csel-trigger${open ? " open" : ""}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
      >
        <span className="nx-csel-label">{active ? active.label : placeholder}</span>
        <ChevronDown size={13} className={`nx-csel-chev${open ? " rot" : ""}`} />
      </button>
      {open && (
        <div
          className={`nx-csel-menu ${align}`}
          role="listbox"
          onClick={(e) => e.stopPropagation()}
        >
          {options.map((opt) => {
            const isSel = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                role="option"
                aria-selected={isSel}
                className={`nx-csel-item${isSel ? " active" : ""}`}
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
              >
                <span className="nx-csel-item-copy">
                  <span>{opt.label}</span>
                  {opt.desc && <small>{opt.desc}</small>}
                </span>
                {isSel && <Check size={13} className="nx-csel-check" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
