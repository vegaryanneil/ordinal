import { Loading } from "../ui/Loading";
import { useCallback, useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "../nav";
import { api, useSession } from "../session";
import { formatMoney, type ClubBrand, type ClubDetail, type ClubInviteInfo, type ClubMember, type ClubPayouts, type ClubRole, type PendingClubInvite } from "../shared/api";
import { CLUB_COLORS, CLUB_ROLE_HELP, CLUB_ROLE_LABELS, CLUB_ROLES, clubInitials, textOn } from "../shared/clubs";
import { TournamentSections } from "./TournamentsPage";

// Clubs (organizations): start one, brand it, invite staff, and run its tournaments.

type Res<T> = ({ ok: true } & T) | { ok: false; error: string };

/** The club's mark: its initials on its colour. */
export function ClubBadge({ club, size = 40 }: { club: Pick<ClubBrand, "name" | "color">; size?: number }) {
  return (
    <span className="club-badge" style={{ background: club.color, color: textOn(club.color), width: size, height: size, fontSize: size * 0.4 }} aria-hidden>
      {clubInitials(club.name) || "?"}
    </span>
  );
}

/** Small "hosted by" chip for lists. */
export function ClubChip({ club }: { club: ClubBrand }) {
  return (
    <span className="club-chip">
      <span className="club-dot" style={{ background: club.color }} aria-hidden />
      {club.name}
    </span>
  );
}

function ColorPicker({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  return (
    <fieldset className="plain-fieldset">
      <legend>Club colour</legend>
      <div className="color-swatches">
        {CLUB_COLORS.map((c) => (
          <label key={c} className={`swatch ${value === c ? "on" : ""}`} style={{ background: c }} title={c}>
            <input type="radio" name="club-color" value={c} checked={value === c} onChange={() => onChange(c)} aria-label={`Colour ${c}`} />
          </label>
        ))}
        <label className="swatch custom" title="Pick any colour">
          <input type="color" value={value} onChange={(e) => onChange(e.target.value)} aria-label="Custom colour" />
        </label>
      </div>
      <span className="muted small">Shown on your club page and on every tournament the club hosts.</span>
    </fieldset>
  );
}

function BrandFields({ value, onChange }: { value: { name: string; tagline: string; color: string }; onChange: (v: { name: string; tagline: string; color: string }) => void }) {
  return (
    <>
      <label>
        Club name
        <input required minLength={2} maxLength={60} value={value.name} onChange={(e) => onChange({ ...value, name: e.target.value })} placeholder="e.g. Lakeside Pickleball Club" />
      </label>
      <label>
        Tagline <span className="muted small">(optional)</span>
        <input maxLength={120} value={value.tagline} onChange={(e) => onChange({ ...value, tagline: e.target.value })} placeholder="e.g. Open play every Saturday" />
      </label>
      <ColorPicker value={value.color} onChange={(color) => onChange({ ...value, color })} />
      <div className="club-preview">
        <ClubBadge club={{ name: value.name || "Club", color: value.color }} />
        <span>
          <strong>{value.name || "Your club"}</strong>
          {value.tagline && <span className="muted small"> · {value.tagline}</span>}
        </span>
      </div>
    </>
  );
}

function SignInFirst({ what }: { what: string }) {
  const location = useLocation();
  // A clear next step instead of a dead end: say why, and offer both ways in.
  return (
    <section className="card sign-in-first" aria-labelledby="sign-in-first">
      <h1 id="sign-in-first">Sign in to {what}</h1>
      <p className="muted">You need a free Ordinal account to {what}. It takes about a minute.</p>
      <div className="row gap wrap">
        <Link to="/signup" state={{ from: location.pathname }} className="btn primary">
          Create a free account
        </Link>
        <Link to="/login" state={{ from: location.pathname }} className="btn">
          Sign in
        </Link>
      </div>
    </section>
  );
}

/** /clubs/new */
export function NewClubPage() {
  const { user, refreshUser } = useSession();
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: "", tagline: "", color: CLUB_COLORS[0] });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (user === undefined) return <Loading />;
  if (!user) return <SignInFirst what="start a club" />;
  return (
    <section className="auth">
      <h1>Start a club</h1>
      <p className="muted">A club runs tournaments together. You&apos;ll be its admin, and you can invite directors and staff next.</p>
      <form
        className="card form"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          const { data } = await api<Res<{ club: ClubBrand }>>("POST", "/api/clubs", form);
          setBusy(false);
          if (!data.ok) return setError(data.error);
          await refreshUser();
          navigate(`/clubs/${data.club.slug}`, { replace: true });
        }}
      >
        <BrandFields value={form} onChange={setForm} />
        {error && <p className="note error" role="alert">{error}</p>}
        <button type="submit" className="btn primary" disabled={busy}>
          {busy ? "Creating…" : "Create club"}
        </button>
      </form>
    </section>
  );
}

