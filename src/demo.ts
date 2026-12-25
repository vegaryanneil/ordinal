import { formatDateRange } from "./shared/dates";
import { todayAt, zoneForAddress } from "./shared/timezones";
import { SAMPLE_ADDRESSES } from "./sampleAddresses";
import { dispatch } from "./engine/scheduler";
import { randomScore } from "./engine/scoring";
import { submitScore } from "./engine/actions";
import { Resolver } from "./engine/resolve";
import { addEvent, addPlayers, emptyTournament, mulberry32 } from "./engine/tournament";
import type { Player, ScoringRules, TournamentState } from "./engine/types";

// Fictional demo tournament, part-way through day one.

const FIRST_M = ["Alex", "Ben", "Carlos", "Dev", "Eli", "Felix", "Gabe", "Hiro", "Isaac", "Jonah", "Kai", "Leo", "Marco", "Nate", "Omar", "Pete"];
const FIRST_W = ["Ava", "Bea", "Cora", "Dana", "Emma", "Faye", "Gia", "Hana", "Iris", "Jade", "Kira", "Lena"];
const LAST = ["Abbott", "Brooks", "Chen", "Diaz", "Ellis", "Fischer", "Garcia", "Hayes", "Ito", "Jensen", "Khan", "Lopez", "Moreau", "Nguyen", "Okafor", "Patel", "Quinn", "Reyes", "Silva", "Tran", "Ueda", "Vance", "Walsh", "Young", "Zhang", "Novak", "Olsen", "Price"];

const ONE_TO_11: ScoringRules = { gamesToWin: 1, pointsToWin: 11, winBy: 2 };
const ONE_TO_15: ScoringRules = { gamesToWin: 1, pointsToWin: 15, winBy: 2 };
const BO3_11: ScoringRules = { gamesToWin: 2, pointsToWin: 11, winBy: 2 };

const ZONE = zoneForAddress(SAMPLE_ADDRESSES["winter-smash"]);
const dayOffset = (now: number, days: number) => todayAt(ZONE, now + days * 86_400_000);

export function buildDemo(now = Date.now()): TournamentState {
  let s = emptyTournament({
    id: "winter-smash",
    name: "Winter Smash Open",
    venue: "Riverside Pickleball Center",
    address: SAMPLE_ADDRESSES["winter-smash"],
    timeZone: ZONE,
    // Always running when first seeded: yesterday through tomorrow.
    dates: formatDateRange(dayOffset(now, -1), dayOffset(now, 1)),
    startDate: dayOffset(now, -1),
    endDate: dayOffset(now, 1),
    courts: 8,
  });

  const men: Player[] = FIRST_M.map((f, i) => ({ id: `m${i + 1}`, name: `${f} ${LAST[i]}` }));
  const women: Player[] = FIRST_W.map((f, i) => ({ id: `w${i + 1}`, name: `${f} ${LAST[i + 16]}` }));
  s = addPlayers(s, [...men, ...women]);
  const m = (i: number) => `m${i}`;
  const w = (i: number) => `w${i}`;

  // 8 teams, two pools of 4, top 2 into a single-elim playoff with a 3rd-place match
  s = addEvent(
    s,
    {
      id: "md40",
      name: "Men's Doubles 4.0",
      startsAt: "Sat 8:00 AM",
      format: "pools_se",
      pools: 2,
      advancePerPool: 2,
      thirdPlace: true,
      rules: ONE_TO_11,
      playoffRules: ONE_TO_15,
    },
    [
      [m(1), m(2)],
      [m(3), m(4)],
      [m(5), m(6)],
      [m(7), m(8)],
      [m(9), m(10)],
      [m(11), m(12)],
      [m(13), m(14)],
      [m(15), m(16)],
    ],
  );

  // 6 teams, double elimination with a reset final. Several players also play men's doubles.
  s = addEvent(
    s,
    { id: "mx35", name: "Mixed Doubles 3.5", startsAt: "Sat 8:00 AM", format: "de", gfReset: true, rules: ONE_TO_11 },
    [
      [m(1), w(1)],
      [m(4), w(2)],
      [m(6), w(3)],
      [m(9), w(4)],
      [m(12), w(5)],
      [m(15), w(6)],
    ],
  );

  // 5 teams, single round robin
  s = addEvent(
    s,
    { id: "wd35", name: "Women's Doubles 3.5", startsAt: "Sat 9:00 AM", format: "rr", rules: ONE_TO_11 },
    [
      [w(1), w(2)],
      [w(3), w(4)],
      [w(5), w(6)],
      [w(7), w(8)],
      [w(9), w(10)],
    ],
  );

  // 7 players, single elimination (seed 1 gets a bye), best of 3
  s = addEvent(
    s,
    { id: "ms40", name: "Men's Singles 4.0", startsAt: "Sun 8:00 AM", format: "se", thirdPlace: false, rules: BO3_11 },
    [[m(2)], [m(3)], [m(5)], [m(7)], [m(10)], [m(13)], [m(16)]],
  );

  // Play the first ~two hours so the demo looks live.
  const rand = mulberry32(42);
  let t = now - 120 * 60_000;
  s = { ...s, settings: { ...s.settings, restMinutes: 10 } };
  for (let step = 0; step < 6; step++) {
    s = dispatch(s, t).state;
    t += 20 * 60_000;
    const r = new Resolver(s);
    for (const matchId of Object.keys(s.assignments)) {
      // leave the last wave on court
      if (step === 5) break;
      const v = r.view(matchId);
      const res = submitScore(s, matchId, randomScore(v.def.rules, rand), { role: "director", name: "Demo" }, t - (10 + rand() * 5) * 60_000);
      if (res.ok) s = res.state;
    }
  }
  return dispatch(s, now).state;
}
