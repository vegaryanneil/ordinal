import { Resolver } from "node:dns/promises";

// Can this address's domain receive email? Catches made-up and mistyped domains
// at sign-up. Only a clear "no" counts: if the lookup is slow or fails, the
// address is let through, and the confirmation email is the real test.

const NONE = new Set(["ENOTFOUND", "ENODATA"]);

/** What the lookup needs from node:dns, so tests can stand in for it. */
export type MailLookup = Pick<Resolver, "resolveMx" | "resolve4" | "resolve6">;

export async function domainTakesMail(domain: string, dns: MailLookup = new Resolver({ timeout: 2000, tries: 1 })): Promise<boolean> {
  const none = (e: unknown) => {
    if (NONE.has((e as { code?: string }).code ?? "")) return [];
    throw e;
  };
  try {
    const mx = await dns.resolveMx(domain).catch(none);
    // A single record with an empty name means "no email here" (RFC 7505).
    if (mx.length) return mx.some((r) => r.exchange !== "" && r.exchange !== ".");
    // Without mail records, email goes to the domain's own address.
    const [a, b] = await Promise.all([dns.resolve4(domain).catch(none), dns.resolve6(domain).catch(none)]);
    return a.length + b.length > 0;
  } catch {
    return true;
  }
}
