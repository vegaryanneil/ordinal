import { teamsToDraw } from "../shared/draw";
import { CountUp } from "../ui/CountUp";
import { Loading } from "../ui/Loading";
import { PrizeEditor, PrizeLine } from "../ui/Prize";
import { RatingTag } from "../ui/Ratings";
import { PersonLink } from "../ui/PlayerLink";
import { Fragment, useCallback, useEffect, useState } from "react";
import { Link, useLocation } from "../nav";
import { FORMAT_LABELS, type FormatKind } from "../engine/formats";
import { useVenueTime } from "../ui/venueTime";
import { formatMoney, SERVICE_FEE_CENTS, type AdminDivision, type AdminEntry, type NewDivisionInput, type RegistrationAdmin } from "../shared/api";
import { api, useStore } from "../store";
import { EmptyState } from "../ui/components";
import { BracketGrid } from "../ui/BracketGrid";
import { EligibilityEditor, EligibilityFields, EligibilityLine } from "../ui/Eligibility";
import type { Eligibility, RatingSource } from "../shared/eligibility";
import { teamTotal, type SeedTeam } from "../shared/seeding";
import { HelpTip } from "../ui/HelpTip";
import { SeedingHelp } from "../ui/SeedingHelp";

/** Registration API for the tournament on screen. */
const useRegPath = () => `/api/tournaments/${encodeURIComponent(useStore().tid)}/registration`;
type Res<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const dollars = (cents: number) => (cents / 100).toFixed(cents % 100 ? 2 : 0);
const toCents = (s: string) => Math.round(Number(s || "0") * 100);

