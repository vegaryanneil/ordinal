import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";

/**
 * A small "?" button that opens a short explanation next to it.
 * Closes with Escape, the button again, or a click anywhere else.
 */
export function HelpTip({ label, title, children }: { label: string; title?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const box = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLSpanElement>(null);

  // The tip hangs from the button's right edge. Near the left of the screen, slide it over so all of it shows.
  useLayoutEffect(() => {
    if (!open || !button.current || !pop.current) return;
    const b = button.current.getBoundingClientRect();
    const shift = Math.max(0, 16 - (b.right - pop.current.offsetWidth));
    pop.current.style.right = `${-shift}px`;
    pop.current.style.transformOrigin = `calc(100% - ${shift + b.width / 2}px) top`; // still grows out of the button
  }, [open]);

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
      {/* Always rendered: `hidden` lets CSS animate it both ways. */}
      <span ref={pop} id={id} role="note" className="help-tip-pop" hidden={!open}>
        {title && <strong className="help-tip-title">{title}</strong>}
        {children}
      </span>
    </span>
  );
}
