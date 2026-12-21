import { fileUrl, formatBytes, isImage, type Sponsor, type TournamentFlyer } from "../shared/media";

// What players see of a tournament's flyer and sponsors.

export function FlyerCard({ flyer, tournament, compact = false }: { flyer: TournamentFlyer; tournament: string; compact?: boolean }) {
  const url = fileUrl(flyer.id);
  if (isImage(flyer.mime))
    return (
      <figure className={`card flyer ${compact ? "flyer-compact" : ""}`}>
        <a href={url} target="_blank" rel="noopener" aria-label={`Open the flyer for ${tournament} full size (opens in a new tab)`}>
          <img src={url} alt={`Flyer for ${tournament}`} loading="lazy" />
        </a>
        <figcaption className="muted small">
          <a href={url} target="_blank" rel="noopener">
            Open full size<span className="visually-hidden"> (opens in a new tab)</span>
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
        <strong>Tournament flyer</strong>
        <span className="muted small"> · PDF, {formatBytes(flyer.size)}</span>
        <p className="row gap flyer-actions">
          <a className="btn small primary" href={url} target="_blank" rel="noopener">
            Open flyer<span className="visually-hidden"> (opens in a new tab)</span>
          </a>
          <a className="btn small" href={url} download={flyer.name}>
            Download
          </a>
        </p>
      </div>
    </div>
  );
}

function SponsorTile({ s }: { s: Sponsor }) {
  const face = s.logo ? <img src={fileUrl(s.logo)} alt={s.name} loading="lazy" /> : <span className="sponsor-name">{s.name}</span>;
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

export function SponsorsSection({ sponsors }: { sponsors: Sponsor[] | undefined }) {
  if (!sponsors?.length) return null;
  return (
    <section className="sponsors" aria-labelledby="sponsors-title">
      <h2 id="sponsors-title">Thanks to our sponsors</h2>
      <ul className="sponsor-grid">
        {sponsors.map((s) => (
          <SponsorTile key={s.id} s={s} />
        ))}
      </ul>
    </section>
  );
}
