// A short burst of confetti for a finished sign-up. Decoration only: it never blocks a tap,
// screen readers skip it (the page says what happened in words), and it stays off for
// people who ask for less motion.

const COLORS = ["#d9fd63", "#d9fd63", "#1c2e2a", "#2f7a6b", "#7fc4b4", "#f0f7f5"]; // lime, then the site's greens
const PIECES = 110;
const LASTS = 2200; // ms

export function confetti() {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  document.querySelector("canvas[data-confetti]")?.remove(); // one burst at a time
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  canvas.dataset.confetti = "";
  canvas.setAttribute("aria-hidden", "true");
  const w = innerWidth;
  const h = innerHeight;
  const dpr = Math.min(devicePixelRatio || 1, 2);
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  ctx.scale(dpr, dpr);
  document.body.append(canvas);

  const reach = Math.min(1.15, Math.max(0.6, w / 900)); // narrower throw on a phone
  const pieces = Array.from({ length: PIECES }, (_, i) => {
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.1; // up and out
    const speed = 380 + Math.random() * 620;
    return {
      vx: Math.cos(angle) * speed * reach,
      vy: Math.sin(angle) * speed,
      size: 6 + Math.random() * 6,
      round: i % 4 === 0,
      color: COLORS[i % COLORS.length],
      turn: Math.random() * Math.PI,
      spin: (Math.random() - 0.5) * 12,
      flip: 4 + Math.random() * 8,
    };
  });

  let start: number | undefined;
  const frame = (now: number) => {
    start ??= now;
    const t = (now - start) / 1000;
    if (!canvas.isConnected) return;
    if (t * 1000 >= LASTS) return canvas.remove();
    ctx.clearRect(0, 0, w, h);
    ctx.globalAlpha = Math.min(1, (LASTS / 1000 - t) / 0.6);
    const drag = (1 - Math.exp(-2.2 * t)) / 2.2; // air slows the throw
    for (const p of pieces) {
      ctx.save();
      ctx.translate(w / 2 + p.vx * drag, h * 0.45 + p.vy * drag + 260 * t * t);
      ctx.rotate(p.turn + p.spin * t);
      ctx.scale(1, Math.cos(p.flip * t)); // tumbling
      ctx.fillStyle = p.color;
      if (p.round) {
        ctx.beginPath();
        ctx.arc(0, 0, p.size / 2, 0, Math.PI * 2);
        ctx.fill();
      } else ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size / 1.5);
      ctx.restore();
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  setTimeout(() => canvas.remove(), LASTS + 1000); // a hidden tab stops drawing; tidy up anyway
}
