import { useRef, useState } from "react";
import { api } from "../session";
import {
  fileUrl,
  formatBytes,
  MAX_FLYER_BYTES,
  MAX_LOGO_BYTES,
  MAX_SPONSORS,
  SPONSOR_LIMITS,
  type Sponsor,
  type Flyer,
} from "../shared/media";
import { FlyerCard } from "./promo";

// Where directors add an event's flyer and sponsors. A tournament (PromoPage) and a
// league (LeaguePromoPage) share it: same limits, same routes under their own address.

/** What the editor changes, and how to show it. */
export interface PromoTarget {
  /** Where to send changes, e.g. /api/tournaments/:tid or /api/leagues/:id. */
  base: string;
  /** The event's name, for screen readers. */
  name: string;
  notify: (message: string) => void;
  /** Where its files are; a tournament's by default. */
  url?: (id: string) => string;
  /** Loads the new version after a change, if it doesn't arrive on its own. */
  reload?: () => Promise<unknown>;
}

export function PromoEditor({ flyer, sponsors, ...target }: PromoTarget & { flyer: Flyer | null | undefined; sponsors: Sponsor[] }) {
  return (
    <>
      <FlyerEditor {...target} flyer={flyer} />
      <SponsorsEditor {...target} sponsors={sponsors} />
    </>
  );
}

type Res<T> = ({ ok: true } & T) | { ok: false; error: string };

const FLYER_ACCEPT = "image/jpeg,image/png,image/webp,application/pdf,.jpg,.jpeg,.png,.webp,.pdf";
const LOGO_ACCEPT = "image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp";

/** Sends a file as-is; the server checks what it really is. */
async function upload<T>(method: string, path: string, file: File): Promise<Res<T>> {
  try {
    const res = await fetch(path, { method, credentials: "same-origin", headers: { "content-type": "application/octet-stream" }, body: file });
    return (await res.json().catch(() => ({ ok: false, error: "The server sent an unexpected response." }))) as Res<T>;
  } catch {
    return { ok: false, error: "Can't reach the server." };
  }
}

function tooBig(file: File, max: number, what: string): string | null {
  return file.size > max ? `That ${what} is ${formatBytes(file.size)}. Keep it under ${formatBytes(max)}.` : null;
}

