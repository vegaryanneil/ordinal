import { dispatch } from "./engine/scheduler";
import { randomScore } from "./engine/scoring";
import { submitScore } from "./engine/actions";
import { Resolver } from "./engine/resolve";
import { addEvent, addPlayers, emptyTournament, mulberry32 } from "./engine/tournament";
import type { MatchView, Player, ScoringRules, TournamentState } from "./engine/types";
import { formatDateRange } from "./shared/dates";
import { fromWallClock, timeZoneOf, todayAt, zoneForAddress } from "./shared/timezones";
import { TIERS } from "./shared/tiers";
import { SAMPLE_ADDRESSES } from "./sampleAddresses";

// Extra fictional tournaments so the tournament list has something in every
// section. Dates are relative to today, so each one always lands in the same
// place: finished ones stay finished, upcoming ones stay upcoming.
//
// Seen as the demo player Isaac Ito (isaac@courtside.test):
//   Your active       Winter Smash Open (the main demo, linked to his player profile)
//   Playing now       Metro Mixed League (in progress today, he isn't in it)
//   Completed         Turkey Trot Doubles, Fall Classic (he played both)
//   Upcoming          Harbor City Championships (registered with Omar), Lakeside Spring Open, Founders Invitational (no dates yet)
//   Past              Autumn Invitational, Summer Slam (finished, he didn't play)
// Seen as Omar Okafor, Summer Slam and Autumn Invitational are Completed and the other two are Past.
// Signed out, every finished tournament is Past. The demo director runs them all
// but played in none, so for them every finished one is Past too.

const ONE_TO_11: ScoringRules = { gamesToWin: 1, pointsToWin: 11, winBy: 2 };

const NAMES = [
  "Isaac Ito", "Omar Okafor", "Aria Bell", "Bruno Costa", "Chloe Dunn", "Diego Ruiz", "Erin Fox", "Finn Gallo", "Grace Hale", "Hugo Ivers",
  "Ivy Jones", "Jack Kerr", "Kate Lowe", "Liam Marsh", "Maya Nash", "Noah Ortiz", "Olive Park", "Pablo Quin", "Rosa Sato", "Sam Tate",
];
const player = (i: number): Player => ({ id: `p${i + 1}`, name: NAMES[i] });
/** Player ids by index into NAMES. */
const P = (...idx: number[]) => idx.map((i) => `p${i + 1}`);

export const ISAAC = "p1";
export const OMAR = "p2";

const DAY = 86_400_000;
const isoIn = (now: number, days: number, zone: string) => todayAt(zone, now + days * DAY);
/** 9:00 at the venue on the day `days` from now. */
const morningIn = (s: TournamentState, now: number, days: number) => fromWallClock(`${isoIn(now, days, timeZoneOf(s))}T09:00`, timeZoneOf(s))!;

function base(id: string, name: string, venue: string, now: number, startIn: number | null, length = 1, courts = 4): TournamentState {
  const address = SAMPLE_ADDRESSES[id];
  const timeZone = zoneForAddress(address);
  if (startIn === null) return emptyTournament({ id, name, venue, address, timeZone, dates: "", courts });
  const startDate = isoIn(now, startIn, timeZone);
  const endDate = isoIn(now, startIn + length - 1, timeZone);
  return emptyTournament({ id, name, venue, address, timeZone, dates: formatDateRange(startDate, endDate), startDate, endDate, courts });
}

/** Plays matches from `from` until nothing is left (or `until`, to leave it part-way). */
function play(s: TournamentState, from: number, seed: number, until = Infinity, scoreOf?: (v: MatchView) => [number, number][]): TournamentState {
  const rand = mulberry32(seed);
  let t = from;
  let idle = 0;
  for (let step = 0; step < 300 && t < until; step++) {
    s = dispatch(s, t).state;
    const onCourt = Object.keys(s.assignments);
    t += 20 * 60_000;
    if (!onCourt.length) {
      // Players may just be resting between matches; give up after a quiet couple of hours.
      if (++idle > 6) break;
      continue;
    }
    idle = 0;
    if (t >= until) break; // leave this wave on court
    const r = new Resolver(s);
    for (const matchId of onCourt) {
      const res = submitScore(s, matchId, scoreOf?.(r.view(matchId)) ?? randomScore(r.view(matchId).def.rules, rand), { role: "director", name: "Sample data" }, t - 5 * 60_000);
      if (res.ok) s = res.state;
    }
  }
  return s;
}

export interface SampleTournament {
  state: TournamentState;
  /** When it was "created" (sets the list's fallback order and old-date parsing). */
  createdAt: number;
  /** Demo accounts linked to player profiles here, by player id. */
  links: { email: string; playerId: string }[];
  /** Registration to open (upcoming tournaments). */
  registration?: {
    entryFeeCents: number;
    divisions: { name: string; teamSize: 1 | 2; feeCents: number; maxTeams: number; startsAt: string }[];
  };
}