/** /clubs/:slug: the club's public page, plus its admin tools for members. */
export function ClubPage() {
  const { slug = "" } = useParams();
  const { user, refreshUser, notify } = useSession();
  const navigate = useNavigate();
  const [club, setClub] = useState<ClubDetail | null>(null);
  const [follow, setFollow] = useState<{ following: boolean; followers: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const base = `/api/clubs/${encodeURIComponent(slug)}`;

  const load = useCallback(() => {
    api<Res<{ club: ClubDetail; follow: { following: boolean; followers: number } }>>("GET", base).then(({ data }) => {
      if (!data.ok) return setError(data.error);
      setClub(data.club);
      setFollow(data.follow);
    });
  }, [base]);
  const toggleFollow = async () => {
    const { data } = await api<Res<{ following: boolean; followers: number }>>("PUT", `${base}/follow`, { follow: !follow?.following });
    if (!data.ok) return notify(data.error);
    setFollow({ following: data.following, followers: data.followers });
    notify(data.following ? `Following ${club?.name}. We'll email you when it opens registration.` : `Unfollowed ${club?.name}`);
  };
  useEffect(load, [load, user?.id]);

  if (error) return <p className="empty">{error}</p>;
  if (!club) return <Loading />;
  const runs = club.myRole === "admin" || club.myRole === "director";

  return (
    <section>
      <div className="club-hero" style={{ borderLeftColor: club.color }}>
        <ClubBadge club={club} size={56} />
        <div>
          <h1>{club.name}</h1>
          {club.tagline && <p className="muted">{club.tagline}</p>}
          {club.myRole && <span className="pill">You: {CLUB_ROLE_LABELS[club.myRole]}</span>}
          {follow && (
            <p className="club-follow small">
              {user ? (
                <button type="button" className={`btn small ${follow.following ? "" : "primary"}`} aria-pressed={follow.following} onClick={toggleFollow}>
                  {follow.following ? "Following ✓" : "Follow club"}
                </button>
              ) : (
                <Link to="/login" state={{ from: `/clubs/${club.slug}` }} className="btn small">
                  Sign in to follow
                </Link>
              )}
              <span className="muted">
                {follow.followers} {follow.followers === 1 ? "follower" : "followers"} · followers get an email when registration opens
              </span>
            </p>
          )}
        </div>
        {runs && (
          <Link to={`/new?club=${encodeURIComponent(club.slug)}`} className="btn primary small club-hero-action">
            New tournament
          </Link>
        )}
      </div>

      {club.tournaments.length === 0 ? (
        <p className="empty">{runs ? "No tournaments yet. Create the club's first one." : "This club hasn't posted any tournaments yet."}</p>
      ) : (
        <TournamentSections list={club.tournaments} />
      )}

      {club.myRole === "admin" && <PayoutsCard slug={club.slug} name={club.name} />}
      {club.myRole === "admin" && (
        <BrandCard
          club={club}
          onSaved={(b) => {
            setClub({ ...club, ...b });
            refreshUser();
            notify("Club saved");
          }}
        />
      )}
      {club.members && (
        <MembersCard
          club={club}
          me={user?.id}
          onChange={(members) => setClub({ ...club, members })}
          onLeft={async () => {
            await refreshUser();
            notify(`You left ${club.name}`);
            navigate("/account", { replace: true });
          }}
        />
      )}
      {club.invites && <InvitesCard club={club} onChange={(invites) => setClub({ ...club, invites })} />}
    </section>
  );
}

function BrandCard({ club, onSaved }: { club: ClubDetail; onSaved: (b: ClubBrand) => void }) {
  const [form, setForm] = useState({ name: club.name, tagline: club.tagline, color: club.color });
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <h2 className="section-title">Branding</h2>
      <form
        className="card form"
        onSubmit={async (e) => {
          e.preventDefault();
          const { data } = await api<Res<{ club: ClubBrand }>>("PUT", `/api/clubs/${encodeURIComponent(club.slug)}`, form);
          if (!data.ok) return setError(data.error);
          setError(null);
          onSaved(data.club);
        }}
      >
        <BrandFields value={form} onChange={setForm} />
        {error && <p className="note error" role="alert">{error}</p>}
        <button type="submit" className="btn primary">
          Save
        </button>
      </form>
    </>
  );
}

