// Today: check in, then do today's workout. Each exercise is a set table pre-filled with
// last time's numbers; log each set, rest timer, PR celebrations. Two tiles on top: time
// at the gym and cardio. The safety layer comes first: a red flag in the check-in
// replaces the workout with "stop and get help". Your history, next sessions and every
// plan choice live on the Activity tab.
import { useCallback, useEffect, useState } from "react";
import { Link, Navigate } from "react-router";

import { ApiError, api } from "../api";
import { savedMinutes, saveMinutes } from "../coach";
import { CheckInCard } from "../components/CheckInCard";
import { DayEditor } from "../components/DayEditor";
import { ExerciseLogger } from "../components/ExerciseLogger";
import { ExercisePicker } from "../components/ExercisePicker";
import { GymTimer } from "../components/GymTimer";
import { RestTimer } from "../components/RestTimer";
import { TabBar } from "../components/TabBar";
import { AfterWorkout, CardioSheet, CardioTile } from "../components/TodayExtras";
import { sessionEmoji } from "../emoji";
import { formatWeight } from "../logging";
import { SYNCED_EVENT, getStatus, syncEvents } from "../offline/status";
import { WEEKDAY_FULL, addDaysISO, localISO, parseISO } from "../plan";
import type { ActivityToday, Catalog, CurrentSplit, Gym, LoggedSet, PlanDay, Profile, TrainingToday } from "../types";

type Base = { profile: Profile; gym: Gym | undefined; gyms: Gym[]; split: CurrentSplit; catalog: Catalog };

const MAT_PLACE = "home (mat only)";
type Load =
  | { state: "loading" }
  | { state: "needs-onboarding" }
  | { state: "needs-split" }
  | { state: "error" }
  | ({ state: "ready" } & Base);

const TIME_OPTIONS = [30, 45, 60];

function skippedCheckInKey(day: string) {
  return `vy-checkin-skipped-${day}`;
}

