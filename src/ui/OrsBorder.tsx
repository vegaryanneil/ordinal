import { useId, useState, type ReactNode } from "react";
import { clubInitials } from "../shared/clubs";
import { photoUrl } from "../shared/photos";
import type { Tier } from "../shared/tiers";

// A profile picture inside its ORS border. The artwork is original and drawn
// here: chiselled metal with a painted grain, thin frame lines, glowing gems,
// and one emblem per tier (points, laurel, turbine, paddles, flame, bolt, star,
// crown). Four stacked layers, so only whole layers move: aura, orbit, metal
// (still) and magic. They move for under five seconds when the border appears,
// and again when pointed at; with reduced motion they stay still.

const C = 140; // centre of a 280 × 280 drawing; the photo fills a circle of radius 62, the ring sits at 63–86
const xy = (r: number, deg: number): [number, number] => {
  const a = (deg * Math.PI) / 180;
  return [C + r * Math.sin(a), C - r * Math.cos(a)];
};
const at = (r: number, deg: number) => xy(r, deg).map((n) => n.toFixed(1)).join(" ");
const around = (n: number, draw: (deg: number, i: number) => ReactNode, from = 0) => Array.from({ length: n }, (_, i) => draw(from + (i * 360) / n, i));
/** The same thing on the left and the right. */
const both = (degs: number[], draw: (deg: number, side: 1 | -1, i: number) => ReactNode) => degs.flatMap((d, i) => [draw(-d, -1, i), draw(d, 1, i)]);

/** Two #rrggbb colours blended; `by` is how much of the second. */
const mix = (a: string, b: string, by: number) =>
  `#${[1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - by) + parseInt(b.slice(i, i + 2), 16) * by).toString(16).padStart(2, "0")).join("")}`;

/** lit side, true colour, shadow */
type Metal = [string, string, string];
/** The colour of a face pointing towards `deg`, lit from the upper left. */
const lit = ([hi, mid, lo]: Metal, deg: number, strength = 1) => {
  const t = Math.max(-1, Math.min(1, Math.cos(((deg + 40) * Math.PI) / 180) * strength));
  return t > 0 ? mix(mid, hi, t) : mix(mid, lo, -t);
};

interface Look {
  metal: Metal;
  trim: Metal;
  /** white-hot middle, colour, dark side */
  magic: Metal;
  line: string;
}
const LOOKS: Record<Tier["level"], Look> = {
  1: { metal: ["#d3dae3", "#7d8998", "#37414f"], trim: ["#eef2f6", "#9aa7b5", "#4b5766"], magic: ["#f0f9ff", "#7dd3fc", "#0369a1"], line: "#1b222c" },
  2: { metal: ["#bfe3a8", "#4f8a45", "#1c4427"], trim: ["#fbe7a8", "#c49a3f", "#69481a"], magic: ["#fbffe0", "#bef264", "#4d7c0f"], line: "#10261a" },
  3: { metal: ["#b9d5f7", "#3d6fb8", "#142c5c"], trim: ["#eef5ff", "#93acc9", "#42587a"], magic: ["#ecfeff", "#38d6f5", "#0e6b94"], line: "#0a1733" },
  4: { metal: ["#b79be0", "#56348c", "#1f0f3d"], trim: ["#f3dcfb", "#b57fce", "#5d2f7a"], magic: ["#fff0ff", "#e05cf5", "#86198f"], line: "#140826" },
  5: { metal: ["#c98d72", "#6b2f28", "#260f12"], trim: ["#ffdf9b", "#d98a35", "#7a3512"], magic: ["#fff6c9", "#ff9320", "#c22d0c"], line: "#1c0a0b" },
  6: { metal: ["#d5e4f2", "#5d7ea6", "#17294d"], trim: ["#f5fbff", "#a9bfd6", "#4a6488"], magic: ["#f2feff", "#4fe3ff", "#2563eb"], line: "#0a1430" },
  7: { metal: ["#f7c3d4", "#a8487f", "#421546"], trim: ["#ffe9d6", "#e0a088", "#8a4a55"], magic: ["#fff4fd", "#ff6fd0", "#7c3aed"], line: "#25092e" },
  8: { metal: ["#ffeeb0", "#d19b36", "#6d3f12"], trim: ["#fffbe8", "#f0ca6a", "#97631f"], magic: ["#ffffff", "#7fe3ff", "#6d5bf0"], line: "#33190a" },
};

