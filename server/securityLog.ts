// Security event log (OWASP A09: logging and monitoring failures).
//
// One JSON line per event on stderr, so Fly's log search (or any log drain)
// can alert on spikes: repeated failed sign-ins, rate limits being hit,
// cross-site requests refused. Never pass passwords, tokens, cookies or full
// email addresses here: emails are masked to their first letter and domain.

export type SecurityEvent =
  | "login_failed"
  | "login_rate_limited"
  | "signup_rate_limited"
  | "reset_rate_limited"
  | "csrf_blocked"
  | "socket_origin_blocked"
  | "owner_only_refused"
  | "password_rejected";

export function maskEmail(email: unknown): string {
  if (typeof email !== "string") return "";
  const at = email.lastIndexOf("@");
  if (at < 1) return "***";
  return `${email[0]}***${email.slice(at).toLowerCase().slice(0, 60)}`;
}

/** Hook for tests: replaced to capture events instead of printing them. */
export let securitySink: (line: string) => void = (line) => console.warn(line);
export function setSecuritySink(fn: (line: string) => void) {
  securitySink = fn;
}

export function securityLog(event: SecurityEvent, details: Record<string, string | number | undefined> = {}) {
  const clean: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(details)) if (v !== undefined && v !== "") clean[k] = typeof v === "string" ? v.slice(0, 120) : v;
  securitySink(JSON.stringify({ at: new Date().toISOString(), security: event, ...clean }));
}