export function buildSamples(now = Date.now()): SampleTournament[] {
  const out: SampleTournament[] = [];

  // 1. Finished two months ago. Isaac played (and is linked): "Completed" for him.
  {
    let s = base("fall-classic", "Fall Classic", "Cedar Park Racquet Club", now, -60, 2);
    s = addPlayers(s, [0, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(player));
    s = addEvent(s, { id: "fc-md", name: "Men's Doubles 3.5", startsAt: "Sat 9:00 AM", format: "rr", rules: ONE_TO_11 }, [P(0, 3), P(5, 7), P(9, 11), P(4, 6)]);
    s = addEvent(s, { id: "fc-mx", name: "Mixed Doubles 3.5", startsAt: "Sun 9:00 AM", format: "se", thirdPlace: true, rules: ONE_TO_11 }, [
      P(0, 2), P(3, 8), P(5, 10), P(7, 12), P(9, 4), P(11, 6),
    ]);
    out.push({ state: play(s, morningIn(s, now, -60), 7), createdAt: now - 100 * DAY, links: [{ email: "isaac@courtside.test", playerId: ISAAC }] });
  }

  // 2. Finished five months ago. Omar played, Isaac didn't: "Past" for Isaac, "Completed" for Omar.
  {
    let s = base("summer-slam", "Summer Slam", "Riverside Pickleball Center", now, -150, 2, 6);
    s = addPlayers(s, [1, 13, 14, 15, 16, 17, 18, 19].map(player));
    s = addEvent(s, { id: "ss-md", name: "Men's Doubles Open", startsAt: "Sat 8:00 AM", format: "de", gfReset: false, rules: ONE_TO_11 }, [P(1, 13), P(15, 17), P(19, 14), P(16, 18)]);
    out.push({ state: play(s, morningIn(s, now, -150), 11), createdAt: now - 200 * DAY, links: [{ email: "omar@courtside.test", playerId: OMAR }] });
  }

  // 2b. Finished two weeks ago. Isaac played, Omar didn't: "Completed" for Isaac, "Past" for Omar.
  {
    let s = base("turkey-trot-doubles", "Turkey Trot Doubles", "Northside Community Courts", now, -14, 1, 3);
    s = addPlayers(s, [0, 5, 6, 7, 8, 9, 10, 11].map(player));
    s = addEvent(s, { id: "tt-md", name: "Men's Doubles 3.5", startsAt: "Sat 9:00 AM", format: "rr", rules: ONE_TO_11 }, [P(0, 5), P(6, 7), P(8, 9), P(10, 11)]);
    out.push({ state: play(s, morningIn(s, now, -14), 31), createdAt: now - 45 * DAY, links: [{ email: "isaac@courtside.test", playerId: ISAAC }] });
  }

  // 2c. Finished a month ago. Omar played, Isaac didn't: "Past" for Isaac, "Completed" for Omar.
  {
    let s = base("autumn-invitational", "Autumn Invitational", "Lakeside Rec Center", now, -32, 2, 4);
    s = addPlayers(s, [1, 2, 3, 4, 5, 6, 7, 8, 12, 13, 14, 15, 16, 17, 18, 19].map(player));
    s = addEvent(s, { id: "ai-mx", name: "Mixed Doubles 4.0", startsAt: "Sat 8:30 AM", format: "se", thirdPlace: true, rules: ONE_TO_11 }, [
      P(1, 2), P(3, 4), P(12, 13), P(14, 15), P(16, 17), P(18, 19), P(5, 6), P(7, 8),
    ]);
    out.push({ state: play(s, morningIn(s, now, -32), 37), createdAt: now - 70 * DAY, links: [{ email: "omar@courtside.test", playerId: OMAR }] });
  }

  // 3. Running today, nobody from the demo accounts in it: "Playing right now".
  {
    let s = base("metro-league-night", "Metro Mixed League", "Downtown Athletic Club", now, 0, 1, 3);
    s = addPlayers(s, [2, 4, 6, 8, 10, 12, 14, 16].map(player));
    s = addEvent(s, { id: "ml-mx", name: "Mixed Doubles 4.0", startsAt: "Today", format: "rr", rules: ONE_TO_11 }, [P(2, 4), P(6, 8), P(10, 12), P(14, 16)]);
    out.push({ state: play(s, now - 90 * 60_000, 23, now), createdAt: now - 20 * DAY, links: [] });
  }

  // 4. Three weeks out, registration open, Isaac and Omar registered together: "Upcoming", marked Registered.
  out.push({
    state: base("harbor-city-championships", "Harbor City Championships", "Harbor City Sports Complex", now, 21, 3, 10),
    createdAt: now - 30 * DAY,
    links: [],
    registration: {
      entryFeeCents: 1500,
      divisions: [
        { name: "Men's Doubles 4.0", teamSize: 2, feeCents: 4000, maxTeams: 16, startsAt: "Fri 9:00 AM" },
        { name: "Mixed Doubles 4.0", teamSize: 2, feeCents: 4000, maxTeams: 16, startsAt: "Sat 9:00 AM" },
        { name: "Men's Singles Open", teamSize: 1, feeCents: 3000, maxTeams: 16, startsAt: "Sun 9:00 AM" },
      ],
    },
  });

  // 5. Three months out, registration open, demo accounts not in it: "Upcoming".
  out.push({
    state: base("lakeside-spring-open", "Lakeside Spring Open", "Lakeside Rec Center", now, 90, 2, 6),
    createdAt: now - 10 * DAY,
    links: [],
    registration: {
      entryFeeCents: 1000,
      divisions: [
        { name: "Women's Doubles 3.5", teamSize: 2, feeCents: 3500, maxTeams: 12, startsAt: "Sat 8:00 AM" },
        { name: "Mixed Doubles 3.0", teamSize: 2, feeCents: 3500, maxTeams: 12, startsAt: "Sun 8:00 AM" },
      ],
    },
  });

  // 6. Announced but no dates picked yet: end of "Upcoming", "Dates not set".
  out.push({ state: base("founders-invitational", "Founders Invitational", "Camelback Pickleball Park", now, null, 1, 4), createdAt: now - 2 * DAY, links: [] });

  return out;
}

// ---- Border showcase: test players at every ORS border, from the 2s to past 6 ----

export const BORDER_SHOWCASE_ID = "border-showcase";
/** First names per border (last name = the border, so "Zenith" finds all three), lowest rating first. */
const BORDER_NAMES = [
  ["Ana", "Ben", "Cara"], ["Dean", "Elle", "Frank"], ["Gina", "Hank", "Isla"], ["Joel", "Kira", "Luis"],
  ["Mona", "Neil", "Opal"], ["Pete", "Rhea", "Seth"], ["Tess", "Umar", "Vera"], ["Will", "Xena", "Yuri"],
];

export interface BorderPlayer {
  playerId: string;
  email: string;
  name: string;
  /** The border they're there to show. */
  level: number;
  /** Self-reported DUPR, where their ORS starts. */
  dupr: number;
}

export const BORDER_PLAYERS: BorderPlayer[] = TIERS.flatMap((t, i) =>
  (t.level === 1 ? [2.2, 2.5, 2.8] : t.level === 8 ? [6.2, 6.5, 6.9] : [t.min + 0.12, t.min + 0.25, t.min + 0.38]).map((dupr, j) => ({
    playerId: `b${t.level}${j + 1}`,
    email: `${BORDER_NAMES[i][j]}.${t.name}@courtside.test`.toLowerCase(),
    name: `${BORDER_NAMES[i][j]} ${t.name}`,
    level: t.level,
    dupr: Math.round(dupr * 1000) / 1000,
  })),
);

/**
 * A finished tournament that gives them all a real ORS: ratings only come from
 * matches. Each border's three players meet three times in singles (six
 * matches each, one more than placement), with scores that suit their ratings.
 */
export function buildBorderShowcase(now = Date.now()): TournamentState {
  let s = base(BORDER_SHOWCASE_ID, "Border Showcase", "Cedar Park Racquet Club", now, -7, 1, 8);
  s = addPlayers(s, BORDER_PLAYERS.map((p) => ({ id: p.playerId, name: p.name })));
  for (const t of TIERS)
    for (const round of [1, 2, 3])
      s = addEvent(
        s,
        { id: `bs-${t.level}-${round}`, name: `${t.name} Singles ${round}`, startsAt: "9:00 AM", format: "rr", rules: ONE_TO_11 },
        BORDER_PLAYERS.filter((p) => p.level === t.level).map((p) => [p.playerId]),
      );
  const dupr = new Map(BORDER_PLAYERS.map((p) => [p.playerId, p.dupr]));
  return play(s, morningIn(s, now, -7), 41, Infinity, (v) => {
    const [a, b] = [v.teamA, v.teamB].map((id) => dupr.get(s.teams[id!].playerIds[0])!);
    // The first and last borders cover the widest range: the stronger player wins every time, which spreads them out.
    if (/^bs-[18]-/.test(v.def.eventId)) return [a > b ? [11, 7] : [7, 11]];
    // Elsewhere they take two of the three meetings, all of them close, to stay inside the half point.
    const upset = v.def.eventId.endsWith("-2");
    const aWins = a > b !== upset;
    return [aWins ? [11, 9] : [9, 11]];
  });
}
