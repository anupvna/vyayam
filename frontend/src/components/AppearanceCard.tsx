// Light, dark, or Auto (follows the phone).
import { setThemeChoice, useTheme, type ThemeChoice } from "../theme";

const OPTIONS: { value: ThemeChoice; label: string }[] = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "auto", label: "Auto" },
];

export function AppearanceCard() {
  const { choice } = useTheme();
  return (
    <section className="card">
      <h2>Appearance</h2>
      <div className="segmented" role="group" aria-label="Theme">
        {OPTIONS.map((o) => (
          <button key={o.value} type="button" aria-pressed={choice === o.value} onClick={() => setThemeChoice(o.value)}>
            {o.label}
          </button>
        ))}
      </div>
      <p className="muted small">Auto follows your phone's light or dark setting.</p>
    </section>
  );
}
