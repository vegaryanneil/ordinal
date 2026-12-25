import { useEffect, useState } from "react";
import { Loading } from "../ui/Loading";
import { Link } from "../nav";
import { api, useSession } from "../session";
import type { DirectorApplication } from "../shared/api";
import { SignupForm } from "./AuthPages";

// /apply: ask to be a Tournament Director, for a new club or one already on
// Ordinal. New people make their account on the same form. The site owner answers on the Users and roles page.

type Res<T> = ({ ok: true } & T) | { ok: false; error: string };
/** Not a possible slug, so it can't be mistaken for a club. */
const NEW_CLUB = "+new";
type Choice = { slug: string; name: string };

const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { month: "long", day: "numeric" });

export function ApplyPage() {
  const { user, clubs: mine, siteRole, mail, notify } = useSession();
  const [application, setApplication] = useState<DirectorApplication | null>(null);
  const [choices, setChoices] = useState<Choice[] | null>(null);
  const [club, setClub] = useState(""); // a club's slug, NEW_CLUB, or "" until they choose
  const [clubName, setClubName] = useState("");
  const [about, setAbout] = useState("");
  const [loadedFor, setLoadedFor] = useState<string | null>(null); // the account the answers above are for; "" = signed out
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const userId = user?.id;
  useEffect(() => {
    if (user === undefined) return;
    api<Res<{ application?: DirectorApplication | null; clubs: Choice[] }>>("GET", userId ? "/api/applications/mine" : "/api/applications/clubs").then(
      ({ data }) => {
        if (!data.ok) return setError(data.error);
        setApplication(data.application ?? null);
        setChoices(data.clubs);
        setLoadedFor(userId ?? "");
      },
      () => setError("Can't reach the server."),
    );
  }, [user === undefined, userId]);

  // Also right after signing up here, until we know the application arrived.
  if (user === undefined || !choices || loadedFor !== (userId ?? "")) return error ? <p className="empty">{error}</p> : <Loading />;

  const directs = mine.filter((c) => c.roles.includes("director"));
  const open = choices.filter((c) => !directs.some((d) => d.slug === c.slug));

  if (application?.status === "pending")
    return (
      <section className="auth">
        <h1>Application sent</h1>
        <div className="card form">
          <p>
            You applied on {day(application.createdAt)} to be a Tournament Director of <strong>{application.clubName}</strong>
            {!application.club && " (a new club)"}. {mail ? "We'll email you when there's an answer." : "Check back here for the answer."}
          </p>
          {mail && !user?.emailVerified && (
            <p className="note">
              <strong>Confirm your email first.</strong> Click the link we sent to {user?.email}. We can&apos;t approve you until you do.
            </p>
          )}
          <p className="muted small">While you wait, you can still sign up for events and play.</p>
          {error && <p className="note error" role="alert">{error}</p>}
          <button
            type="button"
            className="btn small ghost danger"
            onClick={async () => {
              if (!confirm("Withdraw your application?")) return;
              const { data } = await api<Res<{ application: DirectorApplication | null }>>("DELETE", "/api/applications/mine", {});
              if (!data.ok) return setError(data.error);
              setApplication(data.application);
              notify("Application withdrawn");
            }}
          >
            Withdraw application
          </button>
        </div>
      </section>
    );

  const answers = { club: club === NEW_CLUB ? undefined : club, clubName: club === NEW_CLUB ? clubName : "", about };
  const questions = (
    <>
      <label>
        Club association
        <select required value={club} onChange={(e) => setClub(e.target.value)}>
          <option value="" disabled>
            Choose a club
          </option>
          <option value={NEW_CLUB}>Create a new club</option>
          {open.length > 0 && (
            <optgroup label="Clubs on Ordinal">
              {open.map((c) => (
                <option key={c.slug} value={c.slug}>
                  {c.name}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </label>
      {club === NEW_CLUB && (
        <label>
          New club name
          <input required minLength={2} maxLength={60} value={clubName} onChange={(e) => setClubName(e.target.value)} placeholder="e.g. Riverside Pickleball Club" />
          <span className="muted small">We&apos;ll create the club when your application is approved.</span>
        </label>
      )}
      <label>
        About your events (optional)
        <textarea maxLength={1000} rows={3} value={about} onChange={(e) => setAbout(e.target.value)} placeholder="e.g. Two doubles tournaments a year at the rec center" />
      </label>
    </>
  );

  if (!user)
    return (
      <section className="auth">
        <h1>Be a tournament director</h1>
        <p className="muted">
          Bring your club&apos;s tournaments to Ordinal. Create your account and apply in one step. Applying is free. Once you&apos;re approved, you can create tournaments for your club.
        </p>
        <SignupForm returnTo="/apply" application={answers} submitLabel="Create account and apply">
          {questions}
        </SignupForm>
      </section>
    );

  return (
    <section className="auth">
      <h1>Be a tournament director</h1>
      <p className="muted">
        Bring your club&apos;s tournaments to Ordinal. Applying is free. Once you&apos;re approved, you can create tournaments and leagues for your club, and give your helpers their roles.
      </p>
      {directs.length > 0 && (
        <p className="note">
          You already direct{" "}
          {directs.map((c, i) => (
            <span key={c.slug}>
              {i > 0 && ", "}
              <Link to={`/clubs/${c.slug}`}>{c.name}</Link>
            </span>
          ))}
          . Apply here only for a different club.
        </p>
      )}
      {siteRole === "owner" && (
        <p className="note">
          You own the site, so you don&apos;t need to apply.{" "}
          <Link to="/clubs/new" className="btn small ghost">
            Start a club
          </Link>
        </p>
      )}
      {application?.status === "declined" && (
        <p className="note">
          Your last application, for {application.clubName}, wasn&apos;t approved.{application.note && ` ${application.note}`} You can apply again.
        </p>
      )}
      <form
        className="card form"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          const { data } = await api<Res<{ application: DirectorApplication }>>("POST", "/api/applications", answers);
          setBusy(false);
          if (!data.ok) return setError(data.error);
          setError(null);
          setApplication(data.application);
        }}
      >
        {questions}
        {error && <p className="note error" role="alert">{error}</p>}
        <button type="submit" className="btn primary" disabled={busy}>
          {busy ? "Sending…" : "Send application"}
        </button>
      </form>
    </section>
  );
}
