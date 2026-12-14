// Training setup: every plan choice in one place. Your week (days and time), your split
// (ready-made, edited, or your own), how each session is built, gyms, injuries and
// cardio. Nothing here changes on its own: the split only changes when you change it,
// and days you've trained stay as they were.
import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";

import { ApiError, api } from "../api";
import { CardioLevelCard } from "../components/CardioLevelCard";
import { InjuriesCard } from "../components/InjuriesCard";
import { PlanPrefsCard } from "../components/PlanPrefsCard";
import { SplitEditor } from "../components/SplitEditor";
import { TabBar } from "../components/TabBar";
import { sessionEmoji } from "../emoji";
import { DAY_NAMES } from "../labels";
import { localISO } from "../plan";
import type { Catalog, CurrentSplit, EditableSession, Gym, Profile, Splits } from "../types";

const SESSION_OPTIONS = [30, 45, 60, 75, 90, 120];
const sameDays = (a: number[], b: number[]) => [...a].sort().join() === [...b].sort().join();

type Data = { profile: Profile; catalog: Catalog; splits: Splits; current: CurrentSplit | null; gyms: Gym[] };

export function SetupPage() {
  const navigate = useNavigate();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [days, setDays] = useState<number[]>([]);
  const [minutes, setMinutes] = useState(60);
  const [mode, setMode] = useState<"view" | "choose" | "edit">("view");
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const profile = await api<Profile>("/profile");
      const [catalog, splits, gyms] = await Promise.all([
        api<Catalog>("/catalog"),
        api<Splits>("/plan/splits"),
        api<Gym[]>("/gyms"),
      ]);
      let current: CurrentSplit | null = null;
      try {
        current = await api<CurrentSplit>("/plan/split");
      } catch (err) {
        if (!(err instanceof ApiError && err.status === 404)) throw err;
      }
      setData({ profile, catalog, splits, current, gyms });
      setDays(profile.training_days);
      setMinutes(profile.session_minutes);
      if (!current) setMode("choose");
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) navigate("/onboarding", { replace: true });
      else setError("Couldn't load. Check your connection and refresh.");
    }
  }, [navigate]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!notice) return;
    const id = window.setTimeout(() => setNotice(null), 4000);
    return () => window.clearTimeout(id);
  }, [notice]);

  if (!data) return <div className="splash">{error ?? "Loading…"}</div>;
  const { profile, catalog, splits, current, gyms } = data;
  const muscleName = (id: string) => catalog.muscles.find((m) => m.id === id)?.name ?? id;
  const baseNames = Object.fromEntries(splits.splits.flatMap((s) => s.sessions.map((x) => [x.key, x.name])));
  const weekChanged = !sameDays(days, profile.training_days) || minutes !== profile.session_minutes;
  const recommended = splits.splits.find((s) => s.id === splits.recommended);
  const activeGym = gyms.find((g) => g.is_active);

  async function run(action: () => Promise<unknown>, done: string) {
    setBusy(true);
    setError(null);
    try {
      await action();
      await load();
      setMode("view");
      setNotice(done);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't save. Try again.");
    } finally {
      setBusy(false);
    }
  }

  function saveWeek() {
    if (days.length === 0) return setError("Pick at least one training day.");
    if (days.length > 6) return setError("Keep at least one rest day a week.");
    void run(
      () => api("/profile/schedule", { method: "PUT", body: { training_days: [...days].sort((a, b) => a - b), session_minutes: minutes } }),
      "Your week is saved. Your split stays the same.",
    );
  }

  function chooseSplit(id: string, name: string) {
    if (current && !window.confirm(`Start ${name} from today? Days you've trained stay as they are.`)) return;
    void run(() => api("/plan/split", { method: "PUT", body: { split_id: id, today: localISO() } }), `${name} starts today.`);
  }

  function saveOwn(sessions: EditableSession[]) {
    void run(
      () => api("/plan/split", { method: "PUT", body: { split_id: "custom", custom_sessions: sessions, today: localISO() } }),
      "Your split is saved. It starts with its first day today.",
    );
  }

  return (
    <>
      <main className="page setup">
        <header className="page-head">
          <div>
            <p className="greeting">
              <Link to="/activity" className="link small">
                ‹ Activity
              </Link>
            </p>
            <h1>Training setup</h1>
          </div>
        </header>

        {/* Your week */}
        <section className="card">
          <h2>Your week</h2>
          <div className="pills week-pills" role="group" aria-label="Training days">
            {DAY_NAMES.map((name, i) => (
              <button
                key={name}
                type="button"
                className="pill"
                aria-pressed={days.includes(i)}
                onClick={() => setDays(days.includes(i) ? days.filter((x) => x !== i) : [...days, i])}
              >
                {name}
              </button>
            ))}
          </div>
          <div className="segmented" role="group" aria-label="Minutes per session">
            {SESSION_OPTIONS.map((m) => (
              <button key={m} type="button" aria-pressed={minutes === m} onClick={() => setMinutes(m)}>
                {m}
              </button>
            ))}
          </div>
          <p className="hint">
            {days.length} {days.length === 1 ? "day" : "days"} a week, {minutes} minutes each.
          </p>
          {weekChanged && (
            <div className="edit-actions-bar">
              <button type="button" className="text-btn quiet" onClick={() => (setDays(profile.training_days), setMinutes(profile.session_minutes))}>
                Undo
              </button>
              <button type="button" className="primary" disabled={busy} onClick={saveWeek}>
                Save my week
              </button>
            </div>
          )}
        </section>

        {/* Your split */}
        <section className="card">
          <div className="card-head">
            <h2>Your split</h2>
            {mode === "view" && current && (
              <button type="button" className="pill-btn" onClick={() => setMode("choose")}>
                Change
              </button>
            )}
          </div>

          {mode === "view" && current && (
            <>
              <p>
                <strong>{current.name}</strong>
              </p>
              <ol className="split-days">
                {current.sessions.map((s, i) => (
                  <li key={s.key}>
                    <span className="emoji" aria-hidden="true">
                      {sessionEmoji(s.name, s.focus)}
                    </span>
                    <span>
                      <b>
                        Day {i + 1}: {s.name}
                      </b>
                      <small>{s.focus.map(muscleName).join(", ")}</small>
                    </span>
                  </li>
                ))}
              </ol>
              {current.fit_note && <p className="hint">{current.fit_note}</p>}
              {recommended && recommended.id !== current.id && current.id !== "custom" && (
                <p className="hint">
                  For {profile.training_days.length} days a week, {recommended.name} fits best.{" "}
                  <button type="button" className="link small" disabled={busy} onClick={() => chooseSplit(recommended.id, recommended.name)}>
                    Switch to it
                  </button>
                </p>
              )}
              <button type="button" className="secondary" onClick={() => setMode("edit")}>
                Edit days, add muscles or add a day
              </button>
            </>
          )}

          {mode === "choose" && (
            <>
              {!current && <p className="hint">Pick how your week is split. You can change it any time.</p>}
              <div className="choices">
                {[recommended, ...splits.splits.filter((s) => s.id !== splits.recommended)].map(
                  (s) =>
                    s && (
                      <button
                        key={s.id}
                        type="button"
                        className="choice split-choice"
                        aria-pressed={current?.id === s.id}
                        disabled={busy}
                        onClick={() => (current?.id === s.id ? setMode("view") : chooseSplit(s.id, s.name))}
                      >
                        <strong>
                          {s.name}
                          {s.id === splits.recommended && <span className="badge">Fits your days</span>}
                        </strong>
                        <small>{s.id === splits.recommended ? splits.reason : s.blurb}</small>
                        <small className="sessions">
                          {s.sessions.map((x) => `${sessionEmoji(x.name, x.focus)} ${x.name}`).join("   ")}
                        </small>
                      </button>
                    ),
                )}
                <button type="button" className="choice split-choice" onClick={() => setMode("edit")}>
                  <strong>Build your own</strong>
                  <small>Pick the muscles for each day, as many days as you like: chest, back, legs, arms, abs…</small>
                </button>
              </div>
              {current && (
                <button type="button" className="text-btn quiet" onClick={() => setMode("view")}>
                  Keep {current.name}
                </button>
              )}
            </>
          )}

          {mode === "edit" && (
            <SplitEditor
              catalog={catalog}
              baseNames={baseNames}
              initial={
                current?.editable.length
                  ? current.editable.map((s) => ({ ...s, muscles: [...s.muscles] }))
                  : [
                      { name: "Day 1", muscles: [] },
                      { name: "Day 2", muscles: [] },
                    ]
              }
              busy={busy}
              onSave={saveOwn}
              onCancel={() => setMode(current ? "view" : "choose")}
            />
          )}
        </section>

        {current && <PlanPrefsCard splitDays={current.sessions.length} />}

        <section className="card">
          <div className="card-head">
            <h2>Gym</h2>
            <Link to="/gyms" className="link small">
              Manage
            </Link>
          </div>
          <p>{activeGym ? activeGym.name : "No gym yet"}</p>
          <p className="muted small">
            {activeGym
              ? `${activeGym.equipment.length} pieces of equipment. Your plan only uses what's there.`
              : "Add one so your plan knows what's there."}
          </p>
        </section>

        <InjuriesCard profile={profile} onSaved={(p) => setData({ ...data, profile: p })} />
        <CardioLevelCard />

        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </main>
      {notice && (
        <div className="toast" role="status">
          {notice}
        </div>
      )}
      <TabBar />
    </>
  );
}
