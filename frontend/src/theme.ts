// Light, dark, or Auto (follow the phone). The choice is kept on this device; the
// resolved theme is set as data-theme on <html>, which the CSS tokens key off.
import { useSyncExternalStore } from "react";

import { setChartTheme } from "./charts/theme";

export type ThemeChoice = "light" | "dark" | "auto";
export type Theme = "light" | "dark";

const KEY = "vyayam:theme";
const BAR = { light: "#F3F2F0", dark: "#121212" }; // the phone's status bar colour

const media = () => (typeof window !== "undefined" ? window.matchMedia?.("(prefers-color-scheme: dark)") : undefined);
const listeners = new Set<() => void>();

export function readChoice(): ThemeChoice {
  try {
    const v = localStorage.getItem(KEY);
    return v === "light" || v === "dark" ? v : "auto";
  } catch {
    return "auto";
  }
}

/** What a choice means right now: Auto follows the phone. */
export function resolve(choice: ThemeChoice, systemDark: boolean): Theme {
  return choice === "auto" ? (systemDark ? "dark" : "light") : choice;
}

let state = { choice: readChoice(), theme: resolve(readChoice(), !!media()?.matches) };

function apply() {
  state = { choice: state.choice, theme: resolve(state.choice, !!media()?.matches) };
  const root = document.documentElement;
  root.dataset.theme = state.theme;
  setChartTheme(state.theme);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", BAR[state.theme]);
  listeners.forEach((l) => l());
}

export function setThemeChoice(choice: ThemeChoice) {
  try {
    if (choice === "auto") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, choice);
  } catch {
    // private mode: the choice lasts until the page reloads
  }
  state = { ...state, choice };
  apply();
}

/** Call once at start-up: sets the theme and follows the phone while on Auto. */
export function initTheme() {
  apply();
  media()?.addEventListener?.("change", () => state.choice === "auto" && apply());
}

export function useTheme() {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => state,
  );
}
