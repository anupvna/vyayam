// Time at the gym: tap in when you arrive and out when you leave. Works offline (the
// tap keeps the moment it was made and syncs later).
import { useEffect, useState } from "react";

import { ApiError, api } from "../api";
import { offlineVisit } from "../offline/queue";
import type { Visit } from "../types";

/** "1 h 16 min", "42 min" */
export function formatDuration(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
}

const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

const MAX_VISIT_MS = 8 * 3600 * 1000;

/** Now, or 8 hours after checking in if you forgot to check out. */
export function checkOutTime(startedAt: string, now = Date.now()): string {
  return new Date(Math.min(now, Date.parse(startedAt) + MAX_VISIT_MS)).toISOString();
}

type Props = { day: string; visit: Visit | null; onChange: (v: Visit | null) => void };

export function GymTimer({ day, visit, onChange }: Props) {
  const [now, setNow] = useState(() => Date.now());
  const [error, setError] = useState<string | null>(null);
  const running = !!visit && !visit.ended_at;

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setNow(Date.now()), 20_000);
    return () => window.clearInterval(id);
  }, [running]);

  async function save(next: { started_at: string; ended_at: string | null } | null) {
    setError(null);
    try {
      if (next) await api(`/training/visits/${day}`, { method: "PUT", body: next });
      else await api(`/training/visits/${day}`, { method: "DELETE" });
      onChange(next ? offlineVisit(next) : null);
      setNow(Date.now());
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't save that. Try again.");
    }
  }

  const stamp = () => new Date().toISOString();

  if (!visit)
    return (
      <div className="gym-timer">
        <span className="muted small">Track your time at the gym</span>
        <button type="button" className="action" onClick={() => save({ started_at: stamp(), ended_at: null })}>
          Check in
        </button>
        {error && <p className="error small">{error}</p>}
      </div>
    );

  if (running)
    return (
      <div className="gym-timer on">
        <span>
          <b>At the gym</b> since {clock(visit.started_at)} ·{" "}
          <span aria-live="off">{formatDuration((now - Date.parse(visit.started_at)) / 60000)}</span>
        </span>
        <div className="gym-timer-actions">
          <button type="button" className="action" onClick={() => save({ started_at: visit.started_at, ended_at: checkOutTime(visit.started_at) })}>
            Check out
          </button>
          <button type="button" className="link small" onClick={() => save(null)}>
            Cancel
          </button>
        </div>
        {error && <p className="error small">{error}</p>}
      </div>
    );

  return (
    <div className="gym-timer done">
      <span>
        <b>{formatDuration(visit.minutes ?? 0)}</b> at the gym ({clock(visit.started_at)} to {clock(visit.ended_at ?? visit.started_at)})
      </span>
      <button type="button" className="link small" onClick={() => save({ started_at: visit.started_at, ended_at: null })}>
        Still here
      </button>
      {error && <p className="error small">{error}</p>}
    </div>
  );
}
