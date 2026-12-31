import { rule } from "../ui/fieldErrors";
import { Loading } from "../ui/Loading";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link as SiteLink, useParams } from "react-router-dom";
import { isLocalPath, Link, useLocation, useNavigate } from "../nav";
import { api, useSession, type SignupInput } from "../session";
import { roleNames } from "../shared/permissions";
import { useStore } from "../store";
import { PlaceFields } from "../ui/PlaceFields";
import { emailFix } from "../shared/email";
import { LEGAL, LEGAL_PATHS } from "../shared/legal";

/** Where to go after signing in: back to the page that sent you here. */
function useReturnTo() {
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from;
  return isLocalPath(from) ? from : "/tournaments";
}

export function LoginPage() {
  const { login, continueAsGuest } = useSession();
  const navigate = useNavigate();
  const returnTo = useReturnTo();
  const sentWith = useLocation().state as { gated?: boolean; email?: string } | null;
  const gated = !!sentWith?.gated;
  const [email, setEmail] = useState(sentWith?.email ?? "");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [guestError, setGuestError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Came from a bracket link a friend sent: watching is what they want, so that goes first.
  const sharedBracket = gated && /^\/t\/[^/]+\/events\/[^/?#]+/.test(returnTo);

  const or = (
    <p className="auth-or" aria-hidden="true">
      <span>or</span>
    </p>
  );
  const guestWay = (
    <div className={`auth-guest ${sharedBracket ? "first" : ""}`}>
      {!sharedBracket && or}
      <button
        type="button"
        className={sharedBracket ? "btn primary" : "btn"}
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          const res = await continueAsGuest();
          setBusy(false);
          if (!res.ok) return setGuestError(res.error);
          navigate(returnTo, { replace: true });
        }}
      >
        {sharedBracket ? "Watch as a guest" : "Continue as a guest"}
      </button>
      {guestError && <p className="note error" role="alert">{guestError}</p>}
      <p className="muted small">Browse tournaments, brackets and live scores. You&apos;ll need an account to register, follow players or run a tournament.</p>
      <p className="muted small">
        If you go on, you agree to the <Link to={LEGAL_PATHS.terms}>Terms of Service</Link> and <Link to={LEGAL_PATHS.privacy}>Privacy Policy</Link>.
      </p>
      {sharedBracket && or}
    </div>
  );

  return (
    <section className="auth">
      <h1>{sharedBracket ? "Watch this bracket live" : "Sign in"}</h1>
      {sharedBracket && <p className="muted">See scores, courts and who plays next. No account needed.</p>}
      {sharedBracket && guestWay}
      {gated && !sharedBracket && <p className="muted">Sign in or create an account to use Ordinal, or continue as a guest to look around.</p>}
      <form
        className="card form"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          const res = await login(email, password);
          setBusy(false);
          if (!res.ok) return setError(res.error);
          navigate(returnTo, { replace: true });
        }}
      >
        <label>
          Email
          <input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label>
          Password
          <input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        <p className="muted small auth-forgot">
          <SiteLink className="btn small ghost" to="/forgot" state={{ email, from: returnTo }}>
            Forgot your password?
          </SiteLink>
        </p>
        {error && <p className="note error" role="alert">{error}</p>}
        <button type="submit" className="btn primary" disabled={busy}>
          {busy ? "Signing in…" : "Sign in"}
        </button>
        <p className="muted small auth-switch">
          New here?{" "}
          <Link className="btn small ghost" to="/signup" state={{ from: returnTo }}>
            Create an account
          </Link>
        </p>
      </form>
      {!sharedBracket && guestWay}
    </section>
  );
}

export function SignupPage() {
  const navigate = useNavigate();
  const returnTo = useReturnTo();
  return (
    <section className="auth">
      <h1>Create an account</h1>
      <SignupForm returnTo={returnTo} onDone={() => navigate(returnTo, { replace: true })} />
    </section>
  );
}

