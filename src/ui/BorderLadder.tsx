import type { PlayerProfile } from "../shared/api";
import { bestRating, nextTier, tierFor, tierRange, TIERS } from "../shared/tiers";
import { ProfilePicture } from "./OrsBorder";
import { fmtRating } from "./Ratings";

/** Every ORS border, with yours marked and what the next one takes. */
export function BorderLadder({ profile }: { profile: PlayerProfile }) {
  const best = bestRating(profile.ratings);
  const mine = tierFor(best);
  const next = nextTier(mine);
  return (
    <section className="card" aria-labelledby="borders-title">
      <h2 id="borders-title">ORS borders</h2>
      <p>
        {!mine || best === null ? (
          "Finish your placement matches to get your first border."
        ) : (
          <>
            You have the <strong>{mine.name}</strong> border.{" "}
            {next ? (
              <>
                {fmtRating(Math.max(0.001, next.min - best))} more ORS gets you <strong>{next.name}</strong>.
              </>
            ) : (
              "It's the top one."
            )}
          </>
        )}
      </p>
      <p className="muted small">Your border goes around your profile picture. It follows your best current ORS, doubles or singles, so it can go down too.</p>
      <ol className="border-ladder">
        {TIERS.map((t) => (
          <li key={t.level} className={mine?.level === t.level ? "mine" : ""} aria-current={mine?.level === t.level ? "true" : undefined}>
            <ProfilePicture name={profile.name} photoId={profile.photoId} tier={t} size="md" />
            <strong>{t.name}</strong>
            <span className="muted small">{tierRange(t)}</span>
            {mine?.level === t.level && <span className="pill pill-ready">Yours</span>}
          </li>
        ))}
      </ol>
    </section>
  );
}
