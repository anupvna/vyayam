// Edit the whole day in one place: one row per exercise with Swap and Remove, then add
// exercises at the end. Swap opens the picker, best matches first. Changes apply to
// this day only.
import { useState } from "react";

import { ApiError, api } from "../api";
import type { Catalog, PlannedExercise } from "../types";
import { ExercisePicker } from "./ExercisePicker";

type Props = {
  day: string;
  catalog: Catalog;
  exercises: PlannedExercise[];
  focus: string[];
  loggedIds: string[]; // exercises with sets logged: those stay as they are
  edited: boolean;
  onChanged: () => Promise<void>;
  onDone: () => void;
};

type Change = { op: "replace" | "remove" | "add"; exercise_id: string; with_id?: string };

export function DayEditor({ day, catalog, exercises, focus, loggedIds, edited, onChanged, onDone }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [picking, setPicking] = useState<string | null>(null); // an exercise id, or "add"
  const muscle = (id: string) => catalog.muscles.find((m) => m.id === id)?.name ?? id;

  async function change(c: Change) {
    setBusy(true);
    setError(null);
    try {
      await api(`/plan/days/${day}/exercises`, { method: "POST", body: { today: day, ...c } });
      await onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "That didn't work. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function reset() {
    setBusy(true);
    try {
      await api(`/plan/days/${day}/exercises?today=${day}`, { method: "DELETE" });
      await onChanged();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="day-editor" aria-label="Edit today's exercises">
      <ol className="edit-rows">
        {exercises.map((e) => {
          const locked = loggedIds.includes(e.exercise_id);
          return (
            <li key={e.exercise_id} className="edit-row">
              <span className="edit-name">
                <strong>{e.name}</strong>
                <small>{locked ? "Sets logged, stays as it is" : `${e.sets} sets · ${e.primary.map(muscle).join(", ")}`}</small>
              </span>
              {!locked && (
                <span className="edit-actions">
                  <button type="button" className="text-btn" disabled={busy} onClick={() => setPicking(e.exercise_id)}>
                    Swap
                  </button>
                  <button
                    type="button"
                    className="text-btn quiet"
                    disabled={busy}
                    aria-label={`Remove ${e.name} for today`}
                    onClick={() => change({ op: "remove", exercise_id: e.exercise_id })}
                  >
                    Remove
                  </button>
                </span>
              )}
            </li>
          );
        })}
        <li className="edit-row add">
          <button type="button" className="text-btn" disabled={busy} onClick={() => setPicking("add")}>
            + Add an exercise
          </button>
        </li>
      </ol>

      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}

      <div className="edit-actions-bar">
        {edited ? (
          <button type="button" className="text-btn quiet" disabled={busy} onClick={reset}>
            Back to the plan
          </button>
        ) : (
          <span className="muted small">Changes are for today only.</span>
        )}
        <button type="button" className="primary" onClick={onDone}>
          Done
        </button>
      </div>

      {picking && (
        <ExercisePicker
          title={picking === "add" ? "Add an exercise" : `Instead of ${exercises.find((x) => x.exercise_id === picking)?.name ?? "this"}`}
          catalog={catalog}
          exclude={exercises.map((x) => x.exercise_id)}
          like={picking === "add" ? undefined : picking}
          muscles={picking === "add" ? focus : (exercises.find((x) => x.exercise_id === picking)?.primary ?? [])}
          onClose={() => setPicking(null)}
          onPick={async (id) => {
            await change(picking === "add" ? { op: "add", exercise_id: id } : { op: "replace", exercise_id: picking, with_id: id });
            setPicking(null);
          }}
        />
      )}
    </section>
  );
}
