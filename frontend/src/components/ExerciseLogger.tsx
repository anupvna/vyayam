// One exercise in today's workout, as a set table. Each row starts with exactly what
// you did in that set last time; nothing goes up by itself. Tick a row to log it. A
// logged row shows a pencil: tap it to fix the numbers or delete the set. The last
// row not done yet has ✕ to drop that set for today. Each set gets an id made here
// (crypto.randomUUID), so a retry after a network blip can never save it twice.
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";

import { ApiError, QUEUED, api } from "../api";
import { MAX_SETS, clampSets, goUpHint, lastCell, parseSet, rowDefaults, toDisplay, unitLabel } from "../logging";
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
  onEdited: (set: LoggedSet) => void; // a logged set's numbers fixed
  onSwap?: () => void; // do another exercise instead, today only
};

// Today's set count for one exercise, if you changed it. Kept on this device.
const setsKey = (day: string, id: string) => `vyayam:sets:${day}:${id}`;
function savedSets(day: string, id: string): number | null {
  try {
    const v = Number(localStorage.getItem(setsKey(day, id)));
    return v > 0 ? v : null;
  } catch {
    return null;
  }
}

const Icon = ({ d }: { d: string }) => (
  <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
    <path d={d} />
  </svg>
);
const TICK = "M5 12.5l4.5 4.5L19 7.5";
const PENCIL = "M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4";
const CROSS = "M6 6l12 12M18 6L6 18";

export function ExerciseLogger({ exercise: e, target, logged, load, last, units, day, startOpen, onLogged, onDeleted, onEdited, onSwap }: Props) {
  const [wanted, setWanted] = useState(() => savedSets(day, e.exercise_id) ?? e.sets);
  const sets = clampSets(wanted, e.sets, logged.length);
  const done = logged.length >= sets;
  const [open, setOpen] = useState(startOpen);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [fixing, setFixing] = useState<{ id: string; weight: string; reps: string } | null>(null);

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

  async function saveFix() {
    if (!fixing) return;
    const parsed = parseSet(fixing.weight, fixing.reps, units, load);
    if ("error" in parsed) return setError(parsed.error);
    const old = logged.find((s) => s.id === fixing.id);
    if (!old) return setFixing(null);
    setBusy(true);
    setError(null);
    try {
      const local = offlineSet({ ...old, ...parsed });
      const saved = await api<LoggedSet>(`/logs/${fixing.id}`, { method: "PUT", body: parsed, offline: () => local });
      onEdited(saved);
      setFixing(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't save the change. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    setError(null);
    try {
      await api(`/logs/${id}`, { method: "DELETE", offline: () => QUEUED });
      onDeleted(id);
      setFixing(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't delete the set. Try again.");
    }
  }

  const unit = unitLabel(units) + (load === "dumbbell" ? " each" : "");
  const lastFor = (i: number) => lastCell(last?.sets[i], units);
  const hint = goUpHint(target, units, load);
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
          {done ? <Icon d={TICK} /> : `${logged.length}/${sets}`}
        </span>
        <span className="ex-sub">{open ? `${e.reps[0]}–${e.reps[1]} reps · rest ${formatRest(e.rest_seconds)}` : summary}</span>
      </button>

      {open && (
        <div className="ex-body">
          {hint && !done && <p className="go-up">{hint}</p>}
          <div className="set-table" role="table" aria-label={`${e.name} sets`}>
            <div className="set-row head" role="row">
              <span role="columnheader">Set</span>
              <span role="columnheader">Last</span>
              <span role="columnheader">{unit}</span>
              <span role="columnheader">Reps</span>
              <span role="columnheader">
                <span className="sr-only">Actions</span>
              </span>
            </div>

            {logged.map((s, i) =>
              fixing?.id === s.id ? (
                <div key={s.id} className="set-row fixing" role="row">
                  <span role="cell">{i + 1}</span>
                  <span role="cell" className="last">
                    {lastFor(i)}
                  </span>
                  <span role="cell">
                    <input
                      inputMode="decimal"
                      aria-label={`Set ${i + 1} weight, ${unit}`}
                      value={fixing.weight}
                      placeholder={load ? "0" : "Body"}
                      onChange={(ev) => setFixing({ ...fixing, weight: ev.target.value })}
                    />
                  </span>
                  <span role="cell">
                    <input
                      inputMode="numeric"
                      aria-label={`Set ${i + 1} reps`}
                      value={fixing.reps}
                      onChange={(ev) => setFixing({ ...fixing, reps: ev.target.value })}
                    />
                  </span>
                  <span role="cell" className="row-actions">
                    <button type="button" className="mini go" aria-label={`Save set ${i + 1}`} disabled={busy} onClick={saveFix}>
                      <Icon d={TICK} />
                    </button>
                    <button type="button" className="mini danger" aria-label={`Delete set ${i + 1}`} disabled={busy} onClick={() => remove(s.id)}>
                      <Icon d={CROSS} />
                    </button>
                  </span>
                </div>
              ) : (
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
                  <span role="cell" className="row-actions">
                    <span className="done-mark" aria-label="Logged">
                      <Icon d={TICK} />
                    </span>
                    <button
                      type="button"
                      className="mini"
                      aria-label={`Edit set ${i + 1}`}
                      onClick={() =>
                        setFixing({ id: s.id, weight: s.weight_kg ? String(toDisplay(s.weight_kg, units)) : "", reps: String(s.reps) })
                      }
                    >
                      <Icon d={PENCIL} />
                    </button>
                  </span>
                </div>
              ),
            )}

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
                  <span role="cell" className="row-actions">
                    <button type="button" className="mini go" aria-label={`Log set ${i + 1}`} disabled={busy || !next} onClick={() => logRow(j)}>
                      <Icon d={TICK} />
                    </button>
                    {j === rows.length - 1 && sets > 1 ? (
                      <button type="button" className="mini quiet" aria-label={`Drop set ${i + 1} for today`} onClick={() => changeSets(sets - 1)}>
                        <Icon d={CROSS} />
                      </button>
                    ) : (
                      <span className="mini-space" />
                    )}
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
            {sets < Math.max(MAX_SETS, e.sets) ? (
              <button type="button" className="text-btn" onClick={() => changeSets(sets + 1)}>
                + Add set
              </button>
            ) : (
              <span />
            )}
            <span className="ex-actions">
              <Link to={`/exercises/${e.exercise_id}`} className="text-btn quiet">
                How to
              </Link>
              {onSwap && logged.length === 0 && (
                <button type="button" className="text-btn" onClick={onSwap}>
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
