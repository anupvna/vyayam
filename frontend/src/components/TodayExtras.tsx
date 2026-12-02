// Today's optional extras around the lifting: a warm-up (advised), cool-down
// stretches (optional), and the activity card for logging any cardio or
// floor work, any day.
import { useState } from "react";

import { ApiError, QUEUED, api } from "../api";
import { describe, type Units } from "../activity";
import type { Activity, ActivityPart, ActivityToday, Catalog, Intensity, Suggestion } from "../types";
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

/** The warm-up as a small tile next to Check in; tapping it opens the details. */
export function WarmupTile({ s, open, onToggle }: { s: Suggestion; open: boolean; onToggle: () => void }) {
  return (
    <button type="button" className={`tile ${s.done ? "done" : ""}`} aria-expanded={open} onClick={onToggle}>
      <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        {s.done ? (
          <path d="M5 12.5l4.5 4.5L19 7.5" />
        ) : (
          <path d="M12 21c-4 0-6-2.7-6-6 0-4 4-6 4-10 3 2 5 5 5 8 1-1 1.5-2 1.5-3 1.5 1.5 1.5 3.5 1.5 5 0 3.3-2 6-6 6z" />
        )}
      </svg>
      <span className="tile-text">
        <b>{s.done ? "Warmed up" : "Warm-up"}</b>
        <small>{s.done ? "Logged" : `${s.minutes} min · advised`}</small>
      </span>
    </button>
  );
}

export function WarmupCard({ s, base }: { s: Suggestion; base: Base }) {
  const [busy, setBusy] = useState(false);
  return (
    <div className={`extra warmup ${s.done ? "done" : ""}`}>
      <span className="extra-label">Warm-up · advised</span>
      <p>{s.text}</p>
      {s.done ? (
        <span className="extra-done">✓ Done</span>
      ) : (
        <LogMinutes
          suggested={s.minutes}
          label="Done, log it"
          busy={busy}
          onLog={async (m) => {
            setBusy(true);
            await quickLog(base, s.activity, m, "warmup", "easy").finally(() => setBusy(false));
          }}
        />
      )}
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

export function ActivityCard({ t, base, equipment }: { t: ActivityToday; base: Base; equipment: string[] }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pct = t.week_target ? Math.min(100, (t.week_done / t.week_target) * 100) : 0;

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
    <section className="card activity-card">
      <div className="card-head">
        <h2>Activity</h2>
        {t.week_target > 0 && (
          <span className="muted small">
            Cardio this week: {t.week_done} of {t.week_target} min
          </span>
        )}
      </div>
      {t.week_target > 0 && (
        <div className="cardio-bar" role="img" aria-label={`${t.week_done} of ${t.week_target} cardio minutes this week`}>
          <span style={{ width: `${pct}%` }} />
        </div>
      )}
      {t.rest_day && <p className="muted">{t.rest_day}</p>}

      {t.activities.length > 0 && (
        <ul className="activity-list">
          {t.activities.map((a) => (
            <li key={a.id}>
              <div>
                <b>
                  {a.name}
                  {a.part !== "main" && <small> · {PART_NAMES[a.part]}</small>}
                </b>
                <span className="muted small">{describe(a, base.units)}</span>
                {a.item_names.length > 0 && <span className="muted small">{a.item_names.join(", ")}</span>}
              </div>
              <button type="button" className="icon-btn" aria-label={`Delete ${a.name}`} onClick={() => remove(a)}>
                ×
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

      {open ? (
        <ActivityForm
          day={base.day}
          units={base.units}
          weightKg={base.weightKg}
          catalog={base.catalog}
          equipment={equipment}
          onSaved={() => {
            setOpen(false);
            base.onChange();
          }}
          onCancel={() => setOpen(false)}
        />
      ) : (
        <button type="button" className="secondary" onClick={() => setOpen(true)}>
          Log cardio or a mat workout
        </button>
      )}
      <p className="hint">Optional. Anything counts: treadmill, a walk, jump rope, or floor exercises at home.</p>
    </section>
  );
}
