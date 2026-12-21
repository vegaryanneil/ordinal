import { useEffect, useState } from "react";
import { describeRules, divisionGenderFromName, hasRules, type DivisionGender, type Eligibility, type RatingSource } from "../shared/eligibility";

// Eligibility rules in the app: a short line for division cards, and the
// director's editor (skill limits against ORS / DUPR, age limits).

/** "Rated 3.0–3.5 (ORS or DUPR) · Ages 50+" */
export function EligibilityLine({ rules, className = "" }: { rules: Eligibility | null | undefined; className?: string }) {
  const lines = describeRules(rules);
  if (!lines.length) return null;
  return (
    <p className={`elig-line small ${className}`}>
      <span className="elig-badge">Eligibility</span> {lines.join(" · ")}
    </p>
  );
}

type Form = { source: RatingSource; min: string; max: string; teamMax: string; allowUnrated: boolean; ageMin: string; ageMax: string; gender: DivisionGender | "" };

const toForm = (e: Eligibility | null | undefined): Form => ({
  source: e?.skill?.source ?? "either",
  min: e?.skill?.min?.toString() ?? "",
  max: e?.skill?.max?.toString() ?? "",
  teamMax: e?.skill?.teamMax?.toString() ?? "",
  allowUnrated: e?.skill?.allowUnrated ?? false,
  ageMin: e?.age?.min?.toString() ?? "",
  ageMax: e?.age?.max?.toString() ?? "",
  gender: e?.gender ?? "",
});

const n = (s: string) => (s.trim() === "" ? null : Number(s));

/** What the server expects (it validates again). Empty fields = no limit. */
export function fromForm(f: Form, teamSize: number): Eligibility | null {
  const skill = { source: f.source, min: n(f.min), max: n(f.max), teamMax: teamSize === 2 ? n(f.teamMax) : null, allowUnrated: f.allowUnrated };
  const age = { min: n(f.ageMin), max: n(f.ageMax) };
  const out: Eligibility = {
    skill: skill.min !== null || skill.max !== null || skill.teamMax !== null ? skill : null,
    age: age.min !== null || age.max !== null ? age : null,
    gender: f.gender || null,
  };
  return hasRules(out) ? out : null;
}

/** Skill and age limit fields. Controlled through `onChange` with the cleaned rules. */
export function EligibilityFields({
  value,
  teamSize,
  onChange,
  nameHint,
}: {
  value: Eligibility | null | undefined;
  teamSize: number;
  onChange: (e: Eligibility | null) => void;
  /** A new division's name: until the director picks, "Who can enter" follows it ("Women's …" → Women's). */
  nameHint?: string;
}) {
  const [f, setF] = useState<Form>(() => toForm(value));
  const [genderPicked, setGenderPicked] = useState(false);
  const set = (patch: Partial<Form>) => {
    const next = { ...f, ...patch };
    setF(next);
    onChange(fromForm(next, teamSize));
  };
  const guessed = nameHint !== undefined && !genderPicked ? (divisionGenderFromName(nameHint) ?? "") : null;
  useEffect(() => {
    if (guessed !== null && guessed !== f.gender) set({ gender: guessed });
  }, [guessed]);
  const skillSet = f.min !== "" || f.max !== "" || f.teamMax !== "";
  return (
    <fieldset className="elig-fields">
      <legend>Eligibility (optional)</legend>
      <div className="row wrap">
        <label>
          Who can enter
          <select
            value={f.gender}
            onChange={(e) => {
              setGenderPicked(true);
              set({ gender: e.target.value as Form["gender"] });
            }}
          >
            <option value="">Anyone (open)</option>
            <option value="men">Men&apos;s</option>
            <option value="women">Women&apos;s</option>
            <option value="mixed">Mixed</option>
          </select>
        </label>
      </div>
      <div className="row wrap">
        <label>
          Rating checked
          <select value={f.source} onChange={(e) => set({ source: e.target.value as RatingSource })}>
            <option value="either">Higher of ORS / DUPR</option>
            <option value="ors">ORS only</option>
            <option value="dupr">DUPR only</option>
          </select>
        </label>
        <label>
          Lowest rating
          <input type="number" step="0.001" min={2} max={8} placeholder="Any" value={f.min} onChange={(e) => set({ min: e.target.value })} />
        </label>
        <label>
          Highest rating
          <input type="number" step="0.001" min={2} max={8} placeholder="Any" value={f.max} onChange={(e) => set({ max: e.target.value })} />
        </label>
        {teamSize === 2 && (
          <label>
            Team total up to
            <input type="number" step="0.001" min={4} max={16} placeholder="Any" value={f.teamMax} onChange={(e) => set({ teamMax: e.target.value })} />
          </label>
        )}
      </div>
      {skillSet && (
        <label className="toggle-row">
          <input type="checkbox" checked={f.allowUnrated} onChange={(e) => set({ allowUnrated: e.target.checked })} />
          <span>Let players with no rating register</span>
        </label>
      )}
      <div className="row wrap">
        <label>
          Youngest age
          <input type="number" min={5} max={110} placeholder="Any" value={f.ageMin} onChange={(e) => set({ ageMin: e.target.value })} />
        </label>
        <label>
          Oldest age
          <input type="number" min={5} max={110} placeholder="Any" value={f.ageMax} onChange={(e) => set({ ageMax: e.target.value })} />
        </label>
      </div>
      <p className="muted small">
        Checked when a player registers or accepts a partner invite. Men&apos;s divisions take players who said they&apos;re male, and women&apos;s take players
        who said they&apos;re female. Mixed takes both, and players who chose &ldquo;prefer not to say&rdquo; can enter any. DUPR is what players enter on their
        Account page (not checked with DUPR). Ages are on the tournament&apos;s first day, from the date of birth players give.
      </p>
    </fieldset>
  );
}

/** Director's card line with an inline editor; saves through `save`. */
export function EligibilityEditor({ value, teamSize, disabled, save }: { value: Eligibility | null; teamSize: number; disabled?: boolean; save: (e: Eligibility | null) => Promise<boolean> }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Eligibility | null>(value);
  const [busy, setBusy] = useState(false);
  if (!editing)
    return (
      <div className="row small elig-summary">
        <span className="elig-badge">Eligibility</span>
        <span className={hasRules(value) ? "" : "muted"}>{hasRules(value) ? describeRules(value).join(" · ") : "Anyone can register"}</span>
        {!disabled && (
          <button
            type="button"
            className="link small"
            onClick={() => {
              setDraft(value);
              setEditing(true);
            }}
          >
            {hasRules(value) ? "Edit" : "Add limits"}
          </button>
        )}
      </div>
    );
  return (
    <form
      className="form elig-edit"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        const ok = await save(draft);
        setBusy(false);
        if (ok) setEditing(false);
      }}
    >
      <EligibilityFields value={value} teamSize={teamSize} onChange={setDraft} />
      <p className="muted small">New limits apply to new sign-ups. Teams already in stay, and anyone outside the new limits is flagged below.</p>
      <div className="row">
        <button type="submit" className="btn small primary" disabled={busy}>
          {busy ? "Saving…" : "Save limits"}
        </button>
        <button type="button" className="btn small ghost" onClick={() => setEditing(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}
