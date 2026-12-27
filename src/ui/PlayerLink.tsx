import { Fragment, type ReactNode } from "react";
import { Link } from "../nav";
import type { PersonRef } from "../shared/api";

// Every player's name links to their ORS profile (/u/:id). Someone playing
// without an account has no profile, so their name opens their player page in
// that tournament instead.

export const profilePath = (userId: string) => `/u/${encodeURIComponent(userId)}`;

export function personPath(p: PersonRef | null | undefined): string | null {
  if (p?.userId) return profilePath(p.userId);
  if (p?.playerId && p.tournamentId) return `/t/${encodeURIComponent(p.tournamentId)}/players/${encodeURIComponent(p.playerId)}`;
  return null;
}

export function PersonLink({ person, children }: { person: PersonRef | null | undefined; children: ReactNode }) {
  const to = personPath(person);
  return to ? (
    <Link to={to} className="player-link">
      {children}
    </Link>
  ) : (
    <>{children}</>
  );
}

/** Several names in a row, each a link: "Ann B. & Ben C." */
export function PersonLinks({ people, sep }: { people: (PersonRef & { name: string })[]; sep: string }) {
  return (
    <>
      {people.map((p, i) => (
        <Fragment key={i}>
          {i > 0 && sep}
          <PersonLink person={p}>{p.name}</PersonLink>
        </Fragment>
      ))}
    </>
  );
}