export function DirectorRegistrationPage() {
  const R = useRegPath();
  const { viewer, me, notify, now, can } = useStore();
  const canSetup = can("registration.setup");
  const [data, setData] = useState<RegistrationAdmin | null>(null);
  const [adding, setAdding] = useState(false);
  const isDirector = viewer.role === "director";

  const reload = useCallback(async () => {
    const res = await api<RegistrationAdmin & { ok?: boolean; error?: string }>("GET", `${R}/admin`);
    if (res.data.ok === false) notify(res.data.error ?? "Couldn't load registrations");
    else setData(res.data);
  }, []);
  useEffect(() => {
    if (isDirector) reload();
  }, [isDirector, reload]);

  // "Change seeds" on Draw brackets links to one division.
  const { hash } = useLocation();
  const loaded = !!data;
  useEffect(() => {
    if (loaded && hash.startsWith("#division-")) document.getElementById(hash.slice(1))?.scrollIntoView();
  }, [loaded, hash]);

  if (!isDirector)
    return <EmptyState>{me.user ? (
          "Your account isn't a director for this tournament."
        ) : (
          <>
            <p>Directors need to sign in.</p>
            <Link className="btn small primary" to="/login">
              Sign in
            </Link>
          </>
        )}</EmptyState>;
  if (!data) return <Loading label="Loading registration…" />;

  const call = async <T,>(method: string, path: string, body?: unknown): Promise<Res<T>> => {
    const { data: out } = await api<Res<T>>(method, path, body ?? {});
    if (!out.ok) notify(out.error);
    await reload();
    return out;
  };

  const s = data.settings;
  // Divisions with teams (or a drawn bracket) first; the rest fold away, since a new tournament has dozens.
  const hasTeams = (d: AdminDivision) => d.status === "drawn" || d.entries.length > 0;
  const busyDivisions = data.divisions.filter(hasTeams);
  const emptyDivisions = data.divisions.filter((d) => !hasTeams(d));
  return (
    <section>
      <div className="page-head">
        <h1>Registration</h1>
      </div>

      <div className="stats">
        <div className="card stat">
          <span className="muted small">Collected</span>
          <strong>
            <CountUp value={data.collectedCents} format={(c) => formatMoney(c, s.currency)} step={100} ms={1000} />
          </strong>
        </div>
        <div className="card stat">
          <span className="muted small">Refunded</span>
          <strong>{formatMoney(data.refundedCents, s.currency)}</strong>
        </div>
        <div className="card stat">
          <span className="muted small">Confirmed teams</span>
          <strong>{data.divisions.reduce((n, d) => n + d.entries.filter((e) => e.confirmed).length, 0)}</strong>
        </div>
        <div className="card stat">
          <span className="muted small">Payments</span>
          <strong>{!data.payout ? "At the desk" : data.payments === "stripe" ? "Stripe" : data.payments === "test" ? "Test mode" : "Off"}</strong>
        </div>
      </div>
      {data.payout && data.payments !== "off" && (
        <p className={data.payout.state === "ready" ? "muted small" : "note"}>
          {data.payout.state === "ready"
            ? `Card payments go straight to ${data.payout.club}'s Stripe account. Stripe takes its card fee from the club, and refunds come out of the club's balance. Players also pay Ordinal's ${formatMoney(SERVICE_FEE_CENTS)} service fee on top.`
            : `${data.payout.club} hasn't finished payout setup, so players can't pay online yet. A club admin can finish it on the club page.`}
        </p>
      )}

      {!data.payout && data.payments !== "off" && (
        <p className="muted small">Online payments only work for tournaments run by a club, so players pay you at the desk.</p>
      )}

      {canSetup ? (
        <SettingsCard settings={s} save={(patch) => call("PUT", `${R}/settings`, patch)} />
      ) : (
        <p className="muted small">
          Entry fee {formatMoney(s.entryFeeCents, s.currency)} · holds {s.holdHours} h · waitlist claim time {s.offerHours} h. Only the Tournament Director can change fees, divisions and refunds;
          you can check players in, mark desk payments, seed and draw brackets.
        </p>
      )}

      <div className="page-head">
        <h2>Divisions</h2>
        <div className="row gap wrap">
          {!adding && canSetup && (
            <button type="button" className="btn small" onClick={() => setAdding(true)}>
              Add division
            </button>
          )}
          <Link to="/director/draw" className="btn small primary">
            Draw brackets
          </Link>
        </div>
      </div>
      {adding && (
        <NewDivisionForm
          onCancel={() => setAdding(false)}
          onCreate={async (input) => {
            const out = await call("POST", `${R}/divisions`, input);
            if (out.ok) setAdding(false);
          }}
        />
      )}
      {canSetup && <BracketGrid divisions={data.divisions} base={R} call={call} notify={notify} />}
      {data.divisions.length === 0 && !adding && <EmptyState>No divisions yet. Add one to open registration.</EmptyState>}
      {busyDivisions.map((d) => (
        <DivisionAdmin key={d.id} d={d} currency={s.currency} now={now} call={call} />
      ))}
      {emptyDivisions.length > 0 && (
        <details className="empty-divisions" open={busyDivisions.length === 0 && emptyDivisions.length <= 6}>
          <summary>
            {emptyDivisions.length} {emptyDivisions.length === 1 ? "division" : "divisions"} with no sign-ups yet: fees, limits, format and start times
          </summary>
          {emptyDivisions.map((d) => (
            <DivisionAdmin key={d.id} d={d} currency={s.currency} now={now} call={call} />
          ))}
        </details>
      )}
    </section>
  );
}

