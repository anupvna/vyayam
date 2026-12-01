// Edit the whole day in one place: for each exercise, tap an alternative to swap it,
// or remove it; add exercises at the end. Changes apply to this day only.
import { useCallback, useEffect, useState } from "react";

import { ApiError, api } from "../api";
import type { Catalog, ExerciseSummary, PlannedExercise } from "../types";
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
  const [options, setOptions] = useState<Record<string, ExerciseSummary[]> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [picking, setPicking] = useState<string | null>(null); // an exercise id, or "add"

  const load = useCallback(() => {
    api<Record<string, ExerciseSummary[]>>(`/exercises/for-day/${day}?today=${day}`)
      .then(setOptions)
      .catch(() => setError("Couldn't load alternatives. Check your connection."));
  }, [day]);

  useEffect(load, [load, exercises.length]);

  async function change(c: Change) {
    setBusy(true);
    setError(null);
    try {
      await api(`/plan/days/${day}/exercises`, { method: "POST", body: { today: day, ...c } });
      await onChanged();
      load();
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
      load();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="day-editor" aria-label="Edit today's exercises">
      <p className="muted small">Tap an alternative to swap it in. Changes are for today only.</p>
      <ol className="edit-list">
        {exercises.map((e) => {
          const locked = loggedIds.includes(e.exercise_id);
          const alts = options?.[e.exercise_id] ?? [];
          return (
            <li key={e.exercise_id} className="edit-item">
              <div className="edit-item-head">
                <strong>{e.name}</strong>
                {locked ? (
                  <span className="muted small">Sets logged</span>
                ) : (
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`Remove ${e.name} for today`}
                    disabled={busy}
                    onClick={() => change({ op: "remove", exercise_id: e.exercise_id })}
                  >
                    ✕
                  </button>
                )}
              </div>
              {!locked && (
                <div className="alt-chips" role="group" aria-label={`Instead of ${e.name}`}>
                  {!options && <span className="muted small">Loading…</span>}
                  {alts.map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      className="chip"
                      disabled={busy}
                      onClick={() => change({ op: "replace", exercise_id: e.exercise_id, with_id: a.id })}
                    >
                      {a.name}
                      {a.preference === "favorite" && " ★"}
                    </button>
                  ))}
                  <button type="button" className="chip more" disabled={busy} onClick={() => setPicking(e.exercise_id)}>
                    More…
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ol>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="edit-actions">
        <button type="button" className="secondary" disabled={busy} onClick={() => setPicking("add")}>
          Add an exercise
        </button>
        {edited && (
          <button type="button" className="link small" disabled={busy} onClick={reset}>
            Back to the plan
          </button>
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
