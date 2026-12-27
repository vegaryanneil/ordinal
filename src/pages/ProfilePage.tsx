import { useTitle } from "../title";
import { Loading } from "../ui/Loading";
import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useParams } from "../nav";
import { api, useSession } from "../session";
import type { Achievement, AchievementGroup } from "../shared/achievements";
import type { HiddenProfile, PlayerProfile, ProfileTournament } from "../shared/api";
import { cityState } from "../shared/address";
import { bestRating, tierFor } from "../shared/tiers";
import { formatDateRange } from "../shared/dates";
import { ProfilePicture, TierPill } from "../ui/OrsBorder";
import { PersonLinks } from "../ui/PlayerLink";
import { PlaceCard } from "../ui/PlaceFields";
import { PhotoCard, ReportPhoto } from "../ui/ProfilePhoto";
import { CurrentRating, PlayerRatingBadges } from "../ui/Ratings";
import { ClubChip } from "./ClubPages";

// /u/:id — a player's profile across every tournament: medals, record, ratings,
// achievements and history. /u/me is your own.

type Res<T> = ({ ok: true } & T) | { ok: false; error: string };

const PLACE = { 1: { icon: "🥇", label: "Gold" }, 2: { icon: "🥈", label: "Silver" }, 3: { icon: "🥉", label: "Bronze" } } as const;
const KIND_LABEL = { singles: "Singles", doubles: "Doubles", mixed: "Mixed doubles" } as const;
const GROUPS: { id: AchievementGroup; title: string }[] = [
  { id: "special", title: "Special" },
  { id: "tournaments", title: "Tournaments" },
  { id: "medals", title: "Medals" },
  { id: "wins", title: "Match wins" },
];

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });

/** 🥇 2 🥈 1 🥉 0, read out as words. Hidden when there are no medals unless `always`. */
export function MedalCounts({ medals, always = false, size = "md" }: { medals: PlayerProfile["medals"] | null; always?: boolean; size?: "sm" | "md" }) {
  if (!medals || (!medals.total && !always)) return null;
  const label = `${plural(medals.gold, "gold medal")}, ${medals.silver} silver, ${medals.bronze} bronze`;
  return (
    <span className={`medal-counts medal-counts-${size}`} role="img" aria-label={label} title={label}>
      <span className="medal-count">
        <span aria-hidden>🥇</span>
        {medals.gold}
      </span>
      <span className="medal-count">
        <span aria-hidden>🥈</span>
        {medals.silver}
      </span>
      <span className="medal-count">
        <span aria-hidden>🥉</span>
        {medals.bronze}
      </span>
    </span>
  );
}

/** Achievements this device hasn't shown yet get a "New" tag, once. */
function useNewlyUnlocked(profile: PlayerProfile | null): Set<string> {
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (!profile?.isMe) return;
    const key = `ordinal.seenAchievements.${profile.id}`;
    const unlocked = profile.achievements.filter((a) => a.unlocked).map((a) => (a.times ? `${a.id}x${a.times}` : a.id));
    let seen: string[] | null = null;
    try {
      seen = JSON.parse(localStorage.getItem(key) ?? "null");
    } catch {
      seen = null;
    }
    // First visit: everything already earned counts as seen, so nothing is flagged.
    setFresh(new Set(seen ? unlocked.filter((id) => !seen!.includes(id)).map((id) => id.split("x")[0]) : []));
    localStorage.setItem(key, JSON.stringify(unlocked));
  }, [profile]);
  return fresh;
}

