import { createContext, forwardRef, useCallback, useContext } from "react";
import * as RR from "react-router-dom";

// Every tournament lives under /t/:tid. Pages inside a tournament keep writing
// short paths like "/events/x"; these wrappers add the tournament prefix, so a
// page works the same in any tournament. Site-wide pages are left alone.

const SITE_PATHS = ["/login", "/signup", "/new", "/host", "/apply", "/admin", "/invite/", "/unsubscribe/", "/pay/", "/t/", "/clubs/", "/u/", "/terms", "/privacy", "/text-terms", "/prize-rules", "/ors", "/guide"];

/** A path on this site, safe to go to when it came from the address or another page. "//x" and "/\\x" are other sites. */
export const isLocalPath = (to: unknown): to is string => typeof to === "string" && /^\/(?![/\\\s])/.test(to);

export const TidContext = createContext<string | null>(null);

/** Current tournament id, or null on site-wide pages. */
export const useTid = () => useContext(TidContext);

/** "/events/x" -> "/t/<tid>/events/x" inside a tournament. */
export function tpath(tid: string | null, to: string): string {
  if (!tid || !to.startsWith("/") || to.startsWith("//")) return to;
  if (SITE_PATHS.some((p) => to === p.replace(/\/$/, "") || to.startsWith(p))) return to;
  const base = `/t/${encodeURIComponent(tid)}`;
  return to === "/" ? base : base + to;
}

function prefixTo(tid: string | null, to: RR.To): RR.To {
  if (typeof to === "string") return tpath(tid, to);
  return to.pathname ? { ...to, pathname: tpath(tid, to.pathname) } : to;
}

export const Link = forwardRef<HTMLAnchorElement, RR.LinkProps>(function Link({ to, ...rest }, ref) {
  return <RR.Link ref={ref} to={prefixTo(useTid(), to)} {...rest} />;
});

export const NavLink = forwardRef<HTMLAnchorElement, RR.NavLinkProps>(function NavLink({ to, ...rest }, ref) {
  return <RR.NavLink ref={ref} to={prefixTo(useTid(), to)} {...rest} />;
});

export function Navigate({ to, ...rest }: RR.NavigateProps) {
  return <RR.Navigate to={prefixTo(useTid(), to)} {...rest} />;
}

export function useNavigate() {
  const tid = useTid();
  const navigate = RR.useNavigate();
  return useCallback(
    (to: RR.To | number, opts?: RR.NavigateOptions) => (typeof to === "number" ? navigate(to) : navigate(prefixTo(tid, to), opts)),
    [navigate, tid],
  ) as { (to: RR.To, opts?: RR.NavigateOptions): void; (delta: number): void };
}

export { useLocation, useParams, useSearchParams } from "react-router-dom";