function SettingsCard({ settings: s, save }: { settings: RegistrationAdmin["settings"]; save: (patch: object) => Promise<unknown> }) {
  const venue = useVenueTime();
  const [fee, setFee] = useState(dollars(s.entryFeeCents));
  const [hold, setHold] = useState(String(s.holdHours));
  const [offer, setOffer] = useState(String(s.offerHours));
  const [refund, setRefund] = useState(venue.toInput(s.refundUntil));
  const dirty = fee !== dollars(s.entryFeeCents) || hold !== String(s.holdHours) || offer !== String(s.offerHours) || refund !== venue.toInput(s.refundUntil);
  return (
    <form
      className="card settings reg-settings"
      onSubmit={(e) => {
        e.preventDefault();
        save({ entryFeeCents: toCents(fee), holdHours: Number(hold), offerHours: Number(offer), refundUntil: venue.fromInput(refund) });
      }}
    >
      <label className="toggle">
        <input type="checkbox" checked={s.open} onChange={(e) => save({ open: e.target.checked })} /> <strong>Registration open</strong>
      </label>
      <div className="row wrap">
        <label>
          Entry fee per player ($)
          <input type="number" min={0} step="0.01" value={fee} onChange={(e) => setFee(e.target.value)} />
        </label>
        <label>
          Hold spots for (hours)
          <input type="number" min={1} max={720} value={hold} onChange={(e) => setHold(e.target.value)} />
        </label>
        <label>
          Waitlist claim time (hours)
          <input type="number" min={0} max={168} value={offer} onChange={(e) => setOffer(e.target.value)} />
          <span className="muted small">{offer === "0" ? "0: open spots go straight to the next team" : "When a spot opens, the next team gets this long to claim it"}</span>
        </label>
        <label>
          Refunds until
          <input type="datetime-local" value={refund} onChange={(e) => setRefund(e.target.value)} />
          <span className="muted small">{refund ? venue.name : "Blank: until the bracket is drawn"}</span>
        </label>
      </div>
      {dirty && (
        <button type="submit" className="btn small primary">
          Save settings
        </button>
      )}
    </form>
  );
}

