// What search engines, AI assistants and link previews learn about each page.
// Used by the server (to fill in the HTML before any JavaScript runs, for crawlers
// that never run it) and by the web app (to keep the tab title right as you move around).

import { ORS_MAX, ORS_MIN, PLACEMENT_MATCHES, RECENT_MATCHES } from "./ors";

export const SITE_NAME = "Ordinal";
export const TAGLINE = "Pickleball tournament software";
export const SITE_DESCRIPTION =
  "Run a pickleball tournament players remember. Online sign-ups, brackets, automatic court calls with phone alerts, and live scores.";

// The landing page's feature lists. LandingPage renders these; the server repeats them as plain text for crawlers.
export const PLAYER_FEATURES = [
  {
    icon: "bell",
    title: "Know when you're up",
    body: "Turn on alerts and your phone tells you your court number when your match is called. Sit in the shade, not by the desk.",
    tags: ["Phone alerts", "Court number"],
  },
  {
    icon: "live",
    title: "Every score, as it happens",
    body: "Follow any bracket or court live. Star your friends and see where they play next.",
    tags: ["Live scores", "Follow friends"],
  },
  {
    icon: "partners",
    title: "Sign up with your partner",
    body: "Register online and invite your partner by email. Division full? Join the waitlist and get your turn when a spot opens.",
    tags: ["Partner invites", "Waitlists"],
  },
  {
    icon: "medal",
    title: "Watch your game grow",
    body: "Your rating, wins and medals live in one profile. Earn awards as you play, all the way to the Triple Crown.",
    tags: ["Ratings", "Medals"],
  },
];

/** The rating, in its own panel under the player features. Keep it in step with OrsExplainer. */
export const ORS_FEATURE = {
  title: "See how your game is moving",
  body: `ORS is Ordinal's own pickleball rating, on a scale of ${ORS_MIN} to ${ORS_MAX}. It's an estimate of how you play, with one rating for doubles and one for singles.`,
  points: [
    { title: "The score matters", body: "It's not only about the win. Keep it close against a much stronger team and your rating can go up, even if you lose." },
    { title: `${PLACEMENT_MATCHES} matches to start`, body: `Your first ${PLACEMENT_MATCHES} rated matches set your starting rating, so it never rests on one game.` },
    { title: "Recent play counts most", body: `Only your last ${RECENT_MATCHES} matches count, and the newest ones count the most.` },
    { title: "You can see why", body: "Open a rated match to see what moved your rating and by how much." },
  ],
};

/** For tournament directors. The first is the landing page's featured card; tags are its highlights. */
export const DIRECTOR_FEATURES = [
  {
    icon: "courts",
    title: "Courts that run themselves",
    body: "When a court opens, Ordinal calls the next match and alerts the players. It skips anyone still playing or resting. You shout fewer names, and fewer players ask when they're up.",
    tags: ["Automatic court calls", "Player alerts", "Courts per bracket"],
  },
  {
    icon: "bracket",
    title: "Brackets that feel fair",
    body: "Run pools into playoffs, single or double elimination, or round robin. Seed by rating, then move teams up or down until it looks right.",
    tags: ["Pools to playoffs", "Double elimination", "Round robin"],
  },
  {
    icon: "partners",
    title: "A strong first impression",
    body: "Players sign up online, invite a partner and join the waitlist if it's full. You set the skill levels and ages once, and Ordinal checks them against what players enter.",
    tags: ["Skill and age rules", "Partner invites", "Waitlists"],
  },
  {
    icon: "clock",
    title: "Know when you'll finish",
    body: "Play out the whole day before anyone arrives. Add a court or move a start time, and see about when each bracket should end before you share the schedule.",
    tags: ["Finish-time forecast", "Try more courts"],
  },
  {
    icon: "check",
    title: "A calmer front desk",
    body: "Check players in with one tap. They enter their own scores and the other team confirms, so you can greet people instead of chasing score slips.",
    tags: ["One-tap check-in", "Score confirmation", "Court board"],
  },
  {
    icon: "chart",
    title: "Numbers you can hand off",
    body: "Show your club how the event did, with sign-ups and entry fees in one place. Your treasurer gets a spreadsheet, not a shoebox.",
    tags: ["Live dashboard", "Spreadsheet export"],
  },
];

export const HOST_STEPS = [
  { title: "Apply to be a director", body: "Applying is free. Tell us about your club, and we'll set you up as its Tournament Director. Then add your helpers." },
  { title: "Open sign-ups", body: "Pick your divisions, then share one link with your players." },
  { title: "Run the day", body: "Draw the brackets and start. Ordinal calls the matches from there, so you can be out with your players." },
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
    path: "/ors",
    title: `How the Ordinal Rating System (ORS) works · ${SITE_NAME}`,
    description: "How Ordinal's pickleball rating works: your starting rating, what moves it, reliability, recent matches, time off and the math behind it.",
    index: true,
    changefreq: "monthly",
  },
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

