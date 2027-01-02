// Search engines, AI assistants and link previews.
//
// Ordinal is a single-page app: without help, a crawler that doesn't run JavaScript
// (most AI crawlers, every link preview) sees an empty page. So the server fills in
// each page's HTML before sending it: the right title, description and share card,
// structured data, and the public pages' text. It also serves robots.txt, a sitemap
// and llms.txt (a plain-text summary written for AI assistants).
//
// Only pages anyone can read without signing in are indexed. Tournament pages,
// profiles and everything else behind sign-in are marked noindex and say nothing
// about their contents.

import type { Express, Request } from "express";
import {
  DIRECTOR_FEATURES,
  HOST_STEPS,
  ORS_FEATURE,
  PLAYER_FEATURES,
  PUBLIC_PAGES,
  SITE_DESCRIPTION,
  SITE_NAME,
  TAGLINE,
  isKnownPath,
  pageMeta,
} from "../src/shared/seo";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** AI crawlers named outright, so it's clear they're welcome on the public pages. */
const AI_CRAWLERS = ["GPTBot", "OAI-SearchBot", "ChatGPT-User", "ClaudeBot", "Claude-SearchBot", "Claude-User", "PerplexityBot", "Perplexity-User", "Google-Extended", "Applebot-Extended", "CCBot"];
/** Never useful in search: the API, the test inbox, and links that carry a private token. */
const DISALLOW = ["/api/", "/dev/", "/reset/", "/verify/", "/invite/", "/clubs/join/", "/leagues/join/", "/pay/"];

export function robotsTxt(origin: string): string {
  const rules = DISALLOW.map((p) => `Disallow: ${p}`).join("\n");
  return [
    "# Ordinal: pickleball tournament software.",
    "# Public pages are open to search engines and AI assistants. A summary for AI assistants is at /llms.txt.",
    "",
    "User-agent: *",
    "Allow: /",
    rules,
    "",
    ...AI_CRAWLERS.flatMap((bot) => [`User-agent: ${bot}`, "Allow: /", rules, ""]),
    `Sitemap: ${origin}/sitemap.xml`,
    "",
  ].join("\n");
}

