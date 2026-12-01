// Cardio minutes to aim for each week: a number you choose, or automatic (from your
// goal). Cardio is always optional; this only sets the weekly target shown on Today.
import { useEffect, useState } from "react";

import { ApiError, api } from "../api";
import { localISO } from "../plan";
import type { ActivityWeek } from "../types";

const STEP = 15;
const MAX = 1200;

/** The next value a −/+ tap gives, in steps of 15 minutes. */
export function stepMinutes(current: number, dir: 1 | -1): number {
  const next = dir > 0 ? Math.floor(current / STEP) * STEP + STEP : Math.ceil(current / STEP) * STEP - STEP;
  return Math.min(MAX, Math.max(0, next));
}

export function CardioLevelCard() {
  const today = localISO();
  const [week, setWeek] = useState<ActivityWeek | null>(null);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<ActivityWeek>(`/activities/week?today=${today}`)
      .then((w) => {
        setWeek(w);
        setDraft(String(w.target_minutes));
      })
      .catch(() => setWeek(null));
  }, [today]);

  async function save(minutes: number | null) {
    setError(null);
    try {
      const w = await api<ActivityWeek>(`/activities/target?today=${today}`, { method: "PUT", body: { minutes } });
      setWeek(w);
      setDraft(String(w.target_minutes));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't save. Try again.");
    }
  }

  if (!week) return null;
  const minutes = week.target_minutes;
  const auto = week.chosen_minutes === null || week.chosen_minutes === undefined;
  const typed = Number(draft);

  return (
    <section className="card cardio-card">
      <h2>Cardio each week</h2>
      <div className="cardio-row">
        <div className="stepper">
          <button type="button" aria-label="15 minutes less" disabled={minutes <= 0} onClick={() => save(stepMinutes(minutes, -1))}>
            −
          </button>
          <input
            className="stepper-input"
            inputMode="numeric"
            aria-label="Minutes a week"
            value={draft}
            onChange={(e) => setDraft(e.target.value.replace(/\D/g, "").slice(0, 4))}
            onBlur={() => {
              if (draft !== String(minutes) && Number.isFinite(typed)) void save(Math.min(MAX, typed));
            }}
            onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
          />
          <button type="button" aria-label="15 minutes more" disabled={minutes >= MAX} onClick={() => save(stepMinutes(minutes, 1))}>
            +
          </button>
        </div>
        <span className="muted">min a week</span>
      </div>
      <p className="muted small">
        {auto
          ? `Automatic: ${minutes} minutes suits your goal. Change the number to set your own.`
          : minutes === 0
            ? "No cardio target. "
            : `Your own target. For your goal we'd suggest ${week.goal_minutes ?? minutes}. `}
        {!auto && (
          <button type="button" className="link small" onClick={() => save(null)}>
            Use automatic
          </button>
        )}
      </p>
      <p className="muted small">Always optional, on top of lifting. A 5-minute warm-up before lifting is advised either way.</p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
