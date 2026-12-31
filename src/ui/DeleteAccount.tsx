import { useState } from "react";
import { api } from "../session";
import type { AccountDeletionCheck } from "../shared/api";
import { Link } from "../nav";
import { LEGAL_PATHS } from "../shared/legal";

type CheckRes = ({ ok: true } & AccountDeletionCheck) | { ok: false; error: string };

/** Account page: delete your account (after handing over anything other people depend on). */
export function DeleteAccountCard() {
  const [open, setOpen] = useState(false);
  const [check, setCheck] = useState<AccountDeletionCheck | null>(null);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const start = async () => {
    setOpen(true);
    setError(null);
    const { data } = await api<CheckRes>("GET", "/api/account/deletion");
    if (data.ok) setCheck({ blockers: data.blockers });
    else setError(data.error);
  };

  return (
    <>
      <h2 className="section-title">Delete account</h2>
      <div className="card form">
        {!open ? (
          <>
            <p className="muted small">
              Erase your account and your personal details for good. Matches you already played stay in those events' results, under the name the director typed in.
            </p>
            <button type="button" className="btn ghost" onClick={start}>
              Delete my account…
            </button>
          </>
        ) : !check ? (
          error ? <p className="note error" role="alert">{error}</p> : <p className="muted small">Checking…</p>
        ) : check.blockers.length > 0 ? (
          <>
            <p>Before you can delete your account:</p>
            <ul className="delete-blockers">
              {check.blockers.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
            <button type="button" className="btn ghost" onClick={() => setOpen(false)}>
              Close
            </button>
          </>
        ) : (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setError(null);
              const { data } = await api<{ ok: boolean; error?: string }>("POST", "/api/account/delete", { password });
              setBusy(false);
              if (!data.ok) return setError(data.error ?? "Couldn't delete your account.");
              // A full reload drops everything cached for the signed-in person.
              window.location.assign("/?deleted=1");
            }}
          >
            <p>This erases, right away and for good:</p>
            <ul className="delete-blockers">
              <li>your name, email, password, phone, city, gender, date of birth, photo and DUPR link</li>
              <li>your alerts, follows, club memberships and league spots</li>
              <li>your player profile and ratings page</li>
            </ul>
            <p className="muted small">
              What stays: results already played (under the name the director entered, no longer linked to you) and payment records we must keep for tax. See the{" "}
              <Link to={`${LEGAL_PATHS.privacy}#keep`}>Privacy Policy</Link>.
            </p>
            <label>
              Your password
              <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
            </label>
            <label>
              <span>
                Type <strong>DELETE</strong> to confirm
              </span>
              <input value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" />
            </label>
            {error && <p className="note error" role="alert">{error}</p>}
            <div className="row-actions">
              <button type="submit" className="btn danger" disabled={busy || !password || confirm.trim().toUpperCase() !== "DELETE"}>
                {busy ? "Deleting…" : "Delete my account"}
              </button>
              <button type="button" className="btn ghost" onClick={() => setOpen(false)}>
                Cancel
              </button>
            </div>
          </form>
        )}
      </div>
    </>
  );
}
