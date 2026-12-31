import { NavLink } from "../nav";
import { useStore } from "../store";
import { ScrollTabs } from "./ScrollTabs";

export interface ToolGroup {
  name: string;
  links: [to: string, label: string][];
}

/** The director's pages this person may open. The ones for the day come first; the ones used once come last. */
export function useDirectorTools(): ToolGroup[] {
  const { state, can } = useStore();
  const director = can("brackets.create");
  const here = Object.values(state.players);
  const groups: { name: string; links: ([string, string] | false)[] }[] = [
    {
      name: "Game day",
      links: [
        can("checkin") && ["/director/check-in", `Check-in${state.settings.requireCheckIn ? ` (${here.filter((p) => p.checkedInAt).length}/${here.length})` : ""}`],
        can("courts") && ["/courts", "Courts"],
        can("registration.desk") && ["/director/dashboard", "Dashboard"],
      ],
    },
    {
      name: "Plan",
      links: [
        director && ["/director/registration", "Registration & payments"],
        director && ["/director/start-times", "Start times"],
        director && ["/director/draw", "Draw brackets"],
        director && ["/director/simulator", "Schedule simulator"],
      ],
    },
    {
      name: "Set up",
      links: [
        can("tournament.edit") && ["/director/promo", "Flyer and sponsors"],
        can("staff.view") && ["/director/settings", "Tournament settings"],
      ],
    },
  ];
  return groups.map((g) => ({ name: g.name, links: g.links.filter((l): l is [string, string] => !!l) })).filter((g) => g.links.length);
}

/** The same links on every director page, so the next job is always one tap away. */
export function DirectorNav() {
  const tools = useDirectorTools();
  const { can } = useStore();
  return (
    <ScrollTabs label={can("brackets.create") ? "Director pages" : "Game day pages"} className="director-nav">
      <NavLink to="/director" end>
        Overview
      </NavLink>
      {tools.flatMap((g) =>
        g.links.map(([to, label]) => (
          <NavLink key={to} to={to}>
            {label}
          </NavLink>
        )),
      )}
    </ScrollTabs>
  );
}
