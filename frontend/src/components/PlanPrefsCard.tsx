// How each session is built: how many exercises, how many sets of each, and how many
// come from your favourites (the rest rotate every few weeks, for variety). Days you've
// already trained keep what they had.
import { useEffect, useState } from "react";
import { Link } from "react-router";

import { ApiError, api } from "../api";
import type { ExerciseSummary, PlanPrefs } from "../types";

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
  return `About ${fav} favourite${fav === 1 ? "" : "s"} and ${n - fav} other${n - fav === 1 ? "" : "s"} in a ${n}-exercise session. The others change every 4 weeks.`;
}

/** How many favourites you need starred for the share to work across your split. */
export function favouritesNeeded(share: number | null, perSession: number | null, days: number): number {
  if (share === null || share === 0) return 0; // "Always" works with any number of favourites
  const per = Math.max(1, Math.round(((perSession ?? 5) * share) / 100));
  return per * Math.max(1, Math.min(days, 3)); // different days need different favourites
}

function Stepper({
  label,
  value,
  min,
  max,
  start,
  busy,
  onChange,
}: {
  label: string;
  value: number | null;
  min: number;
  max: number;
  start: number;
  busy: boolean;
  onChange: (v: number | null) => void;
}) {
  return (
    <div className="pref-row">
      <span>{label}</span>
      <div className="stepper">
        <button type="button" aria-label={`${label}: fewer`} disabled={busy || value === min} onClick={() => onChange(Math.max(min, (value ?? start + 1) - 1))}>
          −
        </button>
        <output aria-live="polite">{value ?? "Auto"}</output>
        <button type="button" aria-label={`${label}: more`} disabled={busy || value === max} onClick={() => onChange(Math.min(max, (value ?? start - 1) + 1))}>
          +
        </button>
      </div>
    </div>
  );
}

export function PlanPrefsCard({ splitDays, onSaved }: { splitDays: number; onSaved?: () => void }) {
  const [prefs, setPrefs] = useState<PlanPrefs | null>(null);
  const [favourites, setFavourites] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<PlanPrefs>("/plan/preferences")
      .then(setPrefs)
      .catch(() => setPrefs(null));
    api<ExerciseSummary[]>("/exercises")
      .then((all) => setFavourites(all.filter((e) => e.preference === "favorite").length))
      .catch(() => setFavourites(null));
  }, []);

  if (!prefs) return null;

  async function save(next: PlanPrefs) {
    setBusy(true);
    setError(null);
    try {
      setPrefs(await api<PlanPrefs>("/plan/preferences", { method: "PUT", body: next }));
      onSaved?.();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't save. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const per = prefs.exercises_per_session;
  const sets = prefs.sets_per_exercise;
  const need = favouritesNeeded(prefs.favorite_share, per, splitDays);
  return (
    <section className="card plan-prefs">
      <h2>Each session</h2>

      <Stepper label="Exercises" value={per} min={3} max={10} start={6} busy={busy} onChange={(v) => save({ ...prefs, exercises_per_session: v })} />
      <Stepper label="Sets per exercise" value={sets} min={1} max={6} start={3} busy={busy} onChange={(v) => save({ ...prefs, sets_per_exercise: v })} />
      <p className="hint">
        {per === null && sets === null
          ? "Auto: what your split plans. "
          : "You get the number you pick. If it runs past your time, sets are cut first, down to 2. "}
        {(per !== null || sets !== null) && (
          <button
            type="button"
            className="link small"
            disabled={busy}
            onClick={() => save({ ...prefs, exercises_per_session: null, sets_per_exercise: null })}
          >
            Back to auto
          </button>
        )}
      </p>

      <div className="pref-block">
        <span>Favourites or something new</span>
        <div className="segmented" role="group" aria-label="Favourites or something new">
          {SHARES.map((s) => (
            <button key={s.label} type="button" aria-pressed={prefs.favorite_share === s.value} disabled={busy} onClick={() => save({ ...prefs, favorite_share: s.value })}>
              {s.label}
            </button>
          ))}
        </div>
        <p className="hint">{shareLine(prefs.favorite_share, per)}</p>
        {favourites !== null && need > 0 && (
          <p className={`hint ${favourites < need ? "warn" : ""}`}>
            {favourites === 0
              ? `You haven't starred any favourites yet. Star at least ${need} for this to work well.`
              : favourites < need
                ? `You have ${favourites} favourite${favourites === 1 ? "" : "s"}. Star at least ${need} so every day can use some.`
                : `You have ${favourites} favourites.`}{" "}
            <Link to="/library?scope=favorites">Choose favourites</Link>
          </p>
        )}
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
