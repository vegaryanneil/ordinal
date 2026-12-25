// What search engines, AI assistants and link previews learn about each page.
// Used by the server (to fill in the HTML before any JavaScript runs, for crawlers
// that never run it) and by the web app (to keep the tab title right as you move around).

export const SITE_NAME = "Ordinal";
export const TAGLINE = "Pickleball tournament software";
export const SITE_DESCRIPTION =
  "Pickleball tournament software for players, directors and clubs: online registration and payments, brackets, automatic court calls by text or push alert, and live scores.";

// The landing page's feature lists. LandingPage renders these; the server repeats them as plain text for crawlers.
export const PLAYER_FEATURES = [
  {
    icon: "bell",
    title: "Know when you're up",
    body: "Get a push alert or text the moment your match is called, with the court number. No more hovering by the desk.",
    tags: ["Push alerts", "Texts"],
  },
  {
    icon: "live",
    title: "Live brackets and scores",
    body: "Follow every bracket, court and score as it happens. Star your friends to see where they're playing next.",
    tags: ["Live scores", "Follow friends"],
  },
  {
    icon: "partners",
    title: "Sign up with your partner",
    body: "Register and pay online, then invite your partner by email. If a division is full, join the waitlist and we'll offer you the next spot.",
    tags: ["Partner invites", "Waitlists"],
  },
  {
    icon: "medal",
    title: "A profile that travels with you",
    body: "See your ratings, wins and medals from every event in one place. Unlock awards as you play, all the way to the Triple Crown.",
    tags: ["Ratings", "Medals"],
  },
];

/** For organizers. The first is the landing page's featured card; tags are its highlights. */
export const DIRECTOR_FEATURES = [
  {
    icon: "courts",
    title: "Courts that run themselves",
    body: "Matches go to the next open court on their own, and players get called. You can keep each bracket on the courts you pick.",
    tags: ["Automatic court calls", "Text and push alerts", "Courts per bracket"],
  },
  {
    icon: "bracket",
    title: "Any format",
    body: "Pools into playoffs, single or double elimination, round robin. Seed by rating, then drag to adjust.",
    tags: ["Pools to playoffs", "Double elimination", "Round robin"],
  },
  {
    icon: "card",
    title: "Registration and payments",
    body: "Set team limits and skill and age rules for each division. Players invite partners and join waitlists. Card payments go to your club.",
    tags: ["Skill and age rules", "Waitlists", "Card payments"],
  },
  {
    icon: "clock",
    title: "See the day before it starts",
    body: "The schedule simulator shows when each bracket should finish. Add a court or move a start time before anyone shows up.",
    tags: ["Finish-time forecast", "Try more courts"],
  },
  {
    icon: "check",
    title: "Check-in and the desk",
    body: "One-tap check-in, scores confirmed by both teams, and a live court board for the big screen.",
    tags: ["One-tap check-in", "Score confirmation", "Court board"],
  },
  {
    icon: "chart",
    title: "Numbers you can hand off",
    body: "See money, sign-ups and payouts on one dashboard. Download spreadsheets for your treasurer.",
    tags: ["Live dashboard", "Spreadsheet export"],
  },
];

export const HOST_STEPS = [
  { title: "Start a club", body: "Free, takes a minute. Invite co-directors and desk staff." },
  { title: "Open registration", body: "Add divisions and limits, then share one link with players." },
  { title: "Run the day", body: "Draw brackets, hit start, and let the courts call themselves." },
];

export interface PageMeta {
  title: string;
  description: string;
  /** false: keep it out of search results (pages behind sign-in, links with tokens). */
  index: boolean;
  /** Made to be sent to friends: its link preview points at the page itself, not the home page. */
  shared?: boolean;
}

