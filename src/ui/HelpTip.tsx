import { useEffect, useId, useRef, useState, type ReactNode } from "react";

/**
 * A small "?" button that opens a short explanation next to it.
 * Closes with Escape, the button again, or a click anywhere else.
 */
export function HelpTip({ label, title, children }: { label: string; title?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const box = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <span className="help-tip" ref={box}>
      <button ref={button} type="button" className="help-tip-btn" aria-label={label} aria-expanded={open} aria-controls={id} onClick={() => setOpen((v) => !v)}>
        ?
      </button>
      {open && (
        <span id={id} role="note" className="help-tip-pop">
          {title && <strong className="help-tip-title">{title}</strong>}
          {children}
        </span>
      )}
    </span>
  );
}
