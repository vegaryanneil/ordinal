import { useEffect, useRef, useState } from "react";
import { api } from "../session";
import type { PlayerProfile } from "../shared/api";
import { MAX_PHOTO_BYTES, PHOTO_REASONS, PHOTO_RULES, PHOTO_SIZE, type PhotoReason } from "../shared/photos";
import type { Tier } from "../shared/tiers";
import { ProfilePicture } from "./OrsBorder";

// Adding, changing and removing your own profile photo, and reporting someone else's.

type Res = { ok: true; profile: PlayerProfile } | { ok: false; error: string };

/** Draws the chosen square onto a canvas. x and y: 0 = left/top edge, 1 = right/bottom. */
function draw(canvas: HTMLCanvasElement, img: ImageBitmap, zoom: number, x: number, y: number) {
  const side = Math.min(img.width, img.height) / zoom;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff"; // see-through images get a white background
  ctx.fillRect(0, 0, PHOTO_SIZE, PHOTO_SIZE);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, (img.width - side) * x, (img.height - side) * y, side, side, 0, 0, PHOTO_SIZE, PHOTO_SIZE);
}

const toJpeg = (canvas: HTMLCanvasElement, quality: number) => new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", quality));

export function PhotoCard({ profile, tier, onChange }: { profile: PlayerProfile; tier: Tier | null; onChange: (p: PlayerProfile) => void }) {
  const mine = profile.myPhoto ?? { pendingId: null, rejected: null };
  const [img, setImg] = useState<ImageBitmap | null>(null);
  const [at, setAt] = useState({ zoom: 1, x: 0.5, y: 0.5 });
  const [preview, setPreview] = useState<string>();
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const file = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!img) return setPreview(undefined);
    canvas.current ??= Object.assign(document.createElement("canvas"), { width: PHOTO_SIZE, height: PHOTO_SIZE });
    draw(canvas.current, img, at.zoom, at.x, at.y);
    setPreview(canvas.current.toDataURL("image/jpeg", 0.85));
  }, [img, at]);

  const choose = async (f: File | undefined) => {
    if (!f) return;
    setError(null);
    try {
      setImg(await createImageBitmap(f));
      setAt({ zoom: 1, x: 0.5, y: 0.5 });
      setAgreed(false);
    } catch {
      setError("That file couldn't be opened. Use a JPEG, PNG or WebP photo.");
    }
    if (file.current) file.current.value = "";
  };
  const send = async (method: "PUT" | "DELETE", body?: Blob, dismiss = false) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/profiles/me/photo", {
        method,
        credentials: "same-origin",
        headers: { "content-type": body ? "image/jpeg" : "application/json" },
        body: body ?? JSON.stringify({ dismiss }),
      });
      const data = (await res.json()) as Res;
      if (!data.ok) return setError(data.error);
      setImg(null);
      onChange(data.profile);
    } catch {
      setError("Can't reach the server.");
    } finally {
      setBusy(false);
    }
  };
  const save = async () => {
    if (!canvas.current) return;
    let blob = await toJpeg(canvas.current, 0.86);
    for (const q of [0.7, 0.5]) if (blob && blob.size > MAX_PHOTO_BYTES) blob = await toJpeg(canvas.current, q);
    if (blob) await send("PUT", blob);
  };
  const slider = (label: string, key: "zoom" | "x" | "y", min: number, max: number) => (
    <label>
      <span>{label}</span>
      <input type="range" min={min} max={max} step="0.01" value={at[key]} onChange={(e) => setAt({ ...at, [key]: Number(e.target.value) })} />
    </label>
  );

  return (
    <section className="card profile-section" aria-labelledby="photo-title">
      <h2 id="photo-title">Profile photo</h2>
      <div aria-live="polite">
        {mine.pendingId && !img && (
          <p className="note">Your new photo is waiting for approval. Only you can see it until then{profile.photoId ? ", and your last one still shows" : ""}.</p>
        )}
        {mine.rejected && !img && <p className="note error">Your last photo wasn&apos;t approved: {PHOTO_REASONS[mine.rejected].toLowerCase()}. You can add a different one.</p>}
      </div>
      {error && (
        <p className="note error" role="alert">
          {error}
        </p>
      )}
      {(img || mine.pendingId) && (
        <div className="photo-edit">
          <ProfilePicture name={profile.name} src={img ? preview : undefined} photoId={mine.pendingId} tier={tier} />
          {img && (
            <div className="photo-sliders">
              {slider("Zoom", "zoom", 1, 4)}
              {slider("Move left or right", "x", 0, 1)}
              {slider("Move up or down", "y", 0, 1)}
            </div>
          )}
        </div>
      )}
      <h3 className="small-title">Photo rules</h3>
      <ul className="small photo-rules">
        {PHOTO_RULES.map((r) => (
          <li key={r}>{r}</li>
        ))}
      </ul>
      <p className="muted small">We look at every photo before anyone else can see it.{!profile.isPublic && " While your profile is private, only you see your photo."}</p>
      <input ref={file} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => choose(e.target.files?.[0])} />
      {img ? (
        <>
          <label className="check-row">
            <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} /> My photo follows these rules
          </label>
          <div className="row wrap gap">
            <button type="button" className="btn primary" disabled={!agreed || busy} onClick={save}>
              {busy ? "Sending…" : "Send for approval"}
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => file.current?.click()}>
              Choose another
            </button>
            <button type="button" className="btn ghost" disabled={busy} onClick={() => setImg(null)}>
              Cancel
            </button>
          </div>
        </>
      ) : (
        <div className="row wrap gap">
          <button type="button" className="btn primary" disabled={busy} onClick={() => file.current?.click()}>
            {profile.photoId || mine.pendingId ? "Change photo" : "Add a photo"}
          </button>
          {(profile.photoId || mine.pendingId) && (
            <button type="button" className="btn ghost" disabled={busy} onClick={() => confirm("Remove your profile photo?") && send("DELETE")}>
              Remove photo
            </button>
          )}
          {mine.rejected && (
            <button type="button" className="btn ghost" disabled={busy} onClick={() => send("DELETE", undefined, true)}>
              Dismiss message
            </button>
          )}
        </div>
      )}
    </section>
  );
}

export function ReportPhoto({ photoId }: { photoId: string }) {
  const [reason, setReason] = useState<PhotoReason | "">("");
  const [said, setSaid] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (said)
    return (
      <p className="muted small" role="status">
        {said}
      </p>
    );
  return (
    <details className="photo-report small">
      <summary>Report photo</summary>
      <form
        className="row wrap gap"
        onSubmit={async (e) => {
          e.preventDefault();
          const { data } = await api<{ ok: true } | { ok: false; error: string }>("POST", `/api/photos/${encodeURIComponent(photoId)}/report`, { reason });
          if (data.ok) setSaid("Thanks. We'll take a look.");
          else setError(data.error);
        }}
      >
        <label>
          What&apos;s wrong?{" "}
          <select required value={reason} onChange={(e) => setReason(e.target.value as PhotoReason)}>
            <option value="" disabled>
              Choose one
            </option>
            {Object.entries(PHOTO_REASONS).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <button className="btn small">Send report</button>
      </form>
      {error && (
        <p className="note error" role="alert">
          {error}
        </p>
      )}
    </details>
  );
}
