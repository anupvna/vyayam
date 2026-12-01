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

/** Exercises to offer when swapping or adding: not already in the workout, not hidden,
 * matching the search. Same movement first (when swapping), then same muscle, then
 * favourites, your own, and what your gym has. */
export function pickerList(
  items: ExerciseSummary[],
  opts: { query: string; exclude: string[]; muscles: string[]; like?: string },
): ExerciseSummary[] {
  const q = opts.query.trim().toLowerCase();
  const near = (e: ExerciseSummary) => e.primary.some((m) => opts.muscles.includes(m));
  const pattern = items.find((e) => e.id === opts.like)?.pattern;
  const same = (e: ExerciseSummary) => !!pattern && e.pattern === pattern;
  return items
    .filter((e) => !opts.exclude.includes(e.id) && e.preference !== "hidden")
    .filter((e) => (q ? e.name.toLowerCase().includes(q) : opts.muscles.length === 0 || near(e) || same(e)))
    .sort(
      (a, b) =>
        Number(same(b)) - Number(same(a)) ||
        Number(near(b)) - Number(near(a)) ||
        Number(b.preference === "favorite") - Number(a.preference === "favorite") ||
        Number(b.custom ?? false) - Number(a.custom ?? false) ||
        Number(b.available) - Number(a.available) ||
        a.name.localeCompare(b.name),
    );
}
