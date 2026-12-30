import { StepTrack } from "../ui/Steps";
import { confetti } from "../ui/confetti";
import { Loading } from "../ui/Loading";
import { PrizeLine } from "../ui/Prize";
import { LEGAL_PATHS } from "../shared/legal";
import { FlyerCard, SponsorsSection } from "../ui/promo";
import { SpotsLeft } from "../ui/SpotsLeft";
import { eventGroupOf, STANDARD_EVENTS } from "../shared/standardBrackets";
import { NameList } from "../ui/Ratings";
import { PersonLink } from "../ui/PlayerLink";
import { useCallback, useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "../nav";
import { formatMoney, SERVICE_FEE_LABEL, type MyEntry, type MyRegistration, type PublicDivision, type RatingsMe, type RegistrationOverview } from "../shared/api";
import { useVenueTime } from "../ui/venueTime";
import { todayAt } from "../shared/timezones";
import { genderNote, hasRules, playerProblem } from "../shared/eligibility";
import { EligibilityLine } from "../ui/Eligibility";
import { api, useStore } from "../store";
import { useSession } from "../session";
import { ConfirmEmailNote, useNeedsEmailConfirm } from "./AuthPages";
import { EmptyState, FollowEventButton } from "../ui/components";

/** Registration API for the tournament on screen. */
const useRegPath = () => `/api/tournaments/${encodeURIComponent(useStore().tid)}/registration`;
type Res<T = object> = ({ ok: true } & T) | { ok: false; error: string };

function timeLeft(at: number, now: number) {
  const ms = at - now;
  if (ms <= 0) return "expired";
  const h = Math.floor(ms / 3_600_000);
  if (h >= 24) return `${Math.floor(h / 24)}d ${h % 24}h left`;
  if (h >= 1) return `${h}h ${Math.floor((ms % 3_600_000) / 60_000)}m left`;
  return `${Math.max(1, Math.floor(ms / 60_000))}m left`;
}

/** Loads and refreshes this page's registration data. */
function useRegistration(signedIn: boolean) {
  const R = useRegPath();
  const [overview, setOverview] = useState<RegistrationOverview | null>(null);
  const [mine, setMine] = useState<MyRegistration | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    const [o, m] = await Promise.all([
      api<RegistrationOverview & { ok?: boolean; error?: string }>("GET", R),
      signedIn ? api<MyRegistration & { ok?: boolean }>("GET", `${R}/mine`) : Promise.resolve(null),
    ]);
    if (o.data.ok === false) setError(o.data.error ?? "Couldn't load registration.");
    else setOverview(o.data);
    setMine(m && m.data.ok !== false ? m.data : null);
  }, [signedIn]);
  useEffect(() => {
    reload();
  }, [reload]);
  return { overview, mine, error, reload };
}

