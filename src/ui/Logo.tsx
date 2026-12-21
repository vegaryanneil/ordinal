// Ordinal's mark: a pickleball sitting on a bar, which together make the
// ordinal indicator "º" (as in 1º, 2º). Court green tile, optic-yellow ball.
// Full-size artwork and usage notes live in public/brand/.

export const BALL_HOLES: [number, number, number][] = [
  [256, 212, 20],
  [256, 137, 17],
  [321, 175, 17],
  [321, 250, 17],
  [256, 287, 17],
  [191, 250, 17],
  [191, 175, 17],
];

/** The ball's holes; fewer and bigger when the mark is drawn small so it stays crisp. */
export function BallHoles({ fill, small = false }: { fill: string; small?: boolean }) {
  const holes = small
    ? ([
        [256, 212, 26],
        [256, 140, 22],
        [318, 248, 22],
        [194, 248, 22],
      ] as [number, number, number][])
    : BALL_HOLES;
  return (
    <>
      {holes.map(([cx, cy, r]) => (
        <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r={r} fill={fill} />
      ))}
    </>
  );
}

export function LogoMark({ size = 28 }: { size?: number }) {
  return (
    <svg className="logo-mark" width={size} height={size} viewBox="0 0 512 512" aria-hidden focusable="false">
      <rect width="512" height="512" rx="116" fill="var(--brand, #0f5a43)" />
      <circle cx="256" cy="212" r="134" fill="var(--volt, #d9f24a)" />
      <BallHoles fill="var(--brand, #0f5a43)" small={size < 40} />
      <rect x="132" y="384" width="248" height="46" rx="23" fill="var(--volt, #d9f24a)" />
    </svg>
  );
}

export function Wordmark() {
  return (
    <span className="wordmark">
      <LogoMark />
      <span className="wordmark-text">
        <span className="wordmark-name">Ordinal</span>
        <span className="wordmark-sport">Pickleball</span>
      </span>
    </span>
  );
}
