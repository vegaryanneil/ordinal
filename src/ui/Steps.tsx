import type { ReactNode } from "react";

export interface Step {
  label: string;
  done: boolean;
  /** One line on what to do, shown while the step is open. */
  about?: ReactNode;
  /** Where to do it. The next step's stands out. */
  action?: (next: boolean) => ReactNode;
}

/** The first step still to do, or -1 when all are done. */
export const nextStep = (steps: Pick<Step, "done">[]) => steps.findIndex((s) => !s.done);

const state = (s: Step, next: boolean) => (s.done ? "Done: " : next ? "Next: " : "To do: ");

/** Progress through a few short steps, side by side and joined by a line: a sign-up on its way to confirmed. */
export function StepTrack({ steps, label }: { steps: Step[]; label: string }) {
  const next = nextStep(steps);
  return (
    <ol className="step-track" aria-label={label}>
      {steps.map((s, i) => (
        <li key={s.label} className={s.done ? "done" : i === next ? "next" : ""}>
          <span className="step-mark" aria-hidden="true">
            {s.done ? "✓" : i + 1}
          </span>
          <span className="small">
            <span className="visually-hidden">{state(s, i === next)}</span>
            {s.label}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** A setup list: what's done, what's next and how far along it is. */
export function Checklist({ title, steps }: { title: string; steps: Step[] }) {
  const next = nextStep(steps);
  const done = steps.filter((s) => s.done).length;
  return (
    <section className="card checklist" aria-label={title}>
      <div className="checklist-head">
        <h2>{title}</h2>
        <span className="muted small">
          {done} of {steps.length} done
        </span>
      </div>
      <div className="checklist-bar" aria-hidden="true">
        <div style={{ transform: `scaleX(${done / steps.length})` }} />
      </div>
      <ol className="step-list">
        {steps.map((s, i) => (
          <li key={s.label} className={s.done ? "done" : i === next ? "next" : ""}>
            <span className="step-mark" aria-hidden="true">
              {s.done ? "✓" : i + 1}
            </span>
            <div>
              <strong>
                <span className="visually-hidden">{state(s, i === next)}</span>
                {s.label}
              </strong>
              {!s.done && s.about && <p className="muted small">{s.about}</p>}
              {!s.done && s.action?.(i === next)}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
