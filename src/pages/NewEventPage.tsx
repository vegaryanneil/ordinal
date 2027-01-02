import { rule } from "../ui/fieldErrors";
import { useMemo, useState } from "react";
import { useNavigate } from "../nav";
import { buildEvent, FORMAT_LABELS, type FormatKind } from "../engine/formats";
import { useVenueTime } from "../ui/venueTime";
import { courtBlockLabel } from "../engine/scheduler";
import { describeRules } from "../engine/scoring";
import type { ScoringRules } from "../engine/types";
import { useStore } from "../store";
import { CourtBlockPicker, EmptyState } from "../ui/components";

export function NewEventPage() {
  const { state, can, perform, notify } = useStore();
  const venue = useVenueTime();
  const [saving, setSaving] = useState(false);
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [startsAt, setStartsAt] = useState(""); // datetime-local; blank = start now
  const [courtIds, setCourtIds] = useState<string[]>([]); // court block; empty = any court
  const [format, setFormat] = useState<FormatKind>("pools_se");
  const [pools, setPools] = useState(2);
  const [advance, setAdvance] = useState(2);
  const [thirdPlace, setThirdPlace] = useState(true);
  const [gfReset, setGfReset] = useState(true);
  const [doubleRR, setDoubleRR] = useState(false);
  const [games, setGames] = useState<1 | 2>(1);
  const [points, setPoints] = useState(11);
  const [playoffPoints, setPlayoffPoints] = useState(15);
  const [teamsText, setTeamsText] = useState("");
  const [error, setError] = useState<string | null>(null);

  const teamLines = teamsText
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => l.split("/").map((n) => n.trim()).filter(Boolean));

  const rules: ScoringRules = { gamesToWin: games, pointsToWin: points, winBy: 2 };
  const playoffRules: ScoringRules = { gamesToWin: games, pointsToWin: playoffPoints, winBy: 2 };
  const hasPools = format === "pools_se" || format === "pools_de";
  const hasPlayoff = format !== "rr";

  const preview = useMemo(() => {
    if (teamLines.length < 2) return null;
    const built = buildEvent({
      id: "preview",
      name,
      startsAt,
      teamIds: teamLines.map((_, i) => `t${i}`),
      format,
      rules,
      playoffRules,
      pools,
      advancePerPool: advance,
      thirdPlace,
      gfReset,
      doubleRoundRobin: doubleRR,
    });
    const byStage = built.stages.map((st) => ({ name: st.name, count: built.matches.filter((m) => m.stageId === st.id).length }));
    return { total: built.matches.length, byStage };
  }, [teamsText, format, pools, advance, thirdPlace, gfReset, doubleRR]);

  if (!can("brackets.create")) return <EmptyState>Only tournament directors can create brackets.</EmptyState>;

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setError("Give the bracket a name.");
    if (teamLines.length < 2) return setError("Add at least 2 teams.");
    if (hasPools && teamLines.length < pools * 2) return setError(`${pools} pools need at least ${pools * 2} teams.`);
    if (hasPools && advance * pools < 2) return setError("At least 2 teams must advance to the playoff.");
    setSaving(true);
    const res = await perform({
      type: "createEvent",
      input: {
        name: name.trim(),
        startsAt: "",
        callFrom: venue.fromInput(startsAt),
        courtIds,
        format,
        rules,
        playoffRules,
        pools,
        advancePerPool: advance,
        thirdPlace,
        gfReset,
        doubleRoundRobin: doubleRR,
        teams: teamLines,
      },
    });
    setSaving(false);
    if (!res.ok) return setError(res.error);
    notify(`Created ${name.trim()}`);
    navigate(`/events/${res.message}`, { replace: true });
  };

  return (
    <section>
      <div className="page-head">
        <h1>New bracket</h1>
      </div>
      <form className="card form" onSubmit={create}>
        <label>
          Name
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Mixed Doubles 4.0" required />
        </label>
        <label>
          Starts (optional, {venue.name})
          <input type="datetime-local" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} />
          <span className="muted small">
            {startsAt ? "Matches won't be called to courts before this time." : "Blank: matches go on courts as soon as the bracket is created."}
          </span>
        </label>
        <div className="field">
          <span>Courts (optional)</span>
          <CourtBlockPicker value={courtIds} onChange={setCourtIds} />
          <span className="muted small">
            {courtIds.length ? `Only called to ${courtBlockLabel(state, courtIds)}.` : "None picked: matches can go on any open court."} The start time sets when; this sets where.
          </span>
        </div>
        <label>
          Format
          <select value={format} onChange={(e) => setFormat(e.target.value as FormatKind)}>
            {(Object.keys(FORMAT_LABELS) as FormatKind[]).map((f) => (
              <option key={f} value={f}>
                {FORMAT_LABELS[f]}
              </option>
            ))}
          </select>
        </label>

        {hasPools && (
          <div className="row gap wrap">
            <label>
              Pools
              <input type="number" min={1} max={8} value={pools} onChange={(e) => setPools(Number(e.target.value))} />
            </label>
            <label>
              Advance from each pool
              <input type="number" min={1} max={8} value={advance} onChange={(e) => setAdvance(Number(e.target.value))} />
            </label>
          </div>
        )}
        {(format === "rr" || hasPools) && (
          <label className="toggle">
            <input type="checkbox" checked={doubleRR} onChange={(e) => setDoubleRR(e.target.checked)} />
            Double round robin (play each team twice)
          </label>
        )}
        {(format === "se" || format === "pools_se") && (
          <label className="toggle">
            <input type="checkbox" checked={thirdPlace} onChange={(e) => setThirdPlace(e.target.checked)} />
            Play a 3rd-place match
          </label>
        )}
        {(format === "de" || format === "pools_de") && (
          <label className="toggle">
            <input type="checkbox" checked={gfReset} onChange={(e) => setGfReset(e.target.checked)} />
            Reset final if the consolation bracket team wins the grand final
          </label>
        )}

        <div className="row gap wrap">
          <label>
            Games
            <select value={games} onChange={(e) => setGames(Number(e.target.value) as 1 | 2)}>
              <option value={1}>1 game</option>
              <option value={2}>Best of 3</option>
            </select>
          </label>
          <label>
            {hasPools ? "Pool games to" : "Games to"}
            <select value={points} onChange={(e) => setPoints(Number(e.target.value))}>
              {[11, 15, 21].map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>
          </label>
          {hasPools && hasPlayoff && (
            <label>
              Playoff games to
              <select value={playoffPoints} onChange={(e) => setPlayoffPoints(Number(e.target.value))}>
                {[11, 15, 21].map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
            </label>
          )}
        </div>
        <p className="muted small">
          {describeRules(rules)}
          {hasPools ? ` in pools; ${describeRules(playoffRules)} in the playoff` : ""}
        </p>

        <label>
          Teams, best seed first. One team per line, partners separated by “/”.
          <textarea
            rows={8}
            required
            ref={rule(teamLines.length < 2 ? "Add at least 2 teams." : "")}
            value={teamsText}
            onChange={(e) => setTeamsText(e.target.value)}
            placeholder={"Alex Abbott / Ava Quinn\nBen Brooks / Bea Reyes\n…"}
          />
        </label>

        {preview && (
          <p className="note">
            {teamLines.length} teams → {preview.total} matches ({preview.byStage.map((s) => `${s.name}: ${s.count}`).join(", ")}). Byes are added automatically.
          </p>
        )}
        {error && <p className="note error" role="alert">{error}</p>}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={() => navigate(-1)}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={saving}>
            {saving ? "Creating…" : "Create bracket"}
          </button>
        </div>
      </form>
    </section>
  );
}
