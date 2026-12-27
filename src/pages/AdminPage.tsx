import { Loading } from "../ui/Loading";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "../nav";
import { api, useSession } from "../session";
import type { AdminApplication, AdminUser, SiteRole } from "../shared/api";
import { clubRoleNames } from "../shared/clubs";
import { PHOTO_REASONS, PHOTO_RULES, photoUrl, type PhotoReason, type PhotoToReview } from "../shared/photos";
import { ROLE_LABELS, SITE_ROLE_LABELS } from "../shared/permissions";

// Site owner only: answer Tournament Director applications, approve profile photos, and see every
// account with its clubs and roles. Everyone else's roles are given inside a
// club, on the club's page (owners can open any club's).

const SITE_ROLES: { value: string; label: string; help: string }[] = [
  { value: "none", label: SITE_ROLE_LABELS.none, help: "What every new account is. Clubs can give them roles." },
  { value: "owner", label: SITE_ROLE_LABELS.owner, help: "Can do anything in any tournament, and approves Tournament Directors." },
];

export function AdminPage() {
  const { user, siteRole, pendingApplications, photosWaiting, refreshUser, notify } = useSession();
  // In the address, so a refresh or the Back button keeps your tab.
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") === "accounts" ? "accounts" : params.get("tab") === "photos" ? "photos" : "applications";
  const [waiting, setWaiting] = useState<number | null>(null); // from the open list, which is newer than the session's count
  const [q, setQ] = useState("");
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (query: string) => {
    const { data } = await api<{ ok: boolean; users?: AdminUser[]; error?: string }>("GET", `/api/admin/users?q=${encodeURIComponent(query)}`);
    if (!data.ok) return setError(data.error ?? "Couldn't load users.");
    setError(null);
    setUsers(data.users ?? []);
  }, []);

  useEffect(() => {
    if (siteRole !== "owner") return;
    const t = setTimeout(() => load(q), 250);
    return () => clearTimeout(t);
  }, [q, siteRole, load]);

  if (user === undefined) return <Loading />;
  if (siteRole !== "owner") return <p className="empty">Only the site owner can manage users and roles.</p>;

  const setRole = async (u: AdminUser, value: string) => {
    if (value === "owner" && !confirm(`Make ${u.name} an owner? Owners have full control of every tournament and club, and can change anyone's role, including yours.`))
      return;
    if (u.id === user?.id && value !== "owner" && !confirm("Remove your own owner role? You'll lose access to this page.")) return;
    const { data } = await api<{ ok: boolean; users?: AdminUser[]; error?: string }>("PUT", `/api/admin/users/${encodeURIComponent(u.id)}`, {
      siteRole: value as SiteRole | "none",
      q,
    });
    if (!data.ok) return notify(data.error ?? "Couldn't change the role.");
    setUsers(data.users ?? []);
    notify(`${u.name} is now ${SITE_ROLE_LABELS[value as "none"]}`);
    if (u.id === user?.id) await refreshUser();
  };

  const accounts = (
    <>
      <p className="muted small">
        Every new account is a <strong>Player / spectator</strong>. To change someone&apos;s club roles yourself, open their club.
      </p>
      <input type="search" className="admin-search" placeholder="Search by name or email" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search users" />
      {error && <p className="note error" role="alert">{error}</p>}
      {!users && !error && <Loading inline label="Loading accounts…" />}
      {users && users.length === 0 && <p className="muted">No users match.</p>}
      {users && users.length > 0 && (
        <ul className="event-list">
          {users.map((u) => (
            <li key={u.id} className="card admin-user">
              <div className="admin-user-main">
                <strong>
                  {u.name}
                  {u.id === user?.id && <span className="muted small"> (you)</span>}
                </strong>
                <span className="muted small">{u.email}</span>
                {u.clubs.map((c) => (
                  <span key={c.slug} className="small">
                    <Link to={`/clubs/${encodeURIComponent(c.slug)}`}>{c.name}</Link> <span className="muted">({clubRoleNames(c.roles)})</span>
                  </span>
                ))}
                {u.tournaments.length > 0 && (
                  <span className="small">
                    {u.tournaments.map((t, i) => (
                      <span key={`${t.id}-${t.role}`}>
                        {i > 0 && " · "}
                        <Link to={`/t/${encodeURIComponent(t.id)}`}>{t.name}</Link> <span className="muted">({ROLE_LABELS[t.role]})</span>
                      </span>
                    ))}
                  </span>
                )}
              </div>
              <label className="admin-role">
                <span className="muted small">Site role</span>
                <select value={u.siteRole ?? "none"} onChange={(e) => setRole(u, e.target.value)} title={SITE_ROLES.find((r) => r.value === (u.siteRole ?? "none"))?.help}>
                  {SITE_ROLES.map((r) => (
                    <option key={r.value} value={r.value}>
                      {r.label}
                    </option>
                  ))}
                  {u.siteRole === "director" && <option value="director">Tournament Director, no club (old)</option>}
                </select>
              </label>
            </li>
          ))}
        </ul>
      )}
    </>
  );

  return (
    <section>
      <div className="page-head">
        <h1>Users and roles</h1>
      </div>
      <div className="tabs sub" role="tablist" aria-label="Users and roles">
        {(["applications", "photos", "accounts"] as const).map((k) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? "active" : ""} onClick={() => setParams({ tab: k }, { replace: true })}>
            {k === "accounts" ? "Accounts" : k === "photos" ? `Photos (${photosWaiting})` : `Applications (${waiting ?? pendingApplications})`}
          </button>
        ))}
      </div>
      {tab === "applications" ? <Applications onLoaded={setWaiting} onAnswered={() => load(q)} /> : tab === "photos" ? <Photos /> : accounts}
    </section>
  );
}