/** A blade with a ridge down the middle: one face in the light, one in shadow. `belly` rounds it out. */
function Blade({ deg, half, tip, lean = 0, base = 80, belly = -0.35, metal, line }: { deg: number; half: number; tip: number; lean?: number; base?: number; belly?: number; metal: Metal; line: string }) {
  const m = base + (tip - base) * 0.5;
  const ridge = `Q${at(m, deg + lean * 0.3)} ${at(base, deg)}Z`;
  const side = (s: 1 | -1) => `M${at(base, deg + s * half)}Q${at(m, deg + s * half * (1 + belly) + lean * 0.3)} ${at(tip, deg + lean)}`;
  return (
    <g strokeLinejoin="round">
      <path d={`${side(-1)}Q${at(m, deg + half * (1 + belly) + lean * 0.3)} ${at(base, deg + half)}Z`} fill={line} stroke={line} strokeWidth="4" />
      <path d={side(-1) + ridge} fill={lit(metal, deg + lean - 80)} />
      <path d={side(1) + ridge} fill={lit(metal, deg + lean + 80)} />
      <path d={`M${at(base, deg)}Q${at(m, deg + lean * 0.3)} ${at(tip, deg + lean)}`} fill="none" stroke={metal[0]} strokeOpacity="0.75" strokeWidth="1.1" />
    </g>
  );
}

/** Straight-edged shapes in their own space: [points, colour] on a dark outline. */
const Facets = ({ outline, faces, line, transform }: { outline: string; faces: [string, string][]; line: string; transform: string }) => (
  <g transform={transform} strokeLinejoin="round">
    <path d={`M${outline}Z`} fill={line} stroke={line} strokeWidth="4" />
    {faces.map(([d, fill]) => (
      <path key={d} d={`M${d}Z`} fill={fill} stroke={fill} strokeWidth="0.4" />
    ))}
  </g>
);
const place = (r: number, deg: number, scale = 1) => {
  const [x, y] = xy(r, deg);
  return `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${deg}) scale(${scale})`;
};

/** A cut gem in a pointed metal setting. */
const Gem = ({ r, deg, size, look }: { r: number; deg: number; size: number; look: Look }) => {
  const [core, main, dark] = look.magic;
  const k = (w: number, h: number) => `0 ${-h}L${w} 0L0 ${h}L${-w} 0`;
  return (
    <>
      <Facets
        line={look.line}
        transform={place(r, deg, size / 10)}
        outline={k(12, 18)}
        faces={[
          ["0 -18L-12 0L0 0", lit(look.trim, deg - 60)],
          ["0 -18L12 0L0 0", lit(look.trim, deg + 60)],
          ["0 18L-12 0L0 0", lit(look.trim, deg - 120)],
          ["0 18L12 0L0 0", lit(look.trim, deg + 120)],
        ]}
      />
      <Facets
        line={look.line}
        transform={place(r, deg, size / 10)}
        outline={k(6.5, 11)}
        faces={[
          ["0 -11L-6.5 0L-1 -2", mix(core, main, 0.25)],
          ["0 -11L6.5 0L-1 -2", main],
          ["0 11L-6.5 0L-1 -2", mix(main, dark, 0.35)],
          ["0 11L6.5 0L-1 -2", dark],
        ]}
      />
    </>
  );
};

