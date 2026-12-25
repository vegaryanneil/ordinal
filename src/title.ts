import { useEffect } from "react";
import { pageName, pageMeta, SITE_NAME } from "./shared/seo";

// The browser tab's title. The address gives every page a name (shared/seo.ts).
// A page that shows one thing (a bracket, a league, a player) can name it with
// useTitle, and a tournament's own name goes on all of its pages:
// "Courts · Spring Open · Ordinal".

let page: string | null = null;
let within: string | null = null;

export function titleFor(path: string, page: string | null, within: string | null): string {
  const name = page ?? pageName(path);
  return name || within ? [name, within, SITE_NAME].filter(Boolean).join(" · ") : pageMeta(path).title;
}
const show = () => {
  document.title = titleFor(window.location.pathname, page, within);
};

/** Sets the title for each address. Used once, around every page. */
export function useAddressTitle(path: string) {
  useEffect(show, [path]);
}

/** Names what this page shows. Nothing yet (still loading)? The page's general name stays. */
export function useTitle(name: string | null | undefined) {
  useEffect(() => {
    if (!name) return;
    page = name;
    show();
    return () => {
      page = null;
      show();
    };
  }, [name]);
}

/** Adds the tournament's name to all of its pages. */
export function useTitleWithin(name: string | null | undefined) {
  useEffect(() => {
    if (!name) return;
    within = name;
    show();
    return () => {
      within = null;
      show();
    };
  }, [name]);
}
