import { DEMO_TOURNAMENT_ID } from "../src/shared/api";
import { stmt, type DB } from "./db";

// Made-up people must never pass for real ones. Test accounts all use the
// reserved @courtside.test address (nobody can sign up with it). On the live
// site they're left out of player search and the rankings, and any event they
// play in is labeled a demo. Local servers show them as normal, for trying things out.

const live = () => process.env.NODE_ENV === "production";

/** SQL for "not a test account", for a users table aliased `u`. Always true on a local server. */
export const realPeopleOnly = () => (live() ? "u.email NOT LIKE '%@courtside.test'" : "1");

/** Tournaments whose players include test accounts, and the demo itself. */
export function demoTournaments(db: DB): Set<string> {
  const ids = new Set<string>([DEMO_TOURNAMENT_ID]);
  if (!live()) return ids;
  const rows = stmt(
    db,
    `SELECT l.tournament_id AS id FROM player_links l JOIN users u ON u.id = l.user_id WHERE u.email LIKE '%@courtside.test'
     UNION
     SELECT d.tournament_id FROM entry_members m JOIN users u ON u.id = m.user_id JOIN entries e ON e.id = m.entry_id JOIN divisions d ON d.id = e.division_id
       WHERE u.email LIKE '%@courtside.test'`,
  ).all() as { id: string }[];
  for (const r of rows) ids.add(r.id);
  return ids;
}