/** A paddle as a heraldic shape, pointing out from the ring. */
const Paddle = ({ deg, scale = 1, look, r = 78 }: { deg: number; scale?: number; look: Look; r?: number }) => (
  <Facets
    line={look.line}
    transform={place(r, deg, scale)}
    outline="0 -57L-11 -54L-16 -45L-13 -25L-4 -14L-4 2L4 2L4 -14L13 -25L16 -45L11 -54"
    faces={[
      ["0 -57L-11 -54L-16 -45L-13 -25L-4 -14L-4 2L0 2", lit(look.trim, deg - 70)],
      ["0 -57L11 -54L16 -45L13 -25L4 -14L4 2L0 2", lit(look.trim, deg + 70)],
      ["0 -52L-9 -50L-12 -44L-10 -27L0 -18", mix(look.metal[1], look.metal[2], 0.55)],
      ["0 -52L9 -50L12 -44L10 -27L0 -18", mix(look.metal[1], look.metal[2], 0.85)],
      ["0 -43L-3 -37L0 -31L3 -37", look.magic[1]],
    ]}
  />
);

/** A pickleball as a cast medallion. */
function Ball({ r, deg, size, look }: { r: number; deg: number; size: number; look: Look }) {
  const [x, y] = xy(r, deg);
  const dot = (d: number, k: number) => [x + size * k * Math.sin((d * Math.PI) / 180), y - size * k * Math.cos((d * Math.PI) / 180)];
  return (
    <g>
      <circle cx={x} cy={y} r={size + 2} fill={look.line} />
      <circle cx={x} cy={y} r={size} fill={look.trim[2]} />
      <circle cx={x - size * 0.06} cy={y - size * 0.06} r={size * 0.9} fill={look.trim[1]} />
      <circle cx={x - size * 0.2} cy={y - size * 0.22} r={size * 0.62} fill={mix(look.trim[1], look.trim[0], 0.6)} />
      {[0, 72, 144, 216, 288].map((d) => {
        const [px, py] = dot(d, 0.55);
        return <circle key={d} cx={px} cy={py} r={size * 0.17} fill={look.line} />;
      })}
      <circle cx={x} cy={y} r={size * 0.17} fill={look.line} />
    </g>
  );
}

const Bolt = ({ deg, scale, look, r = 80 }: { deg: number; scale: number; look: Look; r?: number }) => (
  <Facets
    line={look.line}
    transform={place(r, deg, scale)}
    outline="6 4L-15 -27L-4 -27L-13 -60L18 -22L7 -22L15 4"
    faces={[
      ["6 4L-15 -27L-4 -27L-13 -60L3 -29L0 -24L11 4", mix(look.magic[0], look.magic[1], 0.35)],
      ["-13 -60L18 -22L7 -22L15 4L11 4L0 -24L3 -29", mix(look.magic[1], look.magic[2], 0.55)],
    ]}
  />
);

/** The ring: 36 hand-cut faces. Outer bevel, a sunken face, and a thin bright inner rim. */
function Ring({ look }: { look: Look }) {
  const N = 36;
  const band = (r1: number, r2: number, color: (deg: number, i: number) => string) =>
    around(N, (d, i) => {
      const e = d + 360 / N + 0.4;
      return <path key={`${r1}-${d}`} d={`M${at(r1, d)}L${at(r1, e)}L${at(r2, e)}L${at(r2, d)}Z`} fill={color(d + 180 / N, i)} />;
    });
  const uneven = (i: number) => (((i * 37) % 11) / 11 - 0.5) * 0.3; // no two cuts quite alike
  return (
    <>
      <circle cx={C} cy={C} r="75" fill="none" stroke={look.line} strokeWidth="26" />
      {band(79, 86, (d, i) => lit(look.metal, d, 0.95 + uneven(i)))}
      {band(69, 79, (d, i) => mix(lit(look.metal, d + 180, 0.6 + uneven(i)), look.metal[2], 0.45))}
      {band(64, 69, (d) => lit(look.trim, d + 180))}
      <circle cx={C} cy={C} r="79" fill="none" stroke={look.trim[0]} strokeOpacity="0.6" strokeWidth="0.9" />
      <circle cx={C} cy={C} r="69" fill="none" stroke={look.line} strokeWidth="1.2" />
    </>
  );
}