/** The new-account form. The Tournament Director application adds its own questions (children) and sends the answers along. */
export function SignupForm({
  returnTo,
  onDone,
  application,
  submitLabel = "Create account",
  children,
}: {
  returnTo: string;
  onDone?: () => void;
  application?: SignupInput["application"];
  submitLabel?: string;
  children?: React.ReactNode;
}) {
  const { signup, notify, texts } = useSession();
  const navigate = useNavigate();
  // Came from a tournament page? Then a claim code can link this account to a player there.
  const tournamentId = /^\/t\/([^/?#]+)/.exec(returnTo)?.[1];
  const [form, setForm] = useState({ name: "", email: "", password: "", claimCode: "" });
  const [place, setPlace] = useState({ city: "", state: "" });
  const [gender, setGender] = useState<"male" | "female" | "">("");
  const [phone, setPhone] = useState("");
  const [textAlerts, setTextAlerts] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** The email that turned out to have an account already. */
  const [taken, setTaken] = useState<string | null>(null);
  const takenBox = useRef<HTMLDivElement>(null);
  useEffect(() => takenBox.current?.focus(), [taken]);
  /** An address that looks misspelled, unless they told us it's right. */
  const [keptEmail, setKeptEmail] = useState("");
  const fix = keptEmail === form.email ? null : emailFix(form.email);
  const fixButton = useRef<HTMLButtonElement>(null);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  return (
    <form
      className="card form"
      onSubmit={async (e) => {
        e.preventDefault();
        if (fix) return fixButton.current?.focus();
        setError(null);
        setTaken(null);
        setBusy(true);
        const input = { ...form, ...place, gender, phone, textAlerts: textAlerts && !!phone.trim(), acceptTerms: agreed, application };
        const res = await signup(tournamentId ? { ...input, tournamentId: decodeURIComponent(tournamentId) } : { ...input, claimCode: "" });
        setBusy(false);
        if (!res.ok) return res.accountExists ? setTaken(form.email.trim()) : setError(res.error);
        // Account was created even if the claim code didn't work
        if (res.message) {
          notify(`Account created, but the claim code didn't work: ${res.message}`);
          navigate(tournamentId ? `/t/${tournamentId}/account` : "/account", { replace: true });
        } else onDone?.();
      }}
    >
      <h2 className="form-heading">Your account</h2>
      <label>
        Name
        <input autoComplete="name" required value={form.name} onChange={set("name")} />
      </label>
      <label>
        Email
        <input type="email" autoComplete="email" required value={form.email} onChange={set("email")} />
      </label>
      <div role="status">
        {fix && (
          <div className="note email-note">
            <p>
              Did you mean <strong>{fix}</strong>?
            </p>
            <div className="row wrap gap">
              <button type="button" ref={fixButton} className="btn small primary" onClick={() => setForm((f) => ({ ...f, email: fix }))}>
                Yes, fix it
              </button>
              <button type="button" className="btn small" onClick={() => setKeptEmail(form.email)}>
                No, keep mine
              </button>
            </div>
          </div>
        )}
      </div>
      <label>
        Password (at least 8 characters)
        <input type="password" autoComplete="new-password" minLength={8} required value={form.password} onChange={set("password")} />
      </label>
      <h2 className="form-heading">Where you play</h2>
      <PlaceFields value={place} onChange={setPlace} />
      <p className="muted small place-hint">So other players near you can find you. Your profile shows it to people who are signed in. You can change it or take it off later.</p>
      <h2 className="form-heading">About you</h2>
      <label>
        Gender (optional)
        <select value={gender} onChange={(e) => setGender(e.target.value as typeof gender)}>
          <option value="">Prefer not to say</option>
          <option value="male">Male</option>
          <option value="female">Female</option>
        </select>
        <span className="muted small">
          Used only to point you to men&apos;s, women&apos;s and mixed divisions. You can still enter any division. You can change this later on your Account page.
        </span>
      </label>
      <label>
        Mobile number (optional for now)
        <input type="tel" inputMode="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="(555) 123-4567" />
        <span className="muted small">You&apos;ll need one to sign up for events, so the tournament director can reach you.</span>
      </label>
      {texts && (
        <>
          <label className="toggle terms-agree small">
            <input type="checkbox" checked={textAlerts && !!phone.trim()} disabled={!phone.trim()} onChange={(e) => setTextAlerts(e.target.checked)} />
            <span>
              <strong>Text me court calls and tournament updates.</strong> I agree to get automated texts from Ordinal Match Alerts at this number: when I&apos;m
              called to a court, my match results and what&apos;s next, and waitlist spots for my team. Usually a few texts per match I play. Message and data
              rates may apply. Reply STOP to opt out, HELP for help. Consent isn&apos;t a condition of any purchase. See the{" "}
              <Link to={LEGAL_PATHS.texts} target="_blank">
                Text Message Terms
              </Link>
              .
            </span>
          </label>
          {textAlerts && phone.trim() && <p className="muted small">We&apos;ll text you a code to confirm your number. Enter it on your Account page to start texts.</p>}
        </>
      )}
      {tournamentId && <label>
        Player claim code (optional)
        <input value={form.claimCode} onChange={set("claimCode")} placeholder="e.g. K7QM-3XPD" autoCapitalize="characters" />
        <span className="muted small">Playing in this tournament? The director can give you a code that links this account to your player profile.</span>
      </label>}
      {children}
      <label className="toggle terms-agree small">
        <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} required />
        <span>
          I agree to the{" "}
          <Link to={LEGAL_PATHS.terms} target="_blank">
            Terms of Service
          </Link>{" "}
          and have read the{" "}
          <Link to={LEGAL_PATHS.privacy} target="_blank">
            Privacy Policy
          </Link>
          . I&apos;m at least {LEGAL.minAge}, and if I&apos;m under 18, a parent or guardian has agreed too.
        </span>
      </label>
      {error && <p className="note error" role="alert">{error}</p>}
      {taken && taken === form.email.trim() && (
        <div className="note email-note" role="alert" tabIndex={-1} ref={takenBox}>
          <p>
            <strong>You already have an account</strong> with {taken}. Sign in, or reset your password if you forgot it.
          </p>
          <div className="row wrap gap">
            <SiteLink className="btn small primary" to="/login" state={{ email: taken, from: returnTo }}>
              Sign in
            </SiteLink>
            <SiteLink className="btn small" to="/forgot" state={{ email: taken, from: returnTo }}>
              Forgot your password?
            </SiteLink>
          </div>
        </div>
      )}
      <button type="submit" className="btn primary" disabled={busy}>
        {busy ? "Sending…" : submitLabel}
      </button>
      <p className="muted small auth-switch">
        Already have an account?{" "}
        <Link className="btn small ghost" to="/login" state={{ from: returnTo }}>
          Sign in
        </Link>
      </p>
    </form>
  );
}

export function AccountPage() {
  const { me, state, claim, logout, notify } = useStore();
  const navigate = useNavigate();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);

  if (!me.user)
    return (
      <section className="auth">
        <p className="empty">
          Sign in to see your account.{" "}
          <Link className="btn small primary" to="/login" state={{ from: "/account" }}>
            Sign in
          </Link>
        </p>
      </section>
    );

  const player = me.playerId ? state.players[me.playerId] : null;
  return (
    <section className="auth">
      <h1>Account</h1>
      <div className="card form">
        <p>
          <strong>{me.user.name}</strong>
          <br />
          <span className="muted">{me.user.email}</span>
        </p>
        {me.role && me.role !== "player" && (
          <p className="pill pill-ready">
            {roleNames(me.roles)} · {state.name}
          </p>
        )}
        <p className="muted small">
          <SiteLink className="btn small ghost" to="/account">
            All your tournaments
          </SiteLink>
        </p>
        {player ? (
          <p>
            Linked to player <Link to={`/players/${me.playerId}`}>{player.name}</Link>. You can enter and confirm scores for your matches.
          </p>
        ) : (
          <form
            className="form"
            onSubmit={async (e) => {
              e.preventDefault();
              const res = await claim(code);
              if (!res.ok) return setError(res.error);
              setError(null);
              notify("Linked to your player profile");
            }}
          >
            <label>
              Link your player profile
              <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Claim code from the director" required />
            </label>
            {error && <p className="note error" role="alert">{error}</p>}
            <button type="submit" className="btn primary">
              Link
            </button>
          </form>
        )}
        <button
          type="button"
          className="btn ghost"
          onClick={async () => {
            await logout();
            navigate("/", { replace: true });
          }}
        >
          Sign out
        </button>
      </div>
    </section>
  );
}

