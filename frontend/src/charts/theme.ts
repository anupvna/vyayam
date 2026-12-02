// Chart colours and shared styling. The categorical palette was checked with a
// colour-vision validator against the dark card surface: lightness band,
// chroma, colour-blind separation of neighbours, and contrast all pass. Keep this
// order: it's what makes neighbouring colours distinguishable.
export const SERIES = ["#b88a45", "#3987e5", "#199e70", "#9085e9", "#d55181"];

// Ink and accent for each theme. INK and ACCENT are updated when the theme changes
// (setChartTheme, called from ../theme.ts); charts rebuild their options then.
const PALETTES = {
  light: {
    ink: { primary: "#141414", secondary: "#5f5e5b", muted: "#767470", grid: "rgba(20, 20, 20, 0.08)", surface: "#ffffff" },
    accent: "#c2410c",
    wash: "rgba(194, 65, 12, 0.10)",
    tooltip: { bg: "#ffffff", border: "#dedcd8" },
  },
  dark: {
    ink: { primary: "#f5f5f4", secondary: "#a3a3a0", muted: "#8a8884", grid: "rgba(245, 245, 244, 0.10)", surface: "#1c1c1c" },
    accent: "#ff7a45",
    wash: "rgba(255, 122, 69, 0.14)",
    tooltip: { bg: "#262626", border: "#2e2e2e" },
  },
};

export const INK = { ...PALETTES.dark.ink };
export let ACCENT = PALETTES.dark.accent; // single-series lines
export let ACCENT_WASH = PALETTES.dark.wash;
let TOOLTIP = PALETTES.dark.tooltip;

export function setChartTheme(theme: "light" | "dark") {
  const p = PALETTES[theme];
  Object.assign(INK, p.ink);
  ACCENT = p.accent;
  ACCENT_WASH = p.wash;
  TOOLTIP = p.tooltip;
}

// Recovery states: status colours, always shown with a text legend too.
export const STATUS = {
  fresh: "#2f8f5b",
  recovering: "#c98500",
  fatigued: "#e2664c",
};

const FONT = '"Inter Variable", system-ui, sans-serif';

/** Shared base for every line chart: recessive grid and axes, readable ink, a
 * crosshair tooltip. */
export function baseOption() {
  return {
    animation: false,
    textStyle: { fontFamily: FONT, color: INK.secondary },
    grid: { left: 8, right: 16, top: 44, bottom: 8, containLabel: true },
    tooltip: {
      trigger: "axis" as const,
      axisPointer: { type: "line" as const, lineStyle: { color: INK.muted } },
      backgroundColor: TOOLTIP.bg,
      borderColor: TOOLTIP.border,
      textStyle: { color: INK.primary, fontFamily: FONT, fontSize: 13 },
    },
    xAxis: {
      type: "time" as const,
      axisLine: { lineStyle: { color: INK.grid } },
      axisTick: { show: false },
      // Dates, never clock times: points are a day or more apart.
      minInterval: 24 * 3600 * 1000,
      axisLabel: { color: INK.muted, fontSize: 11, hideOverlap: true, formatter: "{MMM} {d}" },
      splitLine: { show: false },
    },
    yAxis: {
      type: "value" as const,
      scale: true,
      axisLabel: { color: INK.muted, fontSize: 11 },
      splitLine: { lineStyle: { color: INK.grid } },
    },
  };
}