function RoleHelp() {
  return (
    <ul className="muted small role-help">
      {CLUB_ROLES.map((r) => (
        <li key={r}>
          <strong>{CLUB_ROLE_LABELS[r]}</strong>: {CLUB_ROLE_HELP[r]}
        </li>
      ))}
    </ul>
  );
}

function MembersCard({ club, me, onChange, onLeft }: { club: ClubDetail; me?: string; onChange: (m: ClubMember[]) => void; onLeft: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const admin = club.myRole === "admin";
  const admins = club.members!.filter((m) => m.role === "admin").length;
  const call = async (method: "PUT" | "DELETE", userId: string, body: object = {}) => {
    const { data } = await api<Res<{ members: ClubMember[] }>>(method, `/api/clubs/${encodeURIComponent(club.slug)}/members/${encodeURIComponent(userId)}`, body);
    if (!data.ok) return setError(data.error), false;
    setError(null);
    onChange(data.members);
    return true;
  };
  return (
    <>
      <h2 className="section-title">
        Members <span className="muted section-count">{club.members!.length}</span>
      </h2>
      <div className="card form">
        <RoleHelp />
        <ul className="plain-list">
          {club.members!.map((m) => {
            const self = m.userId === me;
            const lastAdmin = m.role === "admin" && admins <= 1;
            return (
              <li key={m.userId} className="row director-row">
                <span>
                  <strong>{m.name}</strong> <span className="muted small">{m.email}</span>
                  {self && <span className="muted small"> (you)</span>}
                  <br />
                  {!admin || lastAdmin ? <span className="pill">{CLUB_ROLE_LABELS[m.role]}</span> : null}
                </span>
                <span className="row gap">
                  {admin && !lastAdmin && (
                    <select className="staff-role-select" aria-label={`Role for ${m.name}`} value={m.role} onChange={(e) => call("PUT", m.userId, { role: e.target.value })}>
                      {CLUB_ROLES.map((r) => (
                        <option key={r} value={r}>
                          {CLUB_ROLE_LABELS[r]}
                        </option>
                      ))}
                    </select>
                  )}
                  {(admin || self) && !lastAdmin && (
                    <button
                      type="button"
                      className="btn small ghost danger"
                      onClick={async () => {
                        if (!confirm(self ? `Leave ${club.name}? You'll lose access to its tournaments' tools.` : `Remove ${m.name} from ${club.name}?`)) return;
                        if ((await call("DELETE", m.userId)) && self) onLeft();
                      }}
                    >
                      {self ? "Leave" : "Remove"}
                    </button>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
        {error && <p className="note error" role="alert">{error}</p>}
      </div>
    </>
  );
}

function InvitesCard({ club, onChange }: { club: ClubDetail; onChange: (i: ClubInviteInfo[]) => void }) {
  const { mail } = useSession();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<ClubRole>("staff");
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState<{ email: string; url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const path = `/api/clubs/${encodeURIComponent(club.slug)}/invites`;
  return (
    <>
      <h2 className="section-title">Invite people</h2>
      <form
        className="card form"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          const { data } = await api<Res<{ invites: ClubInviteInfo[]; link: string | null }>>("POST", path, { email, role });
          setBusy(false);
          if (!data.ok) return setError(data.error);
          setError(null);
          setLink(data.link ? { email, url: data.link } : null);
          setEmail("");
          onChange(data.invites);
        }}
      >
        <div className="field-pair">
          <label>
            Email
            <input type="email" required maxLength={200} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" />
          </label>
          <label>
            Role
            <select value={role} onChange={(e) => setRole(e.target.value as ClubRole)}>
              {CLUB_ROLES.map((r) => (
                <option key={r} value={r}>
                  {CLUB_ROLE_LABELS[r]}
                </option>
              ))}
            </select>
          </label>
        </div>
        <span className="muted small">{CLUB_ROLE_HELP[role]}</span>
        {mail === "outbox" && (
          <span className="muted small">
            Test mode: invite emails go to the <Link to="/dev/mail">test inbox</Link>.
          </span>
        )}
        {error && <p className="note error" role="alert">{error}</p>}
        {link && (
          <div className="note">
            Email is off, so send {link.email} this link yourself:
            <div className="row gap invite-link">
              <input readOnly value={link.url} onFocus={(e) => e.target.select()} aria-label="Invite link" />
              <button type="button" className="btn small" onClick={() => navigator.clipboard?.writeText(link.url)}>
                Copy
              </button>
            </div>
          </div>
        )}
        <button type="submit" className="btn primary" disabled={busy}>
          {busy ? "Sending…" : "Send invite"}
        </button>
        {club.invites!.length > 0 && (
          <>
            <strong className="small">Waiting to accept</strong>
            <ul className="plain-list">
              {club.invites!.map((i) => (
                <li key={i.id} className="row director-row">
                  <span>
                    {i.email} <span className="pill">{CLUB_ROLE_LABELS[i.role]}</span>
                    <br />
                    <span className="muted small">Expires {new Date(i.expiresAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</span>
                  </span>
                  <button
                    type="button"
                    className="btn small ghost danger"
                    onClick={async () => {
                      const { data } = await api<Res<{ invites: ClubInviteInfo[] }>>("DELETE", `${path}/${encodeURIComponent(i.id)}`, {});
                      if (data.ok) onChange(data.invites);
                    }}
                  >
                    Cancel
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </form>
    </>
  );
}

/** /clubs/join/:token: the link in an invite email. */
export function ClubJoinPage() {
  const { token = "" } = useParams();
  const { user, refreshUser, notify } = useSession();
  const navigate = useNavigate();
  const [invite, setInvite] = useState<{ club: ClubBrand; role: ClubRole; email: string; matches: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const path = `/api/club-invites/${encodeURIComponent(token)}`;
  useEffect(() => {
    api<Res<{ invite: NonNullable<typeof invite> }>>("GET", path).then(({ data }) => (data.ok ? setInvite(data.invite) : setError(data.error)));
  }, [path, user?.id]);

  if (error && !invite) return <p className="empty">{error}</p>;
  if (!invite || user === undefined) return <Loading />;
  return (
    <section className="auth">
      <div className="card form club-invite">
        <div className="club-preview">
          <ClubBadge club={invite.club} size={48} />
          <span>
            <strong>{invite.club.name}</strong>
            {invite.club.tagline && <span className="muted small"> · {invite.club.tagline}</span>}
          </span>
        </div>
        <h1>Join as {CLUB_ROLE_LABELS[invite.role]}</h1>
        <p className="muted">{CLUB_ROLE_HELP[invite.role]}</p>
        {!user ? (
          <SignInFirst what={`accept (use ${invite.email})`} />
        ) : !invite.matches ? (
          <p className="note error">
            This invite is for {invite.email}, but you&apos;re signed in as {user.email}. Sign out and sign in with that email to accept it.
          </p>
        ) : (
          <>
            {error && <p className="note error" role="alert">{error}</p>}
            <button
              type="button"
              className="btn primary"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                const { data } = await api<Res<{ club: ClubBrand }>>("POST", `${path}/accept`, {});
                setBusy(false);
                if (!data.ok) return setError(data.error);
                await refreshUser();
                notify(`Welcome to ${data.club.name}`);
                navigate(`/clubs/${data.club.slug}`, { replace: true });
              }}
            >
              Accept invite
            </button>
          </>
        )}
      </div>
    </section>
  );
}

/** Account page: your clubs and invites waiting for you. */
export function MyClubsCard() {
  const { user, clubs, refreshUser, notify } = useSession();
  const [invites, setInvites] = useState<PendingClubInvite[]>([]);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    api<Res<{ invites: PendingClubInvite[] }>>("GET", "/api/clubs/mine").then(({ data }) => data.ok && setInvites(data.invites));
  }, []);
  useEffect(load, [load, user?.id]);
  const answer = async (i: PendingClubInvite, accept: boolean) => {
    const { data } = await api<Res<object>>(accept ? "POST" : "DELETE", `/api/club-invites/pending/${encodeURIComponent(i.id)}${accept ? "/accept" : ""}`, {});
    if (!data.ok) return setError(data.error);
    setError(null);
    load();
    if (accept) {
      await refreshUser();
      notify(`Welcome to ${i.club.name}`);
    }
  };
  return (
    <div className="card form">
      <h2>Clubs</h2>
      {invites.map((i) => (
        <div key={i.id} className="note row director-row">
          <span className="club-preview">
            <ClubBadge club={i.club} size={32} />
            <span>
              <strong>{i.club.name}</strong> invited you as {CLUB_ROLE_LABELS[i.role]}
            </span>
          </span>
          <span className="row gap">
            <button type="button" className="btn small primary" onClick={() => answer(i, true)}>
              Accept
            </button>
            <button type="button" className="btn small ghost" onClick={() => answer(i, false)}>
              Decline
            </button>
          </span>
        </div>
      ))}
      {error && <p className="note error" role="alert">{error}</p>}
      {clubs.length > 0 ? (
        <ul className="plain-list">
          {clubs.map((c) => (
            <li key={c.slug} className="club-preview">
              <ClubBadge club={c} size={32} />
              <span>
                <Link to={`/clubs/${c.slug}`}>{c.name}</Link> <span className="muted small">· {CLUB_ROLE_LABELS[c.role]}</span>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted small">Run tournaments with a club: invite directors and staff, and brand every event.</p>
      )}
      <Link to="/clubs/new" className="btn small">
        Start a club
      </Link>
    </div>
  );
}

const PAYOUT_PILL = { none: ["Not set up", "pill-ev-done"], incomplete: ["Setup not finished", "pill-ready"], ready: ["Ready", "pill-ev-live"] } as const;

/** Club admins: connect a Stripe account so entry fees go to the club. */
function PayoutsCard({ slug, name }: { slug: string; name: string }) {
  const [p, setP] = useState<ClubPayouts | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [params] = useSearchParams();
  const path = `/api/clubs/${encodeURIComponent(slug)}/payouts`;
  useEffect(() => {
    api<Res<{ payouts: ClubPayouts }>>("GET", path).then(({ data }) => (data.ok ? setP(data.payouts) : setError(data.error)));
  }, [path]);
  if (!p) return error ? <p className="note error">{error}</p> : null;

  const go = async (what: "onboard" | "dashboard") => {
    setBusy(true);
    const { data } = await api<Res<{ url: string | null }>>("POST", `${path}/${what}`, {});
    setBusy(false);
    if (!data.ok) return setError(data.error);
    if (data.url) window.location.assign(data.url);
  };
  const [label, cls] = PAYOUT_PILL[p.state];
  const fee = formatMoney(p.feeCents);
  return (
    <>
      <h2 className="section-title">Payouts</h2>
      <div className="card form payouts-card">
        <div className="row director-row">
          <span>
            <strong>Card payments go to {name}</strong>
            <br />
            <span className="muted small">
              {p.mode === "test" ? "Test mode: no real money moves." : "Through Stripe. Stripe pays out to the club's bank account on its own schedule."}
            </span>
          </span>
          <span className={`pill ${cls}`}>{label}</span>
        </div>
        {!p.available ? (
          <p className="muted small">Online payments aren&apos;t turned on for this site yet. Players can still pay at the desk.</p>
        ) : (
          <>
            {params.get("payouts") === "done" && p.state !== "ready" && (
              <p className="note">Stripe still needs a few details before the club can take payments. Continue setup to finish.</p>
            )}
            {params.get("payouts") === "retry" && <p className="note">That setup link expired. Continue setup to get a new one.</p>}
            {p.state !== "ready" && (
              <p className="muted small">Until this is done, players in the club&apos;s tournaments can&apos;t pay online. Directors can still take payments at the desk.</p>
            )}
            {p.state === "ready" && !p.payoutsEnabled && <p className="note">Payments work, but Stripe needs more details before it can send money to the bank.</p>}
            <p className="muted small">
              Ordinal&apos;s fee is {fee} per player for each tournament. It comes out of the first payment each player makes. Refunds come out of the
              club&apos;s balance. When a player gets money back, Ordinal gives back the same share of its fee.
            </p>
            {error && <p className="note error" role="alert">{error}</p>}
            <div className="row gap">
              {p.state !== "ready" && (
                <button type="button" className="btn primary" disabled={busy} onClick={() => go("onboard")}>
                  {p.state === "none" ? "Set up payouts with Stripe" : "Continue setup"}
                </button>
              )}
              {p.state !== "none" && p.mode === "stripe" && (
                <button type="button" className="btn" disabled={busy} onClick={() => go("dashboard")}>
                  Open Stripe dashboard
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </>
  );
}

/** /pay/test/connect/:slug: test-mode stand-in for Stripe's payout onboarding form. */
export function TestConnectPage() {
  const { slug = "" } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const back = params.get("return") ?? `/clubs/${slug}`;
  const safeBack = back.startsWith("/") && !back.startsWith("//") ? back : `/clubs/${slug}`;
  return (
    <section className="auth">
      <h1>Test payout setup</h1>
      <div className="card form">
        <p className="note">Development test mode. With Stripe set up, club admins fill in Stripe&apos;s form here (business details and a bank account). No real money moves.</p>
        {error && <p className="note error" role="alert">{error}</p>}
        <div className="row">
          <button
            type="button"
            className="btn primary"
            onClick={async () => {
              const { data } = await api<Res<object>>("POST", `/api/payments/test/connect/${encodeURIComponent(slug)}`, {});
              if (!data.ok) return setError(data.error);
              navigate(safeBack, { replace: true });
            }}
          >
            Finish test setup
          </button>
          <Link to={safeBack} className="btn ghost">
            Not now
          </Link>
        </div>
      </div>
    </section>
  );
}
