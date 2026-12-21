// Password rules (OWASP A07, following NIST SP 800-63B): long enough, not one
// of the passwords attackers try first, and not just your own name or email.
// No forced symbols or rotation: those make passwords worse, not better.

// The most common passwords seen in breach dumps (lower-cased), plus obvious
// pickleball and site-themed ones. Anything here is refused outright.
const COMMON = new Set(
  `123456 123456789 12345678 password qwerty123 qwerty 111111 12345 1234567 1234567890 123123 000000 iloveyou 1q2w3e4r 1q2w3e4r5t
  password1 password123 passw0rd p@ssw0rd p@ssword abc123 abcd1234 qwertyuiop asdfghjkl zxcvbnm 987654321 654321 666666 777777
  888888 999999 112233 121212 123321 123qwe qwe123 qwerty1 monkey dragon letmein welcome welcome1 admin admin123 administrator
  football baseball basketball soccer hockey tennis princess sunshine shadow master superman batman trustno1 starwars whatever
  freedom michael jordan23 charlie jennifer computer internet secret secret123 changeme default login guest guest123 test1234
  testtest 11111111 00000000 12341234 aaaaaaaa abcdefgh iloveyou1 lovelove pickleball pickleball1 pickleball123 pickle123
  dinkdink dinker123 ordinal ordinal1 ordinal123 courtside courtside1 tournament tournament1 paddle123 kitchen1`
    .split(/\s+/)
    .filter(Boolean),
);

export const MIN_PASSWORD = 8;
export const MAX_PASSWORD = 200;

/** Returns why a password isn't allowed, or null if it's fine. */
export function passwordProblem(password: unknown, context: { email?: string; name?: string } = {}): string | null {
  if (typeof password !== "string" || password.length < MIN_PASSWORD || password.length > MAX_PASSWORD)
    return `Passwords need at least ${MIN_PASSWORD} characters.`;
  const p = password.toLowerCase();
  if (COMMON.has(p)) return "That password is too common and easy to guess. Try a short phrase only you would know.";
  if (/^(.)\1+$/.test(password)) return "Use more than one repeated character.";
  // Compare letters and digits only, so "jordan-smith" still matches "Jordan Smith" and jordan.smith@...
  const bare = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const local = bare((context.email ?? "").split("@")[0]);
  const name = bare(context.name ?? "");
  const pw = bare(password);
  if ((local.length >= 4 && pw.includes(local)) || (name.length >= 4 && pw.includes(name)))
    return "Don't use your name or email in your password.";
  return null;
}
