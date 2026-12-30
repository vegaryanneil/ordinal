import type { CSSProperties } from "react";

/**
 * The top of a tournament's or league's card: its flyer when it has an image one (shown
 * whole, over a blurred copy so any shape fills the frame), otherwise a cover with its name.
 */
export function CardCover({ name, image, color, pdf }: { name: string; image: string | null; color?: string; pdf?: boolean }) {
  if (image)
    return (
      <span className="t-card-cover">
        <img className="t-card-backdrop" src={image} alt="" loading="lazy" />
        <img className="t-card-flyer" src={image} alt="" loading="lazy" />
      </span>
    );
  return (
    <span className="t-card-cover t-card-plain" style={{ "--cover": color ?? "var(--brand)" } as CSSProperties}>
      <span className="t-card-plain-name">{name}</span>
      {pdf && <span className="t-card-pdf">PDF flyer</span>}
    </span>
  );
}