/** Thin frame line with a gap at the top and bottom, ending in points. */
const Frame = ({ r, gap, look }: { r: number; gap: number; look: Look }) => (
  <>
    {([1, -1] as const).map((s) => (
      <g key={s} fill="none" strokeLinecap="round">
        <path d={`M${at(r, s * gap)}A${r} ${r} 0 0 ${s > 0 ? 1 : 0} ${at(r, s * (180 - gap))}`} stroke={look.line} strokeWidth="4.5" />
        <path d={`M${at(r, s * gap)}A${r} ${r} 0 0 ${s > 0 ? 1 : 0} ${at(r, s * (180 - gap))}`} stroke={look.trim[1]} strokeWidth="1.8" />
      </g>
    ))}
  </>
);

/** The still layer: metal, emblem and gems. */
function MetalArt({ level, look }: { level: Tier["level"]; look: Look }) {
  const { metal, trim, magic, line } = look;
  const m = { metal, line };
  const t = { metal: trim, line };
  const ring = <Ring look={look} />;
  switch (level) {
    // Baseline: a plain iron ring, four points like a court's lines
    case 1:
      return (
        <>
          {around(4, (d) => <Blade key={d} deg={d} half={11} tip={107} {...m} />)}
          {ring}
          {both([45, 135], (d) => <path key={d} d={`M${at(71, d)}L${at(77, d)}`} stroke={trim[0]} strokeWidth="3" />)}
          <Gem r={82} deg={180} size={7} look={look} />
        </>
      );
    // Rally: a laurel rising round a ball
    case 2:
      return (
        <>
          {both([158, 136, 114, 92, 70, 48], (d, s, i) => <Blade key={d} deg={d} half={10} tip={116 - i} lean={-s * 17} belly={0.35} {...m} />)}
          {both([147, 125, 103, 81, 59], (d, s) => <Blade key={d} deg={d} half={6} tip={100} lean={-s * 14} belly={0.3} {...t} />)}
          {ring}
          {both([20], (d, s) => <Blade key={d} deg={d} half={7} tip={106} lean={-s * 6} {...t} />)}
          <Ball r={92} deg={0} size={15} look={look} />
          <Gem r={84} deg={180} size={9} look={look} />
        </>
      );
    // Drive: a turbine of swept steel
    case 3:
      return (
        <>
          {around(6, (d) => <Blade key={d} deg={d} half={15} tip={112} lean={36} belly={0.1} metal={[metal[1], mix(metal[1], metal[2], 0.55), metal[2]]} line={line} />, 24)}
          {around(6, (d) => <Blade key={d} deg={d} half={19} tip={137} lean={40} belly={0.05} {...m} />, -10)}
          {ring}
          {around(6, (d) => <Blade key={d} deg={d} half={6} tip={104} lean={18} {...t} />, 12)}
          <Gem r={84} deg={0} size={10} look={look} />
          <Gem r={84} deg={180} size={10} look={look} />
        </>
      );
    // Smash: paddles crossed over a crown of dark spikes
    case 4:
      return (
        <>
          <Frame r={104} gap={48} look={look} />
          {both([58, 84, 110, 136, 162], (d, s, i) => <Blade key={d} deg={d} half={10} tip={[118, 137, 122, 134, 116][i]} lean={-s * 4} {...m} />)}
          {both([71, 97, 123, 149], (d) => <Blade key={d} deg={d} half={6} tip={104} {...t} />)}
          <Paddle deg={-27} scale={1.12} look={look} />
          <Paddle deg={27} scale={1.12} look={look} />
          {ring}
          <Blade deg={0} half={9} tip={128} {...t} />
          <Ball r={93} deg={0} size={15} look={look} />
          <Gem r={86} deg={180} size={13} look={look} />
        </>
      );
    // Blaze: black iron flames with fire behind them
    case 5:
      return (
        <>
          {both([168, 140, 112, 84, 56, 28], (d, s, i) => <Blade key={d} deg={d} half={13} tip={[112, 124, 134, 138, 134, 126][i]} lean={-s * 20} belly={0.45} metal={["#ffcf70", magic[1], magic[2]]} line={line} />)}
          {both([154, 126, 98, 70, 42], (d, s, i) => <Blade key={d} deg={d} half={10} tip={[106, 116, 122, 122, 116][i]} lean={-s * 18} belly={0.35} {...m} />)}
          {ring}
          <Blade deg={-13} half={9} tip={116} lean={9} belly={0.4} {...t} />
          <Blade deg={13} half={9} tip={116} lean={-9} belly={0.4} {...t} />
          <Blade deg={0} half={12} tip={142} belly={0.5} metal={magic} line={line} />
          <Blade deg={0} half={6} tip={112} belly={0.6} metal={[magic[0], magic[0], magic[1]]} line={magic[2]} />
          <Gem r={86} deg={180} size={13} look={look} />
        </>
      );
    // Storm: shards of silver split by lightning
    case 6:
      return (
        <>
          <Frame r={108} gap={26} look={look} />
          {both([22, 45, 68, 112, 135, 158], (d, s, i) => <Blade key={d} deg={d} half={9} tip={[124, 114, 130, 130, 114, 122][i]} lean={-s * 3} {...m} />)}
          {both([34, 57, 79, 101, 123, 146], (d) => <Blade key={d} deg={d} half={5} tip={102} {...t} />)}
          <Bolt deg={-90} scale={0.95} look={look} />
          <Bolt deg={90} scale={0.95} look={look} />
          {ring}
          {both([12], (d, s) => <Blade key={d} deg={d} half={8} tip={118} lean={s * 5} {...t} />)}
          <Bolt deg={0} scale={1.12} look={look} r={76} />
          <Gem r={87} deg={180} size={14} look={look} />
        </>
      );
    // Nova: an eight-pointed star, cut like a jewel
    case 7:
      return (
        <>
          {around(16, (d) => <Blade key={d} deg={d} half={6} tip={108} {...t} />, 11.25)}
          {around(4, (d) => <Blade key={d} deg={d} half={14} tip={124} {...m} />, 45)}
          {around(8, (d) => <Blade key={d} deg={d} half={5} tip={122} metal={magic} line={line} />, 22.5)}
          {around(4, (d) => <Blade key={d} deg={d} half={15} tip={143} {...m} />)}
          {ring}
          {around(4, (d) => <Gem key={d} r={82} deg={d} size={7} look={look} />, 45)}
          {both([90], (d) => <Gem key={d} r={88} deg={d} size={11} look={look} />)}
          <Gem r={90} deg={0} size={15} look={look} />
          <Gem r={88} deg={180} size={13} look={look} />
        </>
      );
    // Zenith: a sun of golden paddles under a crown
    case 8:
      return (
        <>
          {both([54, 90, 126, 160], (d, _s, i) => <Blade key={d} deg={d} half={9} tip={[134, 143, 136, 124][i]} {...m} />)}
          {both([72, 108, 143], (d) => <Paddle key={d} deg={d} scale={0.98} look={look} />)}
          {both([54, 90, 126], (d) => <Blade key={d} deg={d} half={5} tip={112} metal={magic} line={line} />)}
          {ring}
          {both([90], (d) => <Gem key={d} r={84} deg={d} size={9} look={look} />)}
          <Gem r={92} deg={180} size={17} look={look} />
          <Facets
            line={line}
            transform=""
            outline="90 70L68 0L110 32L140 -16L170 32L212 0L190 70L140 52"
            faces={[
              ["90 70L68 0L103 61", lit(metal, -60)],
              ["68 0L110 32L121 55L103 61", lit(metal, 60)],
              ["110 32L140 -16L140 52L121 55", lit(trim, -60)],
              ["140 -16L170 32L159 55L140 52", lit(trim, 100)],
              ["170 32L212 0L177 61L159 55", lit(metal, -60)],
              ["212 0L190 70L177 61", lit(metal, 100)],
              ["90 70L88 63Q140 43 192 63L190 70Q140 51 90 70", trim[0]],
            ]}
          />
          <Gem r={106} deg={0} size={12} look={look} />
          {both([36], (d) => <Gem key={d} r={98} deg={d} size={6} look={look} />)}
        </>
      );
  }
}