/** Titles for pages behind sign-in: shown in the tab, never indexed. The first match wins. */
const PRIVATE_TITLES: [RegExp, string][] = [
  [/^\/login$/, "Sign in"],
  [/^\/signup$/, "Create an account"],
  [/^\/forgot$/, "Reset your password"],
  [/^\/reset\//, "Choose a new password"],
  [/^\/verify\//, "Confirm your email"],
  [/^\/unsubscribe\//, "Stop club emails"],
  [/^\/invite\//, "Team invite"],
  [/^\/tournaments$/, "My events"],
  [/^\/find$/, "Find events"],
  [/^\/players$/, "Find players"],
  [/^\/leagues$/, "Leagues"],
  [/^\/leagues\/new$/, "Create event"],
  [/^\/leagues\/join\//, "Join a league"],
  [/^\/leagues\/[^/]+\/promo$/, "Flyer and sponsors"],
  [/^\/leagues\//, "League"],
  [/^\/u\//, "Player profile"],
  [/^\/ratings$/, "Your ORS"],
  [/^\/ratings\/simulator$/, "ORS simulator"],
  [/^\/new$/, "Create event"],
  [/^\/account$/, "Account"],
  [/^\/guide$/, "Director guide"],
  [/^\/admin$/, "Site admin"],
  [/^\/host$/, "Host a tournament"],
  [/^\/apply$/, "Be a tournament director"],
  [/^\/clubs\/new$/, "Start a club"],
  [/^\/clubs\/join\//, "Join a club"],
  [/^\/clubs\//, "Club"],
  [/^\/pay\/test\/connect\//, "Test payout setup"],
  [/^\/pay\/test\//, "Test checkout"],
  [/^\/dev\/mail$/, "Test inbox"],
];

/** Pages inside a tournament, by what follows /t/<id>/. */
const TOURNAMENT_TITLES: [RegExp, string][] = [
  [/^events$/, "Brackets"],
  [/^events\//, "Live bracket"],
  [/^players\//, "Player"],
  [/^following$/, "Following"],
  [/^courts$/, "Courts"],
  [/^register$/, "Registration"],
  [/^account$/, "Account"],
  [/^director$/, "Director"],
  [/^director\/new-event$/, "New bracket"],
  [/^director\/check-in$/, "Check-in"],
  [/^director\/start-times$/, "Start times"],
  [/^director\/draw$/, "Draw brackets"],
  [/^director\/simulator$/, "Schedule simulator"],
  [/^director\/dashboard$/, "Dashboard"],
  [/^director\/registration$/, "Manage registration"],
  [/^director\/settings$/, "Tournament settings"],
  [/^director\/promo$/, "Flyer and sponsors"],
];

/** Every address the web app answers; anything else is a real 404. */
const KNOWN_PATHS: RegExp[] = [
  /^\/$/,
  /^\/(login|signup|forgot|terms|privacy|text-terms|prize-rules|ors|tournaments|find|leagues|new|host|apply|account|guide|admin|following|courts|register|ratings)$/,
  /^\/(reset|verify|unsubscribe|invite|u)\/[^/]+$/,
  /^\/clubs\/(new|join\/[^/]+|[^/]+)$/,
  /^\/leagues\/(new|join\/[^/]+|[^/]+(\/promo)?)$/,
  /^\/pay\/test\/(connect\/)?[^/]+$/,
  /^\/ratings\/simulator$/,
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

/** A page's own name, from its address alone (so it never says whose tournament, league or profile it is). Null for the home page, a tournament's front page, and addresses we don't know. */
export function pageName(path: string): string | null {
  const p = strip(path);
  const inside = /^\/t\/[^/]+\/(.+)$/.exec(p)?.[1];
  const hit = inside ? TOURNAMENT_TITLES.find(([re]) => re.test(inside)) : PRIVATE_TITLES.find(([re]) => re.test(p));
  return hit?.[1] ?? PUBLIC_PAGES.find((x) => x.path === p && p !== "/")?.title.replace(` · ${SITE_NAME}`, "") ?? (inside || !isKnownPath(p) ? "Page not found" : null);
}

export function pageMeta(path: string): PageMeta {
  const p = strip(path);
  if (BRACKET.test(p))
    return { title: `Live bracket · ${SITE_NAME}`, description: "Follow this pickleball bracket live: scores, courts and who plays next.", index: false, shared: true };
  const pub = PUBLIC_PAGES.find((x) => x.path === p);
  if (pub) return { title: pub.title, description: pub.description, index: true };
  const name = pageName(p);
  return { title: name ? `${name} · ${SITE_NAME}` : `${SITE_NAME} · ${TAGLINE}`, description: SITE_DESCRIPTION, index: false };
}
