import { useEffect, useState } from "react";
import { api } from "../session";
import type { NotifySettings } from "../shared/api";
import { Link } from "../nav";
import { LEGAL_PATHS } from "../shared/legal";

type Res = ({ ok: true; settings: NotifySettings; sentTo?: string } | { ok: false; error: string }) & Record<string, unknown>;

/** Account page: email and text alerts for your own matches (called to a court, results and what's next). */
export function MatchNotificationsCard() {
  const [s, setS] = useState<NotifySettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [addingPhone, setAddingPhone] = useState(false);

  useEffect(() => {
    api<Res>("GET", "/api/notify").then(({ data }) => {
      if (!data.ok) return;
      setS(data.settings);
      // A number from the sign-up form that isn't confirmed yet: start the form with it.
      if (data.settings.sms.phone && !data.settings.sms.phoneConfirmed) setPhone(data.settings.sms.phone);
    });
  }, []);
  if (!s) return null;

  const call = async (method: "PUT" | "POST" | "DELETE", path: string, body?: object, done?: string) => {
    setBusy(true);
    setError(null);
    setNote(null);
    const { data } = await api<Res>(method, path, body);
    setBusy(false);
    if (!data.ok) {
      setError(data.error);
      return false;
    }
    setS(data.settings);
    if (done) setNote(done);
    return true;
  };

  const smsOff = !s.sms.available;
  const confirmed = s.sms.phoneConfirmed ? s.sms.phone : null;
  const unconfirmed = s.sms.phone && !s.sms.phoneConfirmed ? s.sms.phone : null;
  return (
    <div className="card form notify-card">
      <h2>Match alerts</h2>
      <p className="muted small">
        For tournaments where your account is linked to your player profile: we&apos;ll tell you when you&apos;re called to a court, and when a match is final (with the
        score and what&apos;s next).
      </p>

      <div className="notify-row">
        <div>
          <strong>Email</strong>
          <div className="muted small">
            {!s.email.available
              ? "Email isn't set up on this site yet."
              : s.email.verified
                ? `To ${s.email.address}`
                : `Confirm ${s.email.address} first (check your inbox for the link).`}
          </div>
        </div>
        <label className="toggle">
          <input
            type="checkbox"
            aria-label="Match emails"
            checked={s.email.on}
            disabled={busy || !s.email.available || (!s.email.verified && !s.email.on)}
            onChange={(e) => call("PUT", "/api/notify", { email: e.target.checked }, e.target.checked ? "Match emails on." : "Match emails off.")}
          />
          {s.email.on ? "On" : "Off"}
        </label>
      </div>

      <div className="notify-row">
        <div>
          <strong>Text messages</strong>
          <div className="muted small">
            {smsOff
              ? unconfirmed
                ? `Texts aren't set up on this site yet. We have ${unconfirmed} saved${s.sms.wantsTexts ? ", and you asked for texts" : ""}. You'll confirm it when texts start.`
                : "Texts aren't set up on this site yet."
              : confirmed
                ? `To ${confirmed}`
                : unconfirmed
                  ? `${unconfirmed} isn't confirmed yet. Confirm it with a texted code to get texts.`
                  : "Add your mobile number to get texts."}
          </div>
        </div>
        {confirmed && (
          <label className="toggle">
            <input
              type="checkbox"
              aria-label="Match texts"
              checked={s.sms.on}
              disabled={busy}
              onChange={(e) => call("PUT", "/api/notify", { sms: e.target.checked }, e.target.checked ? "Match texts on." : "Match texts off.")}
            />
            {s.sms.on ? "On" : "Off"}
          </label>
        )}
      </div>

      {!smsOff && s.sms.pendingPhone && (
        <form
          className="notify-phone"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await call("POST", "/api/notify/phone/confirm", { code }, "Number confirmed. Match texts are on.")) setCode("");
          }}
        >
          <label>
            Code we texted to {s.sms.pendingPhone}
            <input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} placeholder="123456" required />
          </label>
          <div className="row gap">
            <button type="submit" className="btn small primary" disabled={busy}>
              Confirm
            </button>
            <button type="button" className="btn small ghost" disabled={busy} onClick={() => setAddingPhone(true)}>
              Use a different number
            </button>
          </div>
        </form>
      )}

      {!smsOff && (addingPhone || (!confirmed && !s.sms.pendingPhone)) && (
        <form
          className="notify-phone"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await call("POST", "/api/notify/phone", { phone, consent: agreed }, "We texted you a 6-digit code.")) setAddingPhone(false);
          }}
        >
          <label>
            Mobile number
            <input type="tel" inputMode="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="(555) 123-4567" required />
          </label>
          <label className="toggle terms-agree small">
            <input type="checkbox" aria-label="I agree to match texts" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} required />
            <span>
              I agree to get automated texts from Ordinal Match Alerts at this number: when I&apos;m called to a court, my match results and what&apos;s next, and waitlist spots for my team. Usually a few texts per
              match I play. Message and data rates may apply. Reply STOP to opt out, HELP for help. Consent isn&apos;t a condition of any purchase. See the{" "}
              <Link to={LEGAL_PATHS.texts} target="_blank" rel="noopener">
                Text Message Terms<span className="visually-hidden"> (opens in a new tab)</span>
              </Link>{" "}
              and{" "}
              <Link to={LEGAL_PATHS.privacy} target="_blank" rel="noopener">
                Privacy Policy<span className="visually-hidden"> (opens in a new tab)</span>
              </Link>
              .
            </span>
          </label>
          <div className="row gap">
            <button type="submit" className="btn small primary" disabled={busy || !agreed}>
              {unconfirmed && phone === unconfirmed ? "Text me a code to confirm" : "Text me a code"}
            </button>
            {(addingPhone || s.sms.pendingPhone) && (
              <button type="button" className="btn small ghost" onClick={() => setAddingPhone(false)}>
                Cancel
              </button>
            )}
          </div>
        </form>
      )}

      {(confirmed || unconfirmed) && !addingPhone && (
        <p className="small">
          {confirmed && !smsOff && (
            <>
              <button type="button" className="link-button" onClick={() => setAddingPhone(true)}>
                Change number
              </button>
              {" · "}
            </>
          )}
          <button type="button" className="link-button" disabled={busy} onClick={() => call("DELETE", "/api/notify/phone", {}, "Number removed. No more texts.")}>
            Remove number
          </button>
        </p>
      )}

      {error && <p className="note error" role="alert">{error}</p>}
      {note && <p className="note ok small">{note}</p>}
    </div>
  );
}