/** Where light gathers: [radius, angle, size]. */
const GLOWS: Record<Tier["level"], [number, number, number][]> = {
  1: [[82, 180, 16]],
  2: [[84, 180, 22]],
  3: [[84, 0, 24], [84, 180, 24]],
  4: [[86, 180, 32], [119, -27, 13], [119, 27, 13]],
  5: [[86, 180, 32], [108, 0, 34]],
  6: [[87, 180, 34], [110, 0, 32], [112, 90, 26], [112, -90, 26]],
  7: [[90, 0, 38], [88, 180, 32], [88, 90, 28], [88, -90, 28]],
  8: [[106, 0, 36], [92, 180, 42], [98, 36, 18], [98, -36, 18], [84, 90, 24], [84, -90, 24]],
};

/** A thin line of light, brightest in the middle. */
const Light = ({ d, color, core, w = 1 }: { d: string; color: string; core: string; w?: number }) => (
  <g fill="none" strokeLinecap="round" strokeLinejoin="round">
    <path d={d} stroke={color} strokeOpacity="0.18" strokeWidth={8 * w} />
    <path d={d} stroke={color} strokeOpacity="0.45" strokeWidth={4 * w} />
    <path d={d} stroke={core} strokeWidth={1.5 * w} />
  </g>
);
const circle = (r: number) => `M${at(r, 0)}A${r} ${r} 0 1 1 ${at(r, 180)}A${r} ${r} 0 1 1 ${at(r, 0)}`;
const Mote = ({ r, deg, size, fill }: { r: number; deg: number; size: number; fill: string }) => <path d="M0 -10L4 0L0 10L-4 0Z" transform={place(r, deg, size / 10)} fill={fill} />;

