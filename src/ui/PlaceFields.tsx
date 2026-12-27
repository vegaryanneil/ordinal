import { useState } from "react";
import { api } from "../session";
import type { PlayerProfile } from "../shared/api";
import { US_STATES } from "../shared/address";

// Where a player plays: city and state, at sign-up and on their own profile.

export interface Place {
  city: string;
  state: string;
}

export const StateOptions = () => (
  <>
    {US_STATES.map(([code, name]) => (
      <option key={code} value={code}>
        {name}
      </option>
    ))}
  </>
);

export function PlaceFields({ value, onChange }: { value: Place; onChange: (p: Place) => void }) {
  return (
    <div className="place-fields">
      <label>
        City
        <input required maxLength={60} autoComplete="address-level2" value={value.city} onChange={(e) => onChange({ ...value, city: e.target.value })} />
      </label>
      <label>
        State
        <select required autoComplete="address-level1" value={value.state} onChange={(e) => onChange({ ...value, state: e.target.value })}>
          <option value="">Choose…</option>
          <StateOptions />
        </select>
      </label>
    </div>
  );
}

/** Add, change or take off where you play. */
export function PlaceCard({ profile, onChange }: { profile: PlayerProfile; onChange: (p: PlayerProfile) => void }) {
  const saved = profile.place;
  const [place, setPlace] = useState<Place>(saved ?? { city: "", state: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState("");
  const save = async (p: Place, said: string) => {
    setBusy(true);
    setError(null);
    setDone("");
    try {
      const { data } = await api<{ ok: true; profile: PlayerProfile } | { ok: false; error: string }>("PUT", "/api/profiles/me/place", p);
      if (!data.ok) return setError(data.error);
      setPlace(data.profile.place ?? { city: "", state: "" });
      setDone(said);
      onChange(data.profile);
    } catch {
      setError("Can't reach the server.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="card profile-section" aria-labelledby="place-title">
      <h2 id="place-title">Where you play</h2>
      <p className="muted small">
        {profile.isPublic
          ? "So other players near you can find you. People who are signed in can see it."
          : "Your profile is private, so nobody else sees this and you don't come up in Find players."}
      </p>
      <form
        className="place-form"
        onSubmit={(e) => {
          e.preventDefault();
          save(place, "Saved.");
        }}
      >
        <PlaceFields value={place} onChange={setPlace} />
        <div className="row wrap gap">
          <button className="btn primary" disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </button>
          {saved && (
            <button type="button" className="btn ghost" disabled={busy} onClick={() => save({ city: "", state: "" }, "Taken off your profile.")}>
              Take it off
            </button>
          )}
        </div>
      </form>
      <p className="small" role="status">
        {done}
      </p>
      {error && (
        <p className="note error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
