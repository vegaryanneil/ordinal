import { useState } from "react";

// Ordinal's loading indicator: the logo's "O" draws itself while the little
// º bounces like a ball. People who ask for reduced motion get a still mark.

const LINES = ["Warming up the courts…", "Setting the lineup…", "Calling the next match…", "Checking the scoreboard…", "Grabbing the paddles…", "Chalking the lines…"];

export function LoadingMark({ size = 56 }: { size?: number }) {
  return (
    <svg className="loading-mark" width={size} height={size} viewBox="0 0 512 512" aria-hidden focusable="false">
      <rect width="512" height="512" rx="120" fill="var(--brand, #122d28)" />
      <circle className="loading-ring-track" cx="226" cy="282" r="118" fill="none" stroke="var(--logo-ink, #d5fc65)" strokeOpacity="0.22" strokeWidth="52" />
      <circle className="loading-ring" cx="226" cy="282" r="118" fill="none" stroke="var(--logo-ink, #d5fc65)" strokeWidth="52" strokeLinecap="round" pathLength="100" />
      <g className="loading-ball">
        <circle cx="378" cy="146" r="38" fill="none" stroke="var(--logo-ink, #d5fc65)" strokeWidth="24" />
      </g>
      <rect x="336" y="208" width="84" height="24" rx="12" fill="var(--logo-ink, #d5fc65)" />
    </svg>
  );
}

/**
 * A page-sized loading state, or `inline` for a section of a page.
 * `label` says what's loading; without one, a short court-side line is picked.
 */
export function Loading({ label, inline = false }: { label?: string; inline?: boolean }) {
  const [line] = useState(() => label ?? LINES[Math.floor(Math.random() * LINES.length)]);
  return (
    <div className={inline ? "loading loading-inline" : "loading"} role="status" aria-live="polite">
      <LoadingMark size={inline ? 22 : 56} />
      <span className="loading-text">{label ?? line}</span>
    </div>
  );
}
