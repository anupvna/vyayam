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

  it("offers close matches first when swapping, and never what's already in the workout", () => {
    const list = [
      ...items,
      ex({ id: "mine", name: "Low row", primary: ["upper_back"], custom: true }),
      ex({ id: "row", name: "Cable row", primary: ["upper_back"], available: false }),
    ];
    const near = pickerList(list, { query: "", exclude: ["squat"], muscles: ["upper_back"] });
    expect(near.map((e) => e.id)).toEqual(["mine", "row"]); // same muscle only, yours first
    const like = [...list, ex({ id: "bb_row", pattern: "horizontal_pull", primary: ["lats"] }), ex({ id: "pulldown", pattern: "vertical_pull", primary: ["lats"] })];
    const swap = pickerList(like, { query: "", exclude: ["bb_row"], muscles: ["lats"], like: "bb_row" });
    expect(swap[0].id).toBe("pulldown"); // the only same-muscle option here
    const rowLike = [...like, ex({ id: "cable_row2", name: "Zed row", pattern: "horizontal_pull", primary: ["upper_back"] })];
    expect(pickerList(rowLike, { query: "", exclude: ["bb_row"], muscles: ["lats"], like: "bb_row" })[0].id).toBe("cable_row2");
    const search = pickerList(list, { query: "PRESS", exclude: [], muscles: ["upper_back"] });
    expect(search.map((e) => e.id)).toEqual(["press"]);
    expect(pickerList(list, { query: "", exclude: [], muscles: [] }).some((e) => e.id === "dip")).toBe(false); // hidden
  });
});
