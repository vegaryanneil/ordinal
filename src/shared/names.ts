// How players' names show in leagues: first name and last initial ("Ann B."),
// in alphabetical order. When two people would look the same, their last names
// get more letters until they don't ("Ann Ba.", "Ann Be.").

/** What a deleted account is called wherever its past games still show. Never shortened. */
export const DELETED_NAME = "Deleted account";

const SUFFIX = /^(jr|sr|ii|iii|iv)\.?$/i;
const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

function split(full: string): { first: string; last: string } {
  const words = full.trim().split(/\s+/).filter(Boolean);
  while (words.length > 2 && SUFFIX.test(words[words.length - 1])) words.pop();
  return { first: words[0] ?? "Player", last: words.length > 1 ? words[words.length - 1] : "" };
}

/** Short names for everyone in one league, keyed like the full names passed in. */
export function shortNames(full: Record<string, string>): Record<string, string> {
  const people = Object.entries(full).map(([id, name]) => ({ id, name, ...split(name) }));
  const out: Record<string, string> = {};
  for (const p of people) {
    const others = people.filter((o) => o.id !== p.id && plain(o.first) === plain(p.first) && o.last);
    if (p.name === DELETED_NAME) out[p.id] = p.name;
    else if (!p.last) out[p.id] = p.first;
    // The same first and last name: more letters can't help, so show the name in full.
    else if (others.some((o) => plain(o.last) === plain(p.last))) out[p.id] = p.name.trim();
    else {
      const letters = [...p.last];
      let n = 1;
      while (n < letters.length && others.some((o) => plain(o.last).startsWith(plain(letters.slice(0, n).join(""))))) n++;
      const cut = letters.slice(0, n).join("");
      out[p.id] = `${p.first} ${cut[0].toUpperCase()}${cut.slice(1)}${n < letters.length || n === 1 ? "." : ""}`;
    }
  }
  return out;
}

export const byName = (a: string, b: string) => a.localeCompare(b, "en", { sensitivity: "base" });

/** Player ids in alphabetical order of the names they show under. */
export const sortIds = (names: Record<string, string>, ids: readonly string[]) => [...ids].sort((a, b) => byName(names[a] ?? "Player", names[b] ?? "Player"));
