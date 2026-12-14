import { describe, expect, it } from "vitest";

import { DEFAULT_EMOJI, sessionEmoji } from "./emoji";

describe("sessionEmoji", () => {
  it("reads the session name first", () => {
    expect(sessionEmoji("Push")).toBe("🫸");
    expect(sessionEmoji("Pull")).toBe("🚣");
    expect(sessionEmoji("Legs")).toBe("🦵");
    expect(sessionEmoji("Lower A")).toBe("🦵");
    expect(sessionEmoji("Upper A")).toBe("💪");
    expect(sessionEmoji("Full body B")).toBe("🏋️");
    expect(sessionEmoji("Back and biceps")).toBe("🚣");
    expect(sessionEmoji("Chest and triceps")).toBe("🫸");
    expect(sessionEmoji("Abs")).toBe("🍫");
    expect(sessionEmoji("Biceps")).toBe("💪");
  });

  it("falls back to the muscles, then a dumbbell", () => {
    expect(sessionEmoji("Day 3", ["glutes", "hamstrings"])).toBe("🍑");
    expect(sessionEmoji("Your pick", ["calves"])).toBe("🦶");
    expect(sessionEmoji(null)).toBe(DEFAULT_EMOJI);
  });
});