type Res = { ok: true } | { ok: false; error: string };

/** From the link at the bottom of a club's emails. Works signed out. */
export function UnsubscribePage() {
  const { token = "" } = useParams();
  const path = `/api/unsubscribe/${encodeURIComponent(token)}`;
  const [club, setClub] = useState<string | null | undefined>(undefined);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<{ ok: boolean; club?: string | null }>("GET", path).then(
      ({ data }) => (data.ok ? setClub(data.club ?? null) : setError("We couldn't open this link. Refresh the page to try again.")),
      () => setError("We couldn't open this link. Refresh the page to try again."),
    );
  }, [path]);
  if (club === undefined) return error ? <p className="empty">{error}</p> : <Loading />;
  return (
    <section className="auth">
      <h1>{done || !club ? "You're unsubscribed" : "Stop these emails?"}</h1>
      <div className="card form">
        {done || !club ? (
          <p role="status">{club ? `${club} won't email you about new tournaments any more.` : "This link has been used, so there's nothing left to stop."}</p>
        ) : (
          <>
            <p>
              You&apos;ll stop following <strong>{club}</strong>, and we won&apos;t email you when it opens sign-ups. You&apos;ll still get emails about events you sign up for.
            </p>
            {error && <p className="note error" role="alert">{error}</p>}
            <button
              type="button"
              className="btn primary"
              onClick={async () => {
                const { data } = await api<{ ok: boolean; error?: string }>("POST", path, {});
                if (data.ok) setDone(true);
                else setError(data.error ?? "That didn't work. Try again.");
              }}
            >
              Stop emails
            </button>
          </>
        )}
      </div>
    </section>
  );
}

