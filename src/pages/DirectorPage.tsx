import { useDirectorTools } from "../ui/DirectorNav";
import { Checklist, nextStep, type Step } from "../ui/Steps";
import { useRegistrationOpen } from "../ui/useRegistrationOpen";
import { useTitle } from "../title";
import { useVenueTime } from "../ui/venueTime";
import { Loading } from "../ui/Loading";
import { HelpTip } from "../ui/HelpTip";
import { PlayerRatingTag } from "../ui/Ratings";
import { useEffect, useState } from "react";
import { Link } from "../nav";
import type { Settings } from "../engine/types";
import { DEMO_TOURNAMENT_ID, type PlayerRosterEntry } from "../shared/api";
import { roleNames } from "../shared/permissions";
import { useStore } from "../store";
import { EmptyState, MatchCard, PlayerNameLink } from "../ui/components";
import { eventProgress } from "../ui/helpers";

const stepLink = (to: string, label: string, next: boolean) => (
  <Link to={to} className={`btn small ${next ? "primary" : ""}`}>
    {label}
  </Link>
);

export function DirectorPage() {
  const { tid, state, resolver, perform, notify, me, can, ratings } = useStore();
  const venue = useVenueTime();
  const [roster, setRoster] = useState<PlayerRosterEntry[] | null>(null);
  const [rosterFilter, setRosterFilter] = useState("");
  // Directors and co-directors see everything here; desk helpers and scorekeepers see only their own tools.
  const isDirector = can("brackets.create");
  const helper = !isDirector && (can("checkin") || can("scores.any"));
  useTitle(helper ? "Game day" : null);
  const seesCodes = can("players.codes");

  // Before the first match is called, show what's left to set up.
  const planning = isDirector && !resolver.allMatches().some((v) => v.status === "called" || v.status === "final");
  const regOpen = useRegistrationOpen(tid, planning);
  const tools = useDirectorTools();

  useEffect(() => {
    if (!seesCodes) return;
    fetch(`/api/tournaments/${encodeURIComponent(tid)}/roster`, { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : []))
      .then(setRoster)
      .catch(() => setRoster([]));
    // refresh when players change (e.g. a new bracket adds players)
  }, [seesCodes, tid, Object.keys(state.players).length]);

  if (!isDirector && !helper)
    return (
      <EmptyState>
        {me.user ? (
          "Your account isn't on this tournament's staff."
        ) : (
          <>
            <p>Staff need to sign in.</p>
            <Link className="btn small primary" to="/login">
              Sign in
            </Link>
          </>
        )}
      </EmptyState>
    );

  const all = resolver.allMatches();
  const attention = all.filter((v) => v.status === "disputed" || v.status === "conflict");
  const unconfirmed = all.filter((v) => v.status === "awaiting_confirm");
  const underway = all.some((v) => v.status === "called" || v.status === "final");
  const setup: Step[] = [
    {
      label: "Add the details",
      done: !!state.address && !!state.startDate,
      about: "Players find you by place and date.",
      action: (next) => stepLink("/director/settings", "Add details", next),
    },
    {
      label: "Open registration",
      done: regOpen === true || state.events.length > 0,
      about: "Pick your divisions and fees, then let players sign up. Or skip this and type in the teams with + New bracket.",
      action: (next) => stepLink("/director/registration", "Set it up", next),
    },
    {
      label: "Draw your first bracket",
      done: state.events.length > 0,
      about: "Once a division has its teams, draw it. You can draw several at once.",
      action: (next) => stepLink("/director/draw", "Draw brackets", next),
    },
    {
      label: "Set start times",
      done: state.events.length > 0 && state.events.every((e) => !!venue.start(e)),
      about: "Players see when to show up, and check-in opens that day.",
      action: (next) => stepLink("/director/start-times", "Set times", next),
    },
  ];
  // Gone once play starts or everything is done; hidden until we know if registration is open, so no step flips.
  const settingUp = planning && regOpen !== null && nextStep(setup) >= 0;
  const setSetting = async <K extends keyof Settings>(k: K, v: Settings[K]) => {
    const res = await perform({ type: "updateSettings", settings: { [k]: v } });
    if (!res.ok) notify(res.error);
  };
  const run = async (action: Parameters<typeof perform>[0]) => {
    const res = await perform(action);
    notify(res.ok ? (res.message ?? "Done") : res.error);
  };

  return (
    <section>
      <div className="page-head">
        <h1>
          {isDirector ? "Director" : "Game day"} <span className="muted small">· {roleNames(me.roles)}</span>
        </h1>
      </div>

      <nav className="tool-groups" aria-label="Director pages">
        {tools.map((g) => (
          <div key={g.name} className="tool-group">
            <h2>{g.name}</h2>
            <div className="row wrap gap">
              {g.links.map(([to, label]) => (
                <Link key={to} to={to} className="btn small">
                  {label}
                </Link>
              ))}
              {g.name === "Set up" && (
                <Link to="/guide" className="btn small">
                  Guide &amp; FAQ
                </Link>
              )}
            </div>
          </div>
        ))}
      </nav>

      {!settingUp && !state.address && can("tournament.edit") && (
        <p className="note warn" role="status">
          This tournament has no address yet, so players searching by state or city won&apos;t find it.{" "}
          <Link className="btn small ghost" to="/director/settings">
            Add the address
          </Link>
        </p>
      )}

      {helper && (
        <p className="muted">
          {[
            can("checkin") && "Open Check-in for today's code and to mark who's here.",
            can("scores.any") && "To enter a score or send a match to a court, use the buttons on any match, or open Courts.",
          ]
            .filter(Boolean)
            .join(" ")}
        </p>
      )}

      {attention.length > 0 && can("scores.any") && (
        <>
          <h2 className="section-title">Needs you ({attention.length})</h2>
          <div className="match-grid">
            {attention.map((v) => (
              <MatchCard key={v.def.id} v={v} showEvent />
            ))}
          </div>
        </>
      )}

      {settingUp && <Checklist title="Get ready to play" steps={setup} />}

      {can("scores.any") && unconfirmed.length > 0 && (
        <>
          <h2 className="section-title">Waiting for the other team to confirm ({unconfirmed.length})</h2>
          <div className="match-grid">
            {unconfirmed.map((v) => (
              <MatchCard key={v.def.id} v={v} showEvent />
            ))}
          </div>
        </>
      )}
      {can("scores.any") && underway && !attention.length && !unconfirmed.length && <p className="muted">All scores are in order. Nothing needs you right now.</p>}

      {isDirector && (
        <>
          <div className="page-head">
            <h2>Brackets</h2>
            <div className="row gap">
              <Link to="/director/new-event" className="btn small">
                + New bracket
              </Link>
              <Link to="/director/draw" className="btn small primary">
                Draw brackets
              </Link>
            </div>
          </div>
          {state.events.length === 0 && <p className="muted">None yet. Draw them from your sign-ups, or add one and type in the teams.</p>}
          <ul className="event-list compact">
            {state.events.map((e) => {
              const p = eventProgress(resolver, e.id);
              return (
                <li key={e.id} className="event-row static">
                  <div className="event-row-main">
                    <Link to={`/events/${e.id}`}>
                      <strong>{e.name}</strong>
                    </Link>
                    <span className="muted small">
                      {e.formatLabel} · {venue.start(e) || "no start time"} · {p.done}/{p.total} played
                    </span>
                  </div>
                  {can("brackets.delete") && (
                    <button
                      type="button"
                      className="btn small ghost danger"
                      onClick={() => {
                        if (window.confirm(`Delete ${e.name} and all its scores? This can't be undone.`)) run({ type: "removeEvent", eventId: e.id });
                      }}
                    >
                      Delete
                    </button>
                  )}
                </li>
              );
            })}
          </ul>

          <details className="tournament-section">
            <summary>
              <h2 className="section-title">Settings</h2>
              <p className="muted small">
                {[
                  state.settings.autoDispatch ? "Courts fill automatically" : "You send matches to courts",
                  state.settings.courtsPerBracket ? `up to ${state.settings.courtsPerBracket} ${state.settings.courtsPerBracket === 1 ? "court" : "courts"} per bracket` : "any open court",
                  `${state.settings.restMinutes} min rest`,
                  `scores confirm after ${state.settings.autoConfirmMinutes} min`,
                  state.settings.countsForOrs !== false ? "counts toward ORS" : "doesn't count toward ORS",
                ].join(" · ")}
              </p>
            </summary>
          <div className="card settings">
            <label className="toggle">
              <input type="checkbox" checked={state.settings.autoDispatch} onChange={(e) => setSetting("autoDispatch", e.target.checked)} />
              Automatically send ready matches to free courts
            </label>
            <label>
              Minimum rest between matches (minutes)
              <input
                type="number"
                min={0}
                max={120}
                defaultValue={state.settings.restMinutes}
                key={`rest-${state.settings.restMinutes}`}
                onBlur={(e) => setSetting("restMinutes", Math.max(0, Number(e.target.value)))}
              />
            </label>
            <label>
              Courts per bracket
              <select value={state.settings.courtsPerBracket ?? 0} onChange={(e) => setSetting("courtsPerBracket", Number(e.target.value))}>
                <option value={0}>Any open court</option>
                {[...new Set([1, 2, 3, 4, 5, 6, state.settings.courtsPerBracket ?? 0])].filter((n) => n > 0).map((n) => (
                  <option key={n} value={n}>
                    Up to {n}
                  </option>
                ))}
              </select>
              <span className="muted small">Each bracket stays on its own courts. As teams are knocked out, courts pass to the next bracket.</span>
            </label>
            <label>
              Auto-confirm player scores after (minutes)
              <input
                type="number"
                min={1}
                max={120}
                defaultValue={state.settings.autoConfirmMinutes}
                key={`ac-${state.settings.autoConfirmMinutes}`}
                onBlur={(e) => setSetting("autoConfirmMinutes", Math.max(1, Number(e.target.value)))}
              />
            </label>
            <div className="row wrap ors-setting">
              <label className="toggle">
                <input
                  type="checkbox"
                  checked={state.settings.countsForOrs !== false}
                  disabled={!can("tournament.edit")}
                  onChange={(e) => {
                    const on = e.target.checked;
                    if (!on && !confirm("Turn off ORS for this tournament? Its matches will stop changing players' ratings, including matches already played.")) return;
                    setSetting("countsForOrs", on);
                  }}
                />
                Matches count toward players&apos; ORS
              </label>
              <HelpTip label="About counting matches toward ORS" title="Counting toward ORS">
                <ul>
                  <li>On (the default): every final match in this tournament changes the players&apos; ORS.</li>
                  <li>Off: no match here changes anyone&apos;s rating. Use it for fun events, practice, or mixed-up formats.</li>
                  <li>Changing it re-rates everyone within a few seconds, including matches already played.</li>
                  <li>Only the Tournament Director can change this.</li>
                </ul>
              </HelpTip>
            </div>
          </div>
          </details>

          <details className="tournament-section">
            <summary>
              <h2 className="section-title">
                Players and claim codes {roster && <span className="muted section-count">{roster.length}</span>}
              </h2>
            </summary>
          <p className="muted small">
            Give each player their code. They enter it when they create an account (or under Account) to link it to their player profile, so they can
            enter and confirm their own scores.
          </p>
          <input
            type="search"
            className="roster-filter"
            placeholder="Filter players"
            aria-label="Filter players"
            value={rosterFilter}
            onChange={(e) => setRosterFilter(e.target.value)}
          />
          {roster === null ? (
            <Loading inline label="Loading players…" />
          ) : (
            <table className="standings card roster">
              <thead>
                <tr>
                  <th>Player</th>
                  <th>Claim code</th>
                  <th>Account</th>
                </tr>
              </thead>
              <tbody>
                {roster
                  .filter((r) => r.name.toLowerCase().includes(rosterFilter.toLowerCase()))
                  .map((r) => (
                    <tr key={r.playerId}>
                      <td>
                        <PlayerNameLink playerId={r.playerId}>{r.name}</PlayerNameLink>
                        <PlayerRatingTag ratings={ratings[r.playerId]} />
                      </td>
                      <td>
                        <code>{r.claimCode}</code>
                      </td>
                      <td className="small">{r.claimedBy ? `Linked (${r.claimedBy})` : <span className="muted">Not linked</span>}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          )}
          </details>

          {tid === DEMO_TOURNAMENT_ID && (
            <>
              <h2 className="section-title">Demo tools</h2>
              <div className="row gap wrap">
                <button type="button" className="btn" onClick={() => run({ type: "simulateOnCourt" })}>
                  Finish matches at random
                </button>
                {can("tournament.delete") && (
                  <button
                    type="button"
                    className="btn ghost danger"
                    onClick={() => {
                      if (window.confirm("Reset the demo tournament? All scores and brackets will be replaced for everyone.")) run({ type: "resetDemo" });
                    }}
                  >
                    Reset demo
                  </button>
                )}
              </div>
        </>
      )}
        </>
      )}
    </section>
  );
}
