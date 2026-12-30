import { flagField } from "./fieldErrors";
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { api, useSession } from "../session";
import type { SelfCheckIn } from "../shared/api";

// "Check in" for players: only for tournaments they're signed up for, and only
// on days they play (the server decides both). They type
// the 5-digit code shown at the check-in desk.

/** The signed-in player's check-ins for today. Reloads when `key` changes or the page comes back into view. */
export function useSelfCheckIns(key = "") {
  const { user } = useSession();
  const [list, setList] = useState<SelfCheckIn[]>([]);
  const load = useCallback(() => {
    if (!user) return setList([]);
    api<{ ok: boolean; checkIns?: SelfCheckIn[] }>("GET", "/api/my/check-ins")
      .then(({ data }) => data.ok && setList(data.checkIns ?? []))
      .catch(() => {}); // offline: keep what's on screen
  }, [user]);
  useEffect(() => {
    load();
    const visible = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", visible);
    return () => document.removeEventListener("visibilitychange", visible);
  }, [load, key]);
  const update = useCallback((c: SelfCheckIn) => setList((l) => l.map((x) => (x.tournamentId === c.tournamentId ? c : x))), []);
  return { list, update };
}

export function SelfCheckInButton({ checkIn, name, onDone }: { checkIn: SelfCheckIn; name: string; onDone: (c: SelfCheckIn) => void }) {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const status = useRef<HTMLParagraphElement>(null);
  const justDone = useRef(false);
  const id = useId();

  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);
  useEffect(() => {
    if (checkIn.checkedInAt && justDone.current) status.current?.focus();
  }, [checkIn.checkedInAt]);

  if (checkIn.checkedInAt)
    return (
      <p className="self-checkin-done" ref={status} tabIndex={-1} role="status">
        <strong>✓ You&apos;re checked in</strong> <span className="muted small">for {checkIn.brackets.join(", ")}</span>
      </p>
    );

  if (!open)
    return (
      <button type="button" className="btn primary self-checkin-open" onClick={() => setOpen(true)}>
        Check in<span className="visually-hidden"> to {name}</span>
      </button>
    );

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (code.length !== 5) {
      setError("Enter all 5 digits.");
      flagField(input.current);
      return input.current?.focus();
    }
    setBusy(true);
    setError("");
    try {
      const { data } = await api<{ ok: boolean; error?: string; checkIn?: SelfCheckIn }>("POST", `/api/tournaments/${encodeURIComponent(checkIn.tournamentId)}/self-check-in`, { code });
      if (data.ok && data.checkIn) {
        justDone.current = true;
        onDone(data.checkIn);
      } else {
        setError(data.error ?? "Couldn't check you in. Try again.");
        flagField(input.current);
        input.current?.select();
      }
    } catch {
      setError("Couldn't reach Ordinal. Check your connection and try again.");
    }
    setBusy(false);
  };

  return (
    <form className="self-checkin" onSubmit={submit} noValidate>
      <label htmlFor={id}>5-digit code from the check-in desk</label>
      <div className="row gap">
        <input
          id={id}
          ref={input}
          className="code-input"
          inputMode="numeric"
          autoComplete="off"
          placeholder="00000"
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 5))}
          aria-invalid={!!error}
          aria-describedby={error ? `${id}-error` : undefined}
        />
        <button type="submit" className="btn primary" disabled={busy}>
          {busy ? "Checking in…" : "Check in"}
        </button>
        <button type="button" className="btn ghost" onClick={() => (setOpen(false), setCode(""), setError(""))}>
          Cancel
        </button>
      </div>
      {error && (
        <p className="note error" id={`${id}-error`} role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
