import { describe, expect, it } from "vitest";

import { atTime, formatDuration, isOverdue, timeValue } from "./components/GymTimer";
import { SHARES, favouritesNeeded, shareLine } from "./components/PlanPrefsCard";
import { splitProblem } from "./components/SplitEditor";

describe("gym time", () => {
  it("formats durations", () => {
    expect(formatDuration(42)).toBe("42 min");
    expect(formatDuration(76)).toBe("1 h 16 min");
    expect(formatDuration(-3)).toBe("0 min");
  });

  it("asks after 2 hours instead of counting on", () => {
    const visit = { started_at: "2026-11-16T10:00:00.000Z", ended_at: null, minutes: null };
    expect(isOverdue(visit, Date.parse("2026-11-16T11:59:00.000Z"))).toBe(false);
    expect(isOverdue(visit, Date.parse("2026-11-16T12:01:00.000Z"))).toBe(true);
    expect(isOverdue({ ...visit, ended_at: "2026-11-16T11:00:00.000Z", minutes: 60 }, Date.parse("2026-11-17T09:00:00Z"))).toBe(false);
    expect(isOverdue(null)).toBe(false);
    expect(formatDuration(120)).toBe("2 h");
  });

  it("turns typed times into the visit's times, past midnight when needed", () => {
    const start = atTime("2026-11-16", "21:30");
    expect(timeValue(start)).toBe("21:30");
    const end = atTime("2026-11-16", "00:15", start);
    expect(Date.parse(end) - Date.parse(start)).toBe(165 * 60000);
  });
});

describe("plan preferences", () => {
  it("explains the favourites share as a ratio", () => {
    expect(SHARES.map((s) => s.value)).toEqual([null, 80, 60, 40, 0]);
    expect(shareLine(60, 5)).toMatch(/^About 3 favourites and 2 others in a 5-exercise session/);
    expect(shareLine(0, null)).toMatch(/^About 0 favourites and 5 others/);
    expect(shareLine(80, 6)).toMatch(/^About 5 favourites and 1 other in a 6/);
    expect(shareLine(null, 5)).toContain("whenever it fits");
  });

  it("says how many favourites to star", () => {
    expect(favouritesNeeded(0, 5, 3)).toBe(0);
    expect(favouritesNeeded(null, 5, 3)).toBe(0);
    expect(favouritesNeeded(60, 5, 3)).toBe(9); // 3 a session, different on each of 3 days
    expect(favouritesNeeded(80, 5, 1)).toBe(4);
  });

  it("checks your own split before saving", () => {
    expect(splitProblem([])).toBe("Add at least one day.");
    expect(splitProblem([{ name: "Arms", muscles: [] }])).toBe("Pick at least one muscle for each day.");
    expect(splitProblem([{ name: " ", base: "push", muscles: [] }])).toBe("Give every day a name.");
    expect(splitProblem([{ name: "Push", base: "push", muscles: [] }, { name: "Abs", muscles: ["abs"] }])).toBeNull();
  });
});

describe("cardio each week", () => {
  it("steps in 15-minute blocks, within 0 and 1200", async () => {
    const { stepMinutes } = await import("./components/CardioLevelCard");
    expect(stepMinutes(150, 1)).toBe(165);
    expect(stepMinutes(150, -1)).toBe(135);
    expect(stepMinutes(100, 1)).toBe(105);
    expect(stepMinutes(100, -1)).toBe(90);
    expect(stepMinutes(0, -1)).toBe(0);
    expect(stepMinutes(1200, 1)).toBe(1200);
  });
});
