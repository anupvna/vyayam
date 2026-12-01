import { describe, expect, it } from "vitest";

import { checkOutTime, formatDuration } from "./components/GymTimer";
import { SHARES, shareLine } from "./components/PlanPrefsCard";

describe("gym time", () => {
  it("formats durations", () => {
    expect(formatDuration(42)).toBe("42 min");
    expect(formatDuration(76)).toBe("1 h 16 min");
    expect(formatDuration(-3)).toBe("0 min");
  });

  it("caps a forgotten check-out at 8 hours", () => {
    const start = "2026-11-16T10:00:00.000Z";
    expect(checkOutTime(start, Date.parse("2026-11-16T11:30:00.000Z"))).toBe("2026-11-16T11:30:00.000Z");
    expect(checkOutTime(start, Date.parse("2026-11-17T09:00:00.000Z"))).toBe("2026-11-16T18:00:00.000Z");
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