export function ForgotPasswordPage() {
  const location = useLocation();
  const { mail } = useSession();
  const [email, setEmail] = useState((location.state as { email?: string } | null)?.email ?? "");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  return (
    <section className="auth">
      <h1>Reset your password</h1>
      {sent ? (
        <div className="card form">
          <p>
            If <strong>{email}</strong> has an Ordinal account, we&apos;ve sent it a link to choose a new password. It works for an hour.
          </p>
          <p className="muted small">Nothing there after a few minutes? Check your spam folder, or try again.</p>
          {mail === "outbox" && (
            <p className="note subtle">
              This site isn&apos;t sending real email yet, so the link is in the test inbox.{" "}
              <SiteLink className="btn small ghost" to="/dev/mail">
                Open the test inbox
              </SiteLink>
            </p>
          )}
          <SiteLink to="/login" state={{ ...location.state, email }} className="btn">
            Back to sign in
          </SiteLink>
        </div>
      ) : (
        <form
          className="card form"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            const { data } = await api<Res>("POST", "/api/auth/forgot", { email });
            setBusy(false);
            if (!data.ok) return setError(data.error);
            setError(null);
            setSent(true);
          }}
        >
          <p className="muted">Enter the email you signed up with and we&apos;ll send you a link to choose a new password.</p>
          <label>
            Email
            <input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          {error && <p className="note error" role="alert">{error}</p>}
          <button type="submit" className="btn primary" disabled={busy}>
            {busy ? "Sending…" : "Send reset link"}
          </button>
          <p className="muted small">
            Remembered it?{" "}
            <SiteLink className="btn small ghost" to="/login" state={{ ...location.state, email }}>
              Sign in
            </SiteLink>
          </p>
        </form>
      )}
    </section>
  );
}

export function ResetPasswordPage() {
  const { token = "" } = useParams();
  const { refreshUser, notify } = useSession();
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  return (
    <section className="auth">
      <h1>Choose a new password</h1>
      <form
        className="card form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (password !== confirm) return setError("The passwords don't match.");
          setBusy(true);
          const { data } = await api<Res>("POST", "/api/auth/reset", { token, password });
          setBusy(false);
          if (!data.ok) return setError(data.error);
          await refreshUser();
          notify("Password changed. You're signed in, and signed out on your other devices.");
          navigate("/tournaments", { replace: true });
        }}
      >
        <label>
          New password (at least 8 characters)
          <input type="password" autoComplete="new-password" minLength={8} required value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        <label>
          Type it again
          <input type="password" autoComplete="new-password" minLength={8} required ref={rule(password === confirm ? "" : "The passwords don't match.")} value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </label>
        {error && (
          <p className="note error">
            {error} {/expired|already used/.test(error) && (
              <SiteLink className="btn small ghost" to="/forgot">
                Get a new link
              </SiteLink>
            )}
          </p>
        )}
        <button type="submit" className="btn primary" disabled={busy}>
          {busy ? "Saving…" : "Save password"}
        </button>
      </form>
    </section>
  );
}

