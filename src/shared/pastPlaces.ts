import type { Address } from "./address";
import type { TournamentSummary } from "./api";

export interface PastPlace {
  venue: string;
  address: Address;
}

/** Venues from tournaments someone directs, newest first, each once: offered when they create the next one. */
export function pastPlaces(list: Pick<TournamentSummary, "venue" | "address" | "role" | "createdAt" | "isDemo">[], max = 3): PastPlace[] {
  const seen = new Set<string>();
  return [...list]
    .sort((a, b) => b.createdAt - a.createdAt)
    .flatMap((t) => {
      if ((t.role !== "director" && t.role !== "co_director") || t.isDemo || !t.address || !t.venue) return [];
      const key = `${t.venue}|${t.address.street}|${t.address.postalCode}`.toLowerCase();
      if (seen.has(key)) return [];
      seen.add(key);
      return [{ venue: t.venue, address: t.address }];
    })
    .slice(0, max);
}
