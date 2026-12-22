import type { DB } from "./db";

// League fees share the orders tables with tournament fees. A league's orders
// carry "league:<id>" where a tournament's carry its id (as in the ORS history).

const PREFIX = "league:";
export const leagueOrderKey = (leagueId: string) => PREFIX + leagueId;
/** The league an order is for, or null for a tournament's order. */
export const leagueOfOrder = (orderKey: string) => (orderKey.startsWith(PREFIX) ? orderKey.slice(PREFIX.length) : null);

/** Where the player goes back to after paying. */
export function orderReturnPath(orderKey: string): string {
  const league = leagueOfOrder(orderKey);
  return league ? `/leagues/${encodeURIComponent(league)}` : `/t/${encodeURIComponent(orderKey)}/register`;
}

export const inLeague = (db: DB, leagueId: string, userId: string) =>
  !!db.prepare("SELECT 1 FROM league_players WHERE league_id = ? AND user_id = ?").get(leagueId, userId);

/** The player has a league fee paid and not refunded. */
export const leagueFeePaid = (db: DB, leagueId: string, userId: string) =>
  !!db
    .prepare(
      `SELECT 1 FROM order_items i JOIN orders o ON o.id = i.order_id
       WHERE o.tournament_id = ? AND o.user_id = ? AND i.kind = 'league_fee' AND i.status = 'paid'`,
    )
    .get(leagueOrderKey(leagueId), userId);
