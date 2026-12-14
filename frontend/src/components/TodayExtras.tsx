// Today's extras around the lifting: the cardio tile (log what you did, the minutes and
// the calories, any day) and the optional cool-down stretches.
import { useState } from "react";

import { ApiError, QUEUED, api } from "../api";
import { describe, type Units } from "../activity";
import type { Activity, ActivityPart, ActivityToday, Catalog, Intensity } from "../types";
import { ActivityForm, saveActivity } from "./ActivityForm";

const PART_NAMES: Record<ActivityPart, string> = { warmup: "warm-up", main: "", finisher: "finisher", cooldown: "cool-down" };

type Base = { day: string; units: Units; weightKg: number; catalog: Catalog; onChange: () => void };

async function quickLog(
  base: Base,
  activity: string,
  minutes: number,
  part: ActivityPart,
  intensity: Intensity = "moderate",
) {
  await saveActivity(
    {
      id: crypto.randomUUID(),
      day: base.day,
      activity,
      part,
      minutes,
      intensity,
      speed_kmh: null,
      incline_pct: null,
      level: null,
      distance_km: null,
      calories: null,
      items: [],
      note: "",
    },
    base.catalog,
    base.weightKg,
  );
  base.onChange();
}

/** "Done, log [5] min": the suggested minutes, which you can change before logging. */
function LogMinutes({
  suggested,
  label,
  busy,
  onLog,
}: {
  suggested: number;
  label: string;
  busy: boolean;
  onLog: (minutes: number) => void;
}) {
  const [value, setValue] = useState(String(suggested));
  const minutes = Number(value);
  const ok = Number.isFinite(minutes) && minutes > 0 && minutes <= 600;
  return (
    <div className="log-minutes">
      <label>
        <input
          inputMode="numeric"
          value={value}
          aria-label="Minutes"
          onChange={(e) => setValue(e.target.value.replace(/[^\d.]/g, ""))}
        />
        <span className="hint">min</span>
      </label>
      <button type="button" className="action" disabled={busy || !ok} onClick={() => onLog(Math.round(minutes * 10) / 10)}>
        {label}
      </button>
    </div>
  );
}

export function AfterWorkout({ t, base }: { t: ActivityToday; base: Base }) {
  const [busy, setBusy] = useState(false);
  const stretchesDone = t.activities.some((a) => a.part === "cooldown");
  const log = async (activity: string, minutes: number, part: ActivityPart, intensity: Intensity) => {
    setBusy(true);
    await quickLog(base, activity, minutes, part, intensity).finally(() => setBusy(false));
  };
  return (
    <>
      {t.cooldown.length > 0 && (
        <details className="extra cooldown">
          <summary>
            <span className="extra-label">Cool-down · optional</span>
            <span>
              {t.cooldown.length} stretches, about {t.cooldown_minutes} min
            </span>
          </summary>
          <ul className="stretches">
            {t.cooldown.map((s) => (
              <li key={s.id}>
                <b>
                  {s.name} <small>{s.seconds} s{s.each_side ? " each side" : ""}</small>
                </b>
                <span>{s.how}</span>
              </li>
            ))}
          </ul>
          {stretchesDone ? (
            <span className="extra-done">✓ Stretched</span>
          ) : (
            <LogMinutes
              suggested={t.cooldown_minutes}
              label="Done, log stretches"
              busy={busy}
              onLog={(m) => log("stretching", m, "cooldown", "easy")}
            />
          )}
        </details>
      )}
    </>
  );
}

/** The cardio tile, next to the gym timer: today's cardio minutes, tap to log more. */
export function CardioTile({ t, onOpen }: { t: ActivityToday; onOpen: () => void }) {
  const today = t.activities.filter((a) => a.part !== "cooldown");
  const minutes = Math.round(today.reduce((n, a) => n + a.minutes, 0));
  const kcal = today.reduce((n, a) => n + a.calories, 0);
  return (
    <button type="button" className={`tile ${minutes ? "done" : ""}`} onClick={onOpen}>
      <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 12h4l3-7 4 14 3-7h4" />
      </svg>
      <span className="tile-text">
        <b>{minutes ? `${minutes} min cardio` : "Cardio"}</b>
        <small>{minutes ? `${kcal} kcal · tap to add` : "Tap to log"}</small>
      </span>
    </button>
  );
}

/** Log cardio: what you did, minutes, calories. Today's entries are listed above. */
export function CardioSheet({
  t,
  base,
  equipment,
  onClose,
}: {
  t: ActivityToday;
  base: Base;
  equipment: string[];
  onClose: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const done = t.activities.filter((a) => a.part !== "cooldown");

  async function remove(a: Activity) {
    setError(null);
    try {
      await api(`/activities/${a.id}`, { method: "DELETE", offline: () => QUEUED });
      base.onChange();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't delete. Try again.");
    }
  }

  return (
    <div className="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label="Cardio">
        <div className="sheet-head">
          <h2>Cardio</h2>
          <button type="button" className="link" onClick={onClose}>
            Close
          </button>
        </div>
        {t.week_target > 0 && (
          <p className="muted small">
            This week: {t.week_done} of {t.week_target} min
          </p>
        )}
        {done.length > 0 && (
          <ul className="activity-list">
            {done.map((a) => (
              <li key={a.id}>
                <div>
                  <b>
                    {a.name}
                    {a.part !== "main" && <small> · {PART_NAMES[a.part]}</small>}
                  </b>
                  <span className="muted small">{describe(a, base.units)}</span>
                </div>
                <button type="button" className="text-btn quiet" aria-label={`Delete ${a.name}`} onClick={() => remove(a)}>
                  Delete
                </button>
              </li>
            ))}
          </ul>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <ActivityForm
          day={base.day}
          units={base.units}
          weightKg={base.weightKg}
          catalog={base.catalog}
          equipment={equipment}
          onSaved={() => base.onChange()}
          onCancel={onClose}
          title={done.length ? "Add more" : null}
        />
      </div>
    </div>
  );
}
