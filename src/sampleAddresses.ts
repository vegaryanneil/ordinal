import type { Address } from "./shared/address";

// Made-up addresses for the demo and sample tournaments, spread over a few
// states so the finder's state and city filters have something to show.

const RIVERSIDE: Address = { street: "2400 Riverside Dr", city: "Austin", state: "TX", postalCode: "78741" };
const LAKESIDE: Address = { street: "350 Lakeshore Blvd", city: "Madison", state: "WI", postalCode: "53703" };

export const SAMPLE_ADDRESSES: Record<string, Address> = {
  "winter-smash": RIVERSIDE,
  "summer-slam": RIVERSIDE,
  "fall-classic": { street: "1500 Brushy Creek Rd", city: "Cedar Park", state: "TX", postalCode: "78613" },
  "turkey-trot-doubles": { street: "800 Main St", city: "Round Rock", state: "TX", postalCode: "78664" },
  "autumn-invitational": LAKESIDE,
  "lakeside-spring-open": LAKESIDE,
  "metro-league-night": { street: "1700 Market St", city: "Denver", state: "CO", postalCode: "80202" },
  "harbor-city-championships": { street: "1000 Harbor Dr", city: "San Diego", state: "CA", postalCode: "92101" },
  "founders-invitational": { street: "4500 Camelback Rd", city: "Phoenix", state: "AZ", postalCode: "85018" },
};
