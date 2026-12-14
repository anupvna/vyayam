// Choose an exercise, to do instead of a planned one or to add to the day. Only
// exercises for the same muscles are offered, and all of them: machines, cables and free
// weights your gym has first, then ones that need gear not marked at your gym. Search
// stays inside those muscles; not there, add your own.
import { useEffect, useMemo, useState } from "react";

import { ApiError, api } from "../api";
import { pickerList } from "../library";
import type { Catalog, ExerciseSummary } from "../types";
import { OwnExerciseForm } from "./OwnExerciseForm";

type Props = {
  title: string;
  catalog: Catalog;
  exclude: string[]; // already in the workout
  muscles: string[]; // swap: what the exercise works; add: the day's muscles
  like?: string; // the exercise being swapped: same movement first
  onPick: (exerciseId: string) => Promise<void>;
  onClose: () => void;
};

export function ExercisePicker({ title, catalog, exclude, muscles, like, onPick, onClose }: Props) {
  const [items, setItems] = useState<ExerciseSummary[] | null>(null);
  const [picked, setPicked] = useState<string[]>(() => (like ? muscles : muscles.slice(0, 1)));
  const [allMuscles, setAllMuscles] = useState(false);
  const [query, setQuery] = useState("");
  const [showOther, setShowOther] = useState(false);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<ExerciseSummary[]>("/exercises")
      .then(setItems)
      .catch(() => setError("Couldn't load exercises. Check your connection."));
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const list = useMemo(
    () => (items ? pickerList(items, { query, exclude, muscles: picked, like }) : []),
    [items, query, exclude, picked, like],
  );
  const here = list.filter((e) => e.available || e.custom);
  const other = list.filter((e) => !e.available && !e.custom);
  const muscleName = (id: string) => catalog.muscles.find((m) => m.id === id)?.name ?? id;
  const chips = allMuscles ? catalog.muscles.map((m) => m.id) : [...new Set([...muscles, ...picked])];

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

  const row = (e: ExerciseSummary) => (
    <li key={e.id}>
      <button type="button" disabled={busy} onClick={() => pick(e.id)}>
        <strong>
          {e.name}
          {e.preference === "favorite" && <span className="star"> ★</span>}
        </strong>
        <small>
          {e.primary.map(muscleName).join(", ")}
          {e.custom ? " · yours" : ""}
        </small>
      </button>
    </li>
  );

  return (
    <div className="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title}>
        <div className="sheet-head">
          <h2>{title}</h2>
          <button type="button" className="link" onClick={onClose}>
            Cancel
          </button>
        </div>

        {!adding && (
          <>
            <div className="pills small-pills" role="group" aria-label="Muscles">
              {chips.map((m) => (
                <button
                  key={m}
                  type="button"
                  className="pill"
                  aria-pressed={picked.includes(m)}
                  onClick={() => setPicked(picked.includes(m) ? picked.filter((x) => x !== m) : [...picked, m])}
                >
                  {muscleName(m)}
                </button>
              ))}
              {!allMuscles && (
                <button type="button" className="text-btn" onClick={() => setAllMuscles(true)}>
                  Other muscles
                </button>
              )}
            </div>
            <input type="search" placeholder="Search these" aria-label="Search these exercises" value={query} onChange={(e) => setQuery(e.target.value)} />
            {!items && !error && <p className="muted small">Loading…</p>}
            {picked.length === 0 && <p className="muted small">Pick a muscle above.</p>}

            {here.length > 0 && (
              <>
                <h3 className="pick-head">At your gym · {here.length}</h3>
                <ul className="pick-list">{here.map(row)}</ul>
              </>
            )}
            {other.length > 0 &&
              (showOther ? (
                <>
                  <h3 className="pick-head">Needs gear not marked at your gym</h3>
                  <ul className="pick-list">{other.map(row)}</ul>
                </>
              ) : (
                <button type="button" className="text-btn" onClick={() => setShowOther(true)}>
                  {other.length} more that need gear not marked at your gym
                </button>
              ))}
            {items && picked.length > 0 && list.length === 0 && <p className="muted small">Nothing matches that search.</p>}
            <button type="button" className="secondary" onClick={() => setAdding(true)}>
              Not here? Add your own
            </button>
          </>
        )}

        {adding && (
          <OwnExerciseForm
            catalog={catalog}
            initialName={query.trim()}
            initialMuscle={picked[0] ?? muscles[0]}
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
