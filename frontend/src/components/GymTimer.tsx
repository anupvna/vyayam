// Time at the gym: tap in when you arrive and out when you leave. Works offline (the
// tap keeps the moment it was made and syncs later). After 2 hours it stops counting
// and asks: still here, or did you forget to check out? Times can be fixed any time.
import { useEffect, useState } from "react";

import { ApiError, api } from "../api";
import { offlineVisit } from "../offline/queue";
import type { Visit } from "../types";

/** "1 h 16 min", "42 min" */
export function formatDuration(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  return m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}` : `${m} min`;
}

const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

/** Past this, a visit that's still running was probably a forgotten check-out. */
export const OVERDUE_MS = 2 * 3600 * 1000;
/** The longest visit that can be saved (the server's limit too). */
export const MAX_VISIT_MS = 4 * 3600 * 1000;

export function isOverdue(visit: Visit | null, now = Date.now()): boolean {
  return !!visit && !visit.ended_at && now - Date.parse(visit.started_at) > OVERDUE_MS;
}

/** "HH:MM" in local time, for a time input. */
export function timeValue(iso: string): string {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** A time of day ("HH:MM") on the visit's day, as an ISO time; past midnight if it's
 * earlier than `after`. */
export function atTime(dayISO: string, hhmm: string, after?: string): string {
  const [y, mo, d] = dayISO.split("-").map(Number);
  const [h, mi] = hhmm.split(":").map(Number);
  const t = new Date(y, mo - 1, d, h, mi);
  if (after && t.getTime() <= Date.parse(after)) t.setDate(t.getDate() + 1);
  return t.toISOString();
}

type Props = {
  day: string;
  visit: Visit | null;
  onChange: (v: Visit | null) => void;
  editing: boolean;
  onEdit: (open: boolean) => void;
  onOverdue?: (overdue: boolean) => void; // so the page can show a reminder
};

export function GymTimer({ day, visit, onChange, editing, onEdit, onOverdue }: Props) {
  const [now, setNow] = useState(() => Date.now());
  const running = !!visit && !visit.ended_at;
  const overdue = isOverdue(visit, now);

  useEffect(() => onOverdue?.(overdue), [overdue, onOverdue]);

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setNow(Date.now()), 20_000);
    return () => window.clearInterval(id);
  }, [running]);

  async function save(next: { started_at: string; ended_at: string | null } | null) {
    if (next) await api(`/training/visits/${day}`, { method: "PUT", body: next });
    else await api(`/training/visits/${day}`, { method: "DELETE" });
    onChange(next ? offlineVisit(next) : null);
    setNow(Date.now());
  }

  let title = "Check in";
  let sub = "Time at the gym";
  let action: () => void = () => void save({ started_at: new Date().toISOString(), ended_at: null }).catch(() => undefined);
  if (running && visit) {
    title = overdue ? "2 h+" : formatDuration((now - Date.parse(visit.started_at)) / 60000);
    sub = overdue ? "Still here? Tap" : "Tap to check out";
    action = overdue
      ? () => onEdit(true)
      : () => void save({ started_at: visit.started_at, ended_at: new Date().toISOString() }).catch(() => onEdit(true));
  } else if (visit) {
    title = formatDuration(visit.minutes ?? 0);
    sub = "At the gym · edit";
    action = () => onEdit(true);
  }

  return (
    <>
      <button type="button" className={`tile ${running ? "on" : ""} ${overdue ? "warn" : ""}`} onClick={action}>
        <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="8" />
          <path d="M12 8v4l3 2" />
        </svg>
        <span className="tile-text">
          <b>{title}</b>
          <small>{sub}</small>
        </span>
      </button>
      {editing && visit && <VisitSheet day={day} visit={visit} overdue={overdue} save={save} onClose={() => onEdit(false)} />}
    </>
  );
}

function VisitSheet({
  day,
  visit,
  overdue,
  save,
  onClose,
}: {
  day: string;
  visit: Visit;
  overdue: boolean;
  save: (next: { started_at: string; ended_at: string | null } | null) => Promise<void>;
  onClose: () => void;
}) {
  const startISO = visit.started_at;
  const suggestedEnd = visit.ended_at ?? new Date(Math.min(Date.now(), Date.parse(startISO) + OVERDUE_MS)).toISOString();
  const [start, setStart] = useState(timeValue(startISO));
  const [end, setEnd] = useState(timeValue(suggestedEnd));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function go(next: { started_at: string; ended_at: string | null } | null) {
    setBusy(true);
    setError(null);
    try {
      await save(next);
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't save that. Try again.");
    } finally {
      setBusy(false);
    }
  }

  function saveTimes() {
    const s = atTime(day, start);
    const e = atTime(day, end, s);
    if (Date.parse(e) - Date.parse(s) > MAX_VISIT_MS) return setError("A visit can be up to 4 hours. Check the times.");
    if (Date.parse(e) > Date.now() + 60_000) return setError("That's later than now. Check the time you left.");
    void go({ started_at: s, ended_at: e });
  }

  return (
    <div className="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label="Time at the gym">
        <div className="sheet-head">
          <h2>{overdue ? "Still at the gym?" : "Time at the gym"}</h2>
          <button type="button" className="link" onClick={onClose}>
            Close
          </button>
        </div>
        {overdue && <p>You checked in at {clock(startISO)}, over 2 hours ago. If you forgot to check out, set when you left.</p>}
        <div className="two time-fields">
          <label>
            <span className="hint">Arrived</span>
            <input type="time" value={start} onChange={(e) => setStart(e.target.value)} />
          </label>
          <label>
            <span className="hint">Left</span>
            <input type="time" value={end} onChange={(e) => setEnd(e.target.value)} />
          </label>
        </div>
        {error && (
          <p className="error small" role="alert">
            {error}
          </p>
        )}
        <button type="button" className="primary" disabled={busy || !start || !end} onClick={saveTimes}>
          Save times
        </button>
        <div className="edit-actions-bar">
          {overdue ? (
            <button type="button" className="text-btn" onClick={onClose}>
              I'm still here
            </button>
          ) : (
            <span />
          )}
          <button type="button" className="text-btn quiet" disabled={busy} onClick={() => window.confirm("Clear today's gym time?") && void go(null)}>
            Clear gym time
          </button>
        </div>
      </div>
    </div>
  );
}
