import { Loading } from "../ui/Loading";
import { useCallback, useEffect, useState } from "react";
import { Link } from "../nav";
import { api, useSession } from "../session";
import type { AdminUser, SiteRole } from "../shared/api";
import { ROLE_LABELS, SITE_ROLE_LABELS } from "../shared/permissions";

// Site owner only: every account, its site role, and its roles in tournaments.
// Tournament Director / Co-Director roles for a specific tournament are given
// on that tournament's Settings page (owners can open any tournament's).

const SITE_ROLES: { value: string; label: string; help: string }[] = [
  { value: "none", label: SITE_ROLE_LABELS.none, help: "Plays, registers and follows. Can be made staff in a specific tournament." },
  { value: "director", label: SITE_ROLE_LABELS.director, help: "Can also create tournaments, and is Tournament Director of the ones they create." },
  { value: "owner", label: SITE_ROLE_LABELS.owner, help: "Full control of every tournament, and assigns everyone's roles." },
];

export function AdminPage() {
  const { user, siteRole, refreshUser, notify } = useSession();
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
    if (value === "owner" && !confirm(`Make ${u.name} an owner? Owners have full control of every tournament and can change anyone's role, including yours.`))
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

  return (
    <section>
      <div className="page-head">
        <h1>Users and roles</h1>
      </div>
      <div className="card role-guide">
        <p className="small">
          <strong>Owner</strong>: everything, everywhere; assigns roles. <strong>Tournament Director</strong>: creates tournaments and runs their
          own: setup, fees, refunds, co-directors. <strong>Co-Tournament Director</strong>: runs the day in one tournament (scores, courts, brackets,
          check-in) without setup, refunds or staff changes. <strong>Player</strong>: enters and confirms their own scores.
        </p>
        <p className="muted small">
          To make someone Tournament Director or Co-Director of a specific tournament, open it and go to Director › Tournament settings.
        </p>
      </div>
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
                </select>
              </label>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
