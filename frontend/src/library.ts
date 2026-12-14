// Small pure helpers for the exercise library screens (unit-tested).
import type { ExerciseSummary } from "./types";

export type LibraryFilter = { query: string; muscle: string | null; scope: "all" | "gym" | "favorites" };

/** The picture for an exercise: its first piece of equipment, or the bodyweight figure. */
export function artFor(e: Pick<ExerciseSummary, "equipment">): string {
  const first = e.equipment.find((option) => option.length > 0);
  return first ? first[0] : "bodyweight";
}

export function filterExercises(items: ExerciseSummary[], f: LibraryFilter): ExerciseSummary[] {
  const q = f.query.trim().toLowerCase();
  return items.filter((e) => {
    if (e.preference === "hidden" && f.scope !== "all") return false;
    if (f.scope === "gym" && !e.available) return false;
    if (f.scope === "favorites" && e.preference !== "favorite") return false;
    if (f.muscle && !e.primary.includes(f.muscle) && !e.secondary.includes(f.muscle)) return false;
    if (q && !e.name.toLowerCase().includes(q)) return false;
    return true;
  });
}

/** Favorites first, then exercises you can do at your gym, then alphabetical. */
export function sortExercises(items: ExerciseSummary[]): ExerciseSummary[] {
  return [...items].sort(
    (a, b) =>
      Number(b.preference === "favorite") - Number(a.preference === "favorite") ||
      Number(b.available) - Number(a.available) ||
      a.name.localeCompare(b.name),
  );
}

/** Favourites (or any list) grouped by main muscle, in the catalog's muscle order. */
export function groupByMuscle(
  items: ExerciseSummary[],
  muscleOrder: string[],
): { muscle: string; items: ExerciseSummary[] }[] {
  const groups = new Map<string, ExerciseSummary[]>();
  for (const e of items) {
    const m = e.primary[0] ?? "other";
    groups.set(m, [...(groups.get(m) ?? []), e]);
  }
  const rank = (m: string) => (muscleOrder.includes(m) ? muscleOrder.indexOf(m) : muscleOrder.length);
  return [...groups.entries()].sort(([a], [b]) => rank(a) - rank(b)).map(([muscle, items]) => ({ muscle, items }));
}

/** Exercises to offer when swapping or adding: only ones for the muscles asked for
 * (every one of them, nothing cut off), not already in the workout, not hidden, safe
 * with your injuries, and matching the search. What your gym has comes first; then the
 * same movement as the one being swapped, loaded before bodyweight, favourites, the
 * closest muscles, and name. */
export function pickerList(
  items: ExerciseSummary[],
  opts: { query: string; exclude: string[]; muscles: string[]; like?: string },
): ExerciseSummary[] {
  const q = opts.query.trim().toLowerCase();
  const target = items.find((e) => e.id === opts.like);
  const overlap = (e: ExerciseSummary) => e.primary.filter((m) => opts.muscles.includes(m)).length;
  const here = (e: ExerciseSummary) => e.available || !!e.custom;
  const bodyweight = (e: ExerciseSummary) => e.equipment.every((o) => o.length === 0);
  return items
    .filter((e) => !opts.exclude.includes(e.id) && e.preference !== "hidden" && e.safe)
    .filter((e) => opts.muscles.length === 0 || overlap(e) > 0)
    .filter((e) => !q || e.name.toLowerCase().includes(q))
    .sort(
      (a, b) =>
        Number(here(b)) - Number(here(a)) ||
        Number(!!target && b.pattern === target.pattern) - Number(!!target && a.pattern === target.pattern) ||
        Number(bodyweight(a)) - Number(bodyweight(b)) || // at a gym: weights, machines and cables first
        Number(!!target && b.kind === target.kind) - Number(!!target && a.kind === target.kind) ||
        Number(b.preference === "favorite") - Number(a.preference === "favorite") ||
        overlap(b) - overlap(a) ||
        a.name.localeCompare(b.name),
    );
}