type VerifyResult = { ok: true; email: string } | { ok: false; error: string; needsPassword?: boolean; email?: string };

/** Confirms at once when they're signed in to that account. Otherwise asks for its password first. */
export function VerifyEmailPage() {
  const { token = "" } = useParams();
  const { refreshUser } = useSession();
  const [result, setResult] = useState<VerifyResult | null>(null);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const sent = useRef(false); // links work once: don't send it twice in StrictMode

  const confirm = useCallback(
    async (body: { password?: string }) => {
      const { data } = await api<VerifyResult>("POST", "/api/auth/verify", { token, ...body });
      if (data.ok) await refreshUser();
      setResult(data);
    },
    [token, refreshUser],
  );
  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    void confirm({});
  }, [confirm]);

  if (result && !result.ok && result.needsPassword)
    return (
      <section className="auth">
        <h1>Confirm your email</h1>
        <form
          className="card form"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setTried(true);
            await confirm({ password });
            setBusy(false);
          }}
        >
          <p>
            Enter your password to confirm <strong>{result.email}</strong>.
          </p>
          {/* Lets password managers pick the right account. */}
          <input type="email" autoComplete="username" value={result.email} readOnly hidden />
          <label>
            Password
            <input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          {tried && !busy && <p className="note error" role="alert">{result.error}</p>}
          <button type="submit" className="btn primary" disabled={busy}>
            {busy ? "Confirming…" : "Confirm email"}
          </button>
          <p className="muted small">
            <SiteLink className="btn small ghost" to="/forgot" state={{ email: result.email }}>
              Forgot your password?
            </SiteLink>
          </p>
          <p className="muted small">Didn&apos;t make this account? Someone may have typed your email by mistake. Close this page and nothing will be confirmed.</p>
        </form>
      </section>
    );

  return (
    <section className="auth">
      <h1>Confirm your email</h1>
      <div className="card form">
        {!result ? (
          <p className="muted">Checking your link…</p>
        ) : result.ok ? (
          <p role="status">
            <strong>{result.email}</strong> is confirmed. Thanks!
          </p>
        ) : (
          <p className="note error" role="alert">{result.error}</p>
        )}
        <SiteLink to="/tournaments" className="btn">
          Go to tournaments
        </SiteLink>
      </div>
    </section>
  );
}

/** Signed in, but must confirm their email before signing up for events (only when this site sends email). */
export function useNeedsEmailConfirm() {
  const { user, mail } = useSession();
  return !!user && user.emailVerified === false && !!mail;
}

/** Shown where you'd sign up for an event: why you can't yet, and a button to resend the link. */
export function ConfirmEmailNote({ action = "sign up for events" }: { action?: string }) {
  const { user, mail, notify } = useSession();
  const needs = useNeedsEmailConfirm();
  const [busy, setBusy] = useState(false);
  if (!needs || !user) return null;
  const resend = async () => {
    setBusy(true);
    const { data } = await api<Res>("POST", "/api/auth/verify/send", {});
    setBusy(false);
    notify(data.ok ? `Sent a new link to ${user.email}` : data.error);
  };
  return (
    <div className="card note confirm-email-note" role="status">
      <p>
        <strong>Confirm your email to {action}.</strong> We sent a link to {user.email}. Open it, then come back here.
        {mail === "outbox" && (
          <>
            {" "}
            <SiteLink className="btn small ghost" to="/dev/mail">
              Open the test inbox
            </SiteLink>
          </>
        )}
      </p>
      <button type="button" className="btn small" onClick={resend} disabled={busy}>
        {busy ? "Sending…" : "Send the link again"}
      </button>
    </div>
  );
}

