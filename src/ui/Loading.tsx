import { useState } from "react";
import { BallHoles } from "./Logo";

// Ordinal's loading indicator: the ball in the logo bounces on its bar, and
// the bar's shadow breathes with it. People who ask for reduced motion get a still mark.
const LINES = ["Warming up the courts…", "Setting the lineup…", "Calling the next match…", "Checking the scoreboard…", "Grabbing the paddles…", "Chalking the lines…"];

export function LoadingMark({ size = 56 }: { size?: number }) {
  return (
    <svg className="loading-mark" width={size} height={size} viewBox="0 0 512 512" aria-hidden focusable="false">
      <rect width="512" height="512" rx="116" fill="var(--brand, #0f5a43)" />
      <rect className="loading-bar" x="132" y="384" width="248" height="46" rx="23" fill="var(--volt, #d9f24a)" />
      <g className="loading-ball">
        <circle cx="256" cy="212" r="134" fill="var(--volt, #d9f24a)" />
        <BallHoles fill="var(--brand, #0f5a43)" small={size < 40} />
      </g>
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