function Layer({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <svg className={className} viewBox="0 0 280 280" aria-hidden focusable="false">
      {children}
    </svg>
  );
}

/** Someone's photo (or initials) in the border their ORS has earned. `tier` null = not rated yet: no border. */
export function ProfilePicture({ name, photoId, src, tier, size = "lg" }: { name: string; photoId?: string | null; src?: string; tier: Tier | null; size?: "lg" | "md" }) {
  const id = `ob${useId().replace(/\W/g, "")}`;
  const [plays, setPlays] = useState(0);
  const [broken, setBroken] = useState<string | null>(null);
  const url = src ?? (photoId ? photoUrl(photoId) : null);
  const level = tier?.level ?? 1;
  const look = LOOKS[level];
  const [core, main, dark] = look.magic;
  return (
    <span className={`ors-border ors-border-${size}${tier ? "" : " ors-border-none"}`} onPointerEnter={(e) => e.pointerType === "mouse" && setPlays((n) => n + 1)}>
      {tier && (
        <>
          <Layer key={`a${plays}`} className="ors-border-pulse">
            <defs>
              <radialGradient id={`${id}a`}>
                <stop offset="0.5" stopColor={main} stopOpacity={0.3 + level * 0.06} />
                <stop offset="0.75" stopColor={dark} stopOpacity={0.12 + level * 0.03} />
                <stop offset="1" stopColor={dark} stopOpacity="0" />
              </radialGradient>
            </defs>
            <circle cx={C} cy={C} r={112 + level * 4} fill={`url(#${id}a)`} />
          </Layer>
          {level > 2 && (
            <Layer key={`o${plays}`} className="ors-border-spin">
              <circle cx={C} cy={C} r="126" fill="none" stroke={main} strokeOpacity="0.75" strokeWidth="1.6" strokeDasharray={`${791.7 / level - 26} 26`} />
              {around(level, (d) => <Mote key={d} r={126} deg={d} size={9} fill={main} />, -180 / level + (13 / 791.7) * -360 + 180 / level)}
            </Layer>
          )}
          <Layer className="ors-border-metal">
            <defs>
              {/* Brush grain and slightly uneven edges, so it looks painted, not printed */}
              <filter id={`${id}p`} filterUnits="userSpaceOnUse" x="-10" y="-20" width="300" height="310" colorInterpolationFilters="sRGB">
                <feTurbulence type="fractalNoise" baseFrequency="0.045" numOctaves="2" seed={level} result="wobble" />
                <feDisplacementMap in="SourceGraphic" in2="wobble" scale="2" xChannelSelector="R" yChannelSelector="G" result="shape" />
                <feTurbulence type="fractalNoise" baseFrequency="0.035 0.1" numOctaves="3" seed={level + 20} />
                <feColorMatrix values="1.9 0 0 0 -0.43  1.9 0 0 0 -0.43  1.9 0 0 0 -0.43  0 0 0 0 1" result="grain" />
                <feBlend in="grain" in2="shape" mode="soft-light" result="painted" />
                <feComposite in="painted" in2="shape" operator="in" />
              </filter>
            </defs>
            <g filter={`url(#${id}p)`}>
              <MetalArt level={level} look={look} />
            </g>
          </Layer>
        </>
      )}
      {url && broken !== url ? (
        <img className="profile-avatar" src={url} alt={`${name}'s photo`} onError={() => setBroken(url)} />
      ) : (
        <span className="profile-avatar" aria-hidden>
          {clubInitials(name)}
        </span>
      )}
      {tier && (
        <Layer key={`m${plays}`} className="ors-border-magic">
          <defs>
            <radialGradient id={`${id}g`}>
              <stop offset="0" stopColor={core} stopOpacity="0.85" />
              <stop offset="0.25" stopColor={main} stopOpacity="0.5" />
              <stop offset="1" stopColor={main} stopOpacity="0" />
            </radialGradient>
          </defs>
          <Light d={circle(63.5)} color={main} core={mix(core, main, 0.4)} w={0.7 + level * 0.06} />
          {/* Runes: short cuts of light in the sunken face, more of them each tier */}
          {level > 2 && around(24, (d, i) => (i % 4 === 0 || i % 8 > level - 1 ? null : <Light key={d} d={`M${at(72, d)}L${at(76, d + (i % 4 === 2 ? 0 : i % 4 === 1 ? 3 : -3))}`} color={main} core={core} w={0.75} />))}
          {GLOWS[level].map(([r, d, s]) => {
            const [x, y] = xy(r, d);
            return <circle key={`${r} ${d}`} cx={x} cy={y} r={s} fill={`url(#${id}g)`} />;
          })}
          {level > 3 && around(level + 2, (d, i) => <Mote key={d} r={i % 2 ? 133 : 118} deg={d} size={i % 3 ? 3.5 : 5.5} fill={i % 2 ? core : main} />, 9)}
        </Layer>
      )}
    </span>
  );
}

/** The border's name, for beside a rating. */
export const TierPill = ({ tier }: { tier: Tier | null }) => (tier ? <span className={`tier-pill tier-${tier.level}`}>{tier.name}</span> : null);
