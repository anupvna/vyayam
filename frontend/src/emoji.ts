// One emoji per session, for the Activity calendar and lists: from the session's name
// first (Push, Legs, Biceps...), then from the muscles it trains.

const BY_NAME: [RegExp, string][] = [
  [/full/i, "🏋️"],
  [/push/i, "🫸"],
  [/pull/i, "🚣"],
  [/leg|lower|squat/i, "🦵"],
  [/chest|pec/i, "🫸"],
  [/back|lat/i, "🚣"],
  [/shoulder|delt/i, "🙆"],
  [/upper|torso|arm|bicep|tricep|limb/i, "💪"],
  [/ab|core/i, "🍫"],
  [/glute|booty|hip/i, "🍑"],
  [/calf|calves/i, "🦶"],
  [/cardio|run|walk|bike|row/i, "🏃"],
];

const BY_MUSCLE: Record<string, string> = {
  chest: "🫸",
  front_delts: "🙆",
  side_delts: "🙆",
  rear_delts: "🙆",
  lats: "🚣",
  upper_back: "🚣",
  traps: "🚣",
  biceps: "💪",
  triceps: "💪",
  forearms: "💪",
  abs: "🍫",
  obliques: "🍫",
  lower_back: "🚣",
  glutes: "🍑",
  quads: "🦵",
  hamstrings: "🦵",
  adductors: "🦵",
  calves: "🦶",
};

export const CARDIO_EMOJI = "🏃";
export const DEFAULT_EMOJI = "🏋️";

export function sessionEmoji(name: string | null | undefined, focus: string[] = []): string {
  if (name) for (const [re, e] of BY_NAME) if (re.test(name)) return e;
  for (const m of focus) if (BY_MUSCLE[m]) return BY_MUSCLE[m];
  return DEFAULT_EMOJI;
}
