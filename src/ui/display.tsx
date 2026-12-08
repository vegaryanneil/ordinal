import { useEffect, useId, useRef, useState } from "react";

// Display preferences, kept on this device: bigger text and a high-contrast
// look (useful outdoors in bright sun, or with tired eyes between matches).
// Applied as data attributes on <html>; styles.css does the rest. Text sizes
// scale from the browser's own font size, so a phone's larger-text setting
// still counts.

export type TextSize = "md" | "lg" | "xl";
export type Contrast = "auto" | "high";
export interface DisplayPrefs {
  text: TextSize;
  contrast: Contrast;
}

const KEY = "ordinal.display";
const DEFAULTS: DisplayPrefs = { text: "md", contrast: "auto" };

export function readDisplay(): DisplayPrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<DisplayPrefs>;
    return {
      text: raw.text === "lg" || raw.text === "xl" ? raw.text : "md",
      contrast: raw.contrast === "high" ? "high" : "auto",
    };
  } catch {
    return DEFAULTS;
  }
}

/** Puts the preferences on <html>. Called before the first render, so nothing flashes. */
export function applyDisplay(p: DisplayPrefs = readDisplay()) {
  const el = document.documentElement;
  el.dataset.text = p.text;
  if (p.contrast === "high") el.dataset.contrast = "high";
  else delete el.dataset.contrast;
}

function saveDisplay(p: DisplayPrefs) {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* private mode: still applies for this visit */
  }
  applyDisplay(p);
}

const TEXT_OPTIONS: [TextSize, string][] = [
  ["md", "Standard"],
  ["lg", "Large"],
  ["xl", "Extra large"],
];
const CONTRAST_OPTIONS: [Contrast, string][] = [
  ["auto", "Standard"],
  ["high", "High"],
];

/** "Aa" button in the header: text size and contrast, one tap away on any page. */
export function DisplayMenu() {
  const [open, setOpen] = useState(false);
  const [prefs, setPrefs] = useState<DisplayPrefs>(readDisplay);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();

  const set = (patch: Partial<DisplayPrefs>) => {
    const next = { ...prefs, ...patch };
    setPrefs(next);
    saveDisplay(next);
  };

  useEffect(() => {
    if (!open) return;
    // Focus the current choice; close on Escape or a tap outside, returning focus to the button.
    panel.current?.querySelector<HTMLInputElement>("input:checked")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        button.current?.focus();
      }
    };
    const onDown = (e: PointerEvent) => {
      if (!panel.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown);
    };
  }, [open]);

  return (
    <div className="display-menu">
      <button
        ref={button}
        type="button"
        className="btn small ghost display-button"
        aria-expanded={open}
        aria-controls={id}
        aria-label="Text size and contrast"
        title="Text size and contrast"
        onClick={() => setOpen((v) => !v)}
      >
        <span aria-hidden="true">
          A<small>a</small>
        </span>
      </button>
      {open && (
        <div ref={panel} id={id} className="display-panel" role="group" aria-label="Display settings">
          <fieldset>
            <legend>Text size</legend>
            <div className="choice-row">
              {TEXT_OPTIONS.map(([v, label]) => (
                <label key={v} className={`choice ${prefs.text === v ? "on" : ""}`}>
                  <input type="radio" name={`${id}-text`} checked={prefs.text === v} onChange={() => set({ text: v })} />
                  <span className={`choice-sample text-${v}`}>{label}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend>Contrast</legend>
            <div className="choice-row">
              {CONTRAST_OPTIONS.map(([v, label]) => (
                <label key={v} className={`choice ${prefs.contrast === v ? "on" : ""}`}>
                  <input type="radio" name={`${id}-contrast`} checked={prefs.contrast === v} onChange={() => set({ contrast: v })} />
                  <span>{label}</span>
                </label>
              ))}
            </div>
            <p className="muted small">High contrast is easier to read outdoors in bright sun.</p>
          </fieldset>
          <p className="muted small">Saved on this device.</p>
        </div>
      )}
    </div>
  );
}
