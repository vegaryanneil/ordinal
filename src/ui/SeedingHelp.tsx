// How Auto-seed orders teams, including unrated players. Shown in the help tip
// next to Auto-seed and in the Guide & FAQ, so both always say the same thing.

export function SeedingHelp() {
  return (
    <ul>
      <li>Each team&apos;s players&apos; ratings are added up. The highest total gets seed 1, then it goes down from there.</li>
      <li>
        <strong>If one or both players are unrated</strong>, the team can&apos;t get a fair total. It goes below every fully rated team. The same goes
        for a team still missing a partner. A player still in their 5 ORS placement matches has no ORS yet.
      </li>
      <li>Unrated teams stay in their current order: the order they signed up, unless you moved them.</li>
      <li>
        With <em>Higher of DUPR or ORS</em>, a player with just one of the two ratings counts as rated. That leaves fewer teams at the bottom.
      </li>
      <li>Teams with the same total keep their current order.</li>
      <li>Know an unrated player is strong? Move their team up with ▲▼ before you draw.</li>
    </ul>
  );
}
