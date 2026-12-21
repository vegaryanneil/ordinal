# Ordinal brand guide

## The mark

A pickleball sitting on a bar. Together they form the ordinal indicator **º**
(as in 1º, 2º), which is where the name comes from: Ordinal puts players in
order and tells them what's next.

| File (in `public/brand/`) | Use it for |
| --- | --- |
| `ordinal-logo.svg` | Main logo (Ordinal over PICKLEBALL) on light backgrounds |
| `ordinal-logo-stacked.svg` | Square spaces: mark above the name (posters, shirts, social avatars) |
| `ordinal-logo-stacked-on-green.svg` | Stacked lockup on deep court green |
| `ordinal-logo-white.svg` | On photos or dark backgrounds (wordmark in white) |
| `ordinal-logo-on-green.svg` | Ready-made lockup on the deep court green |
| `ordinal-mark.svg` | App icon, avatars, anywhere 48px or larger |
| `ordinal-mark-small.svg` | Favicons and anything under 40px (fewer, bigger holes) |
| `ordinal-mark-reversed.svg` | Volt tile, green ball: stickers, merch |
| `ordinal-symbol.svg` | One colour, no tile: stamps, embroidery, single-colour print |
| `ordinal-mark-1024.png` | Raster mark for places that won't take SVG |

The name is always **Ordinal**. The full lockup reads "Ordinal" in Bricolage
Grotesque ExtraBold with "PICKLEBALL" beneath in wide-spaced Inter Bold capitals,
set to the same width. Both are
outlined in the SVGs so it looks the same everywhere. Leave clear space around
the logo of at least the height of the ball's bar. Don't recolour, stretch,
outline or add effects to the mark.

## Colour

| Name | Hex | Use |
| --- | --- | --- |
| Court green | `#0F5A43` | Brand colour, primary buttons, links (light mode) |
| Deep court | `#0B2A20` | Hero and footer bands |
| Volt | `#D9F24A` | The ball. Highlights on green, primary buttons in dark mode |
| Ink | `#0B1F1A` | Body text on light backgrounds, text on volt |
| Chalk | `#F5F7F2` | Page background |

Accessibility rules (all checked to WCAG 2.2 AA, most reach AAA):

- White on court green: 8.2:1. Volt on deep court: 12.3:1. Ink on volt: 13.7:1.
- **Never put volt text on white or chalk** (1.2:1). Volt is for dark surfaces only.
- Links inside sentences are always underlined, so colour isn't the only clue.

## Type

- Headings: **Bricolage Grotesque** (variable, self-hosted).
- Body and interface: **Inter** (variable, self-hosted).
- Both are bundled with the app (no third-party font requests, so the CSP stays `font-src 'self'`).

## Voice

Plain, friendly, courtside. Short sentences at an 8th-grade reading level.
"You're up on Court 3", not "Your match has been assigned".
