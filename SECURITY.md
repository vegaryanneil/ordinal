# Security

How Ordinal handles the [OWASP Top 10 (2021)](https://owasp.org/Top10/). Each
item lists what's in place and where to find it. Tests for these live in
`server/security.test.ts`, `server/owasp.test.ts` and `server/access.test.ts`.

| OWASP risk | What Ordinal does |
| --- | --- |
| **A01 Broken access control** | Every tournament write goes through role checks (`requirePerm`, `server/tournaments.ts`); site-owner routes use `ownerOnly`. Writes must be JSON from this site: cross-site Origins and requests the browser labels `Sec-Fetch-Site: cross-site` are refused. Live-update sockets refuse handshakes from other sites' pages (cross-site WebSocket hijacking). Cookies are `HttpOnly`, `SameSite=Lax` and `Secure` in production. |
| **A02 Cryptographic failures** | Passwords hashed with scrypt and a random salt; compared in constant time. Session, guest, email-link and invite tokens are 256-bit random values and only their SHA-256 hashes are stored. HSTS (1 year, subdomains) and `upgrade-insecure-requests` over HTTPS. |
| **A03 Injection** | All SQL uses prepared statements with bound parameters. A strict CSP (`script-src 'self'`, no inline scripts) blocks injected scripts; React escapes output, and outgoing email HTML is escaped. Uploads are checked by their first bytes; SVG is refused. |
| **A04 Insecure design** | Abuse limits on sign-up, sign-in (per IP and per email), password reset, email/text sending, guest sessions, uploads and sockets. Password reset answers the same whether or not an account exists. Payments are confirmed by Stripe's signed webhook, never by the browser. |
| **A05 Security misconfiguration** | Security headers on every response: CSP (live updates pinned to `wss://` this site), `X-Frame-Options: DENY`, `nosniff`, strict referrer policy, a locked-down `Permissions-Policy`, COOP and CORP `same-origin`, `X-Permitted-Cross-Domain-Policies: none`. `X-Powered-By` is off. Errors never return stack traces. API answers are `Cache-Control: no-store`. The container runs as the unprivileged `node` user. |
| **A06 Vulnerable components** | `npm audit` reports 0 known vulnerabilities (Vite 8, Vitest 5). Run `npm audit` before each deploy. |
| **A07 Identification and authentication failures** | Passwords: 8 to 200 characters, the most common breached passwords refused, and no passwords built from your own name or email (`server/passwordPolicy.ts`, following NIST SP 800-63B). Signing in always starts a fresh session and ends the browser's old one; resetting a password signs out every device. Sign-in takes the same time whether or not the email exists. |
| **A08 Software and data integrity failures** | `npm ci` from a lockfile for builds. Stripe webhooks are verified by signature. The service worker only caches this site's own files. |
| **A09 Logging and monitoring failures** | An audit log of every director action (`audit_log` table). Security events (failed and rate-limited sign-ins, blocked cross-site requests and sockets, refused owner-only actions) are written as one JSON line each to the server log with masked emails and no secrets (`server/securityLog.ts`). Search Fly logs for `"security":` to alert on spikes. |
| **A10 Server-side request forgery** | The server only makes outgoing requests to fixed provider addresses (Resend, Twilio, Stripe, push services from the browser's own subscription). No user-supplied URL is ever fetched. |

## Before going fully live

- `fly.toml` still sets `ALLOW_TEST_PAYMENTS = "1"` (fake checkout). Remove it when you switch to real Stripe keys.
- Set `OWNER_EMAILS`, `DEMO_DIRECTOR_PASSWORD` and `DEMO_PLAYER_PASSWORD` as Fly secrets.
- Consider submitting the domain to the HSTS preload list once every subdomain serves HTTPS.

## Reporting a problem

Email the site owner listed on the Terms page. Please don't open a public issue for security reports.
