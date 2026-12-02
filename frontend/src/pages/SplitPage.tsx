// Your week on one screen: which days you train, how long, and how the week is split.
// The engine recommends a split for the days you pick (and says why); choose any
// built-in split or design your own sessions. Nothing else from setup is asked again.
import { useEffect, useState } from "react";
import { useNavigate } from "react-router";

import { ApiError, api } from "../api";
import { localISO } from "../plan";
import { DAY_NAMES } from "../labels";
import type { Catalog, Profile, Split, Splits } from "../types";

const SESSION_OPTIONS = [30, 45, 60, 75, 90, 120];

type CustomSession = { name: string; muscles: string[] };

export function SplitPage() {
  const navigate = useNavigate();
  const [data, setData] = useState<Splits | null>(null);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [custom, setCustom] = useState<CustomSession[]>([
    { name: "Day 1", muscles: [] },
    { name: "Day 2", muscles: [] },
  ]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [days, setDays] = useState<number[]>([]);
  const [minutes, setMinutes] = useState(60);
  const [saved, setSaved] = useState<{ days: number[]; minutes: number } | null>(null);
  const [picked, setPicked] = useState(false); // chose a split here: keep it when days change

  useEffect(() => {
    Promise.all([api<Splits>("/plan/splits"), api<Catalog>("/catalog"), api<Profile>("/profile")])
      .then(([s, c, p]) => {
        setData(s);
        setCatalog(c);
        setSelected(s.current ?? s.recommended);
        setDays(p.training_days);
        setMinutes(p.session_minutes);
        setSaved({ days: p.training_days, minutes: p.session_minutes });
      })
      .catch((err) =>
        err instanceof ApiError && err.status === 404
          ? navigate("/onboarding", { replace: true })
          : setError("Couldn't load splits. Check your connection and refresh."),
      );
  }, [navigate]);

  // Different days can change which split fits: ask again when they change.
  useEffect(() => {
    if (!saved || days.length === 0) return;
    api<Splits>(`/plan/splits?days=${[...days].sort((a, b) => a - b).join(",")}`)
      .then((d) => {
        setData(d);
        // Your saved days keep your current split; new days get the one that fits them.
        const same = [...days].sort((a, b) => a - b).join() === [...saved.days].sort((a, b) => a - b).join();
        if (!picked) setSelected(same ? (d.current ?? d.recommended) : d.recommended);
      })
      .catch(() => undefined);
  }, [days, saved]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!data || !catalog) return <div className="splash">{error ?? "Loading…"}</div>;

  function toggleDay(d: number) {
    setDays(days.includes(d) ? days.filter((x) => x !== d) : [...days, d]);
  }

  const muscleName = (id: string) => catalog.muscles.find((m) => m.id === id)?.name ?? id;
  const ordered: Split[] = [
    ...data.splits.filter((s) => s.id === data.recommended),
    ...data.splits.filter((s) => s.id !== data.recommended),
  ];

  function updateCustom(i: number, next: Partial<CustomSession>) {
    setCustom(custom.map((s, j) => (j === i ? { ...s, ...next } : s)));
  }

  async function save() {
    if (!selected) return;
    setError(null);
    if (selected === "custom") {
      if (custom.some((s) => s.muscles.length === 0 || !s.name.trim())) {
        setError("Give every session a name and at least one muscle.");
        return;
      }
    }
    if (days.length === 0) return setError("Pick at least one training day.");
    if (days.length > 6) return setError("Keep at least one rest day a week.");
    setSaving(true);
    try {
      const sorted = [...days].sort((a, b) => a - b);
      if (!saved || sorted.join() !== [...saved.days].sort((a, b) => a - b).join() || minutes !== saved.minutes) {
        await api("/profile/schedule", { method: "PUT", body: { training_days: sorted, session_minutes: minutes } });
      }
      await api("/plan/split", {
        method: "PUT",
        body: {
          split_id: selected,
          custom_sessions: selected === "custom" ? custom : null,
          today: localISO(),
        },
      });
      navigate("/", { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't save. Try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="wizard">
      <header className="wizard-head">
        <div className="wizard-top">
          <span>Plan</span>
          {data.current && (
            <button type="button" className="link" onClick={() => navigate(-1)}>
              Cancel
            </button>
          )}
        </div>
        <h1>Your week</h1>
        <p>Which days you train, for how long, and what you train each day.</p>
      </header>

      <section className="fields">
        <div className="label">
          Training days
          <span className="hint">
            {days.length} {days.length === 1 ? "day" : "days"} a week
          </span>
          <div className="pills week-pills">
            {DAY_NAMES.map((name, i) => (
              <button key={name} type="button" className="pill" aria-pressed={days.includes(i)} onClick={() => toggleDay(i)}>
                {name}
              </button>
            ))}
          </div>
        </div>
        <div className="label">
          Time per session
          <div className="segmented" role="group" aria-label="Minutes per session">
            {SESSION_OPTIONS.map((m) => (
              <button key={m} type="button" aria-pressed={minutes === m} onClick={() => setMinutes(m)}>
                {m}
              </button>
            ))}
          </div>
        </div>
      </section>

      <h2 className="split-head">Split</h2>

      <section className="choices">
        {ordered.map((s) => (
          <button
            key={s.id}
            type="button"
            className="choice split-choice"
            aria-pressed={selected === s.id}
            onClick={() => (setSelected(s.id), setPicked(true))}
          >
            <strong>
              {s.name}
              {s.id === data.recommended && <span className="badge">Recommended</span>}
            </strong>
            <i className="tick" aria-hidden="true" />
            <small>{s.id === data.recommended ? data.reason : s.blurb}</small>
            <small className="sessions">{s.sessions.map((x) => x.name).join("  ·  ")}</small>
            {s.fit_note && <small className="fit">{s.fit_note}</small>}
          </button>
        ))}

        <button
          type="button"
          className="choice split-choice"
          aria-pressed={selected === "custom"}
          onClick={() => (setSelected("custom"), setPicked(true))}
        >
          <strong>Build my own</strong>
          <i className="tick" aria-hidden="true" />
          <small>Choose the muscles for each session, like chest and biceps on day one.</small>
        </button>
      </section>

      {selected === "custom" && (
        <section className="fields">
          {custom.map((s, i) => (
            <div key={i} className="card custom-session">
              <div className="card-head">
                <input
                  aria-label={`Session ${i + 1} name`}
                  value={s.name}
                  maxLength={30}
                  onChange={(e) => updateCustom(i, { name: e.target.value })}
                />
                {custom.length > 1 && (
                  <button type="button" className="link danger" onClick={() => setCustom(custom.filter((_, j) => j !== i))}>
                    Remove
                  </button>
                )}
              </div>
              <div className="pills">
                {catalog.muscles.map((m) => {
                  const on = s.muscles.includes(m.id);
                  return (
                    <button
                      key={m.id}
                      type="button"
                      className="pill"
                      aria-pressed={on}
                      onClick={() =>
                        updateCustom(i, {
                          muscles: on ? s.muscles.filter((x) => x !== m.id) : [...s.muscles, m.id].slice(0, 6),
                        })
                      }
                    >
                      {m.name}
                    </button>
                  );
                })}
              </div>
              {s.muscles.length > 0 && (
                <p className="muted small">{s.muscles.map(muscleName).join(", ")}</p>
              )}
            </div>
          ))}
          {custom.length < 7 && (
            <button
              type="button"
              className="secondary"
              onClick={() => setCustom([...custom, { name: `Day ${custom.length + 1}`, muscles: [] }])}
            >
              Add a session
            </button>
          )}
          <p className="hint">
            Recovery rules still apply: if two back-to-back days hit the same muscle, the second
            day keeps it light.
          </p>
        </section>
      )}

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      <nav className="wizard-nav">
        <button type="button" className="primary" disabled={saving || !selected} onClick={save}>
          {saving ? "Saving…" : "Save my week"}
        </button>
      </nav>
    </main>
  );
}
