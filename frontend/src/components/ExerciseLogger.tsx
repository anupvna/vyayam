// One exercise in today's workout, as a set table: a row per set with last time's
// numbers, today's weight and reps already filled in, and a tick to log it. Each set
// gets an id made here (crypto.randomUUID), so a retry after a network blip can never
// save it twice.
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";

import { ApiError, QUEUED, api } from "../api";
import { MAX_SETS, clampSets, lastCell, parseSet, rowDefaults, toDisplay, unitLabel } from "../logging";
import { offlineSet } from "../offline/queue";
import { formatRest } from "../plan";
import type { LastSession, Load, LoggedSet, PlannedExercise, Target, UnitSystem } from "../types";

type Props = {
  exercise: PlannedExercise;
  target: Target;
  logged: LoggedSet[];
  load?: Load;
  last?: LastSession | null;
  units: UnitSystem;
  day: string;
  startOpen: boolean; // the exercise you're on opens by itself
  onLogged: (set: LoggedSet) => void;
  onDeleted: (id: string) => void;
  onSwap?: () => void; // do another exercise instead, today only
};

// Today's set count for one exercise, if the user changed it. Kept on this device.
const setsKey = (day: string, id: string) => `vyayam:sets:${day}:${id}`;
function savedSets(day: string, id: string): number | null {
  try {
    const v = Number(localStorage.getItem(setsKey(day, id)));
    return v > 0 ? v : null;
  } catch {
    return null;
  }
}

const Tick = () => (
  <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
    <path d="M5 12.5l4.5 4.5L19 7.5" />
  </svg>
);