function FlyerEditor({ base, name, notify, url, reload, flyer }: PromoTarget & { flyer: Flyer | null | undefined }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async (file: File) => {
    const big = tooBig(file, MAX_FLYER_BYTES, "file");
    if (big) return setError(big);
    setBusy(true);
    const r = await upload<{ flyer: Flyer }>("PUT", `${base}/flyer?name=${encodeURIComponent(file.name)}`, file);
    if (r.ok) await reload?.();
    setBusy(false);
    if (input.current) input.current.value = "";
    if (!r.ok) return setError(r.error);
    setError(null);
    notify(flyer ? "Flyer replaced" : "Flyer added");
  };
  const remove = async () => {
    if (!window.confirm("Remove the flyer? Players won't see it any more.")) return;
    setBusy(true);
    const { data } = await api<Res<object>>("DELETE", `${base}/flyer`, {});
    if (data.ok) await reload?.();
    setBusy(false);
    if (!data.ok) return setError(data.error);
    notify("Flyer removed");
  };

  return (
    <div className="card form promo-card">
      <h2>Flyer</h2>
      <p className="muted small">One flyer: a JPEG, PNG or WebP image, or a PDF, up to {formatBytes(MAX_FLYER_BYTES)}. Only upload art you made or have the right to use.</p>
      {flyer ? (
        <div className="promo-flyer-preview">
          <FlyerCard flyer={flyer} event={name} url={url} compact />
          <p className="muted small">
            {flyer.name} · {formatBytes(flyer.size)}
          </p>
        </div>
      ) : (
        <p className="empty">No flyer yet.</p>
      )}
      <div className="row gap promo-actions">
        <label className="btn file-btn">
          {busy ? "Uploading…" : flyer ? "Replace flyer" : "Upload flyer"}
          <input
            ref={input}
            type="file"
            accept={FLYER_ACCEPT}
            className="visually-hidden"
            disabled={busy}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void send(f);
            }}
          />
        </label>
        {flyer && (
          <button type="button" className="btn ghost danger-text" onClick={remove} disabled={busy}>
            Remove flyer
          </button>
        )}
      </div>
      {error && (
        <p className="note error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

interface Draft {
  name: string;
  url: string;
  message: string;
  /** Logo upload id, or null for text only. */
  logo: string | null;
}
const emptyDraft = (): Draft => ({ name: "", url: "", message: "", logo: null });

function SponsorsEditor({ base, notify, url = fileUrl, reload, sponsors }: PromoTarget & { sponsors: Sponsor[] }) {
  const [editing, setEditing] = useState<string | "new" | null>(sponsors.length ? null : "new");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async (next: Sponsor[] | Omit<Sponsor, "id">[], message: string) => {
    setBusy(true);
    const { data } = await api<Res<{ sponsors: Sponsor[] }>>("PUT", `${base}/sponsors`, { sponsors: next });
    if (data.ok) await reload?.();
    setBusy(false);
    if (!data.ok) return setError(data.error), false;
    setError(null);
    notify(message);
    return true;
  };
  const move = (i: number, by: number) => {
    const next = [...sponsors];
    const [s] = next.splice(i, 1);
    next.splice(i + by, 0, s);
    void save(next, `Moved ${s.name}`);
  };

  return (
    <div className="card form promo-card">
      <h2>Sponsors</h2>
      <p className="muted small">
        Thank sponsors with their name, a logo, or both. Add a website to link to them, and a short line like &ldquo;Ball sponsor&rdquo;. Up to {MAX_SPONSORS}, shown in
        this order. Only add sponsors and logos you have permission to use.
      </p>
      {sponsors.length > 0 && (
        <ol className="promo-sponsors">
          {sponsors.map((s, i) =>
            editing === s.id ? (
              <li key={s.id}>
                <SponsorForm
                  base={base}
                  url={url}
                  start={s}
                  busy={busy}
                  submitLabel="Save sponsor"
                  onCancel={() => setEditing(null)}
                  onSave={async (d) => {
                    if (await save(sponsors.map((x) => (x.id === s.id ? { ...x, ...d } : x)), `Saved ${d.name}`)) setEditing(null);
                  }}
                />
              </li>
            ) : (
              <li key={s.id} className="promo-sponsor">
                <span className="promo-logo">{s.logo ? <img src={url(s.logo)} alt="" /> : <span aria-hidden="true">Aa</span>}</span>
                <span className="promo-sponsor-text">
                  <strong>{s.name}</strong>
                  {s.message && <span className="muted small">{s.message}</span>}
                  {s.url && <span className="muted small promo-url">{s.url}</span>}
                  {!s.logo && <span className="muted small">Shown as text</span>}
                </span>
                <span className="row gap promo-sponsor-actions">
                  <button type="button" className="btn small ghost" aria-label={`Move ${s.name} up`} disabled={busy || i === 0} onClick={() => move(i, -1)}>
                    ↑
                  </button>
                  <button
                    type="button"
                    className="btn small ghost"
                    aria-label={`Move ${s.name} down`}
                    disabled={busy || i === sponsors.length - 1}
                    onClick={() => move(i, 1)}
                  >
                    ↓
                  </button>
                  <button type="button" className="btn small" disabled={busy || editing !== null} onClick={() => setEditing(s.id)}>
                    Edit<span className="visually-hidden"> {s.name}</span>
                  </button>
                  <button
                    type="button"
                    className="btn small ghost danger-text"
                    disabled={busy}
                    onClick={() => {
                      if (window.confirm(`Remove ${s.name} from the sponsors?`))
                        void save(
                          sponsors.filter((x) => x.id !== s.id),
                          `Removed ${s.name}`,
                        );
                    }}
                  >
                    Remove<span className="visually-hidden"> {s.name}</span>
                  </button>
                </span>
              </li>
            ),
          )}
        </ol>
      )}
      {editing === "new" ? (
        <SponsorForm
          base={base}
          url={url}
          start={emptyDraft()}
          busy={busy}
          submitLabel="Add sponsor"
          onCancel={sponsors.length ? () => setEditing(null) : undefined}
          onSave={async (d) => {
            if (await save([...sponsors, d], `Added ${d.name}`)) setEditing(null);
          }}
        />
      ) : (
        sponsors.length < MAX_SPONSORS && (
          <button type="button" className="btn promo-add" disabled={editing !== null} onClick={() => setEditing("new")}>
            + Add a sponsor
          </button>
        )
      )}
      {error && (
        <p className="note error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function SponsorForm({
  base,
  url,
  start,
  busy,
  submitLabel,
  onSave,
  onCancel,
}: {
  base: string;
  url: (id: string) => string;
  start: Draft;
  busy: boolean;
  submitLabel: string;
  onSave: (d: Draft) => Promise<void>;
  onCancel?: () => void;
}) {
  const [d, setD] = useState<Draft>({ name: start.name, url: start.url, message: start.message, logo: start.logo });
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const set = (k: "name" | "url" | "message") => (e: React.ChangeEvent<HTMLInputElement>) => setD({ ...d, [k]: e.target.value });

  const pickLogo = async (file: File) => {
    const big = tooBig(file, MAX_LOGO_BYTES, "logo");
    if (big) return setError(big);
    setUploading(true);
    const r = await upload<{ id: string }>("POST", `${base}/logos`, file);
    setUploading(false);
    if (fileInput.current) fileInput.current.value = "";
    if (!r.ok) return setError(r.error);
    setError(null);
    setD((x) => ({ ...x, logo: r.id }));
  };

  return (
    <form
      className="promo-sponsor-form"
      onSubmit={(e) => {
        e.preventDefault();
        void onSave(d);
      }}
    >
      <label>
        Sponsor name
        <input required maxLength={SPONSOR_LIMITS.name} value={d.name} onChange={set("name")} placeholder="e.g. Paddle Palace" />
        <span className="muted small">Shown as text when there&apos;s no logo, and read out in place of the logo.</span>
      </label>
      <label>
        Thank-you line <span className="muted small">(optional)</span>
        <input maxLength={SPONSOR_LIMITS.message} value={d.message} onChange={set("message")} placeholder="e.g. Official ball sponsor" />
      </label>
      <label>
        Website <span className="muted small">(optional)</span>
        <input type="text" inputMode="url" autoComplete="url" maxLength={SPONSOR_LIMITS.url} value={d.url} onChange={set("url")} placeholder="e.g. paddlepalace.com" />
      </label>
      <fieldset className="plain-fieldset">
        <legend>
          Logo <span className="muted small">(optional: JPEG, PNG or WebP, up to {formatBytes(MAX_LOGO_BYTES)})</span>
        </legend>
        <div className="row gap promo-logo-row">
          <span className="promo-logo">{d.logo ? <img src={url(d.logo)} alt={`${d.name || "Sponsor"} logo preview`} /> : <span aria-hidden="true">Aa</span>}</span>
          <label className="btn small file-btn">
            {uploading ? "Uploading…" : d.logo ? "Change logo" : "Upload logo"}
            <input
              ref={fileInput}
              type="file"
              accept={LOGO_ACCEPT}
              className="visually-hidden"
              disabled={uploading}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void pickLogo(f);
              }}
            />
          </label>
          {d.logo && (
            <button type="button" className="btn small ghost" onClick={() => setD({ ...d, logo: null })}>
              Use text instead
            </button>
          )}
        </div>
      </fieldset>
      {error && (
        <p className="note error" role="alert">
          {error}
        </p>
      )}
      <div className="row gap">
        <button type="submit" className="btn primary" disabled={busy || uploading}>
          {submitLabel}
        </button>
        {onCancel && (
          <button type="button" className="btn ghost" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}

