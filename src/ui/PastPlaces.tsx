import { useEffect, useState } from "react";
import { api } from "../session";
import type { TournamentSummary } from "../shared/api";
import { pastPlaces, type PastPlace } from "../shared/pastPlaces";

/** One tap fills in a venue you've used before, instead of typing it again. Shows nothing until you have one. */
export function PastPlaces({ current, onPick }: { current: string; onPick: (p: PastPlace) => void }) {
  const [places, setPlaces] = useState<PastPlace[]>([]);
  useEffect(() => {
    let live = true;
    api<TournamentSummary[]>("GET", "/api/tournaments").then(
      ({ status, data }) => live && status === 200 && Array.isArray(data) && setPlaces(pastPlaces(data)),
      () => {},
    );
    return () => {
      live = false;
    };
  }, []);
  if (!places.length) return null;
  return (
    <div className="past-places" role="group" aria-label="Places you've used before">
      <span className="muted small">Use a place from before</span>
      <div className="row wrap gap">
        {places.map((p) => (
          <button key={`${p.venue}|${p.address.street}`} type="button" className="btn small" aria-pressed={current === p.venue} onClick={() => onPick(p)}>
            {p.venue}
          </button>
        ))}
      </div>
    </div>
  );
}
