import { fileUrl, formatBytes, isImage, type Flyer, type Sponsor } from "../shared/media";

// What players see of a tournament's or league's flyer and sponsors. `url` says where
// the files are: a tournament's by default, or a league's private ones.

type FileUrl = (id: string) => string;

export function FlyerCard({ flyer, event, compact = false, url: urlOf = fileUrl }: { flyer: Flyer; event: string; compact?: boolean; url?: FileUrl }) {
  const url = urlOf(flyer.id);
  if (isImage(flyer.mime))
    return (
      <figure className={`card flyer ${compact ? "flyer-compact" : ""}`}>
        <a href={url} target="_blank" rel="noopener" aria-label={`Open the flyer for ${event} full size (opens in a new tab)`}>
          <img src={url} alt={`Flyer for ${event}`} loading="lazy" />
        </a>
        <figcaption className="muted small">
          <a href={url} target="_blank" rel="noopener">
            Open full size
          </a>
          {" · "}
          <a href={url} download={flyer.name}>
            Download
          </a>
        </figcaption>
      </figure>
    );
  return (
    <div className="card flyer flyer-pdf">
      <span className="flyer-pdf-icon" aria-hidden="true">
        PDF
      </span>
      <div>
        <strong>Flyer</strong>
        <span className="muted small"> · PDF, {formatBytes(flyer.size)}</span>
        <p className="row gap flyer-actions">
          <a className="btn small primary" href={url} target="_blank" rel="noopener">
            Open flyer
          </a>
          <a className="btn small" href={url} download={flyer.name}>
            Download
          </a>
        </p>
      </div>
    </div>
  );
}

function SponsorTile({ s, url }: { s: Sponsor; url: FileUrl }) {
  const face = s.logo ? <img src={url(s.logo)} alt={s.name} loading="lazy" /> : <span className="sponsor-name">{s.name}</span>;
  return (
    <li className="sponsor">
      {s.url ? (
        <a className="sponsor-face" href={s.url} target="_blank" rel="sponsored noopener noreferrer" aria-label={`${s.name} (opens their website in a new tab)`}>
          {face}
        </a>
      ) : (
        <span className="sponsor-face">{face}</span>
      )}
      {s.logo && <span className="sponsor-caption">{s.name}</span>}
      {s.message && <span className="muted small">{s.message}</span>}
    </li>
  );
}

export function SponsorsSection({ sponsors, url = fileUrl }: { sponsors: Sponsor[] | undefined; url?: FileUrl }) {
  if (!sponsors?.length) return null;
  return (
    <section className="sponsors" aria-labelledby="sponsors-title">
      <h2 id="sponsors-title">Thanks to our sponsors</h2>
      <ul className="sponsor-grid">
        {sponsors.map((s) => (
          <SponsorTile key={s.id} s={s} url={url} />
        ))}
      </ul>
    </section>
  );
}
