// How the planner builds your sessions: how many exercises, and how many of them come
// from your favourites (the rest rotate every few weeks, for variety).
import { useEffect, useState } from "react";
import { Link } from "react-router";

import { ApiError, api } from "../api";
import type { PlanPrefs } from "../types";

// Shares of each session drawn from favourites, shown as "of 5" ratios.
export const SHARES: { value: number | null; label: string }[] = [
  { value: null, label: "Always" },
  { value: 80, label: "4 : 1" },
  { value: 60, label: "3 : 2" },
  { value: 40, label: "2 : 3" },
  { value: 0, label: "None" },
];

/** "3 favourites and 2 others in a 5-exercise session" */
export function shareLine(share: number | null, perSession: number | null): string {
  if (share === null) return "A favourite is used whenever it fits a slot in the plan.";
  const n = perSession ?? 5;
  const fav = Math.round((n * share) / 100);
  return `About ${fav} favourite${fav === 1 ? "" : "s"} and ${n - fav} other${n - fav === 1 ? "" : "s"} in a ${n}-exercise session. The others change every 4 weeks, so you can still progress on them.`;
}

export function PlanPrefsCard({ onSaved }: { onSaved: () => void }) {
  const [prefs, setPrefs] = useState<PlanPrefs | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<PlanPrefs>("/plan/preferences")
      .then(setPrefs)
      .catch(() => setPrefs(null));
  }, []);

  if (!prefs) return null;

  async function save(next: PlanPrefs) {
    setBusy(true);
    setError(null);
    try {
      setPrefs(await api<PlanPrefs>("/plan/preferences", { method: "PUT", body: next }));
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't save. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const per = prefs.exercises_per_session;
  return (
    <section className="card plan-prefs">
      <h2>Your sessions</h2>

      <div className="pref-row">
        <span>Exercises per session</span>
        <div className="stepper">
          <button
            type="button"
            aria-label="Fewer exercises"
            disabled={busy || per === 3}
            onClick={() => save({ ...prefs, exercises_per_session: Math.max(3, (per ?? 6) - 1) })}
          >
            −
          </button>
          <output aria-live="polite">{per ?? "Auto"}</output>
          <button
            type="button"
            aria-label="More exercises"
            disabled={busy || per === 10}
            onClick={() => save({ ...prefs, exercises_per_session: Math.min(10, (per ?? 5) + 1) })}
          >
            +
          </button>
        </div>
      </div>
      <p className="hint">
        {per === null ? "Auto: the plan's choice for your split. " : `${per} when your session time allows; time always wins. `}
        {per !== null && (
          <button type="button" className="link small" disabled={busy} onClick={() => save({ ...prefs, exercises_per_session: null })}>
            Back to auto
          </button>
        )}
      </p>

      <div className="pref-block">
        <span>Favourites vs. something new</span>
        <div className="segmented" role="group" aria-label="Favourites vs. something new">
          {SHARES.map((s) => (
            <button
              key={s.label}
              type="button"
              aria-pressed={prefs.favorite_share === s.value}
              disabled={busy}
              onClick={() => save({ ...prefs, favorite_share: s.value })}
            >
              {s.label}
            </button>
          ))}
        </div>
        <p className="hint">
          {shareLine(prefs.favorite_share, per)} <Link to="/library?scope=favorites">Choose your favourites</Link>
        </p>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