export function sitemapXml(origin: string, lastmod: string): string {
  const urls = PUBLIC_PAGES.map(
    (p) => `  <url>\n    <loc>${esc(origin + p.path)}</loc>\n    <lastmod>${lastmod}</lastmod>\n    <changefreq>${p.changefreq}</changefreq>\n  </url>`,
  ).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

export function llmsTxt(origin: string): string {
  const list = (items: { title: string; body: string }[]) => items.map((f) => `- **${f.title}**: ${f.body}`).join("\n");
  return `# ${SITE_NAME}

> ${SITE_DESCRIPTION}

${SITE_NAME} (${origin}) is a web app for running pickleball tournaments. It works in any phone or computer browser; there is nothing to download. Players can add it to their home screen.

## Who it's for

- **Players** find tournaments, register online, invite a partner, and can turn on phone alerts for when their match is called to a court.
- **Tournament directors and clubs** set up divisions, take registrations, draw brackets, and let the courts call matches on their own on tournament day. Starting a club is free.

## For players

${list(PLAYER_FEATURES)}

## Ordinal Rating System (ORS)

${ORS_FEATURE.body}

${list(ORS_FEATURE.points)}

## For directors and clubs

${list(DIRECTOR_FEATURES)}

## How to host a tournament

${HOST_STEPS.map((s, i) => `${i + 1}. **${s.title}**: ${s.body}`).join("\n")}

## Formats and features

- Formats: pool play into playoffs, single elimination, double elimination, round robin.
- Doubles, mixed doubles and singles, with skill (DUPR or ORS) and age limits per division.
- Waitlists that offer open spots to the next team automatically.
- Automatic court assignment and court calls by phone alert.
- Live brackets, scores and a court board for a big screen.
- Check-in, score entry confirmed by both teams, and a schedule simulator.
- Prize money ("moneyball") divisions, leagues, player profiles with ratings and medals.

## Pages

- [Home](${origin}/): what Ordinal does, for players and for directors.
- [How the Ordinal Rating System (ORS) works](${origin}/ors): starting ratings, what moves them, reliability, time off and the math.
- [Terms of Service](${origin}/terms)
- [Privacy Policy](${origin}/privacy): players' phone numbers, gender and date of birth are private. Tournament directors see a player's email and phone only while that player is signed up for their event.
- [Text Message Terms](${origin}/text-terms)
- [Prize Division Rules](${origin}/prize-rules)

Tournaments, brackets and player profiles are behind sign-in (or "continue as a guest"), so they aren't listed here.
`;
}

function structuredData(origin: string): string {
  const data = [
    { "@context": "https://schema.org", "@type": "Organization", name: SITE_NAME, url: origin + "/", logo: `${origin}/icon-512.png` },
    { "@context": "https://schema.org", "@type": "WebSite", name: SITE_NAME, url: origin + "/", description: SITE_DESCRIPTION },
    {
      "@context": "https://schema.org",
      "@type": "WebApplication",
      name: SITE_NAME,
      url: origin + "/",
      description: SITE_DESCRIPTION,
      applicationCategory: "SportsApplication",
      operatingSystem: "Any (web browser)",
      browserRequirements: "Requires JavaScript",
      featureList: [...PLAYER_FEATURES, { title: "Ordinal Rating System (ORS)" }, ...DIRECTOR_FEATURES].map((f) => f.title),
    },
  ];
  // "<" can't appear inside the script, so nothing in the data can close it early.
  return `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>`;
}

/** The text a crawler reads before (or instead of) the app; React replaces it when it starts. */
function crawlerBody(path: string, origin: string): string {
  const meta = pageMeta(path);
  const nav = `<p><a href="/">Home</a> · <a href="/ors">How ORS works</a> · <a href="/terms">Terms</a> · <a href="/privacy">Privacy</a> · <a href="/text-terms">Text message terms</a> · <a href="/prize-rules">Prize division rules</a></p>`;
  const wrap = (inner: string) => `<main class="seo-fallback" style="max-width:760px;margin:0 auto;padding:24px 20px;font-family:system-ui,sans-serif;line-height:1.5">${inner}${nav}</main>`;
  if (path === "/") {
    const items = (fs: { title: string; body: string }[]) => `<ul>${fs.map((f) => `<li><strong>${esc(f.title)}.</strong> ${esc(f.body)}</li>`).join("")}</ul>`;
    return wrap(
      `<h1>${esc(SITE_NAME)}: ${esc(TAGLINE.toLowerCase())}</h1>` +
        `<p><strong>You run the tournament. Ordinal runs the courts.</strong> ${esc(SITE_DESCRIPTION)}</p>` +
        `<p><a href="/find">Find a tournament now</a> · <a href="/host">Host a tournament now</a> · <a href="/apply">Apply now to be a director</a> · <a href="/signup">Create an account</a></p>` +
        `<h2>For players</h2>${items(PLAYER_FEATURES)}` +
        `<h2>Ordinal Rating System (ORS)</h2><p>${esc(ORS_FEATURE.body)}</p>${items(ORS_FEATURE.points)}` +
        `<h2>For directors and clubs</h2>${items(DIRECTOR_FEATURES)}` +
        `<h2>How to host a tournament</h2><ol>${HOST_STEPS.map((s) => `<li><strong>${esc(s.title)}.</strong> ${esc(s.body)}</li>`).join("")}</ol>` +
        `<p>Works on any phone; nothing to download. More for AI assistants at <a href="${esc(origin)}/llms.txt">/llms.txt</a>.</p>`,
    );
  }
  if (path === "/ors")
    return wrap(
      `<h1>How the Ordinal Rating System (ORS) works</h1><p>${esc(ORS_FEATURE.body)} It isn't an official rating, and it isn't connected to DUPR or any other rating company.</p>` +
        `<ul>${ORS_FEATURE.points.map((f) => `<li><strong>${esc(f.title)}.</strong> ${esc(f.body)}</li>`).join("")}</ul>`,
    );
  if (meta.index) return wrap(`<h1>${esc(meta.title.split(" · ")[0])}</h1><p>${esc(meta.description)}</p>`);
  return "";
}

/** The app's HTML for one address, filled in for crawlers and link previews. */
export function renderPage(html: string, path: string, origin: string): { status: number; html: string } {
  const meta = pageMeta(path);
  const known = isKnownPath(path);
  const url = origin + (path === "/" ? "/" : path.replace(/\/+$/, ""));
  const head = [
    `<title>${esc(meta.title)}</title>`,
    `<meta name="description" content="${esc(meta.description)}" />`,
    meta.index ? `<link rel="canonical" href="${esc(url)}" />` : `<meta name="robots" content="noindex" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="${SITE_NAME}" />`,
    `<meta property="og:title" content="${esc(meta.title)}" />`,
    `<meta property="og:description" content="${esc(meta.description)}" />`,
    `<meta property="og:url" content="${esc(meta.index || meta.shared ? url : origin + "/")}" />`,
    `<meta property="og:image" content="${origin}/og.png" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    `<meta property="og:image:alt" content="Ordinal: you run the tournament, Ordinal runs the courts." />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    path === "/" ? structuredData(origin) : "",
  ]
    .filter(Boolean)
    .join("\n    ");
  const out = html
    .replace(/<title>[^<]*<\/title>\s*<meta name="description"[^>]*>/, head)
    .replace('<div id="root"></div>', `<div id="root">${crawlerBody(path, origin)}</div>`);
  return { status: known ? 200 : 404, html: out };
}

/** robots.txt, sitemap.xml, llms.txt and the filled-in app HTML. Mount after the API and static files. */
export function mountSeo(app: Express, opts: { publicUrl?: string; indexHtml: () => string; lastmod?: string }) {
  const origin = (req: Request) => (opts.publicUrl ? new URL(opts.publicUrl).origin : `${req.protocol}://${req.headers.host}`);
  const lastmod = opts.lastmod ?? new Date().toISOString().slice(0, 10);
  const text = (type: string, body: (req: Request) => string) => (req: Request, res: import("express").Response) => {
    res.type(type).setHeader("Cache-Control", "public, max-age=3600");
    res.send(body(req));
  };
  app.get("/robots.txt", text("text/plain", (req) => robotsTxt(origin(req))));
  app.get("/sitemap.xml", text("application/xml", (req) => sitemapXml(origin(req), lastmod)));
  app.get("/llms.txt", text("text/plain", (req) => llmsTxt(origin(req))));
  // Every other address the app might show: its HTML, filled in (404 status for unknown ones).
  app.get(/^\/(?!api\/).*/, (req, res) => {
    const { status, html } = renderPage(opts.indexHtml(), req.path, origin(req));
    res.status(status).type("html").setHeader("Cache-Control", "no-cache");
    res.send(html);
  });
}
