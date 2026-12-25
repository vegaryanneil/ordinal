import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import express from "express";
import { describe, expect, it } from "vitest";
import { llmsTxt, mountSeo, renderPage, robotsTxt, sitemapXml } from "./seo";

const HTML = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const O = "https://ordinalpickleball.com";

describe("search engines and AI assistants", () => {
  it("gives the home page its title, share card, structured data and readable text", () => {
    const { status, html } = renderPage(HTML, "/", O);
    expect(status).toBe(200);
    expect(html).toContain("<title>Ordinal · Pickleball tournament software</title>");
    expect(html).toContain(`<link rel="canonical" href="${O}/" />`);
    expect(html).toContain(`<meta property="og:image" content="${O}/og.png" />`);
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image" />');
    expect(html).not.toContain("noindex");
    const ld = JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)![1]);
    expect(ld.map((d: { "@type": string }) => d["@type"])).toEqual(["Organization", "WebSite", "WebApplication"]);
    // A crawler that never runs JavaScript still reads what Ordinal is.
    const root = html.slice(html.indexOf('<div id="root">'));
    expect(root).toContain("<h1>");
    expect(root).toContain("Know when you're up");
    expect(root).toContain("Courts that run themselves");
    expect(html.match(/<title>/g)).toHaveLength(1);
    expect(html.match(/name="description"/g)).toHaveLength(1);
  });

  it("indexes the legal pages with their own titles", () => {
    const { status, html } = renderPage(HTML, "/privacy/", O);
    expect(status).toBe(200);
    expect(html).toContain("<title>Privacy Policy · Ordinal</title>");
    expect(html).toContain(`<link rel="canonical" href="${O}/privacy" />`);
    expect(html).toContain("<h1>Privacy Policy</h1>");
  });

  it("keeps pages behind sign-in out of search, and says nothing about what's on them", () => {
    for (const path of ["/t/riverside-winter-classic/events", "/u/me", "/find", "/account", "/reset/abc123"]) {
      const { status, html } = renderPage(HTML, path, O);
      expect(status).toBe(200);
      expect(html).toContain('<meta name="robots" content="noindex" />');
      expect(html).not.toContain("canonical");
      expect(html).not.toContain("riverside");
      expect(html).not.toContain("abc123");
      expect(html).toContain('<div id="root"></div>');
    }
  });

  it("previews a shared bracket link as itself, without naming the event", () => {
    const { status, html } = renderPage(HTML, "/t/t-1/events/e-2", O);
    expect(status).toBe(200);
    expect(html).toContain('<meta property="og:title" content="Live bracket · Ordinal" />');
    expect(html).toContain(`<meta property="og:url" content="${O}/t/t-1/events/e-2" />`);
    expect(html).toContain('<meta name="robots" content="noindex" />');
    // Other sign-in pages still point previews at the home page.
    expect(renderPage(HTML, "/account", O).html).toContain(`<meta property="og:url" content="${O}/" />`);
  });

  it("answers unknown addresses with a real 404", () => {
    const { status, html } = renderPage(HTML, "/no-such-page", O);
    expect(status).toBe(404);
    expect(html).toContain("noindex");
    expect(html).toContain("Page not found");
  });

  it("escapes anything odd in the address", () => {
    const { html } = renderPage(HTML, '/"><script>alert(1)</script>', O);
    expect(html).not.toContain("<script>alert");
  });

  it("lists only public pages in the sitemap, and welcomes AI crawlers in robots.txt", () => {
    const map = sitemapXml(O, "2026-12-21");
    expect(map).toContain(`<loc>${O}/</loc>`);
    expect(map).toContain(`<loc>${O}/privacy</loc>`);
    expect(map).not.toContain("/t/");
    const robots = robotsTxt(O);
    expect(robots).toContain(`Sitemap: ${O}/sitemap.xml`);
    for (const bot of ["GPTBot", "ClaudeBot", "PerplexityBot", "Google-Extended"]) expect(robots).toContain(`User-agent: ${bot}\nAllow: /`);
    expect(robots).toContain("Disallow: /api/");
    expect(robots).toContain("Disallow: /reset/");
    const llms = llmsTxt(O);
    expect(llms.startsWith("# Ordinal\n\n> ")).toBe(true);
    expect(llms).toContain(`[Privacy Policy](${O}/privacy)`);
  });

  it("serves the files and pages over HTTP", async () => {
    const app = express();
    mountSeo(app, { publicUrl: O, indexHtml: () => HTML, lastmod: "2026-12-21" });
    const srv = createServer(app);
    await new Promise<void>((r) => srv.listen(0, r));
    const at = `http://localhost:${(srv.address() as AddressInfo).port}`;
    try {
      const robots = await fetch(at + "/robots.txt");
      expect(robots.headers.get("content-type")).toContain("text/plain");
      expect(await robots.text()).toContain(`Sitemap: ${O}/sitemap.xml`);
      expect((await fetch(at + "/sitemap.xml")).headers.get("content-type")).toContain("xml");
      expect(await (await fetch(at + "/llms.txt")).text()).toContain("# Ordinal");
      const home = await fetch(at + "/");
      expect(home.status).toBe(200);
      expect(await home.text()).toContain("application/ld+json");
      expect((await fetch(at + "/nope/nope")).status).toBe(404);
    } finally {
      srv.close();
    }
  });
});
