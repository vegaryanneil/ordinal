// Where a tournament is played. Every tournament needs one, so players can find
// events near them (the finder filters by state and city). US addresses for now:
// a two-letter state code and a five-digit ZIP (ZIP+4 allowed).

export interface Address {
  street: string;
  city: string;
  /** Two-letter code, e.g. "TX". */
  state: string;
  /** "78701" or "78701-1234". */
  postalCode: string;
}

export const US_STATES: [code: string, name: string][] = [
  ["AL", "Alabama"], ["AK", "Alaska"], ["AZ", "Arizona"], ["AR", "Arkansas"], ["CA", "California"],
  ["CO", "Colorado"], ["CT", "Connecticut"], ["DE", "Delaware"], ["DC", "District of Columbia"], ["FL", "Florida"],
  ["GA", "Georgia"], ["HI", "Hawaii"], ["ID", "Idaho"], ["IL", "Illinois"], ["IN", "Indiana"],
  ["IA", "Iowa"], ["KS", "Kansas"], ["KY", "Kentucky"], ["LA", "Louisiana"], ["ME", "Maine"],
  ["MD", "Maryland"], ["MA", "Massachusetts"], ["MI", "Michigan"], ["MN", "Minnesota"], ["MS", "Mississippi"],
  ["MO", "Missouri"], ["MT", "Montana"], ["NE", "Nebraska"], ["NV", "Nevada"], ["NH", "New Hampshire"],
  ["NJ", "New Jersey"], ["NM", "New Mexico"], ["NY", "New York"], ["NC", "North Carolina"], ["ND", "North Dakota"],
  ["OH", "Ohio"], ["OK", "Oklahoma"], ["OR", "Oregon"], ["PA", "Pennsylvania"], ["PR", "Puerto Rico"],
  ["RI", "Rhode Island"], ["SC", "South Carolina"], ["SD", "South Dakota"], ["TN", "Tennessee"], ["TX", "Texas"],
  ["UT", "Utah"], ["VT", "Vermont"], ["VA", "Virginia"], ["WA", "Washington"], ["WV", "West Virginia"],
  ["WI", "Wisconsin"], ["WY", "Wyoming"],
];

const STATE_NAMES = new Map(US_STATES);

export const stateName = (code: string) => STATE_NAMES.get(code) ?? code;

export const emptyAddress = (): Address => ({ street: "", city: "", state: "", postalCode: "" });

/** The first problem with an address, in words a director can act on; null when it's complete. */
export function addressProblem(a: Partial<Record<keyof Address, unknown>> | null | undefined): string | null {
  const s = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  if (!a || typeof a !== "object") return "Add the tournament's address.";
  if (!s(a.street)) return "Add the street address.";
  if (s(a.street).length > 120) return "Keep the street address under 120 characters.";
  if (!s(a.city)) return "Add the city.";
  if (s(a.city).length > 60) return "Keep the city under 60 characters.";
  if (!STATE_NAMES.has(s(a.state).toUpperCase())) return "Choose the state.";
  if (!/^\d{5}(-\d{4})?$/.test(s(a.postalCode))) return "Enter a 5-digit ZIP code.";
  return null;
}

/** The first problem with where a player says they play; null when it's fine. */
export function placeProblem(a: { city?: unknown; state?: unknown } | null | undefined): string | null {
  const s = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  if (!s(a?.city)) return "Add your city.";
  if (s(a?.city).length > 60) return "Keep the city under 60 characters.";
  if (!/\p{L}/u.test(s(a?.city))) return "Enter your city's name.";
  if (!STATE_NAMES.has(s(a?.state).toUpperCase())) return "Choose your state.";
  return null;
}

/** Trimmed, with the state in capitals and the city's spacing tidied. Call after addressProblem says it's fine. */
export function cleanAddress(a: Record<keyof Address, unknown>): Address {
  const s = (v: unknown) => String(v).trim().replace(/\s+/g, " ");
  return { street: s(a.street), city: s(a.city), state: s(a.state).toUpperCase(), postalCode: s(a.postalCode) };
}

/** "Austin, TX" */
export const cityState = (a: Pick<Address, "city" | "state"> | null | undefined) => (a ? `${a.city}, ${a.state}` : "");

/** "1200 Example Ave, Austin, TX 78701" */
export const formatAddress = (a: Address | null | undefined) => (a ? `${a.street}, ${a.city}, ${a.state} ${a.postalCode}` : "");

/** For grouping cities: same city regardless of capitals or spacing. */
export const cityKey = (a: Address) => `${a.city.toLowerCase()}|${a.state}`;

// The time zone most of each state is on. timezones.ts handles the states with two.
const ZONES: [zone: string, states: string][] = [
  ["America/New_York", "CT DE DC FL GA IN KY ME MD MA MI NH NJ NY NC OH PA RI SC VT VA WV"],
  ["America/Chicago", "AL AR IL IA KS LA MN MS MO NE ND OK SD TN TX WI"],
  ["America/Denver", "CO ID MT NM UT WY"],
  ["America/Phoenix", "AZ"],
  ["America/Los_Angeles", "CA NV OR WA"],
  ["America/Anchorage", "AK"],
  ["Pacific/Honolulu", "HI"],
  ["America/Puerto_Rico", "PR"],
];

/** The time zone for a state code. Tournaments from before addresses existed use Central. */
export const stateTimeZone = (state: string | undefined) => ZONES.find(([, states]) => state && states.split(" ").includes(state))?.[0] ?? "America/Chicago";
