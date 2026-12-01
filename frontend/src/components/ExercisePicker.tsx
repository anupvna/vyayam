// Choose an exercise: to do instead of a planned one, or to add to today. Shows the
// closest matches first, lets you search everything, and lets you add your own when
// it isn't in the library.
import { useEffect, useMemo, useRef, useState } from "react";

import { ApiError, api } from "../api";
import { pickerList } from "../library";
import type { Catalog, ExerciseDetail, ExerciseSummary } from "../types";
import { OwnExerciseForm } from "./OwnExerciseForm";

type Props = {
  title: string;
  catalog: Catalog;
  exclude: string[]; // already in today's workout
  muscles: string[]; // what the swapped exercise works: closest matches first
  like?: string; // the exercise being swapped: same movement first
  onPick: (exerciseId: string) => Promise<void>;
  onClose: () => void;
};

export function ExercisePicker({ title, catalog, exclude, muscles, like, onPick, onClose }: Props) {
  const [items, setItems] = useState<ExerciseSummary[] | null>(null);
  const [best, setBest] = useState<ExerciseSummary[]>([]); // the closest alternatives
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!like) return;
    api<ExerciseDetail>(`/exercises/${like}`)
      .then((d) => setBest(d.alternatives))
      .catch(() => setBest([]));
  }, [like]);

  useEffect(() => {
    api<ExerciseSummary[]>("/exercises")
      .then(setItems)
      .catch(() => setError("Couldn't load exercises. Check your connection."));
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    box.current?.querySelector("input")?.focus();
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const top = query ? [] : best.filter((a) => !exclude.includes(a.id));
  const shown = useMemo(() => {
    if (!items) return [];
    const skip = query ? exclude : [...exclude, ...top.map((a) => a.id)];
    return pickerList(items, { query, exclude: skip, muscles, like }).slice(0, 40);
  }, [items, query, exclude, muscles, like, top]);
  const muscleName = (id: string) => catalog.muscles.find((m) => m.id === id)?.name ?? id;

  async function pick(id: string) {
    setBusy(true);
    setError(null);
    try {
      await onPick(id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "That didn't work. Try again.");
      setBusy(false);
    }
  }

  return (
    <div className="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title} ref={box}>
        <div className="sheet-head">
          <h2>{title}</h2>
          <button type="button" className="link" onClick={onClose}>
            Cancel
          </button>
        </div>

        {!adding && (
          <>
            <input
              type="search"
              placeholder="Search all exercises"
              aria-label="Search all exercises"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {!items && !error && <p className="muted small">Loading…</p>}
            {top.length > 0 && (
              <>
                <h3 className="pick-head">Best matches</h3>
                <ul className="pick-list">
                  {top.map((e) => (
                    <li key={e.id}>
                      <button type="button" className="best" disabled={busy} onClick={() => pick(e.id)}>
                        <strong>
                          {e.name}
                          {e.preference === "favorite" && <span className="star"> ★</span>}
                        </strong>
                        <small>{e.primary.map(muscleName).join(", ")}</small>
                      </button>
                    </li>
                  ))}
                </ul>
                {shown.length > 0 && <h3 className="pick-head">More for the same muscles</h3>}
              </>
            )}
            <ul className="pick-list">
              {shown.map((e) => (
                <li key={e.id}>
                  <button type="button" disabled={busy} onClick={() => pick(e.id)}>
                    <strong>
                      {e.name}
                      {e.preference === "favorite" && <span className="star"> ★</span>}
                    </strong>
                    <small>
                      {e.primary.map(muscleName).join(", ")}
                      {e.custom ? ", yours" : !e.available ? ", not listed at your gym" : ""}
                      {!e.safe && ", avoid with your injury"}
                    </small>
                  </button>
                </li>
              ))}
            </ul>
            {items && shown.length === 0 && top.length === 0 && <p className="muted small">Nothing matches that search.</p>}
            <button type="button" className="secondary" onClick={() => setAdding(true)}>
              Not here? Add your own
            </button>
          </>
        )}

        {adding && (
          <OwnExerciseForm
            catalog={catalog}
            initialName={query.trim()}
            initialMuscle={muscles[0]}
            submitLabel="Add and use it"
            onCreated={(made) => pick(made.id)}
            onCancel={() => setAdding(false)}
            cancelLabel="Back to the list"
          />
        )}

        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
