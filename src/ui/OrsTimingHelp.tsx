// When ORS starts and when it moves. Shown in the ORS page's help tip, the
// "How ORS works" explainer and the Guide & FAQ, so all three say the same thing.

export function OrsTimingHelp() {
  return (
    <ul>
      <li>
        <strong>It starts after 5 placement matches.</strong> You show as NR (not rated) until you&apos;ve played 5 rated matches. Each one shows the level you played at,
        based on the score, your opponents and your partner. Your starting ORS is the average of all 5.
      </li>
      <li>After that, every rated match moves your ORS. The lower your reliability, the bigger the move.</li>
      <li>
        <strong>Only your last 50 matches count.</strong> Newer ones count more, and older ones fade out.
      </li>
      <li>
        <strong>After a year without a match, it eases down a little each month</strong> until you play again. Reliability drops from day one.
      </li>
      <li>
        <strong>It moves once a score is final.</strong> That&apos;s when the other side confirms it, when it confirms on its own (after 10 minutes unless the
        director changes that), or when a director enters it. A score waiting to be confirmed doesn&apos;t count yet.
      </li>
      <li>Your new rating shows up within a few seconds.</li>
      <li>If a score is corrected later, that match and every match after it are re-rated.</li>
      <li>
        Tournament matches and league games both count, unless the director turned ORS off for that tournament or league. League scores count once
        they&apos;re confirmed.
      </li>
      <li>Doubles and singles are rated separately, so each has its own 5 placement matches and its own last 50.</li>
    </ul>
  );
}
