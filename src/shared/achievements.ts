// Achievements on a player's profile. Worked out from their history every time
// (nothing stored), so a corrected score or a newly linked account updates them.
// Pure functions shared by the server (which builds profiles) and the tests.

export type AchievementGroup = "tournaments" | "medals" | "wins" | "special";

export interface Achievement {
  id: string;
  group: AchievementGroup;
  title: string;
  description: string;
  /** Short text shown on the badge: a number ("10") or a symbol. */
  badge: string;
  unlocked: boolean;
  /** When it was earned (ms), if known. */
  unlockedAt: number | null;
  /** Count-based achievements: how far along the player is. */
  progress: { current: number; target: number } | null;
  /** Repeatable achievements (Triple Crown): how many times earned. */
  times?: number;
}

export type Place = 1 | 2 | 3;
export type BracketKind = "singles" | "doubles" | "mixed";

export interface AchievementFacts {
  /** One time (ms) per tournament signed up for. */
  signups: number[];
  /** Every medal won. */
  medals: { place: Place; at: number }[];
  /** One time (ms) per match won. */
  wins: number[];
  /** Tournaments where the player won gold in singles, doubles and mixed doubles. */
  tripleCrowns: { at: number; tournament: string }[];
}

export const TOURNAMENT_MILESTONES: [number, string, string][] = [
  [1, "First serve", "Signed up for your first tournament."],
  [10, "Regular", "Signed up for 10 tournaments."],
  [25, "Road warrior", "Signed up for 25 tournaments."],
  [50, "Tour veteran", "Signed up for 50 tournaments."],
  [100, "Centurion", "Signed up for 100 tournaments."],
  [200, "Hall of famer", "Signed up for 200 tournaments."],
];

const WIN_MILESTONES: [number, string, string][] = [
  [1, "First win", "Won your first match."],
  [10, "On a roll", "Won 10 matches."],
  [50, "Closer", "Won 50 matches."],
  [100, "Hundred club", "Won 100 matches."],
  [250, "Dink dynasty", "Won 250 matches."],
];

const MEDAL_MILESTONES: [number, string, string][] = [
  [1, "On the podium", "Won your first medal."],
  [5, "Medal collector", "Won 5 medals."],
  [10, "Podium regular", "Won 10 medals."],
  [25, "Decorated", "Won 25 medals."],
  [50, "Trophy cabinet", "Won 50 medals."],
];

const GOLD_MILESTONES: [number, string, string][] = [
  [1, "Gold standard", "Won your first gold medal."],
  [5, "Gold rush", "Won 5 gold medals."],
  [10, "Golden touch", "Won 10 gold medals."],
  [25, "Midas", "Won 25 gold medals."],
];

/** Bracket kind from its size and name: 1 player = singles; doubles named "Mixed …" = mixed. */
export function bracketKind(teamSize: number, name: string): BracketKind {
  if (teamSize <= 1) return "singles";
  return /\bmixed\b/i.test(name) ? "mixed" : "doubles";
}

/** Medal totals for the little 🥇🥈🥉 counts. */
export function medalCounts(medals: { place: Place }[]): { gold: number; silver: number; bronze: number; total: number } {
  const gold = medals.filter((m) => m.place === 1).length;
  const silver = medals.filter((m) => m.place === 2).length;
  const bronze = medals.filter((m) => m.place === 3).length;
  return { gold, silver, bronze, total: gold + silver + bronze };
}

/** True when one tournament's golds include singles, doubles and mixed doubles. */
export function isTripleCrown(goldKinds: BracketKind[]): boolean {
  return goldKinds.includes("singles") && goldKinds.includes("doubles") && goldKinds.includes("mixed");
}

function ladder(group: AchievementGroup, prefix: string, steps: [number, string, string][], times: number[]): Achievement[] {
  const sorted = [...times].sort((a, b) => a - b);
  return steps.map(([target, title, description]) => {
    const unlocked = sorted.length >= target;
    return {
      id: `${prefix}-${target}`,
      group,
      title,
      description,
      badge: String(target),
      unlocked,
      unlockedAt: unlocked ? sorted[target - 1] : null,
      progress: { current: Math.min(sorted.length, target), target },
    };
  });
}

export function achievementsFor(f: AchievementFacts): Achievement[] {
  const crowns = [...f.tripleCrowns].sort((a, b) => a.at - b.at);
  return [
    ...ladder("tournaments", "tournaments", TOURNAMENT_MILESTONES, f.signups),
    ...ladder("medals", "medals", MEDAL_MILESTONES, f.medals.map((m) => m.at)),
    ...ladder(
      "medals",
      "golds",
      GOLD_MILESTONES,
      f.medals.filter((m) => m.place === 1).map((m) => m.at),
    ),
    ...ladder("wins", "wins", WIN_MILESTONES, f.wins),
    {
      id: "triple-crown",
      group: "special",
      title: "Triple Crown",
      description: "Won gold in singles, doubles and mixed doubles at the same tournament.",
      badge: "👑",
      unlocked: crowns.length > 0,
      unlockedAt: crowns[0]?.at ?? null,
      progress: null,
      times: crowns.length,
    },
  ];
}
