// Edit your split's days: rename them, reorder them, add muscles to a day ("abs on
// push day"), add whole days ("an arms day"), or remove days. Days are done in order,
// one per training day, and start again once they're all done.
import { useState } from "react";

import { sessionEmoji } from "../emoji";
import type { Catalog, EditableSession } from "../types";

const MAX_DAYS = 10;

type Props = {
  catalog: Catalog;
  initial: EditableSession[];
  baseNames: Record<string, string>; // ready-made session key -> its name
  busy: boolean;
  onSave: (sessions: EditableSession[]) => void;
  onCancel: () => void;
};

/** What's wrong with the sessions, or null when they can be saved. */
export function splitProblem(sessions: EditableSession[]): string | null {
  if (sessions.length === 0) return "Add at least one day.";
  if (sessions.some((s) => !s.name.trim())) return "Give every day a name.";
  if (sessions.some((s) => !s.base && s.muscles.length === 0)) return "Pick at least one muscle for each day.";
  return null;
}

export function SplitEditor({ catalog, initial, baseNames, busy, onSave, onCancel }: Props) {
  const [sessions, setSessions] = useState<EditableSession[]>(initial);
  const [adding, setAdding] = useState<number | null>(null); // day showing "add muscles"
  const [error, setError] = useState<string | null>(null);
  const muscleName = (id: string) => catalog.muscles.find((m) => m.id === id)?.name ?? id;

  function update(i: number, next: Partial<EditableSession>) {
    setSessions(sessions.map((s, j) => (j === i ? { ...s, ...next } : s)));
  }
  function move(i: number, by: number) {
    const next = [...sessions];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    setSessions(next);
  }
  function toggle(i: number, muscle: string) {
    const s = sessions[i];
    const on = s.muscles.includes(muscle);
    update(i, { muscles: on ? s.muscles.filter((m) => m !== muscle) : [...s.muscles, muscle].slice(0, 8) });
  }
  function save() {
    const problem = splitProblem(sessions);
    if (problem) return setError(problem);
    setError(null);
    onSave(sessions.map((s) => ({ ...s, name: s.name.trim() })));
  }

  return (
    <div className="split-editor">
      <p className="hint">Days are done in order, one per training day. When they're all done, it starts again.</p>
      <ol className="edit-days">
        {sessions.map((s, i) => {
          const showChips = !s.base || adding === i;
          return (
            <li key={i} className="edit-day">
              <div className="edit-day-head">
                <span className="emoji" aria-hidden="true">
                  {sessionEmoji(s.name, s.muscles)}
                </span>
                <input aria-label={`Day ${i + 1} name`} value={s.name} maxLength={30} onChange={(e) => update(i, { name: e.target.value })} />
              </div>
              <p className="muted small">
                {s.base ? `${baseNames[s.base] ?? "Session"} as planned` : "Built from the muscles you pick"}
                {s.muscles.length > 0 && `${s.base ? ", plus " : ": "}${s.muscles.map(muscleName).join(", ")}`}
              </p>
              {showChips && (
                <div className="pills small-pills" role="group" aria-label={`Muscles for ${s.name || `day ${i + 1}`}`}>
                  {catalog.muscles.map((m) => (
                    <button key={m.id} type="button" className="pill" aria-pressed={s.muscles.includes(m.id)} onClick={() => toggle(i, m.id)}>
                      {m.name}
                    </button>
                  ))}
                </div>
              )}
              <div className="edit-day-actions">
                {s.base && (
                  <button type="button" className="text-btn" onClick={() => setAdding(adding === i ? null : i)}>
                    {adding === i ? "Done adding" : "+ Add muscles"}
                  </button>
                )}
                <span className="spacer" />
                <button type="button" className="text-btn quiet" disabled={i === 0} aria-label={`Move ${s.name} earlier`} onClick={() => move(i, -1)}>
                  ↑
                </button>
                <button
                  type="button"
                  className="text-btn quiet"
                  disabled={i === sessions.length - 1}
                  aria-label={`Move ${s.name} later`}
                  onClick={() => move(i, 1)}
                >
                  ↓
                </button>
                <button
                  type="button"
                  className="text-btn quiet"
                  disabled={sessions.length === 1}
                  onClick={() => setSessions(sessions.filter((_, j) => j !== i))}
                >
                  Remove
                </button>
              </div>
            </li>
          );
        })}
      </ol>
      {sessions.length < MAX_DAYS && (
        <button
          type="button"
          className="secondary"
          onClick={() => {
            setSessions([...sessions, { name: `Day ${sessions.length + 1}`, muscles: [] }]);
            setAdding(null);
          }}
        >
          + Add a day
        </button>
      )}
      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}
      <div className="edit-actions-bar">
        <button type="button" className="text-btn quiet" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="primary" disabled={busy} onClick={save}>
          {busy ? "Saving…" : "Save my split"}
        </button>
      </div>
    </div>
  );
}
