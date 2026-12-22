// When ORS starts and when it moves. Shown in the ORS page's help tip, the
// "How ORS works" explainer and the Guide & FAQ, so all three say the same thing.

export function OrsTimingHelp() {
  return (
    <ul>
      <li>
        <strong>It starts after 5 placement matches.</strong> You show as NR (not rated) until you&apos;ve played 5 rated matches. Each one shows the level you played at,
        based on the score, your opponents and your partner. Your starting ORS is the average of all 5.
      </li>
      <li>After that, every rated match moves your ORS.</li>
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
      <li>Doubles and singles are rated separately, so each has its own 5 placement matches.</li>
    </ul>
  );
}
