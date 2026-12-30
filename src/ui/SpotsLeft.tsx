/** At this many spots or fewer, we say "Only". It's always the real count. */
const FEW = 3;

export const spotsLeftLabel = (left: number) => `${left <= FEW ? "Only " : ""}${left} spot${left === 1 ? "" : "s"} left`;

/** How many spots are open, highlighted when there are only a few. */
export function SpotsLeft({ left, of }: { left: number; of: number }) {
  if (left <= FEW) return <span className="pill pill-called">{spotsLeftLabel(left)}</span>;
  return (
    <>
      {left} of {of} spots left
    </>
  );
}
