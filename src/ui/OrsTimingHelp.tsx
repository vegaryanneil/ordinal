// When ORS starts and when it moves. Shown in the ORS page's help tip, the
// "How ORS works" explainer and the Guide & FAQ, so all three say the same thing.

export function OrsTimingHelp() {
  return (
    <ul>
      <li>
        <strong>It starts with your first rated match.</strong> Until then you show as NR (not rated). You start at your DUPR if you added one, or at 3.500.
      </li>
      <li>
        <strong>It moves once a score is final.</strong> That&apos;s when the other side confirms it, when it confirms on its own (after 10 minutes unless the
        director changes that), or when a director enters it. A score waiting to be confirmed doesn&apos;t count yet.
      </li>
      <li>Your new rating shows up within a few seconds.</li>
      <li>If a score is corrected later, that match and every match after it are re-rated.</li>
      <li>
        Tournament matches and league games both count, unless the director turned ORS off for that tournament or league. League scores count as soon as
        they&apos;re entered.
      </li>
      <li>Doubles and singles are rated separately. New ratings move fast and show as provisional until they&apos;re 60% reliable.</li>
    </ul>
  );
}
