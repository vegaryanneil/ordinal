import type { MouseEvent } from "react";

// In-page links ("#players", "#main"). A plain <a href="#x"> counts as a navigation to
// the router, and its scroll restoration then puts the page back where it was, so the
// first click seems to do nothing. Do the jump ourselves instead.

export const prefersReducedMotion = () => !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** Scroll to the element with this id, move keyboard focus there, and keep the #hash in the URL. */
export function jumpTo(id: string) {
  const el = document.getElementById(id);
  if (!el) return;
  el.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
  // Focus too, so keyboard and screen reader users continue from the section they picked.
  if (!el.hasAttribute("tabindex")) el.setAttribute("tabindex", "-1");
  el.focus({ preventScroll: true });
  // Keep the router's own history state; only the hash changes.
  history.replaceState(history.state, "", `#${id}`);
}

/** onClick for an <a href="#id">: plain left-clicks jump in place; others (new tab etc.) behave as usual. */
export function onJumpClick(e: MouseEvent<HTMLAnchorElement>) {
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const id = e.currentTarget.getAttribute("href")?.slice(1);
  if (!id) return;
  e.preventDefault();
  jumpTo(id);
}