function NewDivisionForm({ onCreate, onCancel }: { onCreate: (d: NewDivisionInput) => void; onCancel: () => void }) {
  const venue = useVenueTime();
  const [name, setName] = useState("");
  const [teamSize, setTeamSize] = useState<1 | 2>(2);
  const [fee, setFee] = useState("35");
  const [maxTeams, setMaxTeams] = useState("16");
  const [startsAt, setStartsAt] = useState(""); // datetime-local
  const [format, setFormat] = useState<FormatKind>("pools_se");
  const [pools, setPools] = useState("2");
  const [advance, setAdvance] = useState("2");
  const [games, setGames] = useState<1 | 2>(1);
  const [points, setPoints] = useState(11);
  const [eligibility, setEligibility] = useState<Eligibility | null>(null);
  const hasPools = format === "pools_se" || format === "pools_de";
  return (
    <form
      className="card form"
      onSubmit={(e) => {
        e.preventDefault();
        onCreate({
          name,
          teamSize,
          feeCents: toCents(fee),
          maxTeams: Number(maxTeams),
          startsAt: "",
          callFrom: venue.fromInput(startsAt),
          format: {
            format,
            rules: { gamesToWin: games, pointsToWin: points, winBy: 2 },
            playoffRules: { gamesToWin: games, pointsToWin: Math.max(points, 15), winBy: 2 },
            pools: Number(pools),
            advancePerPool: Number(advance),
            thirdPlace: format === "se" || format === "pools_se",
            gfReset: format === "de" || format === "pools_de",
          },
          eligibility,
        });
      }}
    >
      <h3>New division</h3>
      <label>
        Name
        <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Mixed Doubles 4.0" />
      </label>
      <div className="row wrap">
        <label>
          Type
          <select value={teamSize} onChange={(e) => setTeamSize(Number(e.target.value) as 1 | 2)}>
            <option value={2}>Doubles</option>
            <option value={1}>Singles</option>
          </select>
        </label>
        <label>
          Fee per player ($)
          <input type="number" min={0} step="0.01" value={fee} onChange={(e) => setFee(e.target.value)} />
        </label>
        <label>
          Team limit
          <input type="number" min={2} max={256} value={maxTeams} onChange={(e) => setMaxTeams(e.target.value)} />
        </label>
        <label>
          Starts ({venue.name})
          <input type="datetime-local" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} />
        </label>
      </div>
      <div className="row wrap">
        <label>
          Format
          <select value={format} onChange={(e) => setFormat(e.target.value as FormatKind)}>
            {(Object.keys(FORMAT_LABELS) as FormatKind[]).map((f) => (
              <option key={f} value={f}>
                {FORMAT_LABELS[f]}
              </option>
            ))}
          </select>
        </label>
        {hasPools && (
          <>
            <label>
              Pools
              <input type="number" min={1} max={16} value={pools} onChange={(e) => setPools(e.target.value)} />
            </label>
            <label>
              Advance per pool
              <input type="number" min={1} max={16} value={advance} onChange={(e) => setAdvance(e.target.value)} />
            </label>
          </>
        )}
        <label>
          Games
          <select value={games} onChange={(e) => setGames(Number(e.target.value) as 1 | 2)}>
            <option value={1}>1 game</option>
            <option value={2}>Best of 3</option>
          </select>
        </label>
        <label>
          Points
          <select value={points} onChange={(e) => setPoints(Number(e.target.value))}>
            {[11, 15, 21].map((p) => (
              <option key={p} value={p}>
                to {p}
              </option>
            ))}
          </select>
        </label>
      </div>
      <EligibilityFields value={null} teamSize={teamSize} onChange={setEligibility} nameHint={name} />
      <p className="muted small">
        The bracket is built from confirmed teams when you draw it. Its matches aren't called to courts before the start time, so you can draw
        tomorrow's divisions today.
      </p>
      <div className="row">
        <button type="submit" className="btn primary">
          Create division
        </button>
        <button type="button" className="btn ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

type Call = <T>(method: string, path: string, body?: unknown) => Promise<Res<T>>;

function DivisionAdmin({ d, currency, now, call }: { d: AdminDivision; currency: string; now: number; call: Call }) {
  const venue = useVenueTime();
  const canSetup = useStore().can("registration.setup");
  const R = useRegPath();
  const { notify } = useStore();
  const [showWithdrawn, setShowWithdrawn] = useState(false);
  const [seedBy, setSeedBy] = useState<RatingSource>(readSeedBy);
  const [seeding, setSeeding] = useState(false);
  const active = d.entries.filter((e) => e.state === "active");
  const waitlist = d.entries.filter((e) => e.state === "waitlisted");
  const withdrawn = d.entries.filter((e) => e.state === "withdrawn");
  const confirmed = active.filter((e) => e.confirmed);
  const drawn = d.status === "drawn";
  const minTeams = teamsToDraw(d.format);

  const move = (id: string, dir: -1 | 1) => {
    const order = active.map((e) => e.id);
    const i = order.indexOf(id);
    const j = i + dir;
    if (j < 0 || j >= order.length) return;
    [order[i], order[j]] = [order[j], order[i]];
    call("PUT", `${R}/divisions/${d.id}/seeds`, { entryIds: order });
  };

  const autoSeed = async () => {
    if (active.length > 2 && !confirm(`Re-seed ${d.name} by ${SEED_PHRASE[seedBy]}? This replaces the current seed order.`)) return;
    setSeeding(true);
    const out = await call<{ seeded: number; unrated: number }>("POST", `${R}/divisions/${d.id}/seeds/auto`, { source: seedBy });
    setSeeding(false);
    if (out.ok)
      notify(
        `Seeded ${out.seeded} team${out.seeded === 1 ? "" : "s"} by ${SEED_PHRASE[seedBy]}` +
          (out.unrated ? `. ${out.unrated} without a full rating went to the bottom.` : "."),
      );
  };

  const draw = async () => {
    const unconfirmed = active.length - confirmed.length;
    if (
      !confirm(
        `Draw ${d.name} with ${confirmed.length} confirmed teams in the seed order shown?${unconfirmed ? ` ${unconfirmed} unconfirmed team(s) will be left out.` : ""} This closes registration for the division. ${
          d.callFrom && d.callFrom > Date.now() ? `Matches go on court from ${venue.long(d.callFrom)}.` : "Matches go on court right away."
        }`,
      )
    )
      return;
    const out = await call<{ eventId: string; teams: number }>("POST", `${R}/divisions/${d.id}/draw`);
    if (out.ok) notify(`Drew ${d.name}: ${out.teams} teams`);
  };

  return (
    <div className="card reg-admin-div" id={`division-${d.id}`}>
      <div className="reg-entry-head">
        <div>
          <h3>
            {d.name} <span className={`pill ${drawn ? "pill-final" : d.status === "open" ? "pill-ready" : "pill-awaiting_confirm"}`}>{d.status}</span>
          </h3>
          <p className="muted small">
            {d.teamSize === 2 ? "Doubles" : "Singles"} · {d.formatLabel} · {d.feeCents ? `${formatMoney(d.feeCents, currency)}/player` : "Free"}
            {venue.start(d) && ` · ${venue.start(d)}`} · {formatMoney(d.collectedCents, currency)} collected
          </p>
        </div>
        <div className="row">
          {drawn ? (
            <Link className="btn small" to={`/events/${d.eventId}`}>
              View bracket
            </Link>
          ) : (
            <>
              {canSetup && (
                <button type="button" className="btn small ghost" onClick={() => call("PATCH", `${R}/divisions/${d.id}`, { status: d.status === "open" ? "closed" : "open" })}>
                  {d.status === "open" ? "Close" : "Reopen"}
                </button>
              )}
              <button
                type="button"
                className="btn small primary"
                disabled={confirmed.length < minTeams}
                title={confirmed.length < minTeams ? `Needs at least ${minTeams} confirmed teams` : undefined}
                onClick={draw}
              >
                Draw bracket ({confirmed.length}
                {confirmed.length < minTeams ? `/${minTeams}` : ""})
              </button>
            </>
          )}
        </div>
      </div>
      {!drawn && (
        <div className="row wrap small">
          <fieldset disabled={!canSetup} className="inline-fieldset">
          <label className="inline">
            Team limit{" "}
            <input
              type="number"
              min={2}
              max={256}
              defaultValue={d.maxTeams}
              key={d.maxTeams}
              onBlur={(e) => Number(e.target.value) !== d.maxTeams && call("PATCH", `${R}/divisions/${d.id}`, { maxTeams: Number(e.target.value) })}
            />
          </label>
          <label className="inline">
            Starts ({venue.name}){" "}
            <input
              type="datetime-local"
              defaultValue={venue.toInput(d.callFrom)}
              key={d.callFrom ?? "none"}
              onBlur={(e) => {
                const ms = venue.fromInput(e.target.value);
                if (ms !== d.callFrom) call("PATCH", `${R}/divisions/${d.id}`, { callFrom: ms });
              }}
            />
          </label>
          </fieldset>
          <span className="muted">
            {active.length}/{d.maxTeams} spots · {waitlist.length} waitlisted{d.offered > 0 ? ` (${d.offered} offered a spot)` : ""}
          </span>
          {d.entries.length === 0 && canSetup && (
            <button type="button" className="btn small ghost danger" onClick={() => confirm(`Delete ${d.name}?`) && call("DELETE", `${R}/divisions/${d.id}`)}>
              Delete division
            </button>
          )}
        </div>
      )}
      {drawn ? (
        <PrizeLine prize={d.prize} currency={currency} drawn />
      ) : (
        <PrizeEditor
          value={d.prize}
          currency={currency}
          feeCents={d.feeCents}
          disabled={!canSetup}
          save={async (prize) => {
            const out = await call("PATCH", `${R}/divisions/${d.id}`, { prize });
            if (out.ok) notify(prize ? `${d.name} is now a moneyball division` : `Prize money turned off for ${d.name}`);
            return out.ok;
          }}
        />
      )}
      {drawn ? (
        <EligibilityLine rules={d.eligibility} />
      ) : (
        <EligibilityEditor
          value={d.eligibility}
          teamSize={d.teamSize}
          disabled={!canSetup}
          save={async (eligibility) => (await call("PATCH", `${R}/divisions/${d.id}`, { eligibility })).ok}
        />
      )}

      {active.length > 1 && !drawn && (
        <div className="row wrap small auto-seed">
          <label className="inline">
            Seed by{" "}
            <select
              value={seedBy}
              onChange={(e) => {
                const v = e.target.value as RatingSource;
                setSeedBy(v);
                saveSeedBy(v);
              }}
            >
              {(Object.keys(SEED_LABELS) as RatingSource[]).map((k) => (
                <option key={k} value={k}>
                  {SEED_LABELS[k]}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="btn small" disabled={seeding} onClick={autoSeed}>
            {seeding ? "Seeding…" : "Auto-seed"}
          </button>
          <span className="muted">Highest combined rating gets seed 1. Use ▲▼ to adjust after.</span>
          <HelpTip label="How Auto-seed works, including unrated players" title="How Auto-seed works">
            <SeedingHelp />
          </HelpTip>
        </div>
      )}
      {active.length > 0 && (
        <table className="reg-table">
          <thead>
            <tr>
              <th>Seed</th>
              <th>Team</th>
              <th title={`Combined ${SEED_LABELS[seedBy]}`}>{d.teamSize === 2 ? "Total" : "Rating"}</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {active.map((e, i) => (
              <EntryRow
                key={e.id}
                e={e}
                seed={i + 1}
                now={now}
                drawn={drawn}
                call={call}
                move={(dir) => move(e.id, dir)}
                first={i === 0}
                last={i === active.length - 1}
                total={teamTotal(seedTeam(e, d.teamSize), seedBy)}
              />
            ))}
          </tbody>
        </table>
      )}
      {waitlist.length > 0 && (
        <>
          <h4>Waitlist</h4>
          <table className="reg-table">
            <tbody>
              {waitlist.map((e, i) => (
                <EntryRow key={e.id} e={e} seed={i + 1} now={now} drawn={drawn} call={call} />
              ))}
            </tbody>
          </table>
        </>
      )}
      {withdrawn.length > 0 && (
        <button type="button" className="btn small ghost" onClick={() => setShowWithdrawn((v) => !v)}>
          {showWithdrawn ? "Hide" : "Show"} {withdrawn.length} withdrawn
        </button>
      )}
      {showWithdrawn && (
        <ul className="reg-teams small">
          {withdrawn.map((e) => (
            <li key={e.id}>
              {e.members.map((m, i) => (
                <Fragment key={m.memberId}>
                  {i > 0 && " / "}
                  {m.name ? <PersonLink person={m}>{m.name}</PersonLink> : (m.email ?? "open")}
                </Fragment>
              ))}{" "}
              <span className="muted">· {e.withdrawnReason}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** "23h", "45m" */
const SEED_LABELS: Record<RatingSource, string> = { dupr: "Team DUPR", ors: "Team ORS", either: "Higher of DUPR or ORS" };
const SEED_PHRASE: Record<RatingSource, string> = { dupr: "team DUPR", ors: "team ORS", either: "the higher of each player's DUPR or ORS" };
const SEED_KEY = "ordinal.seedBy";
const readSeedBy = (): RatingSource => {
  const v = typeof localStorage === "undefined" ? null : localStorage.getItem(SEED_KEY);
  return v === "ors" || v === "either" ? v : "dupr";
};
const saveSeedBy = (v: RatingSource) => {
  try {
    localStorage.setItem(SEED_KEY, v);
  } catch {
    /* private mode */
  }
};

/** An entry as the seeding helper sees it: one slot per spot, null = not filled. */
function seedTeam(e: AdminEntry, teamSize: number): SeedTeam {
  return {
    id: e.id,
    players: Array.from({ length: teamSize }, (_, i) => {
      const m = e.members[i];
      return m && m.status === "accepted" ? { ors: m.ors?.rating ?? null, dupr: m.dupr ?? null } : null;
    }),
  };
}

function timeLeftShort(at: number, now: number) {
  const ms = Math.max(0, at - now);
  return ms >= 3_600_000 ? `${Math.round(ms / 3_600_000)}h` : `${Math.max(1, Math.round(ms / 60_000))}m`;
}

function EntryRow({
  e,
  seed,
  now,
  drawn,
  call,
  move,
  first,
  last,
  total,
}: {
  e: AdminEntry;
  /** Combined rating shown in the seed table; undefined = no column (waitlist). */
  total?: number | null;
  seed: number;
  now: number;
  drawn: boolean;
  call: Call;
  move?: (dir: -1 | 1) => void;
  first?: boolean;
  last?: boolean;
}) {
  const { can } = useStore();
  const R = useRegPath();
  const path = `${R}/entries/${e.id}/admin`;
  const hoursLeft = e.holdExpiresAt ? Math.max(0, Math.round((e.holdExpiresAt - now) / 3_600_000)) : null;
  return (
    <tr className={e.confirmed ? "" : "unconfirmed"}>
      <td className="seed-cell">
        {seed}
        {move && !drawn && (
          <span className="seed-move">
            <button type="button" aria-label="Move up" disabled={first} onClick={() => move(-1)}>
              ▲
            </button>
            <button type="button" aria-label="Move down" disabled={last} onClick={() => move(1)}>
              ▼
            </button>
          </span>
        )}
      </td>
      <td className="team-cell">
        {e.members.map((m) => (
          <div key={m.memberId} className="reg-member">
            {m.status === "accepted" ? (
              <>
                <PersonLink person={m}>{m.name}</PersonLink>
                <RatingTag tag={m.ors} />{" "}
                <span className="member-contact muted small">
                  {m.email}
                  {m.phone && (
                    <>
                      <span className="contact-sep"> · </span>
                      <a href={`tel:${m.phone.replace(/[^\d+]/g, "")}`}>{m.phone}</a>
                    </>
                  )}
                </span>{" "}
                {m.ineligible && (
                  <span className="pill elig-flag" title={m.ineligible}>
                    outside limits
                  </span>
                )}{" "}
                {m.paid ? (
                  <span className="ok small">✓ paid</span>
                ) : (
                  !drawn && (
                    <button type="button" className="btn small ghost" onClick={() => call("POST", path, { action: "markPaid", memberId: m.memberId })}>
                      mark paid at desk
                    </button>
                  )
                )}
              </>
            ) : (
              <span className="muted">{m.status === "invited" ? `invited${m.email ? ` (${m.email})` : ""}` : "partner needed"}</span>
            )}
          </div>
        ))}
      </td>
      {total !== undefined && <td className="team-total">{total === null ? <span className="muted" title="A player has no rating, or the team needs a partner">—</span> : total.toFixed(2)}</td>}
      <td className="status-cell">
        {e.state === "waitlisted" && e.offerExpiresAt ? (
          <span className="pill pill-called" title="Offered the open spot; it goes to the next team if they don't claim it">
            offered · {timeLeftShort(e.offerExpiresAt, now)}
          </span>
        ) : e.state === "waitlisted" ? (
          <span className="pill pill-awaiting_confirm">waitlist</span>
        ) : e.confirmed ? (
          <span className="pill pill-ready">confirmed</span>
        ) : (
          <span className="pill pill-called">held · {hoursLeft}h</span>
        )}
      </td>
      <td className="actions">
        {!drawn && e.state === "waitlisted" && (
          <button type="button" className="btn small" onClick={() => call("POST", path, { action: "promote" })}>
            Give spot
          </button>
        )}
        {!drawn && e.state === "active" && !e.confirmed && (
          <button type="button" className="btn small ghost" onClick={() => call("POST", path, { action: "extendHold" })}>
            Extend hold
          </button>
        )}
        {!drawn && e.offerExpiresAt && (
          <button type="button" className="btn small ghost" onClick={() => call("POST", path, { action: "extendHold" })}>
            More time
          </button>
        )}
        {!drawn && can("registration.refund") && (
          <button
            type="button"
            className="btn small ghost"
            onClick={() => {
              const paid = e.members.some((m) => m.paidCents > 0);
              if (!confirm(`Withdraw ${e.members.map((m) => m.name ?? "open").join(" / ")}?`)) return;
              const refund = paid ? confirm("Refund what they paid? OK = refund, Cancel = keep the money.") : false;
              call("POST", path, { action: "withdraw", refund });
            }}
          >
            Withdraw
          </button>
        )}
      </td>
    </tr>
  );
}
