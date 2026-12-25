import { useTitle } from "../title";
import { Loading } from "../ui/Loading";
import { useCallback, useEffect, useRef, useState } from "react";
import { isLocalPath, Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from "../nav";
import { api, useSession } from "../session";
import { formatMoney, type ClubBrand, type ClubDetail, type ClubInviteInfo, type ClubMember, type ClubPayouts, type ClubRole, type PendingClubInvite } from "../shared/api";
import { CLUB_COLORS, CLUB_ROLE_HELP, CLUB_ROLE_LABELS, CLUB_ROLES, clubInitials, clubRoleNames, textOn } from "../shared/clubs";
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

export function SignInFirst({ what }: { what: string }) {
  const location = useLocation();
  return (
    <div className="empty">
      <p>Sign in or create an account to {what}.</p>
      <div className="row wrap center">
        <Link className="btn small primary" to="/login" state={{ from: location.pathname }}>
          Sign in
        </Link>
        <Link className="btn small ghost" to="/signup" state={{ from: location.pathname }}>
          Create an account
        </Link>
      </div>
    </div>
  );
}

/** /clubs/new: site owners only. Everyone else applies, and the owner's yes starts their club. */
export function NewClubPage() {
  const { user, siteRole, refreshUser } = useSession();
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: "", tagline: "", color: CLUB_COLORS[0] });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (user === undefined) return <Loading />;
  if (!user || siteRole !== "owner") return <Navigate to="/apply" replace />;
  return (
    <section className="auth">
      <h1>Start a club</h1>
      <p className="muted">A club runs tournaments together. You&apos;ll be its Tournament Director, and you can invite people next.</p>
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
  useTitle(club?.slug === slug ? club.name : null);

  if (error) return <p className="empty">{error}</p>;
  if (!club) return <Loading />;
  const runs = club.myRoles.includes("director");

  return (
    <section>
      <div className="club-hero" style={{ borderLeftColor: club.color }}>
        <ClubBadge club={club} size={56} />
        <div>
          <h1>{club.name}</h1>
          {club.tagline && <p className="muted">{club.tagline}</p>}
          {club.myRoles.length > 0 && <span className="pill">You: {clubRoleNames(club.myRoles)}</span>}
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

      {club.myRoles.includes("admin") && <PayoutsCard slug={club.slug} name={club.name} />}
      {(club.myRoles.includes("admin") || club.assignable.length > 0) && (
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
          onChange={(members) => {
            setClub({ ...club, members });
            load(); // changing your own roles can change what you see here
            refreshUser();
          }}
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

/** Tick any mix of roles. */
function RolePicker({ legend, value, allowed, onChange }: { legend: string; value: ClubRole[]; allowed: ClubRole[]; onChange: (r: ClubRole[]) => void }) {
  return (
    <fieldset className="plain-fieldset role-picker">
      <legend>{legend}</legend>
      {CLUB_ROLES.filter((r) => allowed.includes(r)).map((r) => (
        <label key={r} className="check-row">
          <input type="checkbox" checked={value.includes(r)} onChange={(e) => onChange(e.target.checked ? [...value, r] : value.filter((x) => x !== r))} />
          <span>
            <strong>{CLUB_ROLE_LABELS[r]}</strong>
            <span className="muted small">{CLUB_ROLE_HELP[r]}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

const RolePills = ({ roles }: { roles: ClubRole[] }) => (
  <span className="role-pills">
    {roles.map((r) => (
      <span key={r} className="pill">
        {CLUB_ROLE_LABELS[r]}
      </span>
    ))}
  </span>
);

function MembersCard({ club, me, onChange, onLeft }: { club: ClubDetail; me?: string; onChange: (m: ClubMember[]) => void; onLeft: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ userId: string; roles: ClubRole[] } | null>(null);
  const directors = club.members!.filter((m) => m.roles.includes("director")).length;
  // Keyboard and screen reader users keep their place: into the role form when it opens, back to its button when it closes.
  const card = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const lastEdited = useRef<string | null>(null);
  const editingId = editing?.userId ?? null;
  useEffect(() => {
    if (editingId) card.current?.querySelector<HTMLElement>(".role-edit input:not(:disabled)")?.focus();
    else if (lastEdited.current) card.current?.querySelector<HTMLElement>(`[data-member="${CSS.escape(lastEdited.current)}"]`)?.focus();
    lastEdited.current = editingId;
  }, [editingId]);
  const assigns = club.assignable.length > 0;
  const setsDirectors = club.assignable.includes("director");
  // Someone without the full list only gets their own row, so don't call it the member count.
  const full = assigns || club.myRoles.includes("admin") || club.myRoles.includes("co_director");
  const call = async (method: "PUT" | "DELETE", userId: string, body: object = {}) => {
    const { data } = await api<Res<{ members: ClubMember[] }>>(method, `/api/clubs/${encodeURIComponent(club.slug)}/members/${encodeURIComponent(userId)}`, body);
    if (!data.ok) return setError(data.error), null;
    setError(null);
    return data.members;
  };
  return (
    <>
      <h2 className="section-title" ref={heading} tabIndex={-1}>
        {full ? (
          <>
            Members <span className="muted section-count">{club.members!.length}</span>
          </>
        ) : (
          "Your roles"
        )}
      </h2>
      <div className="card form" ref={card}>
        {assigns && (
          <p className="muted small">
            Give each person any mix of roles. They only work in {club.name}.{!setsDirectors && " To add another Tournament Director, ask them to apply."}
          </p>
        )}
        <ul className="plain-list">
          {club.members!.map((m) => {
            const self = m.userId === me;
            const director = m.roles.includes("director");
            const lastDirector = director && directors <= 1;
            const canRemove = full && !lastDirector && (self || (assigns && (!director || setsDirectors)));
            const edit = editing?.userId === m.userId ? editing : null;
            return (
              <li key={m.userId} className="member-row">
                <div className="row director-row">
                  <span>
                    <strong>{m.name}</strong> <span className="muted small">{m.email}</span>
                    {self && <span className="muted small"> (you)</span>}
                    <RolePills roles={m.roles} />
                  </span>
                  <span className="row gap">
                    {assigns && !edit && (
                      <button type="button" className="btn small" data-member={m.userId} onClick={() => setEditing({ userId: m.userId, roles: m.roles })}>
                        Change roles<span className="visually-hidden"> for {m.name}</span>
                      </button>
                    )}
                    {(canRemove || (self && !full)) && !edit && (
                      <button
                        type="button"
                        className="btn small ghost danger"
                        onClick={async () => {
                          if (!confirm(self ? `Leave ${club.name}? You'll lose access to its tournaments' tools.` : `Remove ${m.name} from ${club.name}?`)) return;
                          const members = await call("DELETE", m.userId);
                          if (!members) return;
                          if (self) onLeft();
                          else {
                            onChange(members);
                            heading.current?.focus(); // the button they used is gone
                          }
                        }}
                      >
                        {self ? "Leave" : "Remove"}
                        {!self && <span className="visually-hidden"> {m.name}</span>}
                      </button>
                    )}
                  </span>
                </div>
                {edit && (
                  <form
                    className="role-edit"
                    onSubmit={async (e) => {
                      e.preventDefault();
                      const members = await call("PUT", m.userId, { roles: edit.roles });
                      if (!members) return;
                      setEditing(null);
                      onChange(members);
                    }}
                  >
                    <RolePicker legend={`Roles for ${m.name}`} value={edit.roles} allowed={club.assignable} onChange={(roles) => setEditing({ ...edit, roles })} />
                    {director && !setsDirectors && <p className="muted small">They stay a Tournament Director. Only Ordinal can change that.</p>}
                    {error && <p className="note error" role="alert">{error}</p>}
                    <span className="row gap">
                      <button type="submit" className="btn small primary" disabled={edit.roles.length === 0}>
                        Save roles
                      </button>
                      <button
                        type="button"
                        className="btn small ghost"
                        onClick={() => {
                          setEditing(null);
                          setError(null);
                        }}
                      >
                        Cancel
                      </button>
                    </span>
                  </form>
                )}
              </li>
            );
          })}
        </ul>
        {error && !editing && <p className="note error" role="alert">{error}</p>}
      </div>
    </>
  );
}

function InvitesCard({ club, onChange }: { club: ClubDetail; onChange: (i: ClubInviteInfo[]) => void }) {
  const { mail } = useSession();
  const [email, setEmail] = useState("");
  const [roles, setRoles] = useState<ClubRole[]>([]);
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
          const { data } = await api<Res<{ invites: ClubInviteInfo[]; link: string | null }>>("POST", path, { email, roles });
          setBusy(false);
          if (!data.ok) return setError(data.error);
          setError(null);
          setLink(data.link ? { email, url: data.link } : null);
          setEmail("");
          setRoles([]);
          onChange(data.invites);
        }}
      >
        <label>
          Email
          <input type="email" required maxLength={200} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" />
        </label>
        <RolePicker legend="Roles (pick one or more)" value={roles} allowed={club.assignable} onChange={setRoles} />
        {mail === "outbox" && (
          <span className="muted small">
            Test mode: invite emails go to the test inbox.{" "}
            <Link className="btn small ghost" to="/dev/mail">
              Open the test inbox
            </Link>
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
        <button type="submit" className="btn primary" disabled={busy || roles.length === 0}>
          {busy ? "Sending…" : "Send invite"}
        </button>
        {club.invites!.length > 0 && (
          <>
            <strong className="small">Waiting to accept</strong>
            <ul className="plain-list">
              {club.invites!.map((i) => (
                <li key={i.id} className="row director-row">
                  <span>
                    {i.email} <RolePills roles={i.roles} />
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
  const [invite, setInvite] = useState<{ club: ClubBrand; roles: ClubRole[]; email: string; matches: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const path = `/api/club-invites/${encodeURIComponent(token)}`;
  useEffect(() => {
    api<Res<{ invite: NonNullable<typeof invite> }>>("GET", path).then(({ data }) => (data.ok ? setInvite(data.invite) : setError(data.error)));
  }, [path, user?.id]);

  useTitle(invite && `Join ${invite.club.name}`);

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
        <h1>Join {invite.club.name}</h1>
        <p>Your {invite.roles.length > 1 ? "roles" : "role"}:</p>
        <ul className="muted small role-help">
          {invite.roles.map((r) => (
            <li key={r}>
              <strong>{CLUB_ROLE_LABELS[r]}</strong>: {CLUB_ROLE_HELP[r]}
            </li>
          ))}
        </ul>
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
              <strong>{i.club.name}</strong> invited you as {clubRoleNames(i.roles)}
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
                <Link to={`/clubs/${c.slug}`}>{c.name}</Link> <span className="muted small">· {clubRoleNames(c.roles)}</span>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted small">Want to run tournaments? Apply to be a Tournament Director for your club.</p>
      )}
      <Link to="/apply" className="btn small">
        {clubs.some((c) => c.roles.includes("director")) ? "Apply for another club" : "Apply to run tournaments"}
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
              <p className="muted small">Until this is done, players in the club&apos;s tournaments and leagues can&apos;t pay online. Directors can still take payments in person.</p>
            )}
            {p.state === "ready" && !p.payoutsEnabled && <p className="note">Payments work, but Stripe needs more details before it can send money to the bank.</p>}
            <p className="muted small">
              The club keeps its full entry fees, less Stripe&apos;s card fee. Players who pay online also pay Ordinal&apos;s {fee} service fee, once per tournament
              or league season. Refunds come out of the club&apos;s Stripe balance, and Stripe keeps its card fee on them.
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
  const safeBack = isLocalPath(back) ? back : `/clubs/${slug}`;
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