function AchievementTile({ a, isNew }: { a: Achievement; isNew: boolean }) {
  const pct = a.progress ? Math.round((a.progress.current / a.progress.target) * 100) : a.unlocked ? 100 : 0;
  return (
    <li className={`ach ${a.unlocked ? "ach-on" : "ach-off"} ach-${a.group}`}>
      <span className="ach-badge" aria-hidden>
        {a.badge}
      </span>
      <div className="ach-body">
        <h4>
          {a.title}
          {a.times && a.times > 1 ? <span className="ach-times"> ×{a.times}</span> : null}
          {isNew && <span className="pill pill-ready ach-new">New</span>}
        </h4>
        <p>{a.description}</p>
        {a.unlocked ? (
          <p className="ach-status">
            <span aria-hidden>✓ </span>Unlocked{a.unlockedAt ? ` ${day(a.unlockedAt)}` : ""}
          </p>
        ) : a.progress ? (
          <div className="ach-progress">
            <span className="ach-status">
              <span aria-hidden>🔒 </span>Locked · {a.progress.current} of {a.progress.target}
            </span>
            <span className="ach-bar" role="progressbar" aria-label={`${a.title} progress`} aria-valuemin={0} aria-valuemax={a.progress.target} aria-valuenow={a.progress.current}>
              <span style={{ width: `${pct}%` }} />
            </span>
          </div>
        ) : (
          <p className="ach-status">
            <span aria-hidden>🔒 </span>Locked
          </p>
        )}
      </div>
    </li>
  );
}

function Achievements({ profile }: { profile: PlayerProfile }) {
  const fresh = useNewlyUnlocked(profile);
  const [showLocked, setShowLocked] = useState(true);
  const unlocked = profile.achievements.filter((a) => a.unlocked).length;
  return (
    <section className="card profile-section" aria-labelledby="ach-title">
      <div className="profile-section-head">
        <h2 id="ach-title">Achievements</h2>
        <span className="muted">
          {unlocked} of {profile.achievements.length} unlocked
        </span>
        <label className="ach-toggle small">
          <input type="checkbox" checked={showLocked} onChange={(e) => setShowLocked(e.target.checked)} /> Show locked
        </label>
      </div>
      {GROUPS.map((g) => {
        const list = profile.achievements.filter((a) => a.group === g.id && (showLocked || a.unlocked));
        if (!list.length) return null;
        return (
          <div key={g.id} className="ach-group">
            <h3>{g.title}</h3>
            <ul className="ach-grid">
              {list.map((a) => (
                <AchievementTile key={a.id} a={a} isNew={fresh.has(a.id)} />
              ))}
            </ul>
          </div>
        );
      })}
    </section>
  );
}

