import { describe, expect, it } from "vitest";

import { artFor, filterExercises, groupByMuscle, pickerList, sortExercises } from "./library";
import type { ExerciseSummary } from "./types";

const ex = (over: Partial<ExerciseSummary>): ExerciseSummary => ({
  id: "x",
  name: "X",
  pattern: "squat",
  kind: "accessory",
  primary: ["quads"],
  secondary: [],
  equipment: [[]],
  difficulty: 1,
  unilateral: false,
  available: true,
  safe: true,
  preference: "none",
  ...over,
});

const items = [
  ex({ id: "squat", name: "Back squat", primary: ["quads", "glutes"], equipment: [["barbell", "squat_rack"]] }),
  ex({ id: "press", name: "Leg press", available: false, equipment: [["leg_press"]] }),
  ex({ id: "curl", name: "Curl", primary: ["biceps"], preference: "favorite" }),
  ex({ id: "dip", name: "Dip", primary: ["chest"], secondary: ["triceps"], preference: "hidden" }),
];

describe("library helpers", () => {
  it("picks equipment art, or the bodyweight figure", () => {
    expect(artFor(items[0])).toBe("barbell");
    expect(artFor(ex({ equipment: [[], ["dumbbells"]] }))).toBe("dumbbells");
    expect(artFor(ex({ equipment: [[]] }))).toBe("bodyweight");
  });

  it("filters by search, muscle and scope", () => {
    const base = { query: "", muscle: null, scope: "all" as const };
    expect(filterExercises(items, { ...base, query: "PRESS" }).map((e) => e.id)).toEqual(["press"]);
    expect(filterExercises(items, { ...base, muscle: "triceps" }).map((e) => e.id)).toEqual(["dip"]);
    expect(filterExercises(items, { ...base, scope: "gym" }).map((e) => e.id)).toEqual(["squat", "curl"]);
    expect(filterExercises(items, { ...base, scope: "favorites" }).map((e) => e.id)).toEqual(["curl"]);
  });

  it("shows hidden exercises only under All", () => {
    const base = { query: "", muscle: null };
    expect(filterExercises(items, { ...base, scope: "all" }).some((e) => e.id === "dip")).toBe(true);
    expect(filterExercises(items, { ...base, scope: "gym" }).some((e) => e.id === "dip")).toBe(false);
  });

  it("sorts favorites, then available, then by name", () => {
    expect(sortExercises(items).map((e) => e.id)).toEqual(["curl", "squat", "dip", "press"]);
  });

  it("groups favourites by muscle in the catalog's order", () => {
    const favs = [ex({ id: "a", primary: ["biceps"] }), ex({ id: "b", primary: ["chest"] }), ex({ id: "c", primary: ["biceps"] })];
    const groups = groupByMuscle(favs, ["chest", "biceps"]);
    expect(groups.map((g) => g.muscle)).toEqual(["chest", "biceps"]);
    expect(groups[1].items.map((e) => e.id)).toEqual(["a", "c"]);
  });

  it("offers only the same muscles when swapping: all of them, what your gym has first", () => {
    const list = [
      ...items,
      ex({ id: "mine", name: "Low row", primary: ["upper_back"], custom: true }),
      ex({ id: "row", name: "Cable row", primary: ["upper_back"], available: false }),
      ex({ id: "bad", name: "Risky row", primary: ["upper_back"], safe: false }),
    ];
    const near = pickerList(list, { query: "", exclude: ["squat"], muscles: ["upper_back"] });
    expect(near.map((e) => e.id)).toEqual(["mine", "row"]); // never other muscles, never unsafe
    const lats = [
      ex({ id: "bb_row", name: "Barbell row", pattern: "horizontal_pull", primary: ["lats", "upper_back"] }),
      ex({ id: "pulldown", name: "Lat pulldown", pattern: "vertical_pull", primary: ["lats"] }),
      ex({ id: "machine_row", name: "Row machine", pattern: "horizontal_pull", primary: ["upper_back", "lats"] }),
      ex({ id: "far", name: "A cable row elsewhere", pattern: "horizontal_pull", primary: ["lats"], available: false }),
      ...items,
    ];
    const swap = pickerList(lats, { query: "", exclude: ["bb_row"], muscles: ["lats", "upper_back"], like: "bb_row" });
    expect(swap.map((e) => e.id)).toEqual(["machine_row", "pulldown", "far"]); // same movement next, gear you lack last
    const squats = [
      ex({ id: "air", name: "Air squat", pattern: "squat", equipment: [[]] }),
      ex({ id: "press", name: "Leg press", pattern: "squat", equipment: [["leg_press"]] }),
    ];
    expect(pickerList(squats, { query: "", exclude: [], muscles: ["quads"] })[0].id).toBe("press"); // loaded first
    // Searching stays inside the same muscles.
    expect(pickerList(lats, { query: "row", exclude: [], muscles: ["quads"] })).toEqual([]);
    expect(pickerList(list, { query: "", exclude: [], muscles: [] }).some((e) => e.id === "dip")).toBe(false); // hidden
  });
});