/** Reminder shown on every page until the signed-in user confirms their email. */
export function VerifyEmailBanner() {
  const { user, mail, notify } = useSession();
  const location = useLocation();
  const [hidden, setHidden] = useState(() => sessionStorage.getItem("courtside:hide-verify") === "1");
  const [busy, setBusy] = useState(false);
  if (!user || user.emailVerified !== false || !mail || hidden || location.pathname.startsWith("/verify/")) return null;

  const resend = async () => {
    setBusy(true);
    const { data } = await api<Res>("POST", "/api/auth/verify/send", {});
    setBusy(false);
    notify(data.ok ? `Sent a new link to ${user.email}` : data.error);
  };
  return (
    <div className="verify-banner" role="status">
      <span>
        Confirm your email: we sent a link to <strong>{user.email}</strong>.
        {mail === "outbox" && (
          <>
            {" "}
            <SiteLink className="btn small ghost" to="/dev/mail">
              Open the test inbox
            </SiteLink>
          </>
        )}
      </span>
      <span className="verify-banner-actions">
        <button type="button" className="btn small" onClick={resend} disabled={busy}>
          {busy ? "Sending…" : "Send again"}
        </button>
        <button
          type="button"
          className="btn small ghost"
          aria-label="Hide until next visit"
          onClick={() => {
            sessionStorage.setItem("courtside:hide-verify", "1");
            setHidden(true);
          }}
        >
          ✕
        </button>
      </span>
    </div>
  );
}

interface OutboxEmail {
  id: string;
  to_email: string;
  subject: string;
  text: string;
  html: string;
  created_at: number;
}

/** Development inbox: emails the site would have sent. */
interface OutboxText {
  id: string;
  to_phone: string;
  body: string;
  created_at: number;
}

export function DevMailPage() {
  const [texts, setTexts] = useState<OutboxText[]>([]);
  const [emails, setEmails] = useState<OutboxEmail[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  const load = () => {
    // Texts have their own outbox; it's absent (404) when texting is off or real.
    void api<{ ok: true; texts: OutboxText[] } | { ok: false }>("GET", "/api/dev/sms").then(({ data }) => setTexts(data.ok ? data.texts : []));
    return api<{ ok: true; emails: OutboxEmail[] } | { ok: false; error: string }>("GET", "/api/dev/mail").then(({ data }) =>
      data.ok ? (setEmails(data.emails), setError(null)) : setError(data.error),
    );
  };
  useEffect(() => {
    void load();
  }, []);

  if (error) return <p className="empty">{error}</p>;
  if (!emails) return <Loading />;
  return (
    <section className="dev-mail">
      <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
        <h1>Test inbox</h1>
        <button type="button" className="btn small" onClick={() => void load()}>
          Refresh
        </button>
      </div>
      <p className="muted small">Email isn&apos;t being sent from this site yet. Everything it would have sent shows up here instead.</p>
      {texts.length > 0 && (
        <>
          <h2 className="section-title">Texts ({texts.length})</h2>
          <ul className="dev-mail-list">
            {texts.map((t) => (
              <li key={t.id} className="card dev-text">
                <span className="muted small">
                  To {t.to_phone} · {new Date(t.created_at).toLocaleString()}
                </span>
                <p>{t.body}</p>
              </li>
            ))}
          </ul>
          <h2 className="section-title">Emails</h2>
        </>
      )}
      {emails.length === 0 ? (
        <p className="empty">No emails yet.</p>
      ) : (
        <ul className="dev-mail-list">
          {emails.map((m) => (
            <li key={m.id} className="card">
              <button type="button" className="dev-mail-head" onClick={() => setOpenId(openId === m.id ? null : m.id)} aria-expanded={openId === m.id}>
                <strong>{m.subject}</strong>
                <span className="muted small">
                  To {m.to_email} · {new Date(m.created_at).toLocaleString()}
                </span>
              </button>
              {openId === m.id && <iframe title={m.subject} className="dev-mail-body" sandbox="allow-popups allow-popups-to-escape-sandbox allow-top-navigation-by-user-activation" srcDoc={m.html.replace("<head>", "").replace("<html>", '<html><head><base target="_top"></head>')} />}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
