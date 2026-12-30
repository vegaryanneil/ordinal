import { useEffect, useRef, useState, type ReactNode } from "react";
import { useLocation } from "../nav";
import { prefersReducedMotion } from "./jump";

/** A row of page links. Where it doesn't fit it scrolls sideways: keeps the active one in view and fades whichever edge has more. */
export function ScrollTabs({ children, label = "Main", className = "" }: { children: ReactNode; label?: string; className?: string }) {
  const ref = useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  const [edges, setEdges] = useState({ left: false, right: false });
  useEffect(() => {
    const nav = ref.current;
    if (!nav) return;
    const update = () => setEdges({ left: nav.scrollLeft > 2, right: nav.scrollLeft + nav.clientWidth < nav.scrollWidth - 2 });
    update();
    nav.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      nav.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);
  useEffect(() => {
    const nav = ref.current;
    const active = nav?.querySelector<HTMLElement>("a.active");
    if (!nav || !active) return;
    const { offsetLeft: l, offsetWidth: w } = active;
    if (l < nav.scrollLeft || l + w > nav.scrollLeft + nav.clientWidth) nav.scrollTo({ left: l - (nav.clientWidth - w) / 2, behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }, [pathname]);
  return (
    <nav ref={ref} className={`tabs ${className}${edges.left ? " fade-left" : ""}${edges.right ? " fade-right" : ""}`} aria-label={label}>
      {children}
    </nav>
  );
}