/** Profile photos to approve, and ones people reported. */
function Photos() {
  const { refreshUser, notify } = useSession();
  const [list, setList] = useState<PhotoToReview[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  type Res = { ok: true; photos: PhotoToReview[] } | { ok: false; error: string };
  const load = useCallback(
    () =>
      api<Res>("GET", "/api/admin/photos").then(
        ({ data }) => (data.ok ? setList(data.photos) : setError(data.error)),
        () => setError("Can't reach the server."),
      ),
    [],
  );
  useEffect(() => void load(), [load]);
  const answer = async (p: PhotoToReview, body: { approve: boolean; reason?: PhotoReason }) => {
    const { data } = await api<Res>("POST", `/api/admin/photos/${encodeURIComponent(p.id)}`, body);
    if (!data.ok) {
      setError(data.error);
      return load();
    }
    setError(null);
    setList(data.photos);
    heading.current?.focus();
    notify(body.approve ? `${p.user.name}'s photo ${p.kind === "new" ? "is showing now" : "stays up"}` : `${p.user.name}'s photo was turned down`);
    await refreshUser();
  };
  return (
    <>
      <h2 className="visually-hidden" ref={heading} tabIndex={-1}>
        Profile photos
      </h2>
      <p className="muted small">New photos show to nobody else until you approve them. Reported photos are showing now, so they come first.</p>
      <ul className="small photo-rules">
        {PHOTO_RULES.map((r) => (
          <li key={r}>{r}</li>
        ))}
      </ul>
      <p className="note small">
        If a photo sexualizes a child, don&apos;t turn it down, save it or share it. Report it first at{" "}
        <a href="https://report.cybertip.org" target="_blank" rel="noreferrer">
          report.cybertip.org
        </a>
        .
      </p>
      {error && <p className="note error" role="alert">{error}</p>}
      {!list && !error && <Loading inline label="Loading photos…" />}
      {list?.length === 0 && <p className="muted">No photos to review.</p>}
      {list && list.length > 0 && (
        <ul className="photo-review">
          {list.map((p) => (
            <PhotoReview key={p.id} p={p} onAnswer={(body) => answer(p, body)} />
          ))}
        </ul>
      )}
    </>
  );
}

function PhotoReview({ p, onAnswer }: { p: PhotoToReview; onAnswer: (body: { approve: boolean; reason?: PhotoReason }) => Promise<void> }) {
  const [reason, setReason] = useState<PhotoReason | "">("");
  const [busy, setBusy] = useState(false);
  const go = async (body: { approve: boolean; reason?: PhotoReason }) => {
    setBusy(true);
    await onAnswer(body);
    setBusy(false);
  };
  return (
    <li className="card">
      <img src={photoUrl(p.id)} alt={`Photo from ${p.user.name}`} width={220} height={220} />
      <strong>
        <Link to={`/u/${encodeURIComponent(p.user.id)}`}>{p.user.name}</Link>
      </strong>
      {p.kind === "reported" && <span className="small">Reported: {p.reports.map((r) => `${PHOTO_REASONS[r.reason]} (${r.count})`).join(", ")}</span>}
      <button type="button" className="btn primary" disabled={busy} onClick={() => go({ approve: true })}>
        {p.kind === "new" ? "Approve" : "Keep it up"}
      </button>
      <label className="small">
        Or turn it down because
        <select value={reason} onChange={(e) => setReason(e.target.value as PhotoReason)}>
          <option value="" disabled>
            Choose a reason
          </option>
          {Object.entries(PHOTO_REASONS).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <button type="button" className="btn" disabled={busy || !reason} onClick={() => reason && go({ approve: false, reason })}>
        {p.kind === "new" ? "Turn down" : "Take it down"}
      </button>
    </li>
  );
}

/** People waiting to hear if they can be a Tournament Director, first to apply at the top (the server sorts them). */
function Applications({ onLoaded, onAnswered }: { onLoaded: (waiting: number) => void; onAnswered: () => void }) {
  const { refreshUser, notify } = useSession();
  const [list, setList] = useState<AdminApplication[] | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [clubs, setClubs] = useState<{ slug: string; name: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  type Res = { ok: true; applications: AdminApplication[]; clubs: { slug: string; name: string }[] } | { ok: false; error: string };
  const take = (data: Res) => {
    if (!data.ok) return setError(data.error), false;
    setError(null);
    setList(data.applications);
    onLoaded(data.applications.length);
    setClubs(data.clubs);
    return true;
  };
  useEffect(() => {
    api<Res>("GET", "/api/admin/applications").then(
      ({ data }) => take(data),
      () => setError("Can't reach the server."),
    );
  }, []);
  const answer = async (a: AdminApplication, body: { approve: boolean; club: string | null; note: string }) => {
    const { data } = await api<Res>("POST", `/api/admin/applications/${encodeURIComponent(a.id)}`, body);
    if (!take(data)) return;
    heading.current?.focus(); // the card they answered is gone; keep keyboard users at the list
    notify(body.approve ? `${a.user.name} is now a Tournament Director` : `Rejected ${a.user.name}'s application`);
    onAnswered();
    await refreshUser();
  };
  return (
    <>
      <h2 className="visually-hidden" ref={heading} tabIndex={-1}>Tournament Director applications</h2>
      <p className="muted small">
        People asking to be a Tournament Director, first to apply at the top. If you approve someone, they become Tournament Director of one club and can give its members other roles.
      </p>
      {error && <p className="note error" role="alert">{error}</p>}
      {!list && !error && <Loading inline label="Loading applications…" />}
      {list?.length === 0 && <p className="muted">No pending applications.</p>}
      {list && list.length > 0 && (
        <ul className="event-list">
          {list.map((a) => (
            <ApplicationCard key={a.id} a={a} clubs={clubs} onAnswer={(body) => answer(a, body)} />
          ))}
        </ul>
      )}
    </>
  );
}

function ApplicationCard({
  a,
  clubs,
  onAnswer,
}: {
  a: AdminApplication;
  clubs: { slug: string; name: string }[];
  onAnswer: (body: { approve: boolean; club: string | null; note: string }) => Promise<void>;
}) {
  const [club, setClub] = useState(a.club?.slug ?? "");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const target = club ? (clubs.find((c) => c.slug === club)?.name ?? a.clubName) : a.clubName;
  const send = async (approve: boolean) => {
    const what = approve ? `Make ${a.user.name} a Tournament Director of ${target}${club ? "" : " (a new club)"}?` : `Reject ${a.user.name}'s application?`;
    if (!confirm(what)) return;
    setBusy(true);
    await onAnswer({ approve, club: club || null, note });
    setBusy(false);
  };
  return (
    <li className="card form application">
      <div>
        <strong>{a.user.name}</strong> <span className="muted small">{a.user.email}{!a.emailConfirmed && " (not confirmed yet)"}</span>
        <br />
        <span className="small">
          {a.club ? (
            <>
              Wants to direct <Link to={`/clubs/${encodeURIComponent(a.club.slug)}`}>{a.club.name}</Link>, run by {a.directors.join(", ") || "no one yet"}
            </>
          ) : (
            <>
              Wants to start a new club, <strong>{a.clubName}</strong>
            </>
          )}
          <br />
          <span className="muted">
            Applied <time dateTime={new Date(a.createdAt).toISOString()}>{new Date(a.createdAt).toLocaleString(undefined, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })}</time>
          </span>
        </span>
      </div>
      <p className="application-about">{a.about}</p>
      <label>
        Club to put them in
        <select value={club} onChange={(e) => setClub(e.target.value)}>
          <option value="">New club: {a.clubName}</option>
          {clubs.map((c) => (
            <option key={c.slug} value={c.slug}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Note to them (optional)
        <input maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      <div className="row gap wrap">
        <button type="button" className="btn small primary" disabled={busy} onClick={() => send(true)}>
          Approve<span className="visually-hidden"> {a.user.name}</span>
        </button>
        <button type="button" className="btn small ghost danger" disabled={busy} onClick={() => send(false)}>
          Reject<span className="visually-hidden"> {a.user.name}</span>
        </button>
      </div>
    </li>
  );
}