export function ExerciseLogger({ exercise: e, target, logged, load, last, units, day, startOpen, onLogged, onDeleted, onSwap }: Props) {
  const [wanted, setWanted] = useState(() => savedSets(day, e.exercise_id) ?? e.sets);
  const sets = clampSets(wanted, e.sets, logged.length);
  const done = logged.length >= sets;
  const [open, setOpen] = useState(startOpen);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // The rows not logged yet, pre-filled; edits stay until a set is logged or undone.
  const fresh = useMemo(() => rowDefaults(target, logged, sets, units, last), [target, logged, sets, units, last]);
  const [rows, setRows] = useState(fresh);
  useEffect(() => setRows(fresh), [fresh]);

  useEffect(() => {
    if (startOpen) setOpen(true);
  }, [startOpen]);

  function changeSets(n: number) {
    const next = clampSets(n, e.sets, logged.length);
    setWanted(next);
    try {
      if (next === e.sets) localStorage.removeItem(setsKey(day, e.exercise_id));
      else localStorage.setItem(setsKey(day, e.exercise_id), String(next));
    } catch {
      // private mode: the change lasts until the page reloads
    }
  }

  function edit(i: number, field: "weight" | "reps", value: string) {
    setRows(rows.map((r, j) => (j === i ? { ...r, [field]: value } : r)));
  }

  async function logRow(i: number) {
    const row = rows[i];
    const parsed = parseSet(row.weight, row.reps, units, load);
    if ("error" in parsed) return setError(parsed.error);
    setBusy(true);
    setError(null);
    try {
      const body = { id: crypto.randomUUID(), day, exercise_id: e.exercise_id, set_index: logged.length + 1, ...parsed };
      // No signal: the set is kept on the phone and synced later (shown the same way).
      const saved = await api<LoggedSet>("/logs", { method: "POST", body, offline: () => offlineSet(body) });
      onLogged(saved);
      if (logged.length + 1 >= sets) setOpen(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't save the set. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function undo(id: string) {
    setError(null);
    try {
      await api(`/logs/${id}`, { method: "DELETE", offline: () => QUEUED });
      onDeleted(id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't undo the set. Try again.");
    }
  }

  const unit = unitLabel(units) + (load === "dumbbell" ? " each" : "");
  const lastFor = (i: number) => lastCell(last?.sets[i], units);
  const summary = done
    ? `${logged.length} sets done`
    : `${sets} × ${e.reps[0]}–${e.reps[1]}${last ? ` · last ${lastCell(last.sets[0], units)}` : ""}`;

  return (
    <li className={`ex ${done ? "done" : ""} ${open ? "open" : ""}`}>
      <button type="button" className="ex-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="ex-title">
          <strong>{e.name}</strong>
          {e.kind === "main" && <span className="tag">Main</span>}
          {e.light && <span className="tag quiet">Light</span>}
        </span>
        <span className="ex-count" aria-label={done ? "Done" : `${logged.length} of ${sets} sets`}>
          {done ? <Tick /> : `${logged.length}/${sets}`}
        </span>
        <span className="ex-sub">
          {open ? `${e.reps[0]}–${e.reps[1]} reps · rest ${formatRest(e.rest_seconds)}` : summary}
        </span>
      </button>

      {open && (
        <div className="ex-body">
          <div className="set-table" role="table" aria-label={`${e.name} sets`}>
            <div className="set-row head" role="row">
              <span role="columnheader">Set</span>
              <span role="columnheader">Last</span>
              <span role="columnheader">{unit}</span>
              <span role="columnheader">Reps</span>
              <span role="columnheader">
                <span className="sr-only">Done</span>
              </span>
            </div>
            {logged.map((s, i) => (
              <div key={s.id} className="set-row logged" role="row">
                <span role="cell">{i + 1}</span>
                <span role="cell" className="last">
                  {lastFor(i)}
                </span>
                <span role="cell" className="val">
                  {s.weight_kg ? toDisplay(s.weight_kg, units) : "Body"}
                </span>
                <span role="cell" className="val">
                  {s.reps}
                  {s.pr && <span className="tag pr">PR</span>}
                </span>
                <span role="cell">
                  <button type="button" className="tick on" aria-label={`Undo set ${i + 1}`} onClick={() => undo(s.id)}>
                    <Tick />
                  </button>
                </span>
              </div>
            ))}
            {rows.map((r, j) => {
              const i = logged.length + j;
              const next = j === 0;
              return (
                <div key={`row-${i}`} className={`set-row ${next ? "next" : "later"}`} role="row">
                  <span role="cell">{i + 1}</span>
                  <span role="cell" className="last">
                    {lastFor(i)}
                  </span>
                  <span role="cell">
                    <input
                      inputMode="decimal"
                      aria-label={`Set ${i + 1} weight, ${unit}`}
                      value={r.weight}
                      placeholder={load === null || load === undefined ? "Body" : "0"}
                      onChange={(ev) => edit(j, "weight", ev.target.value)}
                    />
                  </span>
                  <span role="cell">
                    <input inputMode="numeric" aria-label={`Set ${i + 1} reps`} value={r.reps} onChange={(ev) => edit(j, "reps", ev.target.value)} />
                  </span>
                  <span role="cell">
                    <button type="button" className="tick" aria-label={`Log set ${i + 1}`} disabled={busy || !next} onClick={() => logRow(j)}>
                      <Tick />
                    </button>
                  </span>
                </div>
              );
            })}
          </div>

          {error && (
            <p className="error small" role="alert">
              {error}
            </p>
          )}

          <div className="ex-foot">
            <span className="ex-sets">
              {sets < Math.max(MAX_SETS, e.sets) && (
                <button type="button" className="link small" onClick={() => changeSets(sets + 1)}>
                  + Add set
                </button>
              )}
              {sets > Math.max(1, logged.length) && (
                <button type="button" className="link small quiet" onClick={() => changeSets(sets - 1)}>
                  − Remove set
                </button>
              )}
            </span>
            <span className="ex-actions">
              <Link to={`/exercises/${e.exercise_id}`} className="pill-btn">
                How to
              </Link>
              {onSwap && (
                <button type="button" className="pill-btn" disabled={logged.length > 0} onClick={onSwap}>
                  Swap
                </button>
              )}
            </span>
          </div>
        </div>
      )}
    </li>
  );
}
