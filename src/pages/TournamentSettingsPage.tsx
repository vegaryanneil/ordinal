import { Loading } from "../ui/Loading";
import { emptyAddress } from "../shared/address";
import { timeZoneOf } from "../shared/timezones";
import { useEffect, useState } from "react";
import { useNavigate as useSiteNavigate } from "react-router-dom";
import { Link, useNavigate } from "../nav";
import type { DirectorEntry, StaffRole, TournamentInput } from "../shared/api";
import { ROLE_LABELS, roleNames } from "../shared/permissions";
import { api, useStore } from "../store";
import { EmptyState } from "../ui/components";
import { TournamentFields } from "./TournamentsPage";

export function TournamentSettingsPage() {
  const { tid, state, role, can, perform, notify, me, refreshMe } = useStore();
  const navigate = useNavigate();
  const siteNavigate = useSiteNavigate(); // paths outside this tournament
  const [form, setForm] = useState<TournamentInput>({
    name: state.name,
    venue: state.venue,
    address: state.address ?? emptyAddress(),
    timeZone: timeZoneOf(state),
    dates: state.dates,
    startDate: state.startDate ?? "",
    endDate: state.endDate ?? "",
    courts: state.courts.length,
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const base = `/api/tournaments/${encodeURIComponent(tid)}`;

  const [directors, setDirectors] = useState<DirectorEntry[] | null>(null);
  const [email, setEmail] = useState("");
  const [newRole, setNewRole] = useState<StaffRole>("co_director");
  const [dirError, setDirError] = useState<string | null>(null);
  const [confirmName, setConfirmName] = useState("");
  const [delError, setDelError] = useState<string | null>(null);
  const canView = can("staff.view");
  const canEdit = can("tournament.edit");
  // Which staff roles this viewer may hand out or take away.
  // A club's tournament is staffed from the club page instead; staff added here before that can still be removed.
  const canAdd = (r: StaffRole) => !me.club && canAssign(r);
  const canAssign = (r: StaffRole) => can(r === "director" ? "staff.directors" : "staff.coDirectors");

  useEffect(() => {
    if (!canView) return;
    api<{ ok: boolean; directors?: DirectorEntry[] }>("GET", `${base}/directors`).then(({ data }) => data.ok && setDirectors(data.directors ?? []));
  }, [canView, base]);

  if (!canView) return <EmptyState>Only this tournament's staff can see its settings.</EmptyState>;

  const dirCall = async (method: string, path: string, body?: unknown) => {
    const { data } = await api<{ ok: boolean; error?: string; directors?: DirectorEntry[] }>(method, path, body);
    if (!data.ok) return setDirError(data.error ?? "Something went wrong."), false;
    setDirError(null);
    setDirectors(data.directors ?? []);
    return true;
  };
  const leads = directors?.filter((d) => d.role === "director").length ?? 0;

  return (
    <section>
      <div className="page-head">
        <h1>Tournament settings</h1>
        <Link to="/director" className="small">
          ‹ Director
        </Link>
      </div>
      {role && <p className="muted small">Your role here: {roleNames(me.roles)}</p>}

      <form
        className="card form"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          const res = await perform({ type: "updateTournament", input: form });
          setBusy(false);
          if (!res.ok) return setError(res.error);
          setError(null);
          notify("Saved");
        }}
      >
        <fieldset disabled={!canEdit} className="plain-fieldset">
          <TournamentFields value={form} onChange={setForm} />
        </fieldset>
        {error && <p className="note error" role="alert">{error}</p>}
        {canEdit ? (
          <button type="submit" className="btn primary" disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </button>
        ) : (
          <p className="muted small">Only the Tournament Director can change these.</p>
        )}
      </form>

      <h2 className="section-title">Staff</h2>
      <div className="card form">
        {me.club ? (
          <p className="muted small">
            Staff come from {me.club.name}. A Tournament Director can add people and pick their roles on the club&apos;s page.{" "}
            <Link to={`/clubs/${me.club.slug}`} className="btn small ghost">
              Open the club&apos;s page
            </Link>
          </p>
        ) : (
          <p className="muted small">
            <strong>Tournament Directors</strong> control everything here, like fees, refunds and helpers. Only the site owner can add or remove
            them. <strong>Co-Tournament Directors</strong> run game day: scores, courts, brackets and check-in.
          </p>
        )}
        {directors === null ? (
          <Loading inline label="Loading directors…" />
        ) : (
          <ul className="plain-list">
            {directors.map((d) => {
              const self = d.userId === me.user?.id;
              const lastLead = d.role === "director" && leads <= 1;
              return (
                <li key={d.userId} className="row director-row">
                  <span>
                    <strong>{d.name}</strong> <span className="muted small">{d.email}</span>
                    {self && <span className="muted small"> (you)</span>}
                    <span className="role-pills">
                      {d.roles.map((r) => (
                        <span key={r} className="pill">
                          {ROLE_LABELS[r]}
                        </span>
                      ))}
                    </span>
                    {me.club && !d.viaClub && <span className="muted small">Added to this tournament only</span>}
                  </span>
                  <span className="row gap">
                    {can("staff.directors") && !me.club && !lastLead && (
                      <select
                        className="staff-role-select"
                        aria-label={`Role for ${d.name}`}
                        value={d.role}
                        onChange={async (e) => {
                          if (await dirCall("POST", `${base}/directors`, { email: d.email, role: e.target.value })) notify(`${d.name} is now ${ROLE_LABELS[e.target.value as StaffRole]}`);
                        }}
                      >
                        <option value="director">{ROLE_LABELS.director}</option>
                        <option value="co_director">{ROLE_LABELS.co_director}</option>
                      </select>
                    )}
                    {canAssign(d.role) && !lastLead && !d.viaClub && (
                      <button
                        type="button"
                        className="btn small ghost danger"
                        onClick={async () => {
                          if (!confirm(self ? "Remove yourself from this tournament's staff? You'll lose access to these tools." : `Remove ${d.name} from the staff?`)) return;
                          if ((await dirCall("DELETE", `${base}/directors/${encodeURIComponent(d.userId)}`, {})) && self) {
                            notify("You're no longer on this tournament's staff");
                            await refreshMe();
                            navigate("/", { replace: true });
                          }
                        }}
                      >
                        Remove
                      </button>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        {(canAdd("co_director") || canAdd("director")) && (
          <>
            <form
              className="row add-director"
              onSubmit={async (e) => {
                e.preventDefault();
                if (await dirCall("POST", `${base}/directors`, { email, role: newRole })) {
                  setEmail("");
                  notify(`Added as ${ROLE_LABELS[newRole]}`);
                }
              }}
            >
              <input type="email" required placeholder="Their account email" value={email} onChange={(e) => setEmail(e.target.value)} aria-label="Email of the person to add" />
              {canAssign("director") ? (
                <select className="staff-role-select" value={newRole} onChange={(e) => setNewRole(e.target.value as StaffRole)} aria-label="Role to give">
                  <option value="co_director">{ROLE_LABELS.co_director}</option>
                  <option value="director">{ROLE_LABELS.director}</option>
                </select>
              ) : null}
              <button type="submit" className="btn">
                Add
              </button>
            </form>
            <p className="muted small">They need an Ordinal account first.</p>
          </>
        )}
        {dirError && <p className="note error" role="alert">{dirError}</p>}
      </div>

      {can("tournament.delete") && (
        <>
          <h2 className="section-title">Delete tournament</h2>
          <form
            className="card form"
            onSubmit={async (e) => {
              e.preventDefault();
              const { data } = await api<{ ok: boolean; error?: string }>("DELETE", base, { confirmName });
              if (!data.ok) return setDelError(data.error ?? "Couldn't delete it.");
              notify(`Deleted ${state.name}`);
              siteNavigate("/", { replace: true });
            }}
          >
            <p className="muted small">
              Removes every bracket, score, player link and registration. This can't be undone. Not possible once players have paid online.
            </p>
            <label>
              Type <strong>{state.name}</strong> to confirm
              <input value={confirmName} onChange={(e) => setConfirmName(e.target.value)} autoComplete="off" />
            </label>
            {delError && <p className="note error" role="alert">{delError}</p>}
            <button type="submit" className="btn danger" disabled={confirmName.trim() !== state.name.trim()}>
              Delete tournament
            </button>
          </form>
        </>
      )}
    </section>
  );
}