/** Pages anyone can read without signing in: the ones in the sitemap. */
export const PUBLIC_PAGES: (PageMeta & { path: string; changefreq: "weekly" | "monthly" | "yearly" })[] = [
  { path: "/", title: `${SITE_NAME} · ${TAGLINE}`, description: SITE_DESCRIPTION, index: true, changefreq: "weekly" },
  {
    path: "/terms",
    title: `Terms of Service · ${SITE_NAME}`,
    description: "The rules for using Ordinal to run, enter and follow pickleball tournaments.",
    index: true,
    changefreq: "yearly",
  },
  {
    path: "/privacy",
    title: `Privacy Policy · ${SITE_NAME}`,
    description: "What Ordinal collects, who can see it, and how to delete your account and data.",
    index: true,
    changefreq: "yearly",
  },
  {
    path: "/text-terms",
    title: `Text Message Terms · ${SITE_NAME}`,
    description: "How Ordinal's match alert texts work: what we send, how often, and how to stop them.",
    index: true,
    changefreq: "yearly",
  },
  {
    path: "/prize-rules",
    title: `Prize Division Rules · ${SITE_NAME}`,
    description: "How prize money divisions work on Ordinal: entry, payouts and eligibility.",
    index: true,
    changefreq: "yearly",
  },
];

/** Titles for pages behind sign-in: shown in the tab, never indexed. */
const PRIVATE_TITLES: [RegExp, string][] = [
  [/^\/login$/, "Sign in"],
  [/^\/signup$/, "Create an account"],
  [/^\/forgot$/, "Reset your password"],
  [/^\/tournaments$/, "My tournaments"],
  [/^\/find$/, "Find a tournament"],
  [/^\/leagues\/join\//, "Join a league"],
  [/^\/leagues(\/.*)?$/, "Leagues"],
  [/^\/u\//, "Player profile"],
  [/^\/ratings$/, "Your ORS"],
  [/^\/new$/, "New tournament"],
  [/^\/account$/, "Account"],
  [/^\/guide$/, "Director guide"],
  [/^\/admin$/, "Site admin"],
  [/^\/clubs\/new$/, "Start a club"],
  [/^\/clubs\//, "Club"],
];

/** Every address the web app answers; anything else is a real 404. */
const KNOWN_PATHS: RegExp[] = [
  /^\/$/,
  /^\/(login|signup|forgot|terms|privacy|text-terms|prize-rules|tournaments|find|leagues|new|account|guide|admin|following|courts|register|ratings)$/,
  /^\/(reset|verify|invite|u)\/[^/]+$/,
  /^\/clubs\/(new|join\/[^/]+|[^/]+)$/,
  /^\/leagues\/(new|join\/[^/]+|[^/]+)$/,
  /^\/pay\/test\/(connect\/)?[^/]+$/,
  /^\/dev\/mail$/,
  /^\/t\/[^/]+(\/.*)?$/,
  /^\/(events|players|director)(\/.*)?$/,
];

const strip = (path: string) => (path.length > 1 ? path.replace(/\/+$/, "") : path);

export function isKnownPath(path: string): boolean {
  const p = strip(path);
  return KNOWN_PATHS.some((re) => re.test(p));
}

/** One bracket. The preview says what it is without naming the event or anyone in it. */
const BRACKET = /^\/t\/[^/]+\/events\/[^/]+$/;

export function pageMeta(path: string): PageMeta {
  const p = strip(path);
  if (BRACKET.test(p))
    return { title: `Live bracket · ${SITE_NAME}`, description: "Follow this pickleball bracket live: scores, courts and who plays next.", index: false, shared: true };
  const pub = PUBLIC_PAGES.find((x) => x.path === p);
  if (pub) return { title: pub.title, description: pub.description, index: true };
  const hit = PRIVATE_TITLES.find(([re]) => re.test(p));
  if (hit) return { title: `${hit[1]} · ${SITE_NAME}`, description: SITE_DESCRIPTION, index: false };
  if (!isKnownPath(p)) return { title: `Page not found · ${SITE_NAME}`, description: SITE_DESCRIPTION, index: false };
  return { title: `${SITE_NAME} · ${TAGLINE}`, description: SITE_DESCRIPTION, index: false };
}