function TournamentHistory({ list }: { list: ProfileTournament[] }) {
  if (!list.length)
    return (
      <p className="muted">
        No tournaments yet.{" "}
        <Link className="btn small ghost" to="/find?type=tournaments">
          Find one to sign up for
        </Link>
      </p>
    );
  return (
    <ul className="profile-history">
      {list.map((t) => (
        <li key={t.id} className="profile-tournament">
          <div className="profile-tournament-head">
            <Link to={`/t/${encodeURIComponent(t.id)}`}>
              <strong>{t.name}</strong>
            </Link>
            <span className="muted small">{t.dates || (t.startDate ? formatDateRange(t.startDate) : "Dates to be announced")}</span>
            {t.club && <ClubChip club={t.club} />}
            {t.playerId && (
              <Link className="btn small ghost" to={`/t/${encodeURIComponent(t.id)}/players/${encodeURIComponent(t.playerId)}`}>
                Matches<span className="visually-hidden"> in {t.name}</span>
              </Link>
            )}
          </div>
          <ul className="profile-brackets">
            {t.brackets.map((b) => (
              <li key={b.eventId}>
                <span className="profile-bracket-name">
                  {b.place ? (
                    <span className="profile-medal" role="img" aria-label={`${PLACE[b.place].label} medal`}>
                      {PLACE[b.place].icon}
                    </span>
                  ) : null}
                  <Link to={`/t/${encodeURIComponent(t.id)}/events/${encodeURIComponent(b.eventId)}`}>{b.name}</Link>
                  <span className="muted small">
                    {" "}
                    · {KIND_LABEL[b.kind]}
                    {b.partners.length > 0 && (
                      <>
                        {" "}
                        with <PersonLinks people={b.partners} sep=" & " />
                      </>
                    )}
                  </span>
                </span>
                <span className="profile-record">
                  {b.wins}–{b.losses}
                  {b.place ? <span className="muted small"> · {PLACE[b.place].label}</span> : null}
                </span>
              </li>
            ))}
            {t.registeredFor.map((name) => (
              <li key={name}>
                <span className="profile-bracket-name">
                  {name} <span className="muted small">· Registered</span>
                </span>
                <span className="muted small">Not drawn yet</span>
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}

function PrivacyCard({ profile, onChange }: { profile: PlayerProfile; onChange: (p: PlayerProfile) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <section className="card profile-section" aria-labelledby="privacy-title">
      <h2 id="privacy-title">Who can see this page</h2>
      <p className="muted small">Your name links here wherever you play. If you turn this off, other people see only your first name, last initial and current ORS here, not your
        photo, city, games, rating changes, medals or tournaments, and you won&apos;t come up in Find players. Tournaments still show your name, ORS and scores. Leagues still show your name and scores. Your email, birth date and phone never appear here.</p>
      <label className="check-row">
        <input
          type="checkbox"
          checked={profile.isPublic}
          disabled={busy}
          onChange={async (e) => {
            setBusy(true);
            const { data } = await api<Res<{ profile: PlayerProfile }>>("PUT", "/api/profiles/me", { public: e.target.checked });
            setBusy(false);
            if (data.ok) onChange(data.profile);
            else setError(data.error);
          }}
        />{" "}
        Anyone can see my profile
      </label>
      {error && (
        <p className="note error" role="alert">
          {error}
        </p>
      )}
      <h3 className="small-title">Clubs you follow</h3>
      {profile.clubs.length ? (
        <p className="row gap wrap">
          {profile.clubs.map((c) => (
            <Link key={c.slug} to={`/clubs/${encodeURIComponent(c.slug)}`}>
              <ClubChip club={c} />
            </Link>
          ))}
        </p>
      ) : (
        <p className="muted small">
          None yet. Follow a club on Find events to get an email when it opens registration.{" "}
          <Link className="btn small ghost" to="/find?type=tournaments">
            Find events
          </Link>
        </p>
      )}
    </section>
  );
}

/** Someone else's private profile: who it is and their current ratings, nothing they've played. */
function PrivateProfile({ profile }: { profile: HiddenProfile }) {
  const tier = tierFor(bestRating(profile.ratings));
  const rated = (["doubles", "singles"] as const).flatMap((kind) => (profile.ratings[kind] ? [{ kind, tag: profile.ratings[kind] }] : []));
  return (
    <section className="profile">
      <header className="profile-hero">
        <ProfilePicture name={profile.name} tier={tier} />
        <div className="profile-hero-main">
          <h1>{profile.name}</h1>
          <p className="muted">
            <span aria-hidden>🔒 </span>This profile is private. Match history and rating changes are hidden.
          </p>
          <div className="profile-hero-badges">
            <TierPill tier={tier} />
            {rated.length ? rated.map(({ kind, tag }) => <CurrentRating key={kind} kind={kind} tag={tag} />) : <span className="muted small">Not rated yet</span>}
          </div>
        </div>
      </header>
    </section>
  );
}

export function ProfilePage() {
  const { id = "" } = useParams();
  const { user } = useSession();
  // Opened from a tournament's header? Then Account goes back to that tournament's account page (claim codes, your role there).
  const came = useLocation().state as { accountPath?: string; matches?: string } | null;
  const from = came?.accountPath;
  // Opened from a name in a tournament: a way to that player's matches there.
  const matchesPath = came?.matches && /^\/t\/[^/]+\/players\/[^/]+$/.test(came.matches) ? came.matches : null;
  const accountPath = from && /^\/(t\/[^/]+\/)?account$/.test(from) ? from : "/account";
  const [found, setProfile] = useState<PlayerProfile | HiddenProfile | null>(null);
  const hidden = found && "hidden" in found ? found : null;
  const profile = found && !("hidden" in found) ? found : null;
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (id === "me" && user === undefined) return; // wait to know who "me" is
    if (id === "me" && !user) return setError("Sign in to see your profile.");
    setError(null);
    // Going from one player to another: never the last one's page under the new address.
    setProfile(null);
    let live = true;
    api<Res<{ profile: PlayerProfile | HiddenProfile }>>("GET", `/api/profiles/${encodeURIComponent(id)}`).then(
      ({ data }) => live && (data.ok ? setProfile(data.profile) : setError(data.error)),
      () => live && setError("Can't reach the server."),
    );
    return () => {
      live = false;
    };
  }, [id, user]);

  const [photoOpen, setPhotoOpen] = useState(false);
  const winPct = useMemo(() => (profile && profile.stats.matches ? Math.round((profile.stats.wins / profile.stats.matches) * 100) : null), [profile]);

  useTitle(hidden?.id === id ? hidden.name : profile && (id === "me" ? profile.isMe : profile.id === id) ? profile.name : null);

  if (error)
    return (
      <div className="empty">
        <p>{error}</p>
        {id === "me" && !user && (
          <Link to="/login" state={{ from: "/u/me" }} className="btn primary">
            Sign in
          </Link>
        )}
      </div>
    );
  if (hidden) return <PrivateProfile profile={hidden} />;
  if (!profile) return <Loading />;
  const tier = tierFor(bestRating(profile.ratings));
  // A photo waiting, or turned down: its card stays open.
  const photoNews = !!(profile.myPhoto?.pendingId || profile.myPhoto?.rejected);

  return (
    <section className="profile">
      <header className="profile-hero">
        <ProfilePicture name={profile.name} photoId={profile.photoId} tier={tier} />
        <div className="profile-hero-main">
          <h1>{profile.name}</h1>
          <p className="muted small">
            {profile.place && `${cityState(profile.place)} · `}On Ordinal since {new Date(profile.memberSince).toLocaleDateString(undefined, { month: "long", year: "numeric" })}
            {profile.isMe && !profile.isPublic ? " · Private: other people see only your short name and current ORS" : ""}
          </p>
          <div className="profile-hero-badges">
            <TierPill tier={tier} />
            <MedalCounts medals={profile.medals} always />
            <PlayerRatingBadges ratings={profile.ratings} />
          </div>
          {!profile.isMe && user && profile.photoId && <ReportPhoto key={profile.photoId} photoId={profile.photoId} />}
        </div>
        {!profile.isMe && matchesPath && (
          <div className="row wrap profile-hero-action">
            <Link to={matchesPath} className="btn small">
              Matches in this tournament
            </Link>
          </div>
        )}
        {profile.isMe && (
          <div className="row wrap profile-hero-action">
            <Link to="/find?type=tournaments" className="btn primary small">
              Find a tournament
            </Link>
            {!photoNews && (
              <button type="button" className="btn small" aria-expanded={photoOpen} onClick={() => setPhotoOpen((v) => !v)}>
                {profile.photoId ? "Change photo" : "Add a photo"}
              </button>
            )}
            <Link to="/ratings" className="btn small">
              Your ORS and borders
            </Link>
            <Link to={accountPath} className="btn small">
              Account settings
            </Link>
          </div>
        )}
      </header>

      {profile.isMe && (photoOpen || photoNews) && <PhotoCard profile={profile} tier={tier} onChange={setProfile} />}

      <dl className="profile-stats">
        <div>
          <dt>Tournaments</dt>
          <dd>{profile.stats.tournaments}</dd>
        </div>
        <div>
          <dt>Matches</dt>
          <dd>{profile.stats.matches}</dd>
        </div>
        <div>
          <dt>Record</dt>
          <dd>
            {profile.stats.wins}–{profile.stats.losses}
          </dd>
        </div>
        <div>
          <dt>Win rate</dt>
          <dd>{winPct === null ? "—" : `${winPct}%`}</dd>
        </div>
        <div>
          <dt>Medals</dt>
          <dd>{profile.medals.total}</dd>
        </div>
      </dl>

      <Achievements profile={profile} />

      <section className="card profile-section" aria-labelledby="history-title">
        <h2 id="history-title">Tournaments</h2>
        <TournamentHistory list={profile.tournaments} />
      </section>

      {profile.isMe && <PlaceCard profile={profile} onChange={setProfile} />}
      {profile.isMe && <PrivacyCard profile={profile} onChange={setProfile} />}
    </section>
  );
}
