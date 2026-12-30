import { useEffect, useLayoutEffect, useRef } from "react";

const plain = (n: number) => String(n);

/** Where a count is `t` (0 to 1) of the way through: quick at first, then settling. Always lands on `to`. */
export function countAt(from: number, to: number, t: number, step = 1): number {
  if (t >= 1) return to;
  const eased = 1 - (1 - Math.max(0, t)) ** 4;
  const v = from + (to - from) * eased;
  return Math.round(v / step) * step;
}

/**
 * A number that counts up to its value the first time it's on screen, then from the old
 * value to the new one when it changes. The page always holds the real number: the count
 * is skipped for people who ask for less motion and in tabs no one is looking at.
 */
export function CountUp({ value, format = plain, step = 1, ms = 700 }: { value: number; format?: (n: number) => string; /** Count in steps this big, e.g. 100 for whole dollars. */ step?: number; ms?: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const shown = useRef(0); // the value it last finished on
  const latest = useRef(format);
  useEffect(() => {
    latest.current = format;
  });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || value === shown.current) return;
    const from = shown.current;
    const final = latest.current(value);
    const write = (s: string) => {
      if (el.firstChild) el.firstChild.nodeValue = s;
    };
    let raf = 0;
    const finish = () => {
      cancelAnimationFrame(raf);
      write(final);
      el.style.minWidth = "";
    };
    if (matchMedia("(prefers-reduced-motion: reduce)").matches || document.hidden) {
      shown.current = value;
      return;
    }
    const run = () => {
      el.style.minWidth = `${el.getBoundingClientRect().width}px`; // hold the space, so nothing beside it moves
      write(latest.current(from));
      let start: number | undefined;
      const frame = (now: number) => {
        start ??= now;
        const t = (now - start) / ms;
        if (t >= 1) {
          shown.current = value;
          return finish();
        }
        write(latest.current(countAt(from, value, t, step)));
        raf = requestAnimationFrame(frame);
      };
      raf = requestAnimationFrame(frame);
    };
    const box = el.getBoundingClientRect();
    if (box.height > 0 && box.top < innerHeight && box.bottom > 0) {
      run();
      return finish;
    }
    // Further down the page: the real number waits there, and counts when it scrolls into view.
    const io = new IntersectionObserver((seen) => {
      if (!seen.some((e) => e.isIntersecting)) return;
      io.disconnect();
      run();
    });
    io.observe(el);
    return () => {
      io.disconnect();
      finish();
    };
  }, [value, ms, step]);

  return (
    <span ref={ref} className="count-up">
      {format(value)}
    </span>
  );
}
