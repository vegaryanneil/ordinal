// Emails people mistype, and Gmail addresses that are really the same inbox.

/** Misspelled endings we've seen or that are common, and what was meant. */
const TYPOS: Record<string, string> = Object.fromEntries(
  (
    [
      ["gmail.com", "gamil.com gmial.com gmai.com gmal.com gmil.com gnail.com gmaill.com gmaik.com gmali.com ggmail.com gmail.co gmail.cm gmail.om gmail.con gmail.cim gmail.comm"],
      ["yahoo.com", "yaho.com yahooo.com yhoo.com yahho.com yaoo.com yahoo.co yahoo.cm yahoo.con"],
      ["hotmail.com", "hotmial.com hotmai.com hotmal.com hotmil.com homail.com hotmail.co hotmail.cm hotmail.con"],
      ["outlook.com", "outlok.com outloo.com outllook.com oulook.com outlook.co outlook.cm outlook.con"],
      ["icloud.com", "iclod.com icoud.com iclould.com icloud.co icloud.cm icloud.con"],
      ["aol.com", "aol.co aol.cm aol.con"],
    ] as const
  ).flatMap(([right, wrong]) => wrong.split(" ").map((w) => [w, right])),
);

/** The address they probably meant ("sam@gamil.com" is sam@gmail.com), or null if it looks fine. */
export function emailFix(email: string): string | null {
  const m = /^\s*([^\s@]+)@([^\s@]+)\s*$/.exec(email);
  const right = m && Object.hasOwn(TYPOS, m[2].toLowerCase()) ? TYPOS[m[2].toLowerCase()] : null;
  return right ? `${m![1]}@${right}` : null;
}

/** Gmail ignores dots, so sam.lee@gmail.com and samlee@gmail.com are one inbox: "samlee". Null for other emails. */
export function gmailBox(email: string): string | null {
  const m = /^([^@]+)@(?:gmail|googlemail)\.com$/.exec(email.trim().toLowerCase());
  return m ? m[1].replaceAll(".", "") : null;
}

/** A complete, well-formed address: "name@example.com", with no stray dots, spaces or symbols. */
export function validEmail(email: string): boolean {
  const e = email.trim();
  const at = e.lastIndexOf("@");
  const local = e.slice(0, at);
  const domain = e.slice(at + 1);
  if (at < 1 || e.length > 200 || local.length > 64) return false;
  if (!/^[\w!#$%&'*+/=?^`{|}~-]+(\.[\w!#$%&'*+/=?^`{|}~-]+)*$/.test(local)) return false;
  return /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+([a-z]{2,63}|xn--[a-z0-9-]{1,59})$/i.test(domain);
}
