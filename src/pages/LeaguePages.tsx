import { PastPlaces } from "../ui/PastPlaces";
import { CountUp } from "../ui/CountUp";
import { useTitle } from "../title";
import { Loading } from "../ui/Loading";
import { HelpTip } from "../ui/HelpTip";
import { formatMoney, SERVICE_FEE_CENTS } from "../shared/api";
import { LeagueFeeTotals, MyLeagueFee, PlayerFee, type FeeAction } from "../ui/LeagueFees";
import { MatchupEditor, type Matchup } from "../ui/MatchupEditor";
import { Fragment, useCallback, useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "../nav";
import { api, useSession } from "../session";
import { canCreateTournaments } from "../shared/permissions";
import {
  type Squad,
  canConfirm,
  cleanDays,
  isScored,
  LEAGUE_FEE,
  LEAGUE_LIMITS,
  nightLabel,
  normalizeTime,
  scheduleNight,
  scheduleLabel,
  WEEK_ORDER,
  WEEKDAYS,
  weekdayOf,
  weekOf,
  type Period,
  type ActiveLeague,
  type LeagueDetail,
  type LeagueGame,
  type LeagueInvite,
  type LeagueNight,
  type LeagueSummary,
  type NewLeagueInput,
} from "../shared/league";
import { isImage, leagueFileUrl } from "../shared/media";
import { byName, sortIds } from "../shared/names";
import { FlyerCard, SponsorsSection } from "../ui/promo";
import { SpotsLeft } from "../ui/SpotsLeft";
import { PersonLink, PersonLinks, profilePath } from "../ui/PlayerLink";
import { US_STATES } from "../shared/address";
import { CardCover } from "../ui/CardCover";
import { flagField, rule } from "../ui/fieldErrors";
import { confetti } from "../ui/confetti";
import {
  DEFAULT_FORMAT,
  DREAMBREAKER_TO,
  FORMAT_ORDER,
  isRiverKind,
  FORMATS,
  MATCH_PRESETS,
  matchLabel,
  matchResults,
  MAX_SLOTS,
  SLOT_LABELS,
  SLOT_ORDER,
  scheduleUnits,
  scoringLabel,
  sideSize,
  type FormatKind,
  type LeagueFormat,
  type MatchSetup,
  type SlotKind,
} from "../shared/leagueFormats";

// Weekly leagues: a season of sessions (called "nights" in the code) where players rotate partners.
// Rules and scheduling live in src/shared/league.ts; the server checks everything again.

type Res<T = object> = ({ ok: true } & T) | { ok: false; error: string };

/** "Austin, TX"; older leagues may have no city or state. */
const town = (l: { city: string; state: string }) => [l.city, l.state].filter(Boolean).join(", ");
const where = (l: Pick<LeagueSummary, "venue" | "city" | "state">) => [l.venue, [l.city, l.state].filter(Boolean).join(", ")].filter(Boolean).join(" · ");

/** A league's card, laid out like a tournament's: flyer or cover, name, dates, place, then the details. */
export function LeagueCard({ l }: { l: LeagueSummary }) {
  const path = `/leagues/${encodeURIComponent(l.id)}`;
  const image = l.flyer && isImage(l.flyer.mime) ? leagueFileUrl(l.flyer.id) : null;
  return (
    <li className="card t-card">
      {/* The cover repeats the title link for mouse and touch; keyboards and screen readers use the title. */}
      <Link to={path} className="t-card-cover-link" tabIndex={-1} aria-hidden="true">
        <CardCover name={l.name} image={image} pdf={!!l.flyer} />
      </Link>
      <div className="t-card-body">
        <h3 className="t-card-title">
          <Link to={path}>{l.name}</Link>
        </h3>
        <p className="t-card-when">
          {l.weeks} {l.weeks === 1 ? "week" : "weeks"} from {nightLabel(l.startsOn)}
        </p>
        <p className="small t-card-counts">
          {[l.schedule, l.nextNight ? `Next session ${nightLabel(l.nextNight)}` : "Season over"].filter(Boolean).join(" · ")}
        </p>
        <p className="muted small t-card-where">{[town(l), l.venue].filter(Boolean).join(" · ") || "Location not set"}</p>
        <span className="row tournament-tags">
          <span className="pill">{FORMATS[l.format.kind].name}</span>
          {l.joined && <span className="pill pill-ready">✓ You're in</span>}
          {l.status === "closed" && <span className="pill">Not taking players</span>}
        </span>
        <p className="muted small t-card-counts">
          <strong>
            <CountUp value={l.players} /> of {l.maxPlayers} players
          </strong>
          {l.feeCents > 0 && ` · ${formatMoney(l.feeCents)} per player`}
        </p>
        <div className="t-card-actions">
          <Link to={path} className="btn small">
            View<span className="visually-hidden"> {l.name}</span>
          </Link>
        </div>
      </div>
    </li>
  );
}

/** A league in season, for everyone: shows activity, never who's playing. Only leagues you can open have a link. */
export function ActiveCard({ a }: { a: ActiveLeague }) {
  const path = a.id && `/leagues/${encodeURIComponent(a.id)}`;
  const cover = <CardCover name={a.name} image={null} />;
  return (
    <li className="card t-card">
      {path ? (
        <Link to={path} className="t-card-cover-link" tabIndex={-1} aria-hidden="true">
          {cover}
        </Link>
      ) : (
        <div aria-hidden="true">{cover}</div>
      )}
      <div className="t-card-body">
        <h3 className="t-card-title">{path ? <Link to={path}>{a.name}</Link> : a.name}</h3>
        <p className="t-card-when">
          Week {a.week} of {a.weeks}
        </p>
        {a.schedule && <p className="small t-card-counts">{a.schedule}</p>}
        <p className="muted small t-card-where">{town(a) || "Location not set"}</p>
        <span className="row tournament-tags">
          <span className="pill">{a.format}</span>
          {a.live ? <span className="pill pill-called">On now</span> : <span className="pill">In season</span>}
        </span>
        <p className="muted small t-card-counts">
          <strong>
            <CountUp value={a.players} /> {a.players === 1 ? "player" : "players"}
          </strong>
        </p>
        {path ? (
          <div className="t-card-actions">
            <Link to={path} className="btn small">
              View<span className="visually-hidden"> {a.name}</span>
            </Link>
          </div>
        ) : (
          <p className="muted small t-card-counts">
            <span aria-hidden>🔒</span> Invite only
          </p>
        )}
      </div>
    </li>
  );
}

/** Under My events: the leagues you play in or run. */
export function MyLeagues() {
  const { user } = useSession();
  const [mine, setMine] = useState<LeagueSummary[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
    api<Res<ListRes>>("GET", "/api/leagues").then(
      ({ data }) => (data.ok ? setMine(data.mine) : setFailed(true)),
      () => setFailed(true),
    );
  }, [user?.id]);
  return (
    <section className="tournament-section my-leagues" aria-labelledby="my-leagues">
      <h2 id="my-leagues" className="section-title">
        My leagues {mine && mine.length > 0 && <span className="muted section-count">{mine.length}</span>}
      </h2>
      {failed ? (
        <p className="note error" role="alert">
          Couldn&apos;t load your leagues.
        </p>
      ) : !mine ? (
        <Loading inline label="Finding your leagues…" />
      ) : mine.length ? (
        <ul className="t-card-grid">
          {mine.map((l) => (
            <LeagueCard key={l.id} l={l} />
          ))}
        </ul>
      ) : (
        <p className="muted">Leagues you join or run show up here. To join one, ask its organizer for the invite link.</p>
      )}
    </section>
  );
}

export type ListRes = { mine: LeagueSummary[]; active: ActiveLeague[]; canCreate: boolean };

const nextTuesday = () => {
  const d = new Date();
  d.setDate(d.getDate() + ((2 - d.getDay() + 7) % 7 || 7));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** The form lets AM/PM start unpicked, so the organizer has to choose one. */
type FormValues = Omit<NewLeagueInput, "club" | "period"> & { period: Period | "" };

const SHORT_DAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** The first date on or after `from` that falls on one of `days`. */
function nextOnDays(from: string, days: number[]): string | null {
  if (!days.length) return null;
  const [y, m, d] = from.split("-").map(Number);
  for (let i = 0; i < 7; i++) {
    const at = new Date(Date.UTC(y, m - 1, d + i)).toISOString().slice(0, 10);
    if (days.includes(weekdayOf(at))) return at;
  }
  return null;
}

/** Keeps only digits and one colon, and puts the colon in for "630" or "0630". */
function tidyTime(raw: string, finished = false): string {
  let s = raw.replace(/[^\d:]/g, "").slice(0, 5);
  if (finished && !s.includes(":") && /^\d{3,4}$/.test(s)) s = `${s.slice(0, -2)}:${s.slice(-2)}`;
  if (finished) return normalizeTime(s) ?? s;
  return s;
}

/** The league's settings: used to create a league and to edit one. */
function LeagueForm({
  initial,
  submitLabel,
  busyLabel,
  onSubmit,
  before,
  after,
  onCancel,
  formatLocked,
  scoringLocked,
  requireAll = false,
}: {
  /** Creating: every field needs an answer. Editing allows blanks, for leagues from before that. */
  requireAll?: boolean;
  /** Nights have been played: the format can't change. */
  formatLocked?: boolean;
  /** Scores are in: side-out/rally and win-by can't change. */
  scoringLocked?: boolean;
  initial: FormValues;
  submitLabel: string;
  busyLabel: string;
  onSubmit: (v: FormValues) => Promise<string | null>;
  before?: React.ReactNode;
  after?: React.ReactNode;
  onCancel?: () => void;
}) {
  const [form, setForm] = useState<FormValues>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [timeTouched, setTimeTouched] = useState(false);
  const [fee, setFee] = useState(initial.feeCents ? String(initial.feeCents / 100) : "");
  const setFormat = (patch: Partial<LeagueFormat>) => setForm((f) => ({ ...f, format: { ...f.format, ...patch } }));
  const kind = form.format.kind;
  const timeOk = normalizeTime(form.time) !== null;
  const startDay = form.startsOn ? weekdayOf(form.startsOn) : null;
  const startOff = startDay !== null && form.days.length > 0 && !form.days.includes(startDay);
  const suggested = startOff ? nextOnDays(form.startsOn, form.days) : null;
  const nightCount = form.days.length * form.weeks;
  const set = <K extends keyof FormValues>(k: K, v: FormValues[K]) => setForm((f) => ({ ...f, [k]: v }));
  const num = (k: "weeks" | "courts" | "roundsPerNight" | "gamesTo" | "maxPlayers", label: string) => (
    <label>
      {label}
      <input type="number" required min={LEAGUE_LIMITS[k][0]} max={LEAGUE_LIMITS[k][1]} value={form[k]} onChange={(e) => set(k, Number(e.target.value))} />
    </label>
  );
  return (
    <form
      className="card form"
      onSubmit={async (e) => {
        e.preventDefault();
        setTimeTouched(true);
        if (!form.days.length) return setError("Pick at least one day the league plays.");
        if (!timeOk) return setError("Enter the start time as HH:MM, like 06:30.");
        if (!form.period) return setError("Pick AM or PM for the start time.");
        if (startOff) return setError(`The first session has to be on one of the league's days (${form.days.map((d) => SHORT_DAY[d]).join(", ")}).`);
        const feeCents = Math.round(Number(fee || "0") * 100);
        if (feeCents !== 0 && !(feeCents >= LEAGUE_FEE.min && feeCents <= LEAGUE_FEE.max))
          return setError(`The season fee must be ${formatMoney(LEAGUE_FEE.min)} to ${formatMoney(LEAGUE_FEE.max)}. ${requireAll ? "Enter 0" : "Leave it empty"} for a free league.`);
        setBusy(true);
        setError(await onSubmit({ ...form, time: normalizeTime(form.time)!, feeCents }));
        setBusy(false);
      }}
    >
      {before}
      <FormatPicker
        format={form.format}
        locked={formatLocked}
        onPick={(k) => setFormat({ kind: k })}
      />
      <h3 className="form-heading">Name and place</h3>
      <label>
        League name
        <input required maxLength={80} value={form.name} placeholder="Tuesday Mixer" onChange={(e) => set("name", e.target.value)} />
      </label>
      {requireAll && <PastPlaces current={form.venue} onPick={(p) => setForm((f) => ({ ...f, venue: p.venue, city: p.address.city, state: p.address.state }))} />}
      <label>
        Venue
        <input required={requireAll} maxLength={80} value={form.venue} placeholder="Lakeside Rec Center" onChange={(e) => set("venue", e.target.value)} />
      </label>
      <div className="form-grid">
        <label>
          City
          <input required={requireAll} maxLength={60} value={form.city} onChange={(e) => set("city", e.target.value)} />
        </label>
        <label>
          State
          <select required={requireAll} value={form.state} onChange={(e) => set("state", e.target.value)}>
            <option value="">{requireAll ? "Choose…" : "—"}</option>
            {US_STATES.map(([code, name]) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <h3 className="form-heading">When it plays</h3>
      <fieldset className="league-days">
        <legend>Days</legend>
        <p className="muted small">Pick every day it plays. Choose more than one for a league that meets several times a week.</p>
        <div className="day-picker" role="group" aria-label="Days the league plays" data-shake-group>
          {WEEK_ORDER.map((d, i) => {
            const on = form.days.includes(d);
            return (
              <label key={d} className={`day-chip ${on ? "on" : ""}`}>
                <input
                  type="checkbox"
                  ref={i === 0 ? rule(form.days.length ? "" : "Pick at least one day the league plays.") : undefined}
                  checked={on}
                  onChange={() => set("days", cleanDays(on ? form.days.filter((x) => x !== d) : [...form.days, d]))}
                />
                <span aria-hidden>{SHORT_DAY[d]}</span>
                <span className="visually-hidden">{WEEKDAYS[d]}</span>
              </label>
            );
          })}
        </div>
      </fieldset>
      <fieldset className="league-time">
        <legend>Start time</legend>
        <div className="time-row">
          <input
            aria-label="Start time, HH:MM"
            inputMode="numeric"
            placeholder="HH:MM"
            maxLength={5}
            required
            ref={rule(timeOk ? "" : "Enter the start time as HH:MM, like 06:30.")}
            value={form.time}
            aria-invalid={timeTouched && !timeOk}
            onInvalid={() => setTimeTouched(true)}
            onChange={(e) => set("time", tidyTime(e.target.value))}
            onBlur={(e) => {
              const time = tidyTime(e.target.value, true);
              setTimeTouched(true);
              set("time", time);
              if (normalizeTime(time) === null) flagField(e.target);
            }}
          />
          <div className="ampm" role="radiogroup" aria-label="AM or PM" data-shake-group>
            {(["AM", "PM"] as const).map((p) => (
              <label key={p} className={`ampm-opt ${form.period === p ? "on" : ""}`}>
                <input type="radio" name="period" required value={p} checked={form.period === p} onChange={() => set("period", p)} />
                {p}
              </label>
            ))}
          </div>
        </div>
        {timeTouched && !timeOk ? (
          <p className="field-error small" role="alert">
            Use HH:MM on a 12-hour clock, like 06:30 or 11:15.
          </p>
        ) : (
          <p className="muted small">12-hour clock, like 06:30. Pick AM or PM.</p>
        )}
      </fieldset>
      <div className="form-grid">
        <label>
          First session
          <input type="date" required ref={rule(startOff ? "The first session has to be on one of the league's days." : "")} value={form.startsOn} onChange={(e) => set("startsOn", e.target.value)} />
        </label>
        {num("weeks", "Weeks")}
      </div>
      {startOff ? (
        <p className="note warn small" role="alert">
          {nightLabel(form.startsOn)} is a {WEEKDAYS[startDay!]}, but the league plays on {form.days.map((d) => WEEKDAYS[d]).join(", ")}.{" "}
          {suggested && (
            <button type="button" className="btn small ghost" onClick={() => set("startsOn", suggested)}>
              Start on {nightLabel(suggested)} instead
            </button>
          )}
        </p>
      ) : (
        form.days.length > 0 && (
          <p className="muted small">
            {nightCount} session{nightCount === 1 ? "" : "s"}: {scheduleLabel(form.days, timeOk ? normalizeTime(form.time)! : "", timeOk ? form.period : "") || "—"}, for {form.weeks} week
            {form.weeks === 1 ? "" : "s"} from {nightLabel(form.startsOn)}.
          </p>
        )
      )}
      <h3 className="form-heading">Size and scoring</h3>
      <div className="form-grid">
        {num("courts", "Courts")}
        {kind !== "ladder" && kind !== "team" && num("roundsPerNight", "Rounds per session")}
        {num("maxPlayers", "Player limit")}
      </div>
      {kind === "ladder" && <p className="muted small">Ladder sessions play one game per partner on each court: 3 rounds on a court of 4, 5 on a court of 5.</p>}
      {kind === "team" && <MatchEditor match={form.format.match} locked={scoringLocked} onChange={(match) => setFormat({ match })} />}
      {kind === "team" && <p className="muted small">Each match is played on its own court, so the courts set how many matches can be played at once. The player limit is for the whole league.</p>}
      <fieldset className="league-scoring">
        <legend>Scoring</legend>
        <div className="form-grid">
          <div className="seg-field">
            <span className="seg-label">Scoring type</span>
            <Segmented
              name="scoring"
              disabled={scoringLocked}
              value={form.format.scoring}
              options={[
                ["sideout", "Side-out"],
                ["rally", "Rally"],
              ]}
              onChange={(v) => setFormat({ scoring: v })}
            />
          </div>
          {num("gamesTo", "Games to")}
          <div className="seg-field">
            <span className="seg-label">Win by</span>
            <Segmented
              name="winBy"
              disabled={scoringLocked}
              value={String(form.format.winBy) as "1" | "2"}
              options={[
                ["2", "2 points"],
                ["1", "1 point"],
              ]}
              onChange={(v) => setFormat({ winBy: v === "1" ? 1 : 2 })}
            />
          </div>
        </div>
        <p className="muted small">
          {form.format.scoring === "rally"
            ? "Rally scoring: a point is scored on every rally, whoever served. Rally games usually go to 15 or 21."
            : "Side-out scoring: only the serving side scores. The usual game is to 11, win by 2."}
          {scoringLocked ? " Scores are in, so scoring type and win-by are set for this season." : ""}
        </p>
        {kind !== "ladder" && (
          <div className="seg-field">
            <span className="seg-label">Rank the standings by</span>
            <Segmented
              name="rankBy"
              value={form.format.rankBy}
              options={[
                ["wins", "Games won"],
                ["winPct", "Win percentage"],
              ]}
              onChange={(v) => setFormat({ rankBy: v })}
            />
            <p className="muted small">Win percentage is fairer when players miss sessions.</p>
          </div>
        )}
      </fieldset>
      <label>
        Season fee per player ($)
        <input type="number" required={requireAll} inputMode="decimal" min={0} max={LEAGUE_FEE.max / 100} step="0.01" placeholder={requireAll ? "0 = free" : "Free"} value={fee} onChange={(e) => setFee(e.target.value)} />
        <span className="muted small league-fee-hint">
          One payment for the whole season. {requireAll ? "Enter 0" : "Leave it empty"} for a free league.
          {initial.feeCents ? " A new price only applies to players who haven't paid yet." : " Players pay online or pay you directly."} Paying online adds Ordinal&apos;s {formatMoney(SERVICE_FEE_CENTS)} service fee for the player.
        </span>
      </label>
      <div className="row wrap ors-setting">
        <label className="toggle">
          <input type="checkbox" checked={form.countsForOrs !== false} onChange={(e) => set("countsForOrs", e.target.checked)} />
          Games count toward players&apos; ORS
        </label>
        <HelpTip label="About counting league games toward ORS" title="Counting toward ORS">
          <ul>
            <li>On (the default): every scored singles or doubles game changes the players&apos; ORS within a few seconds.</li>
            <li>Off: league games don&apos;t change anyone&apos;s rating. Use it for casual or social leagues.</li>
            <li>Changing it re-rates everyone, including games already played.</li>
            <li>Dreambreakers (4 players a side) never count.</li>
          </ul>
        </HelpTip>
      </div>
      {after}
      {error && (
        <p className="note error" role="alert">
          {error}
        </p>
      )}
      <div className="row wrap">
        <button type="submit" className="btn primary" disabled={busy}>
          {busy ? busyLabel : submitLabel}
        </button>
        {onCancel && (
          <button type="button" className="btn ghost" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}

/** A row of buttons that work as radio buttons. */
function Segmented<T extends string>({ name, value, options, onChange, disabled }: { name: string; value: T; options: [T, string][]; onChange: (v: T) => void; disabled?: boolean }) {
  return (
    <div className="ampm seg-choices" role="radiogroup">
      {options.map(([v, label]) => (
        <label key={v} className={`ampm-opt ${value === v ? "on" : ""} ${disabled ? "disabled" : ""}`}>
          <input type="radio" name={name} value={v} checked={value === v} disabled={disabled} onChange={() => onChange(v)} />
          {label}
        </label>
      ))}
    </div>
  );
}

function FormatPicker({ format, locked, onPick }: { format: LeagueFormat; locked?: boolean; onPick: (k: FormatKind) => void }) {
  return (
    <fieldset className="league-format">
      <legend>Format</legend>
      {locked && <p className="muted small">Sessions have been played, so the format is set for this season.</p>}
      <div className="format-grid" role="radiogroup" aria-label="League format">
        {FORMAT_ORDER.map((k) => {
          const f = FORMATS[k];
          const on = format.kind === k;
          return (
            <label key={k} className={`format-card ${on ? "on" : ""} ${locked && !on ? "disabled" : ""}`}>
              <input type="radio" name="format" value={k} checked={on} disabled={locked} onChange={() => onPick(k)} />
              <strong>{f.name}</strong>
              {f.also && <span className="muted small">Also called {f.also}</span>}
              <span className="small">{f.summary}</span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

/** Team leagues: the games that make up a match. */
function MatchEditor({ match, locked, onChange }: { match: MatchSetup; locked?: boolean; onChange: (m: MatchSetup) => void }) {
  const preset = MATCH_PRESETS.find((p) => p.setup.dreambreaker === match.dreambreaker && p.setup.slots.join() === match.slots.join());
  const setSlot = (i: number, v: SlotKind) => onChange({ ...match, slots: match.slots.map((s, j) => (j === i ? v : s)) });
  return (
    <fieldset className="league-match">
      <legend>Match</legend>
      <p className="muted small">What two teams play against each other each session.{locked ? " Scores are in, so the match is set for this season." : ""}</p>
      <label>
        Start from
        <select
          disabled={locked}
          value={preset?.id ?? "custom"}
          onChange={(e) => {
            const p = MATCH_PRESETS.find((x) => x.id === e.target.value);
            if (p) onChange({ slots: [...p.setup.slots], dreambreaker: p.setup.dreambreaker });
          }}
        >
          {MATCH_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
          <option value="custom" disabled>
            Custom
          </option>
        </select>
      </label>
      <ol className="match-slots">
        {match.slots.map((slot, i) => (
          <li key={i}>
            <span className="muted small">Game {i + 1}</span>
            <select aria-label={`Game ${i + 1}`} disabled={locked} value={slot} onChange={(e) => setSlot(i, e.target.value as SlotKind)}>
              {SLOT_ORDER.map((k) => (
                <option key={k} value={k}>
                  {SLOT_LABELS[k]}
                </option>
              ))}
            </select>
            {match.slots.length > 1 && !locked && (
              <button type="button" className="btn small ghost danger" onClick={() => onChange({ ...match, slots: match.slots.filter((_, j) => j !== i) })}>
                Remove
              </button>
            )}
          </li>
        ))}
      </ol>
      {match.slots.length < MAX_SLOTS && !locked && (
        <p className="small">
          <button type="button" className="btn small ghost" onClick={() => onChange({ ...match, slots: [...match.slots, "open"] })}>
            + Add a game
          </button>
        </p>
      )}
      <label className="check-row">
        <input type="checkbox" disabled={locked} checked={match.dreambreaker} onChange={(e) => onChange({ ...match, dreambreaker: e.target.checked })} /> Break ties with a
        DreamBreaker: singles, rally scoring to {DREAMBREAKER_TO}, each team's players taking turns
      </label>
      {match.slots.length % 2 === 0 && !match.dreambreaker && <p className="note warn small">With an even number of games and no DreamBreaker, a match can end in a tie.</p>}
      <p className="muted small">
        Game types are a guide for the lineup. Ordinal doesn't check anyone's gender; the organizer decides who plays each game.
      </p>
    </fieldset>
  );
}

/** "How this league works": the format's rules in plain words. */
function HowItWorks({ l }: { l: Pick<LeagueSummary, "format"> & { gamesTo?: number } }) {
  const f = FORMATS[l.format.kind];
  return (
    <details className="card league-how">
      <summary>
        <strong>How {f.name.toLowerCase()} works</strong>
        {l.gamesTo ? <span className="muted small"> · {scoringLabel(l.format, l.gamesTo)}</span> : null}
      </summary>
      <ul>
        {f.how.map((line) => (
          <li key={line}>{line}</li>
        ))}
        {l.format.kind === "team" && <li>Each match: {matchLabel(l.format.match)}.</li>}
        {l.gamesTo ? <li>{scoringLabel(l.format, l.gamesTo)}.</li> : null}
      </ul>
    </details>
  );
}

/** A new league's details, for someone who may create one (see CreateEventPage). */
export function NewLeagueForm() {
  const { siteRole, clubs } = useSession();
  const navigate = useNavigate();
  const hosts = clubs.filter((c) => c.roles.includes("director"));
  const siteDirector = canCreateTournaments(siteRole);
  const wanted = useSearchParams()[0].get("club");
  const [club, setClub] = useState((hosts.find((c) => c.slug === wanted) ?? hosts[0])?.slug ?? "");
  return (
    <LeagueForm
      initial={{ name: "", venue: "", city: "", state: "", days: [2], time: "", period: "", format: DEFAULT_FORMAT, startsOn: nextTuesday(), weeks: 8, courts: 4, roundsPerNight: 6, gamesTo: 11, maxPlayers: 24, countsForOrs: true, feeCents: 0 }}
      requireAll
      submitLabel="Create league"
      busyLabel="Creating…"
      onSubmit={async (form) => {
        const { data } = await api<Res<{ id: string }>>("POST", "/api/leagues", { ...form, club: club || undefined });
        if (!data.ok) return data.error;
        navigate(`/leagues/${encodeURIComponent(data.id)}`, { replace: true, state: { created: true } });
        return null;
      }}
      before={
        hosts.length > 0 && (
          <label>
            Run by
            <select value={club} onChange={(e) => setClub(e.target.value)}>
              {hosts.map((c) => (
                <option key={c.slug} value={c.slug}>
                  {c.name}
                </option>
              ))}
              {siteDirector && <option value="">No club</option>}
            </select>
          </label>
        )
      }
      after={
        <p className="muted small">
          Leagues are private. Once it's created, you'll get an invite link to send your players. Each session, you check in who's there and Ordinal builds the rounds:
          doubles with new partners every round, and sit-outs shared fairly. Players enter their own scores; every game won counts toward the season standings.
        </p>
      }
    />
  );
}

/** Opened from the organizer's share link: see the league, then join it. */
export function LeagueJoinPage() {
  const { code = "" } = useParams();
  const { user } = useSession();
  const navigate = useNavigate();
  const location = useLocation();
  const [inv, setInv] = useState<LeagueInvite | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<Res<{ invite: LeagueInvite }>>("GET", `/api/leagues/invite/${encodeURIComponent(code)}`).then(({ data }) => (data.ok ? setInv(data.invite) : setError(data.error)));
  }, [code, user?.id]);
  useTitle(inv && `Join ${inv.name}`);
  if (error)
    return (
      <section className="auth">
        <div className="card">
          <h1>Invite link not working</h1>
          <p className="muted">{error}</p>
          <Link className="btn small ghost" to="/tournaments">See your leagues</Link>
        </div>
      </section>
    );
  if (!inv) return <Loading label="Opening your invite…" />;
  const open = `/leagues/${encodeURIComponent(inv.id)}`;
  const full = inv.players >= inv.maxPlayers;
  const fileOf = (f: string) => leagueFileUrl(f, code);
  return (
    <section className="auth">
      <div className="card league-invite">
        <p className="lp-eyebrow">League invite</p>
        <h1>{inv.name}</h1>
        {inv.flyer && <FlyerCard flyer={inv.flyer} event={inv.name} url={fileOf} compact />}
        <dl className="league-facts">
          {inv.schedule && (
            <div>
              <dt>When</dt>
              <dd>{inv.schedule}</dd>
            </div>
          )}
          {where(inv) && (
            <div>
              <dt>Where</dt>
              <dd>{where(inv)}</dd>
            </div>
          )}
          <div>
            <dt>Format</dt>
            <dd>
              {FORMATS[inv.format.kind].name}
              <span className="muted small"> · {FORMATS[inv.format.kind].summary}</span>
            </dd>
          </div>
          <div>
            <dt>Season</dt>
            <dd>
              {inv.weeks} week{inv.weeks === 1 ? "" : "s"} from {nightLabel(inv.startsOn)}
            </dd>
          </div>
          <div>
            <dt>Players</dt>
            <dd>
              <CountUp value={inv.players} /> of {inv.maxPlayers} spots taken
              {inv.status === "open" && inv.nextNight && !full && inv.maxPlayers - inv.players <= 3 && <> <SpotsLeft left={inv.maxPlayers - inv.players} of={inv.maxPlayers} /></>}
            </dd>
          </div>
          <div>
            <dt>Cost</dt>
            <dd>{inv.feeCents ? `${formatMoney(inv.feeCents)} per player for the season${inv.serviceFeeCents ? `, plus a ${formatMoney(inv.serviceFeeCents)} service fee if you pay online` : ""}` : "Free"}</dd>
          </div>
        </dl>
        {inv.joined || inv.canManage ? (
          <>
            <p className="note success" role="status">
              {inv.joined ? "✓ You're already in this league." : "You run this league."}
            </p>
            <Link className="btn primary" to={open}>
              Open the league
            </Link>
          </>
        ) : !user ? (
          <>
            <p className="muted">Sign in or create an account to join. You'll come right back here.</p>
            <div className="row wrap">
              <Link className="btn primary" to="/signup" state={{ from: location.pathname }}>
                Create an account
              </Link>
              <Link className="btn" to="/login" state={{ from: location.pathname }}>
                Sign in
              </Link>
            </div>
          </>
        ) : inv.status !== "open" || full || !inv.nextNight ? (
          <p className="note" role="status">
            {!inv.nextNight ? "This season is over." : full ? "This league is full." : "This league isn't taking new players right now."} Ask the organizer if you'd like a
            spot.
          </p>
        ) : (
          <>
            <p className="muted small">Joining adds you to the roster. The organizer checks in who's there each session, and you'll get new partners every round.{inv.feeCents > 0 && " You can pay the season fee on the next page."}</p>
            <button
              type="button"
              className="btn primary"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                const { data } = await api<Res<{ id: string }>>("POST", `/api/leagues/invite/${encodeURIComponent(code)}/join`, {});
                setBusy(false);
                if (!data.ok) return setError(data.error);
                confetti();
                navigate(open, { replace: true, state: { justJoined: true } });
              }}
            >
              {busy ? "Joining…" : "Join the league now"}
            </button>
          </>
        )}
        <SponsorsSection sponsors={inv.sponsors} url={fileOf} />
      </div>
    </section>
  );
}

export function LeaguePage() {
  const { id = "" } = useParams();
  const { user, notify } = useSession();
  const navigate = useNavigate();
  const location = useLocation();
  const arrived = (location.state ?? {}) as { justJoined?: boolean; created?: boolean };
  const [welcome, setWelcome] = useState(!!arrived.justJoined);
  const [l, setL] = useState<LeagueDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [tab, setTab] = useState<"nights" | "standings" | "players">(arrived.created ? "players" : "nights");
  const base = `/api/leagues/${encodeURIComponent(id)}`;
  const load = useCallback(
    () =>
      api<Res<{ league: LeagueDetail }>>("GET", base).then(({ data }) => {
        if (!data.ok) return setError(data.error);
        setL(data.league);
      }),
    [base],
  );
  useEffect(() => {
    load();
  }, [load, user?.id]);
  // While a night is on, scores come in from everyone's phones: keep this page current.
  const live = !!l?.nights.some((n) => n.status === "live");
  useEffect(() => {
    if (!live) return;
    const refresh = () => {
      if (document.visibilityState === "visible") load().catch(() => {}); // offline for a moment: the next try catches up
    };
    const timer = setInterval(refresh, 15_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [live, load]);
  /** Sends a change, shows any error, and reloads. */
  const call = async <T,>(method: string, path: string, body: unknown = {}): Promise<Res<T>> => {
    const { data } = await api<Res<T>>(method, base + path, body);
    if (!data.ok) notify(data.error);
    await load();
    return data;
  };

  useTitle(error ? "Private league" : l?.id === id ? l.name : null);
  const feeAction: FeeAction = (userId, action) => call("POST", `/players/${encodeURIComponent(userId)}/fee`, { action });

  if (error)
    return (
      <section className="auth">
        <div className="card">
          <h1>Private league</h1>
          <p className="muted">{error}</p>
          <Link className="btn small ghost" to="/tournaments">‹ My events</Link>
        </div>
      </section>
    );
  if (!l) return <Loading />;
  const next = l.nights.find((n) => n.status === "live") ?? l.nights.find((n) => n.status === "planned");
  // Once play starts, sessions and scores matter more than the flyer: it moves below them.
  const underway = l.nights.some((n) => n.status !== "planned");
  const flyer = !editing && l.flyer && <FlyerCard flyer={l.flyer} event={l.name} url={leagueFileUrl} compact />;

  return (
    <section>
      <p className="small">
        <Link className="btn small ghost" to="/tournaments">‹ My events</Link>
      </p>
      {welcome && l.joined && (
        <div className="card league-welcome" role="status">
          <div>
            <p className="league-welcome-title">
              <span aria-hidden>🎉</span> You're in! Welcome to {l.name}.
            </p>
            <p className="small">
              {next ? (
                <>
                  {next.status === "live" ? "A session is on now" : `Your first session is ${nightLabel(next.date)}`}
                  {l.schedule ? ` · ${l.schedule}` : ""}
                  {where(l) ? ` · ${where(l)}` : ""}.
                </>
              ) : (
                "The organizer will add sessions soon."
              )}{" "}
              We emailed you the details.
            </p>
          </div>
          <button type="button" className="btn small ghost" onClick={() => setWelcome(false)}>
            Got it
          </button>
        </div>
      )}
      <MyLeagueFee l={l} base={base} reload={load} />
      <div className="page-head">
        <div>
          <h1>{l.name}</h1>
          <p className="muted">
            {[l.schedule, where(l)].filter(Boolean).join(" · ")}
            <br />
            {l.weeks} weeks from {nightLabel(l.startsOn)} · {l.courts} courts · <CountUp value={l.players} />/{l.maxPlayers} players
          </p>
          <p className="row gap wrap small">
            {l.joined && <span className="pill pill-ready">✓ You're in this league</span>}
            <span className="pill pill-format">{FORMATS[l.format.kind].name}</span>
            {l.fee.mine === "paid" && <span className="pill pill-ready">✓ Fee paid</span>}
            {l.canManage && <span className="pill">Organizer</span>}
            {l.status === "closed" && <span className="pill">Not taking new players</span>}
            {l.joined && next && next.status === "planned" && <span className="muted">Next session: {nightLabel(next.date)}</span>}
          </p>
        </div>
        <div className="row wrap">
          {l.canManage && !editing && (
            <button type="button" className="btn" onClick={() => setEditing(true)}>
              Edit league
            </button>
          )}
          {l.canManage && !editing && (
            <Link className="btn" to={`/leagues/${encodeURIComponent(l.id)}/promo`}>
              Flyer and sponsors
            </Link>
          )}
          {l.joined && (
            <button
              type="button"
              className="btn ghost"
              onClick={async () => {
                const money =
                  l.fee.mine !== "paid" ? "" : l.fee.refundOnLeave ? " Your fee will be refunded." : " The season has started, so your fee won't be refunded unless the organizer agrees.";
                if (!confirm(`Leave ${l.name}?${money} Your past games stay in the standings, but you'll need the invite link to come back.`)) return;
                const { data } = await api<Res<{ refundedCents: number; error: string | null }>>("POST", `${base}/leave`, {});
                if (!data.ok) return notify(data.error);
                notify(
                  data.error
                    ? `You left ${l.name}, but the refund didn't go through. Ask the organizer to refund you.`
                    : `You left ${l.name}${data.refundedCents ? `. ${formatMoney(data.refundedCents)} refunded` : ""}`,
                );
                navigate("/tournaments", { replace: true });
              }}
            >
              Leave league
            </button>
          )}
        </div>
      </div>

      {l.canManage && editing && (
        <EditLeague
          l={l}
          onCancel={() => setEditing(false)}
          onSaved={async () => {
            setEditing(false);
            notify("League updated");
            await load();
          }}
          onDelete={async () => {
            if (!confirm(`Delete ${l.name} and all its sessions and scores? This can't be undone.`)) return;
            const { data } = await api<Res>("DELETE", base, {});
            if (!data.ok) return notify(data.error);
            notify(`Deleted ${l.name}`);
            navigate("/tournaments", { replace: true });
          }}
          base={base}
        />
      )}

      {!underway && flyer}

      {!editing && <HowItWorks l={l} />}

      {l.canManage && !editing && <InviteCard l={l} base={base} onChange={load} highlight={!!arrived.created} />}

      {l.canManage && !editing && <LeagueFeeTotals l={l} act={feeAction} />}

      <div className="tabs sub" role="tablist">
        {(
          [
            ["nights", "Sessions"],
            ["standings", "Standings"],
            ["players", `Players (${l.roster.length})`],
          ] as const
        ).map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? "active" : ""} onClick={() => setTab(k)}>
            {label}
          </button>
        ))}
      </div>

      {tab === "nights" && <Nights l={l} me={user?.id} call={call} />}
      {tab === "standings" && <Standings l={l} me={user?.id} />}
      {tab === "players" && <Players l={l} call={call} feeAction={feeAction} />}

      {underway && flyer}
      <SponsorsSection sponsors={l.sponsors} url={leagueFileUrl} />
    </section>
  );
}

/** The organizer's share link: the only way players can join. */
function InviteCard({ l, base, onChange, highlight }: { l: LeagueDetail; base: string; onChange: () => Promise<unknown>; highlight: boolean }) {
  const { notify } = useSession();
  const [copied, setCopied] = useState(false);
  if (!l.inviteCode) return null;
  const url = `${window.location.origin}/leagues/join/${l.inviteCode}`;
  return (
    <div className={`card league-invite-card ${highlight ? "highlight" : ""}`}>
      <div>
        <strong>Invite players</strong>
        <p className="muted small">
          This league is private. Send this link to your players; it's the only way to join. {l.status === "closed" ? "Sign-ups are paused, so the link won't let anyone join until you reopen them." : ""}
        </p>
      </div>
      <div className="league-invite-link">
        <input readOnly value={url} aria-label="Invite link" onFocus={(e) => e.currentTarget.select()} />
        <button
          type="button"
          className="btn primary small"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(url);
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            } catch {
              notify("Couldn't copy. Select the link and copy it yourself.");
            }
          }}
        >
          {copied ? "Copied ✓" : "Copy link"}
        </button>
      </div>
      <div className="row wrap small">
        <button
          type="button"
          className="btn small ghost"
          onClick={async () => {
            const { data } = await api<Res>("PATCH", base, { status: l.status === "open" ? "closed" : "open" });
            if (!data.ok) return notify(data.error);
            notify(l.status === "open" ? "Sign-ups paused" : "Sign-ups reopened");
            await onChange();
          }}
        >
          {l.status === "open" ? "Pause sign-ups" : "Reopen sign-ups"}
        </button>
        <button
          type="button"
          className="btn small ghost"
          onClick={async () => {
            if (!confirm("Make a new invite link? The current link will stop working. Players already in the league stay in.")) return;
            const { data } = await api<Res>("POST", `${base}/invite/reset`, {});
            if (!data.ok) return notify(data.error);
            notify("New invite link ready. The old one no longer works.");
            await onChange();
          }}
        >
          Get a new link
        </button>
      </div>
    </div>
  );
}

function EditLeague({ l, base, onCancel, onSaved, onDelete }: { l: LeagueDetail; base: string; onCancel: () => void; onSaved: () => Promise<void>; onDelete: () => Promise<void> }) {
  const played = l.nights.some((n) => n.status !== "planned");
  return (
    <div className="league-edit">
      <h2>Edit league</h2>
      <LeagueForm
        initial={{
          name: l.name,
          venue: l.venue,
          city: l.city,
          state: l.state,
          days: l.days,
          time: l.time,
          period: l.period,
          format: l.format,
          startsOn: l.startsOn,
          weeks: l.weeks,
          courts: l.courts,
          roundsPerNight: l.roundsPerNight,
          gamesTo: l.gamesTo,
          maxPlayers: l.maxPlayers,
          countsForOrs: l.countsForOrs,
          feeCents: l.feeCents,
        }}
        formatLocked={played}
        scoringLocked={l.nights.some((n) => n.rounds.some((r) => r.games.some((g) => g.score)))}
        submitLabel="Save changes"
        busyLabel="Saving…"
        onCancel={onCancel}
        onSubmit={async (form) => {
          const { data } = await api<Res>("PATCH", base, form);
          if (!data.ok) return data.error;
          await onSaved();
          return null;
        }}
        after={
          <p className="muted small">
            {played
              ? "Sessions already played keep their dates; the rest move to match the days, first session and number of weeks. "
              : "Sessions fall on each chosen day, every week from the first session. "}
            To move a single session (a rainout or holiday), open it on the Sessions tab. Players are added and removed on the Players tab.
          </p>
        }
      />
      <p className="small">
        <button type="button" className="btn small ghost danger" onClick={onDelete}>
          Delete this league
        </button>
      </p>
    </div>
  );
}

type Call = <T>(method: string, path: string, body?: unknown) => Promise<Res<T>>;

/** "Week 3" for a once-a-week league; "Session 5 · Week 3" when it plays more often. */
function nightName(l: Pick<LeagueDetail, "days" | "startsOn">, n: Pick<LeagueNight, "week" | "date">) {
  return l.days.length > 1 ? `Session ${n.week} · Week ${weekOf(l.startsOn, n.date)}` : `Week ${n.week}`;
}

function Nights({ l, me, call }: { l: LeagueDetail; me?: string; call: Call }) {
  // Open the night that's on now (or next) by default.
  const current = l.nights.find((n) => n.status === "live") ?? l.nights.find((n) => n.status === "planned") ?? l.nights[l.nights.length - 1];
  const [open, setOpen] = useState<number | null>(current?.week ?? null);
  return (
    <div className="league-nights">
      {l.nights.map((n) => (
        <div key={n.week} className={`card league-night ${n.status}`}>
          <button type="button" className="league-night-head" aria-expanded={open === n.week} onClick={() => setOpen(open === n.week ? null : n.week)}>
            <strong>{nightName(l, n)}</strong>
            <span>{nightLabel(n.date)}</span>
            <span className={`pill ${n.status === "live" ? "pill-called" : n.status === "done" ? "pill-final" : ""}`}>
              {n.status === "live" ? "On now" : n.status === "done" ? "Done" : "Upcoming"}
            </span>
            <span className="chev" aria-hidden>
              {open === n.week ? "▾" : "▸"}
            </span>
          </button>
          {open === n.week && <NightBody l={l} n={n} me={me} call={call} />}
        </div>
      ))}
    </div>
  );
}

function NightBody({ l, n, me, call }: { l: LeagueDetail; n: LeagueNight; me?: string; call: Call }) {
  const [checkingIn, setCheckingIn] = useState(false);
  /** The round whose match-ups are being changed; one past the last means a new round. */
  const [editing, setEditing] = useState<number | null>(null);
  const [draft, setDraft] = useState<Matchup[]>([]);
  const scored = n.rounds.some((r) => r.games.some(isScored));
  const path = `/nights/${n.week}`;

  if (n.status === "planned" || checkingIn) {
    if (!l.canManage) return <p className="muted small">The organizer checks players in when the session starts. Then the match-ups show up here, and you can enter scores.</p>;
    return (
      <>
        {n.status === "planned" && !checkingIn && <MoveNight name={nightName(l, n)} n={n} save={(date) => call("PUT", `${path}/date`, { date })} />}
        <CheckIn l={l} initial={n.present.length ? n.present : l.roster.map((r) => r.userId)} onCancel={checkingIn ? () => setCheckingIn(false) : undefined} start={async (present) => {
      const out = await call("POST", `${path}/start`, { present });
      if (out.ok) setCheckingIn(false);
    }} />
      </>
    );
  }

  const name = (id: string) => l.names[id] ?? "Player";
  const team = (ids: string[]) => sortIds(l.names, ids).map(name).join(" & ");
  const kind = l.format.kind;
  const games = n.rounds.flatMap((r) => r.games);
  const waiting = games.filter((g) => g.pending).length;
  const needMe = games.filter((g) => canConfirm(g, me, false)).length;
  const canChange = l.canManage && n.status === "live";
  const size = kind === "fixed" ? 1 : sideSize(kind);
  // Fixed partners move as a pair, so a side is one team instead of two players.
  const side = (ids: string[]) => (kind === "fixed" ? [sortIds(l.names, ids).join("+")] : sortIds(l.names, ids));
  const lastRound = n.rounds.length - 1;
  const people = [...new Set([...n.present, ...l.roster.map((x) => x.userId)])];
  const sameTeam = (x: string[], y: string[]) => [...x].sort().join() === [...y].sort().join();
  const pairs = kind === "fixed" ? [...l.teams, ...games.flatMap((g) => [g.a, g.b]).filter((t, i, all) => !l.teams.some((x) => sameTeam(x, t)) && all.findIndex((x) => sameTeam(x, t)) === i)] : [];
  const options = (
    kind === "fixed"
      ? pairs.map((t) => ({ key: side(t)[0], label: team(t), here: t.every((p) => n.present.includes(p)) }))
      : people.map((p) => ({ key: p, label: name(p), here: n.present.includes(p) }))
  ).sort((x, y) => byName(x.label, y.label));
  const openRound = (ri: number) => {
    setDraft((n.rounds[ri]?.games ?? []).map((g, from) => ({ from, court: g.court, a: side(g.a), b: side(g.b), locked: isScored(g) })));
    setEditing(ri);
  };
  /** A new round starts from a random draw of who's here, for the organizer to change. */
  const openNewRound = () => {
    let drawn: LeagueGame[] = [];
    try {
      drawn = (
        kind === "singles"
          ? scheduleUnits(n.present.map((p) => [p]), l.courts, 1)
          : kind === "fixed"
            ? scheduleUnits(l.teams.filter((t) => t.every((p) => n.present.includes(p))), l.courts, 1)
            : scheduleNight(n.present, l.courts, 1)
      )[0].games;
    } catch {
      // Too few players here for a draw: start from an empty game.
    }
    setDraft(
      drawn.length
        ? drawn.map((g) => ({ from: null, court: g.court, a: side(g.a), b: side(g.b), locked: false }))
        : [{ from: null, court: 1, a: Array(size).fill(""), b: Array(size).fill(""), locked: false }],
    );
    setEditing(n.rounds.length);
  };
  const roundEditor = (ri: number) => (
    <MatchupEditor
      key={`edit-${ri}`}
      title={`Round ${ri + 1} match-ups`}
      hint={ri > lastRound ? "This is a random draw. Change anything you like, then save." : undefined}
      initial={draft}
      options={options}
      perSide={size}
      courts={l.courts}
      noun={kind === "fixed" ? "team" : "player"}
      onCancel={() => setEditing(null)}
      onRemove={
        ri <= lastRound && lastRound > 0 && !isRiverKind(kind) && !n.rounds[ri].games.some(isScored)
          ? async () => {
              if (!confirm(`Remove round ${ri + 1} and its match-ups?`)) return;
              const out = await call("DELETE", `${path}/rounds/${ri}`);
              if (out.ok) setEditing(null);
            }
          : undefined
      }
      onSave={async (rows) => {
        const ids = (x: string[]) => x.flatMap((k) => k.split("+"));
        const out = await call("PUT", `${path}/rounds/${ri}`, { games: rows.map((g) => ({ from: g.from, court: g.court, a: ids(g.a), b: ids(g.b) })) });
        if (out.ok) setEditing(null);
      }}
    />
  );
  return (
    <div className="league-rounds">
      {n.status === "live" && (
        <p className="small league-first-help">
          Who gets first choice?
          <HelpTip label="About first choice" title="First choice">
            <ul>
              <li>The team with first choice picks: serve first, or receive first.</li>
              <li>In Round 1 of the league&apos;s first session, it&apos;s a random draw.</li>
              <li>After that, it goes to the team more likely to win, going by confirmed scores in this league. If it&apos;s even, it&apos;s a random draw.</li>
            </ul>
          </HelpTip>
        </p>
      )}
      <p className="muted small">
        {n.present.length} players checked in.{" "}
        {n.status === "live" &&
          (l.canManage
            ? "Any checked-in player can enter a score. It counts once another player in the match, or you, confirms it. Scores you enter count right away."
            : "Anyone checked in can enter a score. It counts once another player in the match, or the organizer, confirms it.")}
      </p>
      {needMe > 0 && !l.canManage && (
        <p className="note league-waiting" role="status">
          {needMe === 1 ? "One of your matches has a score" : `${needMe} of your matches have scores`} for you to confirm.
        </p>
      )}
      {l.canManage && waiting > 0 && (
        <div className="note league-waiting" role="status">
          <span>
            {waiting === 1 ? "1 score is" : `${waiting} scores are`} waiting to be confirmed.
          </span>
          <button type="button" className="btn small" onClick={() => call("POST", `${path}/confirm-all`)}>
            {waiting === 1 ? "Confirm it" : `Confirm all ${waiting}`}
          </button>
        </div>
      )}
      {isRiverKind(l.format.kind) && <RiverStatus l={l} n={n} />}
      {l.format.kind === "team" && <TeamMatches l={l} n={n} me={me} call={call} path={path} />}
      {kind !== "team" && n.rounds.map((r, ri) => (
        <div key={ri} className="league-round">
          <div className="league-round-head">
            <h2>Round {ri + 1}</h2>
            {canChange && editing !== ri && r.games.some((g) => !isScored(g)) && (!isRiverKind(kind) || ri === lastRound) && (
              <button type="button" className="btn small ghost" aria-label={`Edit match-ups, round ${ri + 1}`} onClick={() => openRound(ri)}>
                Edit match-ups
              </button>
            )}
          </div>
          {editing === ri && roundEditor(ri)}
          {editing !== ri && r.games.map((g, gi) => (
            <GameRow
              key={gi}
              g={g}
              label={`Court ${g.court}`}
              a={team(g.a)}
              b={team(g.b)}
              idsA={sortIds(l.names, g.a)}
              idsB={sortIds(l.names, g.b)}
              {...scoring(l, n, g, me)}
              gamesTo={l.gamesTo}
              call={call}
              path={`${path}/rounds/${ri}/games/${gi}`}
            />
          ))}
          {editing !== ri && r.byes.length > 0 && <p className="muted small">Sitting out: <Names l={l} ids={sortIds(l.names, r.byes)} /></p>}
        </div>
      ))}
      {canChange && kind !== "team" && !isRiverKind(kind) && (
        editing === n.rounds.length ? (
          <div className="league-round">
            <div className="league-round-head">
              <h2>Round {n.rounds.length + 1}</h2>
            </div>
            {roundEditor(n.rounds.length)}
          </div>
        ) : (
          n.rounds.length < LEAGUE_LIMITS.roundsPerNight[1] && (
            <p>
              <button type="button" className="btn small ghost" onClick={openNewRound}>
                Add a round
              </button>
            </p>
          )
        )
      )}
      {l.canManage && (
        <div className="row wrap">
          {n.status === "live" ? (
            <button
              type="button"
              className="btn primary small"
              onClick={() => {
                if (waiting && !confirm(`${waiting === 1 ? "1 score isn't" : `${waiting} scores aren't`} confirmed yet, so ${waiting === 1 ? "it won't" : "they won't"} count until you or the players confirm ${waiting === 1 ? "it" : "them"}. Finish the session anyway?`)) return;
                void call("PUT", `${path}/status`, { status: "done" });
              }}
            >
              Finish session
            </button>
          ) : (
            <button type="button" className="btn small ghost" onClick={() => call("PUT", `${path}/status`, { status: "live" })}>
              Reopen session
            </button>
          )}
          {!scored && (
            <button type="button" className="btn small ghost" onClick={() => setCheckingIn(true)}>
              Change check-in and reshuffle
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** What this viewer can do with a game's score. The server checks the same rules. */
function scoring(l: LeagueDetail, n: LeagueNight, g: LeagueGame, me?: string) {
  const mine = !!me && [...g.a, ...g.b].includes(me);
  const checkedIn = mine || (!!me && n.present.includes(me));
  return {
    mine,
    canEdit: l.canManage || (n.status === "live" && !g.score && checkedIn && (!g.pending || mine || g.pending.by === me)),
    canOk: canConfirm(g, me, l.canManage),
    enteredBy: g.pending ? (g.pending.by === me ? "you" : (l.names[g.pending.by] ?? "a player")) : "",
  };
}

/** Organizers move one night that hasn't started: a rainout, a holiday. */
function MoveNight({ n, name, save }: { n: LeagueNight; name: string; save: (date: string) => Promise<Res> }) {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(n.date);
  if (!open)
    return (
      <p className="small">
        <button type="button" className="btn small ghost" onClick={() => setOpen(true)}>
          Move this session to another date
        </button>
      </p>
    );
  return (
    <form
      className="row wrap league-move"
      onSubmit={async (e) => {
        e.preventDefault();
        if ((await save(date)).ok) setOpen(false);
      }}
    >
      <label className="small">
        New date for {name.toLowerCase()}
        <input type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
      </label>
      <button type="submit" className="btn small primary">
        Move session
      </button>
      <button type="button" className="btn small ghost" onClick={() => setOpen(false)}>
        Cancel
      </button>
    </form>
  );
}

/** Team leagues: each match, its running score, and its games in order. */
function TeamMatches({ l, n, me, call, path }: { l: LeagueDetail; n: LeagueNight; me?: string; call: Call; path: string }) {
  const name = (id: string) => l.names[id] ?? "Player";
  const squad = (id: string) => l.squads.find((s) => s.id === id);
  const results = matchResults(n);
  const [lineup, setLineup] = useState<string | null>(null);
  const [rematch, setRematch] = useState(false);
  // A DreamBreaker's players take turns, so they stay in the order they were picked.
  const order = (g: LeagueGame, ids: string[]) => (g.match?.slot === "dreambreaker" ? ids : sortIds(l.names, ids));
  const side = (g: LeagueGame, ids: string[]) => order(g, ids).map(name).join(" & ");
  const sitting = n.rounds[0]?.byes ?? [];
  const locked = (m: { a: string; b: string }) => n.rounds.some((r) => r.games.some((g) => isScored(g) && g.match?.a === m.a && g.match?.b === m.b));
  if (rematch)
    return (
      <MatchupEditor
        title="Which teams meet"
        hint="New match-ups get a fair lineup. You can change who plays each game after you save."
        initial={results.map((m, from) => ({ from, court: m.court, a: [m.a], b: [m.b], locked: locked(m) }))}
        options={l.squads.map((s) => ({ key: s.id, label: s.name, here: s.players.some((p) => n.present.includes(p)) }))}
        perSide={1}
        courts={l.courts}
        noun="team"
        onCancel={() => setRematch(false)}
        onSave={async (rows) => {
          const out = await call("PUT", `${path}/matches`, { matches: rows.map((g) => ({ court: g.court, a: g.a[0], b: g.b[0] })) });
          if (out.ok) setRematch(false);
        }}
      />
    );
  return (
    <div className="team-matches">
      {l.canManage && n.status === "live" && results.some((m) => !locked(m)) && (
        <div>
          <button type="button" className="btn small ghost" onClick={() => setRematch(true)}>
            Edit match-ups
          </button>
        </div>
      )}
      {results.map((m) => {
        const games = n.rounds.flatMap((r, ri) => r.games.map((g, gi) => ({ g, ri, gi }))).filter(({ g }) => g.court === m.court && g.match?.a === m.a && g.match?.b === m.b);
        const [ta, tb] = [squad(m.a)?.name ?? "Team", squad(m.b)?.name ?? "Team"];
        return (
          <div key={`${m.a}-${m.b}-${m.court}`} className="card team-match">
            <div className="team-match-head">
              <strong className={m.winner === m.a ? "won" : ""}>{ta}</strong>
              <span className="team-match-score">
                {m.games[0]}–{m.games[1]}
              </span>
              <strong className={m.winner === m.b ? "won" : ""}>{tb}</strong>
              <span className="muted small">Court {m.court}</span>
            </div>
            <p className="muted small team-match-status">
              {m.winner ? `${m.winner === m.a ? ta : tb} win the match.` : m.tied ? "Tied." : games.some(({ g }) => g.match?.slot === "dreambreaker") ? "Tied: the DreamBreaker decides it." : "Games in order; enter each score when it's done."}
            </p>
            {games.map(({ g, ri, gi }) => {
              const key = `${ri}-${gi}`;
              return (
                <div key={key}>
                  <GameRow
                    g={g}
                    label={g.match ? SLOT_LABELS[g.match.slot] : ""}
                    a={side(g, g.a)}
                    b={side(g, g.b)}
                    idsA={order(g, g.a)}
                    idsB={order(g, g.b)}
                    {...scoring(l, n, g, me)}
                    gamesTo={g.match?.slot === "dreambreaker" ? DREAMBREAKER_TO : l.gamesTo}
                    call={call}
                    path={`${path}/rounds/${ri}/games/${gi}`}
                  />
                  {l.canManage && !isScored(g) && n.status !== "done" && (
                    <p className="small lineup-link">
                      {lineup === key ? null : (
                        <button type="button" className="btn small ghost" onClick={() => setLineup(key)}>
                          Change who plays
                        </button>
                      )}
                    </p>
                  )}
                  {lineup === key && g.match && (
                    <LineupEditor
                      g={g}
                      teamA={squad(g.match.a)}
                      teamB={squad(g.match.b)}
                      present={n.present}
                      name={name}
                      onCancel={() => setLineup(null)}
                      save={async (a, b) => {
                        const out = await call("PUT", `${path}/rounds/${ri}/games/${gi}/lineup`, { a, b });
                        if (out.ok) setLineup(null);
                      }}
                    />
                  )}
                </div>
              );
            })}
          </div>
        );
      })}
      {sitting.length > 0 && <p className="muted small">Not playing today: <Names l={l} ids={sortIds(l.names, sitting)} /></p>}
    </div>
  );
}

function LineupEditor({
  g,
  teamA,
  teamB,
  present,
  name,
  save,
  onCancel,
}: {
  g: LeagueGame;
  teamA?: Squad;
  teamB?: Squad;
  present: string[];
  name: (id: string) => string;
  save: (a: string[], b: string[]) => Promise<void>;
  onCancel: () => void;
}) {
  const [a, setA] = useState(g.a);
  const [b, setB] = useState(g.b);
  const size = g.match?.slot === "singles" ? 1 : g.match?.slot === "dreambreaker" ? 4 : 2;
  const side = (team: Squad | undefined, picked: string[], set: (x: string[]) => void) => {
    const options = team?.players ?? [];
    return (
      <fieldset className="lineup-side">
        <legend>{team?.name ?? "Team"}</legend>
        {Array.from({ length: Math.min(size, Math.max(options.length, 1)) }, (_, i) => (
          <select
            key={i}
            aria-label={`${team?.name ?? "Team"} player ${i + 1}`}
            value={picked[i] ?? ""}
            onChange={(e) => {
              const next = [...picked];
              next[i] = e.target.value;
              set(next.filter(Boolean));
            }}
          >
            <option value="">{g.match?.slot === "dreambreaker" && i > 0 ? "(no one)" : "Pick a player"}</option>
            {options.map((p) => (
              <option key={p} value={p} disabled={picked.includes(p) && picked[i] !== p}>
                {name(p)}
                {present.includes(p) ? "" : " (not checked in)"}
              </option>
            ))}
          </select>
        ))}
      </fieldset>
    );
  };
  return (
    <form
      className="card lineup-editor"
      onSubmit={async (e) => {
        e.preventDefault();
        await save(a, b);
      }}
    >
      <div className="lineup-sides">
        {side(teamA, a, setA)}
        {side(teamB, b, setB)}
      </div>
      <div className="row wrap">
        <button type="submit" className="btn small primary">
          Save lineup
        </button>
        <button type="button" className="btn small ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** Up and down the river: which round it's on, and who ended on top. */
function RiverStatus({ l, n }: { l: LeagueDetail; n: LeagueNight }) {
  const last = n.rounds[n.rounds.length - 1];
  const lastDone = !!last && last.games.every((g) => g.score);
  if (n.rounds.length >= l.roundsPerNight && lastDone) {
    const top = last.games.find((g) => g.court === 1);
    const kings = top?.score ? (top.score[0] > top.score[1] ? top.a : top.b) : [];
    return (
      <p className="note success small">
        👑 King of the Court: <Names l={l} ids={sortIds(l.names, kings)} sep=" & " />, winners on Court 1 in the last round.
      </p>
    );
  }
  return (
    <p className="note small">
      Round {n.rounds.length} of {l.roundsPerNight}.{" "}
      {l.format.kind === "split"
        ? "Winning pairs move up a court, losing pairs move down."
        : "Winners move up a court, losers move down."}{" "}
      The next round appears once every score is confirmed.
    </p>
  );
}

function CheckIn({ l, initial, start, onCancel }: { l: LeagueDetail; initial: string[]; start: (present: string[]) => Promise<void>; onCancel?: () => void }) {
  const [here, setHere] = useState<Set<string>>(() => new Set(initial.filter((id) => l.roster.some((r) => r.userId === id))));
  const [busy, setBusy] = useState(false);
  const kind = l.format.kind;
  const name = (id: string) => l.names[id] ?? "Player";
  const toggle = (ids: string[], on: boolean) => {
    const next = new Set(here);
    for (const id of ids) on ? next.add(id) : next.delete(id);
    setHere(next);
  };
  if (!l.roster.length) return <p className="muted small">No one has joined yet. Send players the invite link above, or add them on the Players tab.</p>;

  // What the night will look like with this check-in.
  let summary: string;
  let canStart: boolean;
  let rows: { key: string; ids: string[]; label: string }[];
  if (kind === "team") {
    const need = l.format.match.slots.some((x) => x !== "singles") ? 2 : 1;
    const ready = l.squads.filter((sq) => sq.players.filter((p) => here.has(p)).length >= need);
    const matches = Math.min(l.courts, Math.floor(ready.length / 2));
    summary = `${ready.length} team${ready.length === 1 ? "" : "s"} ready (${need}+ players each)` + (matches > 0 ? ` → ${matches} match${matches > 1 ? "es" : ""}.` : ". Need at least 2 teams.");
    canStart = matches > 0;
    rows = l.squads.flatMap((sq) => sq.players.map((p) => ({ key: p, ids: [p], label: `${name(p)} · ${sq.name}` })));
  } else if (kind === "fixed") {
    const teamsHere = l.teams.filter((t) => t.every((id) => here.has(id)));
    const games = Math.min(l.courts, Math.floor(teamsHere.length / 2));
    summary = `${teamsHere.length} team${teamsHere.length === 1 ? "" : "s"} checked in` + (games > 0 ? ` → ${games} game${games > 1 ? "s" : ""} per round.` : ". Need at least 2 teams.");
    canStart = games > 0;
    rows = l.teams.map((t) => ({ key: t.join("+"), ids: t, label: t.map(name).join(" & ") }));
  } else if (kind === "singles") {
    const games = Math.min(l.courts, Math.floor(here.size / 2));
    const sitting = here.size - games * 2;
    summary = `${here.size} checked in` + (games > 0 ? ` → ${games} singles game${games > 1 ? "s" : ""} per round${sitting ? `, ${sitting} sitting out each round (taking turns)` : ""}.` : ". Need at least 2.");
    canStart = games > 0;
    rows = l.roster.map((r) => ({ key: r.userId, ids: [r.userId], label: r.name }));
  } else if (kind === "ladder") {
    const groups = Math.floor(here.size / 4);
    const extra = here.size - groups * 4;
    const ok = groups >= 1 && groups <= l.courts && extra <= groups;
    summary =
      `${here.size} checked in` +
      (ok
        ? ` → ${groups} court${groups > 1 ? "s" : ""}${extra ? ` (${extra} of them with 5 players)` : ""}, filled in ladder order.`
        : groups < 1
          ? ". Need at least 4."
          : groups > l.courts
            ? `. That needs ${groups} courts and the league has ${l.courts}.`
            : `. Courts hold 4 or 5, so check in ${here.size - extra} or ${(groups + 1) * 4}.`);
    canStart = ok;
    const order = l.ladder ?? l.roster.map((r) => r.userId);
    rows = order.map((id, i) => ({ key: id, ids: [id], label: `${i + 1}. ${name(id)}` }));
  } else {
    const games = Math.min(l.courts, Math.floor(here.size / 4));
    const sitting = here.size - games * 4;
    summary = `${here.size} checked in` + (games > 0 ? ` → ${games} game${games > 1 ? "s" : ""} per round${sitting ? `, ${sitting} sitting out each round (taking turns)` : ""}.` : ". Need at least 4.");
    canStart = games > 0;
    rows = l.roster.map((r) => ({ key: r.userId, ids: [r.userId], label: r.name }));
  }
  const unpaired =
    kind === "fixed"
      ? l.roster.filter((r) => !l.teams.some((t) => t.includes(r.userId)))
      : kind === "team"
        ? l.roster.filter((r) => !l.squads.some((sq) => sq.players.includes(r.userId)))
        : [];
  const rounds = kind === "team" ? "Start session: build the matches" : kind === "ladder" ? "Start session" : isRiverKind(kind) ? `Start session: round 1 of ${l.roundsPerNight}` : `Start session: ${l.roundsPerNight} rounds`;

  return (
    <div className="league-checkin">
      <p className="small">
        <strong>Check in {kind === "fixed" ? "the teams" : "who's"} here.</strong> {summary}
      </p>
      <p className="muted small">
        {onCancel
          ? `Reshuffling makes new match-ups and replaces any you changed by hand. To add one late player, use ${kind === "team" ? "Change who plays" : "Edit match-ups"} instead.`
          : "Once you start the session, you can change the match-ups, and you and your players can enter scores."}
      </p>
      {(kind === "fixed" && !l.teams.length) || (kind === "team" && l.squads.length < 2) ? (
        <p className="note small">{kind === "team" ? "Make at least 2 teams on the Players tab first." : "No teams yet. Pair players into teams on the Players tab first."}</p>
      ) : (
        <>
          <div className="row gap wrap small">
            <button type="button" className="btn small ghost" onClick={() => setHere(new Set(rows.flatMap((r) => r.ids)))}>
              Everyone
            </button>
            <button type="button" className="btn small ghost" onClick={() => setHere(new Set())}>
              No one
            </button>
          </div>
          <ul className="league-checkin-list">
            {rows.map((r) => (
              <li key={r.key}>
                <label className="check-row">
                  <input type="checkbox" checked={r.ids.every((id) => here.has(id))} onChange={(e) => toggle(r.ids, e.target.checked)} /> {r.label}
                  {r.ids.some((id) => l.fees?.players[id]?.status === "due") && <span className="pill pill-unpaid">Unpaid</span>}
                </label>
              </li>
            ))}
          </ul>
        </>
      )}
      {unpaired.length > 0 && <p className="muted small">Not on a team yet, so not playing: <Names l={l} ids={unpaired.map((r) => r.userId)} /></p>}
      <div className="row">
        <button
          type="button"
          className="btn primary small"
          disabled={busy || !canStart}
          onClick={async () => {
            setBusy(true);
            await start(kind === "fixed" ? l.teams.filter((t) => t.every((id) => here.has(id))).flat() : [...here]);
            setBusy(false);
          }}
        >
          {busy ? "Building rounds…" : rounds}
        </button>
        {onCancel && (
          <button type="button" className="btn small ghost" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </div>
  );
}

/** Players' names in a row, each a link to their profile. */
function Names({ l, ids, sep = ", " }: { l: LeagueDetail; ids: string[]; sep?: string }) {
  return <PersonLinks people={ids.map((userId) => ({ userId, name: l.names[userId] ?? "Player" }))} sep={sep} />;
}

/**
 * "Ann B. & Ben C." that wraps between the two names, and inside one only if it's too long for the line.
 * With `ids` (in the same order as the names), each name links to that player's profile.
 */
function Side({ names, ids }: { names: string; ids?: string[] }) {
  const all = names.split(" & ");
  return all.map((n, i) => (
    <Fragment key={i}>
      <span className="league-name">
        {i > 0 && "& "}
        <PersonLink person={ids?.length === all.length ? { userId: ids[i] } : null}>{n}</PersonLink>
      </span>{" "}
    </Fragment>
  ));
}

function GameRow({
  g,
  label,
  a,
  b,
  idsA,
  idsB,
  mine,
  canEdit,
  canOk,
  enteredBy,
  gamesTo,
  call,
  path,
}: {
  g: LeagueGame;
  label: string;
  a: string;
  b: string;
  /** The players on each side, in the order their names show. */
  idsA: string[];
  idsB: string[];
  mine: boolean;
  /** Can enter or change this score. */
  canEdit: boolean;
  /** Can confirm the score that's waiting. */
  canOk: boolean;
  enteredBy: string;
  gamesTo: number;
  call: Call;
  path: string;
}) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sa, setSa] = useState("");
  const [sb, setSb] = useState("");
  const shown = g.score ?? g.pending?.score ?? null;
  const won = g.score ? (g.score[0] > g.score[1] ? "a" : "b") : null;
  // Sent along so a score never lands on a match-up the organizer just changed.
  const players = [...g.a, ...g.b];
  const send = async (method: string, to: string, body: object) => {
    setBusy(true);
    const out = await call(method, to, { ...body, players });
    setBusy(false);
    if (out.ok) setEditing(false);
  };
  const open = () => {
    setSa(shown ? String(shown[0]) : "");
    setSb(shown ? String(shown[1]) : "");
    setEditing(true);
  };
  return (
    <div className={`league-game ${mine ? "mine" : ""}`}>
      <span className="muted small league-court">{label}</span>
      {!editing && (
        <>
          <span className={`league-team ${won === "a" ? "won" : ""}`}><Side names={a} ids={idsA} /></span>
          <span className="league-score">
            {shown ? (
              <strong className={g.score ? "" : "unconfirmed"}>
                {shown[0]}–{shown[1]}
              </strong>
            ) : (
              <span className="muted">vs</span>
            )}
          </span>
          <span className={`league-team ${won === "b" ? "won" : ""}`}><Side names={b} ids={idsB} /></span>
        </>
      )}
      {canEdit && !editing && !g.pending && (
        <button type="button" className={`btn small ${g.score ? "ghost" : "primary"}`} aria-label={`${g.score ? "Edit" : "Enter"} score: ${a} vs ${b}`} title={`Games to ${gamesTo}`} onClick={open}>
          {g.score ? "Edit" : "Enter score"}
        </button>
      )}
      {g.first && !shown && !editing && (
        <p className="league-first small">
          {g.first === "wait" ? (
            <span className="muted">First choice: set once their Round 1 scores are confirmed</span>
          ) : (
            <>
              <span className="muted">First choice to serve or receive:</span> <strong>{g.first === "a" ? <Side names={a} ids={idsA} /> : <Side names={b} ids={idsB} />}</strong>
            </>
          )}
        </p>
      )}
      {editing && (
        <form
          className="league-score-form"
          onSubmit={(e) => {
            e.preventDefault();
            void send("PUT", path, { score: [Number(sa), Number(sb)] });
          }}
        >
          <label>
            <span><Side names={a} /></span>
            <input type="number" inputMode="numeric" min={0} max={99} required autoFocus value={sa} onChange={(e) => setSa(e.target.value)} />
          </label>
          <label>
            <span><Side names={b} /></span>
            <input type="number" inputMode="numeric" min={0} max={99} required value={sb} onChange={(e) => setSb(e.target.value)} />
          </label>
          <div className="row wrap">
            <button type="submit" className="btn small primary" disabled={busy}>
              Save score
            </button>
            {shown && (
              <button type="button" className="btn small ghost" disabled={busy} onClick={() => void send("PUT", path, { score: null })}>
                Clear score
              </button>
            )}
            <button type="button" className="btn small ghost" onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}
      {g.pending && !editing && (
        <div className="league-pending">
          <span className="pill pill-unpaid">Not confirmed</span>
          <span className="muted small">Entered by {canOk ? enteredBy : `${enteredBy.replace(/\.$/, "")}. Another player in the match or the organizer needs to confirm it.`}</span>
          {canOk && (
            <button type="button" className="btn small primary" disabled={busy} aria-label={`Confirm ${g.pending.score[0]}–${g.pending.score[1]}: ${a} vs ${b}`} onClick={() => void send("POST", `${path}/confirm`, { score: g.pending!.score })}>
              Confirm {g.pending.score[0]}–{g.pending.score[1]}
            </button>
          )}
          {canEdit && (
            <button type="button" className="btn small ghost" aria-label={`Change score: ${a} vs ${b}`} onClick={open}>
              Change
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function Standings({ l, me }: { l: LeagueDetail; me?: string }) {
  const kind = l.format.kind;
  const stats = new Map(l.standings.map((r) => [r.userId, r]));
  // Ladder: everyone, in ladder order, even before they've played.
  const rows =
    kind === "ladder" && l.ladder
      ? l.ladder.map((id) => stats.get(id) ?? { userId: id, name: l.names[id] ?? "Player", nights: 0, played: 0, wins: 0, losses: 0, pointsFor: 0, pointsAgainst: 0 })
      : l.standings;
  if (!rows.length) return <p className="muted">Standings show up once the first scores are in.</p>;
  if (kind === "team") return <TeamTable l={l} me={me} />;
  const pct = l.format.rankBy === "winPct" && kind !== "ladder";
  return (
    <div className="table-scroll" tabIndex={0} role="region" aria-label="Standings table">
      <table className="reg-table league-standings">
        <thead>
          <tr>
            <th>{kind === "ladder" ? "Rung" : "#"}</th>
            <th>{kind === "fixed" ? "Team" : "Player"}</th>
            <th title="Games won – lost">W–L</th>
            {pct && <th title="Share of games won">Win %</th>}
            <th title="Point difference">+/–</th>
            <th title="Points scored">Pts</th>
            <th>Sessions</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const diff = r.pointsFor - r.pointsAgainst;
            const mine = !!me && r.userId.split("+").includes(me);
            return (
              <tr key={r.userId} className={mine ? "me" : ""}>
                <td>{i + 1}</td>
                <td>
                  <Names l={l} ids={sortIds(l.names, r.userId.split("+"))} sep=" & " />
                </td>
                <td>
                  {r.wins}–{r.losses}
                </td>
                {pct && <td>{r.played ? `${Math.round((100 * r.wins) / r.played)}%` : "—"}</td>}
                <td>{diff > 0 ? `+${diff}` : diff}</td>
                <td>{r.pointsFor}</td>
                <td>{r.nights}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="muted small">
        {kind === "ladder"
          ? "Ladder order. After each session, the best player on each court moves up a court and the last player moves down. New players start at the bottom."
          : pct
            ? "Ranked by win percentage, then games won, then point difference."
            : "Ranked by games won, then point difference, then points scored."}
      </p>
    </div>
  );
}

function TeamTable({ l, me }: { l: LeagueDetail; me?: string }) {
  const myTeam = l.squads.find((s) => !!me && s.players.includes(me))?.id;
  return (
    <div className="table-scroll" tabIndex={0} role="region" aria-label="Standings table">
      <table className="reg-table league-standings">
        <thead>
          <tr>
            <th>#</th>
            <th>Team</th>
            <th title="Matches won – lost">Matches</th>
            <th title="Games won – lost">Games</th>
            <th title="Point difference">+/–</th>
            <th>Sessions</th>
          </tr>
        </thead>
        <tbody>
          {l.standings.map((r, i) => {
            const diff = r.pointsFor - r.pointsAgainst;
            return (
              <tr key={r.userId} className={r.userId === myTeam ? "me" : ""}>
                <td>{i + 1}</td>
                <td>{r.name}</td>
                <td>
                  {r.wins}–{r.losses}
                </td>
                <td>
                  {r.gamesWon ?? 0}–{r.gamesLost ?? 0}
                </td>
                <td>{diff > 0 ? `+${diff}` : diff}</td>
                <td>{r.nights}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="muted small">
        Ranked by {l.format.rankBy === "winPct" ? "share of matches won" : "matches won"}, then games won minus lost, then point difference.
      </p>
    </div>
  );
}

/** Team leagues: named teams, each with its players. */
function Squads({ l, call }: { l: LeagueDetail; call: Call }) {
  const { notify } = useSession();
  const [newName, setNewName] = useState("");
  const [adding, setAdding] = useState<Record<string, string>>({});
  const name = (id: string) => l.names[id] ?? "Player";
  const free = l.roster.filter((r) => !l.squads.some((s) => s.players.includes(r.userId)));
  const save = async (squads: Squad[], msg?: string) => {
    const out = await call("PUT", "/squads", { squads });
    if (out.ok && msg) notify(msg);
    return out.ok;
  };
  return (
    <div className="league-teams">
      <h3>Teams</h3>
      {!l.squads.length && <p className="muted small">No teams yet.{l.canManage ? " Name a team below, then add its players." : ""}</p>}
      <div className="squad-grid">
        {l.squads.map((sq) => (
          <div key={sq.id} className="card squad">
            <div className="row gap squad-head">
              <strong>{sq.name}</strong>
              <span className="muted small">{sq.players.length} player{sq.players.length === 1 ? "" : "s"}</span>
            </div>
            <ul className="league-roster">
              {sq.players.map((p) => (
                <li key={p}>
                  <PersonLink person={{ userId: p }}>{name(p)}</PersonLink>
                  {l.canManage && (
                    <button type="button" className="btn small ghost" onClick={() => save(l.squads.map((x) => (x.id === sq.id ? { ...x, players: x.players.filter((y) => y !== p) } : x)))}>
                      Take off
                    </button>
                  )}
                </li>
              ))}
            </ul>
            {l.canManage && free.length > 0 && (
              <form
                className="row wrap"
                onSubmit={async (e) => {
                  e.preventDefault();
                  const p = adding[sq.id];
                  if (!p) return;
                  if (await save(l.squads.map((x) => (x.id === sq.id ? { ...x, players: [...x.players, p] } : x)), `${name(p)} joined ${sq.name}`)) setAdding({ ...adding, [sq.id]: "" });
                }}
              >
                <select aria-label={`Add a player to ${sq.name}`} value={adding[sq.id] ?? ""} onChange={(e) => setAdding({ ...adding, [sq.id]: e.target.value })}>
                  <option value="">Add a player…</option>
                  {free.map((r) => (
                    <option key={r.userId} value={r.userId}>
                      {r.name}
                    </option>
                  ))}
                </select>
                <button type="submit" className="btn small" disabled={!adding[sq.id]}>
                  Add
                </button>
              </form>
            )}
            {l.canManage && (
              <p className="small">
                <button
                  type="button"
                  className="btn small ghost danger"
                  onClick={() => confirm(`Delete the team ${sq.name}? Its players stay in the league.`) && save(l.squads.filter((x) => x.id !== sq.id), `Deleted ${sq.name}`)}
                >
                  Delete team
                </button>
              </p>
            )}
          </div>
        ))}
      </div>
      {l.canManage && (
        <form
          className="row wrap"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await save([...l.squads, { id: "", name: newName.trim(), players: [] }], `Made the team ${newName.trim()}`)) setNewName("");
          }}
        >
          <input required maxLength={40} placeholder="New team name" aria-label="New team name" value={newName} onChange={(e) => setNewName(e.target.value)} />
          <button type="submit" className="btn small">
            Make team
          </button>
        </form>
      )}
      {free.length > 0 && <p className="muted small">Not on a team yet: <Names l={l} ids={free.map((r) => r.userId)} /></p>}
      {!l.canManage && <p className="muted small">The organizer sets the teams.</p>}
    </div>
  );
}

/** Fixed partners: the organizer pairs players into teams. */
function Teams({ l, call }: { l: LeagueDetail; call: Call }) {
  const { notify } = useSession();
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const name = (id: string) => l.names[id] ?? "Player";
  const unpaired = l.roster.filter((r) => !l.teams.some((t) => t.includes(r.userId)));
  const save = async (teams: string[][], msg: string) => {
    const out = await call("PUT", "/teams", { teams });
    if (out.ok) notify(msg);
    return out.ok;
  };
  return (
    <div className="league-teams">
      <h3>Teams</h3>
      {l.teams.length ? (
        <ul className="league-roster">
          {l.teams.map((t) => (
            <li key={t.join("+")}>
              <span>
                <Names l={l} ids={t} sep=" & " />
              </span>
              {l.canManage && (
                <button type="button" className="btn small ghost" onClick={() => save(l.teams.filter((x) => x !== t), "Team split up")}>
                  Split up
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted small">No teams yet.</p>
      )}
      {l.canManage && unpaired.length > 0 && (
        <>
          <p className="small">
            <strong>Not on a team ({unpaired.length}):</strong> <Names l={l} ids={unpaired.map((r) => r.userId)} />
          </p>
          {unpaired.length >= 2 && (
            <form
              className="row wrap"
              onSubmit={async (e) => {
                e.preventDefault();
                if (await save([...l.teams, [a, b]], `${sortIds(l.names, [a, b]).map(name).join(" & ")} are a team`)) {
                  setA("");
                  setB("");
                }
              }}
            >
              <select aria-label="First partner" required value={a} onChange={(e) => setA(e.target.value)}>
                <option value="">Pick a player</option>
                {unpaired.filter((r) => r.userId !== b).map((r) => (
                  <option key={r.userId} value={r.userId}>
                    {r.name}
                  </option>
                ))}
              </select>
              <span className="muted">&amp;</span>
              <select aria-label="Second partner" required value={b} onChange={(e) => setB(e.target.value)}>
                <option value="">Pick a partner</option>
                {unpaired.filter((r) => r.userId !== a).map((r) => (
                  <option key={r.userId} value={r.userId}>
                    {r.name}
                  </option>
                ))}
              </select>
              <button type="submit" className="btn small">
                Make team
              </button>
              <button
                type="button"
                className="btn small ghost"
                onClick={() => {
                  const ids = unpaired.map((r) => r.userId).sort(() => Math.random() - 0.5);
                  const pairs: string[][] = [];
                  for (let i = 0; i + 1 < ids.length; i += 2) pairs.push([ids[i], ids[i + 1]]);
                  save([...l.teams, ...pairs], `Paired ${pairs.length * 2} players at random`);
                }}
              >
                Pair the rest at random
              </button>
            </form>
          )}
        </>
      )}
      {!l.canManage && <p className="muted small">The organizer sets the teams.</p>}
    </div>
  );
}

function Players({ l, call, feeAction }: { l: LeagueDetail; call: Call; feeAction: FeeAction }) {
  /** A paid player being removed: the organizer picks whether they get their money back. */
  const [removing, setRemoving] = useState<string | null>(null);
  const remove = async (userId: string, refund: boolean) => {
    const out = await call<{ error?: string | null }>("DELETE", `/players/${encodeURIComponent(userId)}`, { refund });
    if (out.ok && out.error) notify(`Removed, but the refund didn't go through: ${out.error}`);
    setRemoving(null);
  };
  const { notify } = useSession();
  const [email, setEmail] = useState("");
  return (
    <div>
      {l.format.kind === "fixed" && <Teams l={l} call={call} />}
      {l.format.kind === "team" && <Squads l={l} call={call} />}
      {(l.format.kind === "fixed" || l.format.kind === "team") && <h3>Everyone in the league</h3>}
      {l.canManage && (
        <form
          className="row wrap"
          onSubmit={async (e) => {
            e.preventDefault();
            const out = await call<{ name: string }>("POST", "/players", { email });
            if (out.ok) {
              notify(`Added ${out.name} and emailed them the details.`);
              setEmail("");
            }
          }}
        >
          <input type="email" required placeholder="Player's account email" aria-label="Player's account email" value={email} onChange={(e) => setEmail(e.target.value)} />
          <button type="submit" className="btn small">
            Add player
          </button>
        </form>
      )}
      {l.roster.length ? (
        <ul className="league-roster">
          {l.roster.map((r) => (
            <li key={r.userId}>
              <Link className="btn small ghost" to={profilePath(r.userId)}>{r.name}</Link>
              {l.canManage && (
                <button type="button" className="btn small ghost danger" onClick={() => (l.fees?.players[r.userId]?.status === "paid" ? setRemoving(r.userId) : confirm(`Remove ${r.name} from ${l.name}?`) && remove(r.userId, false))}>
                  Remove
                </button>
              )}
              {removing === r.userId ? (
                <div className="league-player-fee" role="group" aria-label={`Remove ${r.name}`}>
                  <span className="small">They paid {formatMoney(l.fees?.players[r.userId]?.paidCents ?? 0)}.</span>
                  <button type="button" className="btn small" onClick={() => remove(r.userId, true)}>
                    Remove and refund
                  </button>
                  <button type="button" className="btn small ghost danger" onClick={() => remove(r.userId, false)}>
                    Remove, no refund
                  </button>
                  <button type="button" className="btn small ghost" onClick={() => setRemoving(null)}>
                    Cancel
                  </button>
                </div>
              ) : (
                <PlayerFee l={l} userId={r.userId} name={r.name} act={feeAction} />
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">No players yet.</p>
      )}
    </div>
  );
}