export function RegisterPage() {
  const R = useRegPath();
  const { me, now, notify, refreshMe } = useStore();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const { overview, mine, error, reload } = useRegistration(!!me.user);
  const needsConfirm = useNeedsEmailConfirm();
  const [paying, setPaying] = useState(false);
  // Null until they choose: long lists start with just the divisions they can enter.
  const [fitChoice, setFitOnly] = useState<boolean | null>(null);
  // Your ratings and date of birth, to explain eligibility before you try (the server checks again).
  const { state } = useStore();
  const venue = useVenueTime();
  const [myFacts, setMyFacts] = useState<RatingsMe | null>(null);
  const loadFacts = () => api<RatingsMe & { ok: boolean }>("GET", "/api/ratings/me").then(({ data }) => data.ok && setMyFacts(data));
  useEffect(() => {
    if (!me.user) return setMyFacts(null);
    void loadFacts();
  }, [me.user?.id]);
  const problemFor = (d: PublicDivision): string | null => {
    if (!me.user || !myFacts || !hasRules(d.eligibility)) return null;
    const kind = d.teamSize === 2 ? "doubles" : "singles";
    return playerProblem(
      d.eligibility,
      { name: me.user.name, ors: myFacts[kind]?.rating ?? null, dupr: myFacts.dupr[kind], birthDate: myFacts.birthDate, gender: myFacts.gender },
      state.startDate ?? todayAt(venue.zone),
      true,
    );
  };
  const navigate = useNavigate();

  // Back from checkout. Stripe confirms payment by webhook, which can land a
  // moment after the redirect, so check a few times before giving up.
  const paidOrder = params.get("paid");
  const canceledOrder = params.get("canceled");
  useEffect(() => {
    if (canceledOrder) {
      notify("Payment canceled. Nothing was charged.");
      setParams({}, { replace: true });
    }
  }, [canceledOrder]);
  useEffect(() => {
    if (!paidOrder || !mine) return;
    const order = mine.orders.find((o) => o.id === paidOrder);
    if (order?.status === "paid") {
      notify("Payment received. Thanks!");
      setParams({}, { replace: true });
      refreshMe();
      return;
    }
    const t = setTimeout(reload, 1500);
    return () => clearTimeout(t);
  }, [paidOrder, mine]);

  if (error) return <EmptyState>{error}</EmptyState>;
  if (!overview) return <Loading label="Loading divisions…" />;
  const { settings } = overview;

  const pay = async () => {
    setPaying(true);
    const { data } = await api<Res<{ url: string }>>("POST", `${R}/checkout`, {});
    setPaying(false);
    if (!data.ok) return notify(data.error);
    // Stripe hosts its own page; the dev test page lives in this app.
    if (data.url.startsWith("/")) navigate(data.url);
    else window.location.assign(data.url);
  };

  const entered = (d: PublicDivision) => !!mine?.entries.some((e) => e.divisionId === d.id && e.state !== "withdrawn");
  const fits = overview.divisions.filter((d) => entered(d) || !problemFor(d));
  const fitOnly = !!me.user && (fitChoice ?? (overview.divisions.length > 8 && fits.length > 0));
  const shown = fitOnly ? fits : overview.divisions;
  const groups = [
    ...STANDARD_EVENTS.map((ev) => ({ key: ev.id, title: ev.name, divisions: shown.filter((d) => eventGroupOf(d.name)?.id === ev.id) })),
    { key: "other", title: "Other divisions", divisions: shown.filter((d) => !eventGroupOf(d.name)) },
  ].filter((g) => g.divisions.length > 0);
  const active = mine?.entries.filter((e) => e.state !== "withdrawn") ?? [];
  const past = mine?.entries.filter((e) => e.state === "withdrawn") ?? [];

  return (
    <section className="reg">
      <div className="page-head">
        <h1>Registration</h1>
        <span className={`pill ${settings.open ? "pill-ready" : "pill-final"}`}>{settings.open ? "Open" : "Closed"}</span>
      </div>
      {me.user && mine && (active.length > 0 || mine.owedCents > 0 || past.length > 0) && (
        <div className="card reg-mine">
          <h2>Your registrations</h2>
          {active.map((e) => (
            <MyEntryRow key={e.id} entry={e} division={overview.divisions.find((d) => d.id === e.divisionId)} now={now} onChange={reload} />
          ))}
          {mine.owedCents > 0 && (
            <div className="reg-owed">
              <ul>
                {mine.owed.map((o, i) => (
                  <li key={i}>
                    <span>{o.description}</span>
                    <span>{formatMoney(o.amountCents, mine.currency)}</span>
                  </li>
                ))}
                {mine.serviceFeeCents > 0 && (
                  <li>
                    <span>{SERVICE_FEE_LABEL}</span>
                    <span>{formatMoney(mine.serviceFeeCents, mine.currency)}</span>
                  </li>
                )}
                <li className="total">
                  <span>{overview.payments === "off" ? "Total due" : "Total if you pay online"}</span>
                  <span>{formatMoney(mine.owedCents + mine.serviceFeeCents, mine.currency)}</span>
                </li>
              </ul>
              {overview.payments === "off" ? (
                <p className="note">Online payment isn't available. Pay the director at check-in.</p>
              ) : (
                <button type="button" className="btn primary" disabled={paying} onClick={pay}>
                  {paying ? "Opening checkout…" : `Pay ${formatMoney(mine.owedCents + mine.serviceFeeCents, mine.currency)} now`}
                </button>
              )}
              {overview.payments === "test" && <p className="muted small">Test mode: no real money is taken.</p>}
            </div>
          )}
          {mine.orders.length > 0 && (
            <details className="reg-history">
              <summary>Payments ({mine.orders.length})</summary>
              <ul>
                {mine.orders.map((o) => (
                  <li key={o.id}>
                    <span>
                      {new Date(o.createdAt).toLocaleDateString()} · {o.items.map((i) => i.description).join(", ")}
                    </span>
                    <span>
                      {formatMoney(o.amountCents, mine.currency)} {o.status === "pending" ? "(not completed)" : ""}
                      {o.refundedCents > 0 && <span className="muted"> · {formatMoney(o.refundedCents, mine.currency)} refunded</span>}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {past.length > 0 && (
            <details className="reg-history">
              <summary>Withdrawn ({past.length})</summary>
              <ul>
                {past.map((e) => (
                  <li key={e.id}>
                    <span>{e.division}</span>
                    <span className="muted">{e.withdrawnReason}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}

      <dl className="reg-facts">
        <div>
          <dt>Cost</dt>
          <dd>
            {settings.entryFeeCents > 0 ? <>{formatMoney(settings.entryFeeCents, settings.currency)} per player, plus each division&apos;s fee.</> : "Each division's fee, per player."}
            {overview.serviceFeeCents > 0 && (settings.entryFeeCents > 0 || overview.divisions.some((d) => d.feeCents > 0)) && (
              <> Paying online adds Ordinal&apos;s {formatMoney(overview.serviceFeeCents, settings.currency)} service fee, once per tournament.</>
            )}
          </dd>
        </div>
        <div>
          <dt>Your spot</dt>
          <dd>Held for {settings.holdHours} hours, until your team is complete and paid.</dd>
        </div>
        <div>
          <dt>Refunds</dt>
          <dd>In full if you withdraw {settings.refundUntil ? <>by {venue.long(settings.refundUntil)}</> : "before brackets are drawn"}.</dd>
        </div>
      </dl>
      {settings.offerHours > 0 && (
        <details className="reg-more small">
          <summary>If a division is full</summary>
          <p className="muted">Join the waitlist. When a spot opens, the next team gets {settings.offerHours} hours to claim it.</p>
        </details>
      )}
      <p className="muted small reg-terms">
        Registering means you agree to the director&apos;s event rules and our <Link to={LEGAL_PATHS.terms}>Terms of Service</Link>.
      </p>

      {state.flyer && <FlyerCard flyer={state.flyer} event={state.name} compact />}

      {paidOrder && <p className="card note">Confirming your payment…</p>}

      {!me.user && settings.open && (
        <div className="card note">
          <p>Registration is open now. Sign in or create an account to save your spot.</p>
          <div className="row wrap">
            <Link className="btn small primary" to="/login" state={{ from: location.pathname }}>
              Sign in
            </Link>
            <Link className="btn small ghost" to="/signup" state={{ from: location.pathname }}>
              Create an account
            </Link>
          </div>
        </div>
      )}

      {settings.open && <ConfirmEmailNote />}

      <h2 className="section-title">Divisions</h2>
      {overview.divisions.length === 0 && <EmptyState>No divisions yet.</EmptyState>}
      {overview.divisions.length > 0 && me.user && (
        <label className="check-row reg-fit-only">
          <input type="checkbox" checked={fitOnly} onChange={(e) => setFitOnly(e.target.checked)} />
          <span>
            Only divisions I can enter, by my rating and age{" "}
            {fitOnly && fits.length < overview.divisions.length && (
              <span className="muted small">
                ({fits.length} of {overview.divisions.length})
              </span>
            )}
          </span>
        </label>
      )}
      {groups.map((g) => {
        const cards = (
          <div className="reg-divisions">
            {g.divisions.map((d) => (
              <DivisionCard
                key={d.id}
                division={d}
                currency={settings.currency}
                canRegister={settings.open && !!me.user && !needsConfirm && !mine?.entries.some((e) => e.divisionId === d.id && e.state !== "withdrawn")}
                registered={!!mine?.entries.some((e) => e.divisionId === d.id && e.state !== "withdrawn")}
                problem={problemFor(d)}
                heads={me.user && myFacts ? genderNote(d.eligibility?.gender, myFacts.gender) : null}
                needsPhone={!!myFacts && !myFacts.phone}
                onRegistered={() => {
                  reload();
                  void loadFacts();
                }}
              />
            ))}
          </div>
        );
        // A handful of divisions show as they are; dozens fold into one section per event.
        return groups.length === 1 || shown.length <= 8 ? (
          <div key={g.key}>
            {groups.length > 1 && <h3 className="reg-group-title">{g.title}</h3>}
            {cards}
          </div>
        ) : (
          <details key={g.key} className="reg-group" open={g.divisions.some((d) => mine?.entries.some((e) => e.divisionId === d.id && e.state !== "withdrawn"))}>
            <summary>
              <span className="reg-group-title">{g.title}</span>{" "}
              <span className="muted small">
                {g.divisions.length} {g.divisions.length === 1 ? "division" : "divisions"}
              </span>
            </summary>
            {cards}
          </details>
        );
      })}
      {fitOnly && shown.length === 0 && overview.divisions.length > 0 && (
        <p className="empty">No divisions match your rating and age. Uncheck the box to see them all, or check your ratings and birth date on your Account page.</p>
      )}

      {overview.needPartners.length > 0 && (
        <>
          <h2 className="section-title">Looking for a partner</h2>
          <p className="muted small">These players registered without a partner. Find them at the club, or ask them for their invite link.</p>
          <ul className="card reg-partners">
            {overview.needPartners.map((p, i) => (
              <li key={i}>
                <strong>
                  <PersonLink person={p}>{p.name}</PersonLink>
                </strong>{" "}
                <span className="muted">· {p.division}</span>
              </li>
            ))}
          </ul>
        </>
      )}

      <SponsorsSection sponsors={state.sponsors} />
    </section>
  );
}

function entryStatus(e: MyEntry, now: number): { label: string; cls: string; detail?: string } {
  if (e.state === "waitlisted" && e.offerExpiresAt)
    return {
      label: "Spot offered",
      cls: "pill-called",
      detail: `A spot opened and it's yours if you claim it: ${timeLeft(e.offerExpiresAt, now)}. If you don't, it goes to the next team on the waitlist.`,
    };
  if (e.state === "waitlisted") return { label: `Waitlist #${e.waitlistPosition}`, cls: "pill-awaiting_confirm", detail: "You'll get a spot if one opens. Nothing to pay until then." };
  if (e.confirmed) return { label: "Confirmed", cls: "pill-ready" };
  const missing: string[] = [];
  const partner = e.members.find((m) => m.role === "partner");
  if (partner && partner.status !== "accepted") missing.push(partner.status === "invited" ? "partner to accept" : "a partner");
  const unpaid = e.members.filter((m) => m.status === "accepted" && !m.paid).map((m) => m.name ?? "partner");
  if (unpaid.length) missing.push(`payment from ${unpaid.join(" and ")}`);
  return {
    label: "Spot held",
    cls: "pill-called",
    detail: `Waiting for ${missing.join(", ")}${e.holdExpiresAt ? ` · ${timeLeft(e.holdExpiresAt, now)}` : ""}`,
  };
}

function MyEntryRow({ entry: e, division, now, onChange }: { entry: MyEntry; division?: PublicDivision; now: number; onChange: () => void }) {
  const R = useRegPath();
  const { notify } = useStore();
  const [invite, setInvite] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [editing, setEditing] = useState(false);
  const status = entryStatus(e, now);
  const partner = e.members.find((m) => m.role === "partner");
  const venue = useVenueTime();
  const start = division && venue.start(division);
  const joined = e.members.filter((m) => m.status === "accepted");
  const steps = [
    { label: "Spot saved", done: true },
    ...(partner ? [{ label: "Partner in", done: partner.status === "accepted" }] : []),
    { label: "Paid", done: joined.length === e.members.length && joined.every((m) => m.paid) },
    { label: "All set", done: e.confirmed },
  ];

  const makeInvite = async () => {
    const { data } = await api<Res<{ inviteUrl: string; invitedByEmail: boolean }>>("POST", `${R}/entries/${e.id}/partner`, { email });
    if (!data.ok) return notify(data.error);
    if (data.invitedByEmail) notify(`Invite emailed to ${email.trim()}`);
    setInvite(window.location.origin + data.inviteUrl);
    setEditing(false);
    onChange();
  };
  const claim = async () => {
    const { data } = await api<Res<{ state: string }>>("POST", `${R}/entries/${e.id}/claim`, {});
    if (!data.ok) {
      notify(data.error);
      return onChange();
    }
    notify(`Spot claimed in ${e.division}.`);
    confetti();
    onChange();
  };
  const pass = async () => {
    if (!confirm(`Pass on the open spot in ${e.division}? You'll leave the waitlist and the spot goes to the next team.`)) return;
    const { data } = await api<Res<{ refundedCents: number }>>("POST", `${R}/entries/${e.id}/decline`, {});
    if (!data.ok) return notify(data.error);
    notify("Passed. The spot goes to the next team.");
    onChange();
  };
  const withdraw = async () => {
    if (!confirm(`Withdraw from ${e.division}?${e.members.length > 1 ? " Your partner will be withdrawn too." : ""}`)) return;
    const { data } = await api<Res<{ refundedCents: number; errors: string[] }>>("POST", `${R}/entries/${e.id}/withdraw`, {});
    if (!data.ok) return notify(data.error);
    notify(data.refundedCents > 0 ? `Withdrawn. ${formatMoney(data.refundedCents)} refunded.` : "Withdrawn.");
    if (data.errors.length) notify(`Some refunds need the director: ${data.errors[0]}`);
    onChange();
  };

  return (
    <div className="reg-entry">
      <div className="reg-entry-head">
        <strong>{e.division}</strong>
        <span className={`pill ${status.cls}`}>{status.label}</span>
      </div>
      <p className="small">
        {e.members.map((m, i) => (
          <span key={i}>
            {i > 0 && " / "}
            {m.status === "accepted" ? (
              <>
                <PersonLink person={m}>{m.name}</PersonLink> <span className={m.paid ? "ok" : "muted"}>{m.paid ? "✓ paid" : "· unpaid"}</span>
              </>
            ) : m.status === "invited" ? (
              <span className="muted">invited{m.inviteEmail ? ` (${m.inviteEmail})` : ""}</span>
            ) : (
              <span className="muted">partner needed</span>
            )}
          </span>
        ))}
      </p>
      {e.state === "active" && !e.confirmed && <StepTrack steps={steps} label={`Your ${e.division} sign-up`} />}
      {e.state === "active" && e.confirmed && (
        <p className="reg-set small">
          <strong>You&apos;re all set.</strong> {start ? `Play starts ${start}.` : "Your director will post start times."}
        </p>
      )}
      {status.detail && <p className={e.offerExpiresAt ? "reg-offer small" : "muted small"}>{status.detail}</p>}
      {e.offerExpiresAt && (
        <div className="row">
          <button type="button" className="btn small primary" onClick={claim}>
            Claim my spot now
          </button>
          <button type="button" className="btn small ghost" onClick={pass}>
            Pass
          </button>
        </div>
      )}
      {invite && (
        <div className="reg-invite">
          <span className="small">Send this link to your partner. It works once.</span>
          <div className="row">
            <input readOnly value={invite} onFocus={(ev) => ev.target.select()} aria-label="Invite link" />
            <button
              type="button"
              className="btn small"
              onClick={() => navigator.clipboard?.writeText(invite).then(() => notify("Link copied"), () => notify("Select the link and copy it"))}
            >
              Copy
            </button>
          </div>
        </div>
      )}
      <div className="row">
        {e.isCaptain && partner && partner.status !== "accepted" && !editing && (
          <button type="button" className="btn small" onClick={() => setEditing(true)}>
            {partner.status === "invited" ? "New invite link" : "Invite a partner"}
          </button>
        )}
        {!e.offerExpiresAt && (
          <button type="button" className="btn small ghost" onClick={withdraw}>
            {e.state === "waitlisted" ? "Leave waitlist" : "Withdraw"}
          </button>
        )}
      </div>
      {editing && (
        <form
          className="row"
          onSubmit={(ev) => {
            ev.preventDefault();
            makeInvite();
          }}
        >
          <input type="email" placeholder="Partner's email (optional, for your records)" value={email} onChange={(ev) => setEmail(ev.target.value)} />
          <button type="submit" className="btn small primary">
            Get link
          </button>
          <button type="button" className="btn small ghost" onClick={() => setEditing(false)}>
            Cancel
          </button>
        </form>
      )}
    </div>
  );
}

/** Mobile number for event day, asked once when a player has none on file. */
function PhoneField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <label>
      Mobile number
      <input type="tel" inputMode="tel" autoComplete="tel" required value={value} onChange={(e) => onChange(e.target.value)} placeholder="(555) 123-4567" />
      <span className="muted small">
        The director of this tournament will see it, so they can reach you on event day. We won&apos;t text you unless you turn on texts. It&apos;s saved to your
        account.
      </span>
    </label>
  );
}

function DivisionCard({
  division: d,
  currency,
  canRegister,
  registered,
  problem,
  heads,
  needsPhone,
  onRegistered,
}: {
  division: PublicDivision;
  currency: string;
  canRegister: boolean;
  registered: boolean;
  /** Why you can't play this division (eligibility), if you can't. */
  problem: string | null;
  /** A heads-up that never blocks: e.g. a women's division when your account says male. */
  heads?: string | null;
  /** No mobile number on file yet: ask for one (directors need email and phone for every player). */
  needsPhone?: boolean;
  onRegistered: () => void;
}) {
  const R = useRegPath();
  const venue = useVenueTime();
  const { notify } = useStore();
  const [open, setOpen] = useState(false);
  const [partnerMode, setPartnerMode] = useState<"invite" | "later" | "looking">("invite");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);
  const [emailed, setEmailed] = useState<string | null>(null);
  const [understood, setUnderstood] = useState(false);
  const [phone, setPhone] = useState("");
  const full = d.spotsLeft === 0;

  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    setBusy(true);
    const { data } = await api<Res<{ state: string; inviteUrl: string | null; invitedByEmail: boolean }>>("POST", `${R}/register`, {
      divisionId: d.id,
      partnerEmail: d.teamSize === 2 && partnerMode === "invite" ? email : undefined,
      lookingForPartner: partnerMode === "looking",
      phone: needsPhone ? phone : undefined,
    });
    setBusy(false);
    if (!data.ok) return notify(data.error);
    notify(data.state === "waitlisted" ? `You're on the ${d.name} waitlist` : `Registered for ${d.name}`);
    if (data.state !== "waitlisted") confetti();
    setEmailed(data.invitedByEmail ? email.trim() : null);
    if (data.inviteUrl) setInviteUrl(window.location.origin + data.inviteUrl);
    else setOpen(false);
    onRegistered();
  };

  return (
    <div className="card reg-division">
      <div className="reg-entry-head">
        <div>
          <h3>{d.name}</h3>
          <p className="muted small">
            {d.teamSize === 2 ? "Doubles" : "Singles"} · {d.formatLabel}
            {venue.start(d) && <> · {venue.start(d)}</>}
          </p>
        </div>
        <div className="reg-fee">
          <strong>{d.feeCents ? formatMoney(d.feeCents, currency) : "Free"}</strong>
          {d.teamSize === 2 && d.feeCents > 0 && <span className="muted small">per player</span>}
          <FollowEventButton eventId={d.followId} name={d.name} compact />
        </div>
      </div>
      <EligibilityLine rules={d.eligibility} />
      <PrizeLine prize={d.prize} currency={currency} drawn={d.status === "drawn"} />
      <div className="reg-capacity" role="img" aria-label={`${d.teams.length} of ${d.maxTeams} spots taken`}>
        <div style={{ width: `${Math.min(100, (d.teams.length / d.maxTeams) * 100)}%` }} />
      </div>
      <p className="small">
        {d.status === "drawn" ? (
          <>
            Bracket drawn{" "}
            <Link className="btn small ghost" to={`/events/${d.eventId}`}>
              View bracket
            </Link>
          </>
        ) : d.status === "closed" ? (
          "Registration closed"
        ) : full ? (
          <>
            Full · {d.waitlist} on waitlist
            {d.offered > 0 && <> · {d.offered === 1 ? "1 open spot is" : `${d.offered} open spots are`} being offered to the waitlist</>}
          </>
        ) : (
          <>
            <SpotsLeft left={d.spotsLeft} of={d.maxTeams} />
          </>
        )}
      </p>
      {d.teams.length > 0 && (
        <details>
          <summary className="small">
            {d.teams.length} {d.teamSize === 2 ? (d.teams.length === 1 ? "team" : "teams") : d.teams.length === 1 ? "player" : "players"} ({d.teams.filter((t) => t.confirmed).length} confirmed)
          </summary>
          <ul className="reg-teams">
            {d.teams.map((t, i) => (
              <li key={i}>
                <NameList names={t.names} people={t.people} ratings={t.ratings} sep=" / " kind={d.teamSize === 2 ? "doubles" : "singles"} />
                {t.needsPartner && <span className="muted"> / partner TBD</span>}
                {t.confirmed && <span className="ok"> ✓</span>}
              </li>
            ))}
          </ul>
        </details>
      )}
      {registered && <p className="small ok">You're registered</p>}
      {canRegister && d.status === "open" && problem && (
        <p className="note elig-problem small">
          {problem}{" "}
          {/Account page/.test(problem) && (
            <a className="btn small ghost" href="/account">
              Go to Account
            </a>
          )}
        </p>
      )}
      {canRegister && d.status === "open" && !problem && heads && !open && <p className="note heads-up small">{heads}</p>}
      {canRegister && d.status === "open" && !open && !problem && (
        <button type="button" className="btn primary" onClick={() => setOpen(true)}>
          {full ? "Join the waitlist now" : "Register now"}
        </button>
      )}
      {open && !inviteUrl && (
        <form className="form" onSubmit={submit}>
          {d.teamSize === 2 && (
            <fieldset className="reg-partner">
              <legend>Partner</legend>
              <label className="toggle">
                <input type="radio" checked={partnerMode === "invite"} onChange={() => setPartnerMode("invite")} /> I have a partner. Give me an invite link for them.
              </label>
              {partnerMode === "invite" && (
                <input type="email" placeholder="Partner's email (optional)" value={email} onChange={(ev) => setEmail(ev.target.value)} aria-label="Partner's email" />
              )}
              <label className="toggle">
                <input type="radio" checked={partnerMode === "looking"} onChange={() => setPartnerMode("looking")} /> I need a partner. List me as looking.
              </label>
              <label className="toggle">
                <input type="radio" checked={partnerMode === "later"} onChange={() => setPartnerMode("later")} /> I'll add my partner later.
              </label>
            </fieldset>
          )}
          {needsPhone && <PhoneField value={phone} onChange={setPhone} />}
          {heads && (
            <div className="note heads-up small">
              <p>{heads}</p>
              <label className="toggle">
                <input type="checkbox" checked={understood} onChange={(ev) => setUnderstood(ev.target.checked)} required /> Yes, sign me up for {d.name}
              </label>
            </div>
          )}
          {full && <p className="note">This division is full. You'll join the waitlist and won't be charged unless a spot opens.</p>}
          <div className="row">
            <button type="submit" className="btn primary" disabled={busy || (!!heads && !understood)}>
              {busy ? "Registering…" : full ? "Join the waitlist now" : "Save my spot"}
            </button>
            <button type="button" className="btn ghost" onClick={() => setOpen(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}
      {inviteUrl && (
        <div className="reg-invite">
          <span className="small">
            {emailed ? (
              <>
                <strong>We emailed the invite to {emailed}.</strong> You can also send them this link. They sign in, accept, and pay their share.
              </>
            ) : (
              <>
                <strong>Send this link to your partner.</strong> They sign in, accept, and pay their share.
              </>
            )}
          </span>
          <div className="row">
            <input readOnly value={inviteUrl} onFocus={(ev) => ev.target.select()} aria-label="Invite link" />
            <button type="button" className="btn small" onClick={() => navigator.clipboard?.writeText(inviteUrl).then(() => notify("Link copied"))}>
              Copy
            </button>
          </div>
          <button
            type="button"
            className="btn small ghost"
            onClick={() => {
              setInviteUrl(null);
              setOpen(false);
            }}
          >
            Done
          </button>
        </div>
      )}
    </div>
  );
}

// ---- Partner invite ---------------------------------------------------------

export function InvitePage() {
  const needsConfirm = useNeedsEmailConfirm();
  const { token = "" } = useParams();
  // Site-wide page (the link doesn't say which tournament); the invite does.
  const { user, notify } = useSession();
  const navigate = useNavigate();
  const location = useLocation();
  const [info, setInfo] = useState<{
    tournamentId: string;
    tournamentName?: string;
    division: string;
    captain: string | null;
    feeCents: number;
    entryFeeCents: number;
    serviceFeeCents: number;
    waitlisted: boolean;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [needsPhone, setNeedsPhone] = useState(false);
  const [phone, setPhone] = useState("");
  useEffect(() => {
    if (user) void api<RatingsMe & { ok: boolean }>("GET", "/api/ratings/me").then(({ data }) => setNeedsPhone(data.ok && !data.phone));
  }, [user?.id]);

  useEffect(() => {
    api<Res<{ invite: NonNullable<typeof info> }>>("GET", `/api/invites/${encodeURIComponent(token)}`).then(({ data }) =>
      data.ok ? setInfo(data.invite) : setError(data.error),
    );
  }, [token]);

  if (error) return <EmptyState>{error}</EmptyState>;
  if (!info) return <Loading />;

  const respond = async (action: "accept" | "decline") => {
    const { data } = await api<Res>("POST", `/api/invites/${encodeURIComponent(token)}`, action === "accept" && needsPhone ? { action, phone } : { action });
    if (!data.ok) return action === "accept" && needsPhone ? notify(data.error) : setError(data.error);
    const register = `/t/${encodeURIComponent(info.tournamentId)}/register`;
    if (action === "accept") confetti();
    notify(action === "accept" ? `You've joined ${info.captain ?? "your partner"}'s team` : "Invite declined", register);
    navigate(register, { replace: true });
  };

  return (
    <section className="auth">
      <h1>Team invite</h1>
      <div className="card form">
        <p>
          <strong>{info.captain ?? "A player"}</strong> invited you to play <strong>{info.division}</strong>
          {info.tournamentName && (
            <>
              {" "}
              at <strong>{info.tournamentName}</strong>
            </>
          )}{" "}
          with them.
        </p>
        {(info.feeCents > 0 || info.entryFeeCents > 0) && (
          <p className="muted small">
            You pay after you accept: {info.feeCents > 0 ? `${formatMoney(info.feeCents)} for this division` : "no division fee"}
            {info.entryFeeCents > 0 && `, plus the ${formatMoney(info.entryFeeCents)} tournament entry fee if you haven't paid it already`}.
            {info.serviceFeeCents > 0 && ` Paying online adds a ${formatMoney(info.serviceFeeCents)} service fee, once per tournament.`}
          </p>
        )}
        {info.waitlisted && <p className="note">This team is on the waitlist. You won't be charged unless it gets a spot.</p>}
        <ConfirmEmailNote action="join this team" />
        {user && needsPhone && <PhoneField value={phone} onChange={setPhone} />}
        {user ? (
          <div className="row">
            <button type="button" className="btn primary" onClick={() => respond("accept")} disabled={needsConfirm || (needsPhone && !phone.trim())}>
              Accept as {user.name}
            </button>
            <button type="button" className="btn ghost" onClick={() => respond("decline")}>
              Decline
            </button>
          </div>
        ) : (
          <p>
            <Link className="btn primary" to="/login" state={{ from: location.pathname }}>
              Sign in to accept
            </Link>{" "}
            <Link className="btn ghost" to="/signup" state={{ from: location.pathname }}>
              Create an account
            </Link>
          </p>
        )}
      </div>
    </section>
  );
}

// ---- Test-mode payment page (development only) -----------------------------

export function TestPayPage() {
  const { orderId = "" } = useParams();
  const navigate = useNavigate();
  const [order, setOrder] = useState<{
    returnTo: string;
    status: string;
    amountCents: number;
    currency: string;
    items: { description: string; amountCents: number }[];
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<Res<{ order: NonNullable<typeof order> }>>("GET", `/api/payments/test/${encodeURIComponent(orderId)}`).then(({ data }) =>
      data.ok ? setOrder(data.order) : setError(data.error),
    );
  }, [orderId]);

  if (error) return <EmptyState>{error}</EmptyState>;
  if (!order) return <Loading />;

  const act = async (action: "pay" | "cancel") => {
    setBusy(true);
    const { data } = await api<Res>("POST", `/api/payments/test/${encodeURIComponent(orderId)}`, { action });
    setBusy(false);
    if (!data.ok) return setError(data.error);
    navigate(`${order.returnTo}?${action === "pay" ? "paid" : "canceled"}=${orderId}`, { replace: true });
  };

  return (
    <section className="auth">
      <h1>Test checkout</h1>
      <div className="card form">
        <p className="note">Development test mode. No card is needed and no money moves. With Stripe set up, players see Stripe's checkout page here.</p>
        <ul className="reg-owed-list">
          {order.items.map((i, k) => (
            <li key={k}>
              <span>{i.description}</span>
              <span>{formatMoney(i.amountCents, order.currency)}</span>
            </li>
          ))}
          <li className="total">
            <span>Total</span>
            <span>{formatMoney(order.amountCents, order.currency)}</span>
          </li>
        </ul>
        {order.status !== "pending" ? (
          <p>This order is {order.status}.</p>
        ) : (
          <div className="row">
            <button type="button" className="btn primary" disabled={busy} onClick={() => act("pay")}>
              Complete test payment
            </button>
            <button type="button" className="btn ghost" disabled={busy} onClick={() => act("cancel")}>
              Cancel
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
