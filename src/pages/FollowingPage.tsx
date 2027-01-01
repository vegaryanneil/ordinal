import { spotsLeftLabel } from "../ui/SpotsLeft";
import { PlayerRatingTag } from "../ui/Ratings";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "../nav";
import { needsHomeScreen } from "../push";
import type { PublicDivision, RegistrationOverview } from "../shared/api";
import { api } from "../store";
import { useVenueTime } from "../ui/venueTime";
import { estimateWaits, eventHold } from "../engine/scheduler";
import { useStore } from "../store";
import { EmptyState, FollowEventButton, FollowStar, MatchCard, PlayerNameLink, TeamName, formatMinutes } from "../ui/components";
import { eventProgress, playerMatches, sortForPlayer } from "../ui/helpers";

// Following works without an account: the list lives on this device. A share
// link carries it to another phone (or to family watching from home).

const ids = (v: string | null) => (v ?? "").split(",").filter((x) => /^[\w-]{1,80}$/.test(x)).slice(0, 100);

/** "My people": everyone and every bracket you follow, live, on one screen. */
export function FollowingPage() {
  const { tid, state, resolver, following, followingEvents, followMany, now, notify, signupAlerts, alerts, ratings } = useStore();
  const venue = useVenueTime();
  const [params, setParams] = useSearchParams();
  const waits = estimateWaits(state, 20, now);

  // Opened from a shared link: offer to add what it lists.
  const sharedPlayers = ids(params.get("p")).filter((p) => state.players[p]);
  const sharedEvents = ids(params.get("e")).filter((e) => state.events.some((x) => x.id === e));
  const newPlayers = sharedPlayers.filter((p) => !following.includes(p));
  const newEvents = sharedEvents.filter((e) => !followingEvents.includes(e));
  const clearShared = () => setParams({}, { replace: true });

  const players = following.filter((p) => state.players[p]);
  const events = state.events.filter((e) => followingEvents.includes(e.id));
  const registering = useFollowedDivisions(tid, followingEvents).filter((d) => !state.events.some((e) => e.id === d.followId));

  const shareLink = async () => {
    const q = new URLSearchParams();
    if (players.length) q.set("p", players.join(","));
    if (events.length) q.set("e", events.map((e) => e.id).join(","));
    const url = `${window.location.origin}/t/${encodeURIComponent(tid)}/following?${q.toString().replace(/%2C/g, ",")}`;
    try {
      if (navigator.share) await navigator.share({ title: `Follow along: ${state.name}`, url });
      else {
        await navigator.clipboard.writeText(url);
        notify("Link copied. Open it on another phone, or send it to family.");
      }
    } catch {
      /* share sheet dismissed */
    }
  };

  const importBanner = (newPlayers.length > 0 || newEvents.length > 0) && (
    <div className="card share-import">
      <p>
        <strong>Someone shared a follow list:</strong>{" "}
        {[...newPlayers.map((p) => state.players[p].name), ...newEvents.map((e) => state.events.find((x) => x.id === e)!.name)].join(", ")}
      </p>
      <div className="row gap">
        <button
          type="button"
          className="btn small primary"
          onClick={() => {
            const n = followMany(newPlayers, newEvents);
            notify(`Now following ${n} more`);
            clearShared();
          }}
        >
          Follow {newPlayers.length + newEvents.length === 1 ? "it" : `all ${newPlayers.length + newEvents.length}`}
        </button>
        <button type="button" className="btn small ghost" onClick={clearShared}>
          No thanks
        </button>
      </div>
    </div>
  );

  if (!players.length && !events.length && !registering.length)
    return (
      <section>
        {importBanner}
        <EmptyState>
          <h1>Following</h1>
          <p>
            Tap ☆ next to any player, team or bracket to follow it. Everything you follow shows up here with live matches and courts, so you don't have to
            open each bracket. No account needed.
          </p>
          <p>
            <Link className="btn small ghost" to="/events">
              Browse brackets
            </Link>
          </p>
        </EmptyState>
      </section>
    );

  return (
    <section>
      {importBanner}
      <div className="page-head">
        <h1>Following</h1>
        <div className="row gap">
          <button type="button" className="btn small ghost" onClick={shareLink} title="Open your list on another phone, or send it to family">
            Share list
          </button>
        </div>
      </div>
      <AlertsCard />

      {events.length > 0 && (
        <>
          <h2 className="section-title">Brackets</h2>
          <div className="follow-grid">
            {events.map((e) => {
              const prog = eventProgress(resolver, e.id);
              const ms = resolver.eventMatches(e.id);
              const onCourt = ms.filter((v) => v.status === "called");
              const next = ms.filter((v) => v.status === "ready").sort((a, b) => (waits.get(a.def.id) ?? 999) - (waits.get(b.def.id) ?? 999));
              const gold = resolver.placements(e.id).find((p) => p.place === 1);
              const hold = eventHold(state, e.id, now);
              return (
                <div key={e.id} className="card follow-card">
                  <div className="follow-head">
                    <Link to={`/events/${e.id}`}>
                      <strong>{e.name}</strong>
                    </Link>
                    <FollowEventButton eventId={e.id} compact />
                  </div>
                  <p className="muted small">
                    {prog.done}/{prog.total} played
                    {onCourt.length ? ` · ${onCourt.length} on court` : ""}
                    {hold && prog.status === "upcoming" ? ` · ${e.paused ? "paused" : `starts ${venue.label(e.callFrom!)}`}` : ""}
                  </p>
                  {gold ? (
                    <p>
                      🏆 <TeamName teamId={gold.teamId} />
                    </p>
                  ) : onCourt.length ? (
                    onCourt.slice(0, 3).map((v) => <MatchCard key={v.def.id} v={v} />)
                  ) : next[0] ? (
                    <>
                      <p className="muted small">Up next{!hold && waits.has(next[0].def.id) ? ` · ~${waits.get(next[0].def.id)} min` : ""}</p>
                      <MatchCard v={next[0]} />
                    </>
                  ) : (
                    <p className="muted small">Waiting on earlier results.</p>
                  )}
                  {onCourt.length > 3 && (
                    <Link className="small" to={`/events/${e.id}`}>
                      +{onCourt.length - 3} more on court
                    </Link>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}

      {registering.length > 0 && (
        <>
          <h2 className="section-title">Brackets still registering</h2>
          <div className="follow-grid">
            {registering.map((d) => (
              <div key={d.id} className="card follow-card">
                <div className="follow-head">
                  <Link to="/register">
                    <strong>{d.name}</strong>
                  </Link>
                  <FollowEventButton eventId={d.followId} name={d.name} compact />
                </div>
                <p className="muted small">
                  {d.teams.length} {d.teamSize === 2 ? "team" : "player"}
                  {d.teams.length === 1 ? "" : "s"} signed up · {d.spotsLeft ? spotsLeftLabel(d.spotsLeft) : "full"}
                  {d.status === "closed" ? " · registration closed" : ""}
                </p>
                <p className="muted small">
                  {signupAlerts && alerts === "on"
                    ? `You'll get an alert when a new ${d.teamSize === 2 ? "team" : "player"} signs up.`
                    : "Sign-up alerts are off. Turn them on in Alerts above to hear about new sign-ups."}
                </p>
              </div>
            ))}
          </div>
        </>
      )}

      {players.length > 0 && (
        <>
          <h2 className="section-title">Players</h2>
          <div className="follow-grid">
            {players.map((pid) => {
              const ms = sortForPlayer(playerMatches(state, resolver, pid));
              const current = ms.find((v) => v.status !== "final" && v.status !== "waiting");
              const last = ms.find((v) => v.status === "final");
              const eta = current?.status === "ready" ? waits.get(current.def.id) : undefined;
              return (
                <div key={pid} className="card follow-card">
                  <div className="follow-head">
                    <PlayerNameLink playerId={pid}>
                      <strong>{state.players[pid].name}</strong>
                    </PlayerNameLink>
                    <PlayerRatingTag ratings={ratings[pid]} />
                    <FollowStar playerId={pid} />
                  </div>
                  {current ? (
                    <>
                      <MatchCard v={current} showEvent highlightPlayer={pid} />
                      {eta !== undefined && <p className="muted small eta">Estimated start: ~{formatMinutes(eta)}</p>}
                    </>
                  ) : last ? (
                    <>
                      <p className="muted small">Last result</p>
                      <MatchCard v={last} showEvent highlightPlayer={pid} />
                    </>
                  ) : (
                    <p className="muted small">No matches yet.</p>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}

/** Followed divisions that are still taking registrations (they aren't brackets yet). */
function useFollowedDivisions(tid: string, followingEvents: string[]): PublicDivision[] {
  const [divisions, setDivisions] = useState<PublicDivision[]>([]);
  const key = followingEvents.join(",");
  useEffect(() => {
    let live = true;
    api<RegistrationOverview>("GET", `/api/tournaments/${encodeURIComponent(tid)}/registration`).then(
      ({ status, data }) => live && status === 200 && setDivisions(data.divisions ?? []),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [tid, key]);
  return divisions.filter((d) => d.status !== "drawn" && followingEvents.includes(d.followId));
}

/** Opt-in notifications. Only asks the browser for permission when tapped. */
function AlertsCard() {
  const { alerts, pushActive, setAlerts, signupAlerts, setSignupAlerts, notify } = useStore();
  const [busy, setBusy] = useState(false);
  const iosHint = needsHomeScreen() && (
    <p className="muted small">
      On iPhone: tap Share (it may be in the menu next to the web address) → <strong>Add to Home Screen</strong>, open Ordinal from there, then turn alerts on to get them with the app closed.
    </p>
  );
  if (alerts === "unsupported")
    return (
      <div className="card alerts-card">
        <div>
          <strong>Alerts</strong>
          <p className="muted small">Keep this page open to see alerts when the people you follow are called to a court.</p>
          {iosHint}
        </div>
      </div>
    );
  return (
    <div className="card alerts-card">
      <div>
        <strong>Alerts</strong>
        <p className="muted small">
          {alerts === "on"
            ? pushActive
              ? "On. You'll get a notification when someone you follow is called to a court or finishes a match, even with the site closed."
              : "On while this site is open (including in a background tab). This browser can't receive them with the site closed."
            : alerts === "blocked"
              ? "Notifications are blocked for this site. Allow them in your browser's site settings to turn alerts on."
              : "Get a notification when someone you follow is called to a court or finishes a match, even with the site closed. No account needed."}
        </p>
        {alerts !== "blocked" && (
          <label className="small signup-alerts-check">
            <input type="checkbox" checked={signupAlerts} onChange={(e) => setSignupAlerts(e.target.checked)} />
            Also alert me when new teams or players sign up for brackets I follow
          </label>
        )}
        {alerts !== "on" && iosHint}
      </div>
      {alerts !== "blocked" && (
        <button
          type="button"
          className={`btn small ${alerts === "on" ? "ghost" : "primary"}`}
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            const next = await setAlerts(alerts !== "on");
            setBusy(false);
            if (next === "blocked") notify("Notifications are blocked. Allow them in your browser's site settings.");
            else if (next === "on") notify("Alerts on");
          }}
        >
          {busy ? "…" : alerts === "on" ? "Turn off" : "Turn on"}
        </button>
      )}
    </div>
  );
}