export function HomePage() {
  const today = localISO();
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [training, setTraining] = useState<TrainingToday | null>(null);
  const [next, setNext] = useState<PlanDay | null>(null);
  const [minutes, setMinutes] = useState<number | null>(null);
  const [fullMinutes, setFullMinutes] = useState(0);
  const [checkInSkipped, setCheckInSkipped] = useState(() => {
    try {
      return localStorage.getItem(skippedCheckInKey(today)) === "1";
    } catch {
      return false;
    }
  });
  const [easyChosen, setEasyChosen] = useState(false);
  const [changing, setChanging] = useState(false);
  const [pickMuscles, setPickMuscles] = useState<string[]>([]);
  const [rest, setRest] = useState<{ endsAt: number; total: number } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [extras, setExtras] = useState<ActivityToday | null>(null);
  const [picking, setPicking] = useState<string | null>(null); // swapping this exercise for today
  const [editing, setEditing] = useState(false); // editing the day's exercise list
  const [cardioOpen, setCardioOpen] = useState(false);
  const [visitOpen, setVisitOpen] = useState(false);
  const [overdue, setOverdue] = useState(false); // checked in for over 2 hours

  const loadExtras = useCallback(async () => {
    try {
      setExtras(await api<ActivityToday>(`/activities/today?today=${today}`));
    } catch {
      setExtras(null); // optional extras: the workout still works without them
    }
  }, [today]);

  const loadTraining = useCallback(
    async (m: number | null) => {
      const q = m ? `&minutes=${m}` : "";
      const t = await api<TrainingToday>(`/training/today?today=${today}${q}`);
      setTraining(t);
      if (!m) setFullMinutes(t.day.minutes);
    },
    [today],
  );

  const refresh = useCallback(async () => {
    try {
      const profile = await api<Profile>("/profile");
      const [gyms, catalog] = await Promise.all([api<Gym[]>("/gyms"), api<Catalog>("/catalog")]);
      let split: CurrentSplit;
      try {
        split = await api<CurrentSplit>("/plan/split");
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) return setLoad({ state: "needs-split" });
        throw err;
      }
      const kept = savedMinutes(today); // "shorten today" survives a reload
      if (kept) await loadTraining(null);
      await loadTraining(kept);
      setMinutes(kept);
      setLoad({ state: "ready", profile, gym: gyms.find((g) => g.is_active), gyms, split, catalog });
      void loadExtras();
      api<PlanDay[]>(`/plan/upcoming?today=${addDaysISO(today, 1)}&count=1`)
        .then((d) => setNext(d[0] ?? null))
        .catch(() => setNext(null));
    } catch (err) {
      setLoad(err instanceof ApiError && err.status === 404 ? { state: "needs-onboarding" } : { state: "error" });
    }
  }, [today, loadTraining, loadExtras]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // After offline sets sync, reload so records (PRs) worked out by the server show up.
  useEffect(() => {
    const onSynced = () => {
      void loadTraining(minutes).catch(() => undefined);
      void loadExtras();
    };
    syncEvents.addEventListener(SYNCED_EVENT, onSynced);
    return () => syncEvents.removeEventListener(SYNCED_EVENT, onSynced);
  }, [loadTraining, loadExtras, minutes]);

  // Save tomorrow's workout on the phone too, so it opens at a gym with no signal.
  useEffect(() => {
    if (load.state !== "ready" || !getStatus().online) return;
    const tomorrow = addDaysISO(today, 1);
    const id = window.setTimeout(() => {
      api(`/training/today?today=${tomorrow}`).catch(() => undefined);
    }, 2000);
    return () => window.clearTimeout(id);
  }, [load.state, today]);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(id);
  }, [toast]);

  const endRest = useCallback(() => setRest(null), []);

  if (load.state === "loading") return <div className="splash">Loading…</div>;
  if (load.state === "needs-onboarding") return <Navigate to="/onboarding" replace />;
  if (load.state === "needs-split") return <Navigate to="/setup" replace />;
  if (load.state === "error" || !training)
    return (
      <div className="splash">
        {getStatus().online
          ? "Couldn't load. Check your connection and refresh."
          : "You're offline, and today's workout isn't saved on this phone yet. Open the app once with a connection before you head to the gym."}
      </div>
    );

  const { profile: p, gym, gyms, split, catalog } = load;
  const units = p.unit_system;
  const now = new Date();
  const day = training.day;
  const muscleName = (id: string) => catalog.muscles.find((m) => m.id === id)?.name ?? id;
  const lifting = (day.status === "planned" || day.status === "done") && !training.stop;
  const needsCheckIn = day.status === "planned" && !training.readiness && !checkInSkipped;
  const setsDone = training.exercises.reduce((n, e) => n + e.logged.length, 0);
  const setsTotal = day.exercises.reduce((n, e) => n + e.sets, 0);
  const started = setsDone > 0 || day.status === "done";
  const doneIds = new Set(
    day.exercises
      .filter((e) => (training.exercises.find((x) => x.exercise_id === e.exercise_id)?.logged.length ?? 0) >= e.sets)
      .map((e) => e.exercise_id),
  );
  // The exercise you're on: the first one not finished. It opens by itself.
  const currentId = day.exercises.find((e) => !doneIds.has(e.exercise_id))?.exercise_id;
  const extraBase = { day: today, units, weightKg: p.weight_kg, catalog, onChange: () => void loadExtras() };
  const placeGym = day.place && day.place !== MAT_PLACE ? gyms.find((g) => g.name === day.place) : undefined;
  const placeValue = day.place === MAT_PLACE ? "mat" : (placeGym?.id ?? gym?.id ?? "");
  const placeEquipment = day.place === MAT_PLACE ? ["mat"] : ((placeGym ?? gym)?.equipment ?? []);
  const heading =
    day.status === "planned" || day.status === "done" ? day.session_name : day.status === "rest" ? "Rest day" : "Skipped";

  function choosePlace(value: string) {
    void run(async () => {
      if (value === "mat") await api(`/plan/days/${today}/place`, { method: "PUT", body: { today, mat: true } });
      else if (value === gym?.id) await api(`/plan/days/${today}/place`, { method: "DELETE" });
      else await api(`/plan/days/${today}/place`, { method: "PUT", body: { today, gym_id: value } });
    });
  }

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      setChanging(false);
      setPickMuscles([]);
      await refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "That didn't work. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function shorten(m: number | null) {
    setMinutes(m);
    saveMinutes(today, m);
    await loadTraining(m);
  }

  function updateLogged(exerciseId: string, change: (logged: LoggedSet[]) => LoggedSet[]) {
    if (!training) return;
    setTraining({
      ...training,
      day: { ...training.day, status: "done" },
      exercises: training.exercises.map((x) => (x.exercise_id === exerciseId ? { ...x, logged: change(x.logged) } : x)),
    });
  }

  function onLogged(exerciseId: string, set: LoggedSet) {
    updateLogged(exerciseId, (logged) => [...logged.filter((s) => s.id !== set.id), set]);
    const ex = day.exercises.find((x) => x.exercise_id === exerciseId);
    if (ex) setRest({ endsAt: Date.now() + ex.rest_seconds * 1000, total: ex.rest_seconds });
    if (set.pr) {
      setToast(`New personal record! ${ex?.name}: ${formatWeight(set.weight_kg, units)} × ${set.reps}`);
      navigator.vibrate?.(80);
    }
  }

  function skipCheckIn() {
    setCheckInSkipped(true);
    try {
      localStorage.setItem(skippedCheckInKey(today), "1");
    } catch {
      // storage unavailable: skipping still works for this visit
    }
  }

  return (
    <>
      <main className="page">
        <header className="page-head">
          <div>
            <p className="greeting">{now.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}</p>
            <h1>{heading}</h1>
            {lifting && (
              <p className="muted small">
                {day.focus.slice(0, 3).map(muscleName).join(", ")} · about {day.minutes} min
              </p>
            )}
          </div>
          <div className="head-right">
            <Link to="/profile" className="avatar" aria-label="Settings">
              <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
                <path d="M12 12a4 4 0 1 0 0-8a4 4 0 0 0 0 8zM4 21c1-4 4-6 8-6s7 2 8 6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
              </svg>
            </Link>
          </div>
        </header>

        {training.stop && (
          <section className="stop-card" role="alert">
            <h2>Stop. No training today.</h2>
            {training.readiness?.messages.map((m) => <p key={m}>{m}</p>)}
            <p className="small">You can update today's check-in if you ticked something by mistake.</p>
            <button type="button" className="secondary" onClick={() => setTraining({ ...training, readiness: null, stop: false })}>
              Redo check-in
            </button>
          </section>
        )}

        {!training.stop && needsCheckIn && (
          <CheckInCard
            today={today}
            catalog={catalog}
            onDone={() => {
              window.scrollTo(0, 0);
              void loadTraining(minutes);
            }}
            onSkip={() => {
              window.scrollTo(0, 0);
              skipCheckIn();
            }}
          />
        )}

        {!training.stop && !needsCheckIn && (
          <section className="today" aria-label="Today's workout">
            {overdue && (
              <div className="banner warn" role="status">
                <span>You've been checked in for over 2 hours. Forgot to check out?</span>
                <button type="button" className="text-btn" onClick={() => setVisitOpen(true)}>
                  Fix it
                </button>
              </div>
            )}

            {lifting && setsTotal > 0 && (
              <div className="day-progress">
                <div className="day-progress-text">
                  <span>
                    {doneIds.size} of {day.exercises.length} exercises
                  </span>
                  <span>
                    {setsDone} of {setsTotal} sets
                  </span>
                </div>
                <span className="bar" aria-hidden="true">
                  <span style={{ width: `${Math.min(100, Math.round((setsDone / setsTotal) * 100))}%` }} />
                </span>
              </div>
            )}

            <div className="tiles">
              <GymTimer
                day={today}
                visit={training.visit ?? null}
                onChange={(v) => setTraining({ ...training, visit: v })}
                editing={visitOpen}
                onEdit={setVisitOpen}
                onOverdue={setOverdue}
              />
              {extras && <CardioTile t={extras} onOpen={() => setCardioOpen(true)} />}
            </div>

            {training.suggest_rest && !easyChosen && (
              <div className="advice-block">
                <p>{training.readiness?.messages[0]}</p>
                <div className="actions">
                  <button
                    type="button"
                    className="primary"
                    disabled={busy}
                    onClick={() => run(() => api(`/plan/days/${today}/skip`, { method: "POST", body: { today } }))}
                  >
                    Rest today
                  </button>
                  <button type="button" className="secondary" onClick={() => setEasyChosen(true)}>
                    Do the easy version
                  </button>
                </div>
              </div>
            )}

            {lifting && (!training.suggest_rest || easyChosen) && (
              <>
                <div className="options-row">
                  {(!started || day.place) && (
                    <label className="pill-select">
                      <span className="sr-only">Training at</span>
                      <select value={placeValue} disabled={busy || started} onChange={(e) => choosePlace(e.target.value)}>
                        {gyms.map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.name}
                          </option>
                        ))}
                        <option value="mat">Home, mat only</option>
                      </select>
                    </label>
                  )}
                  <label className="pill-select">
                    <span className="sr-only">Time today</span>
                    <select value={minutes ?? ""} onChange={(e) => shorten(e.target.value ? Number(e.target.value) : null)}>
                      <option value="">Full session</option>
                      {TIME_OPTIONS.filter((m) => m < fullMinutes).map((m) => (
                        <option key={m} value={m}>
                          {m} min only
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                {day.notes.map((n) => (
                  <p key={n} className="muted small">
                    {n}
                  </p>
                ))}

                <div className="workout-head">
                  <h2>
                    Exercises
                    {day.edited && <small className="changed">Edited</small>}
                  </h2>
                  {!editing && (
                    <button type="button" className="pill-btn" onClick={() => setEditing(true)}>
                      Edit
                    </button>
                  )}
                </div>
                {editing ? (
                  <DayEditor
                    day={today}
                    catalog={catalog}
                    exercises={day.exercises}
                    focus={day.focus}
                    loggedIds={training.exercises.filter((x) => x.logged.length > 0).map((x) => x.exercise_id)}
                    edited={!!day.edited}
                    onChanged={refresh}
                    onDone={() => setEditing(false)}
                  />
                ) : (
                  <ol className="exercises">
                    {day.exercises.map((e) => {
                      const t = training.exercises.find((x) => x.exercise_id === e.exercise_id);
                      return t ? (
                        <ExerciseLogger
                          key={`${e.exercise_id}-${minutes}`}
                          startOpen={e.exercise_id === currentId}
                          exercise={e}
                          target={t.target}
                          logged={t.logged}
                          load={t.load}
                          last={t.last}
                          units={units}
                          day={today}
                          onLogged={(s) => onLogged(e.exercise_id, s)}
                          onEdited={(s) => updateLogged(e.exercise_id, (logged) => logged.map((x) => (x.id === s.id ? s : x)))}
                          onDeleted={(id) => updateLogged(e.exercise_id, (logged) => logged.filter((s) => s.id !== id))}
                          onSwap={() => setPicking(e.exercise_id)}
                        />
                      ) : null;
                    })}
                  </ol>
                )}
                {extras && <AfterWorkout t={extras} base={extraBase} />}
                {!started && (
                  <div className="actions">
                    <button type="button" className="secondary" onClick={() => setChanging(!changing)}>
                      {changing ? "Keep this workout" : "Do a different session"}
                    </button>
                    <button
                      type="button"
                      className="text-btn danger"
                      disabled={busy}
                      onClick={() => {
                        if (window.confirm("Skip today? This session waits for your next training day.")) {
                          void run(() => api(`/plan/days/${today}/skip`, { method: "POST", body: { today } }));
                        }
                      }}
                    >
                      Skip today
                    </button>
                  </div>
                )}
              </>
            )}

            {day.status === "rest" && !training.stop && (
              <div className="rest-block">
                <p className="muted">
                  Recovery is when muscle is built.
                  {next && ` Next: ${sessionEmoji(next.session_name, next.focus)} ${next.session_name} on ${WEEKDAY_FULL[parseISO(next.date).getDay()]}.`}
                </p>
                <button type="button" className="secondary" onClick={() => setChanging(!changing)}>
                  {changing ? "Rest after all" : "Train today anyway"}
                </button>
              </div>
            )}

            {day.status === "skipped" && (
              <div className="actions">
                <p className="muted">Skipped. Your session waits for your next training day.</p>
                <button type="button" className="text-btn" disabled={busy} onClick={() => run(() => api(`/plan/days/${today}`, { method: "DELETE" }))}>
                  Train today after all
                </button>
              </div>
            )}

            {changing && (day.status === "planned" || day.status === "rest") && (
              <div className="change-panel">
                <h3>Pick a session</h3>
                <div className="choices">
                  {split.sessions
                    .filter((s) => s.key !== day.session_key)
                    .map((s) => (
                      <button
                        key={s.key}
                        type="button"
                        className="choice"
                        disabled={busy}
                        onClick={() => run(() => api(`/plan/days/${today}/swap`, { method: "POST", body: { session_key: s.key, today } }))}
                      >
                        <strong>
                          {sessionEmoji(s.name, s.focus)} {s.name}
                        </strong>
                        <small>{s.focus.map(muscleName).join(", ")}</small>
                      </button>
                    ))}
                </div>
                <h3>Or pick the muscles</h3>
                <div className="pills">
                  {catalog.muscles.map((m) => {
                    const on = pickMuscles.includes(m.id);
                    return (
                      <button
                        key={m.id}
                        type="button"
                        className="pill"
                        aria-pressed={on}
                        onClick={() => setPickMuscles(on ? pickMuscles.filter((x) => x !== m.id) : [...pickMuscles, m.id].slice(0, 6))}
                      >
                        {m.name}
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  className="primary"
                  disabled={busy || pickMuscles.length === 0}
                  onClick={() => run(() => api(`/plan/days/${today}/swap`, { method: "POST", body: { muscles: pickMuscles, today } }))}
                >
                  Build my session
                </button>
                <p className="hint">The session you pick counts as done, so the one you were due comes next time.</p>
              </div>
            )}
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
          </section>
        )}

        {picking && lifting && (
          <ExercisePicker
            title={`Swap ${day.exercises.find((x) => x.exercise_id === picking)?.name ?? "this"}`}
            catalog={catalog}
            exclude={day.exercises.map((x) => x.exercise_id)}
            like={picking}
            muscles={day.exercises.find((x) => x.exercise_id === picking)?.primary ?? []}
            onClose={() => setPicking(null)}
            onPick={async (id) => {
              await api(`/plan/days/${today}/exercises`, { method: "POST", body: { today, op: "replace", exercise_id: picking, with_id: id } });
              setPicking(null);
              await refresh();
            }}
          />
        )}
        {cardioOpen && extras && <CardioSheet t={extras} base={extraBase} equipment={placeEquipment} onClose={() => setCardioOpen(false)} />}
      </main>
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
      {rest && <RestTimer endsAt={rest.endsAt} total={rest.total} onDone={endRest} />}
      <TabBar />
    </>
  );
}
