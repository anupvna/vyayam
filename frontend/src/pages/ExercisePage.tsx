// One exercise: muscle map, what you need, how to do it, mistakes, safety, and the
// best alternatives for your gym and injuries. Favorite or hide it from here.
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";

import { ApiError, QUEUED, api } from "../api";
import { EquipmentArt } from "../components/EquipmentArt";
import { MuscleMap } from "../components/MuscleMap";
import { askAbout } from "../coach";
import { artFor } from "../library";
import { lastLine, targetLine } from "../logging";
import { effortLabel, formatRest, formatSets } from "../plan";
import type { Catalog, ExerciseDetail, Preference, Profile, TrainingToday } from "../types";

export function ExercisePage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [ex, setEx] = useState<ExerciseDetail | null>(null);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  // Opened from today's workout: show today's target, and let alternatives be swapped in.
  const [params] = useSearchParams();
  const day = params.get("day");
  const [today, setToday] = useState<{ training: TrainingToday; units: Profile["unit_system"] } | null>(null);

  useEffect(() => {
    if (!day) return;
    Promise.all([api<TrainingToday>(`/training/today?today=${day}`), api<Profile>("/profile")])
      .then(([training, profile]) => setToday({ training, units: profile.unit_system }))
      .catch(() => setToday(null));
  }, [day, id]);

  useEffect(() => {
    setEx(null);
    window.scrollTo(0, 0);
    Promise.all([api<ExerciseDetail>(`/exercises/${id}`), api<Catalog>("/catalog")])
      .then(([e, c]) => {
        setEx(e);
        setCatalog(c);
      })
      .catch((err) =>
        setError(err instanceof ApiError && err.status === 404 ? "We couldn't find that exercise." : "Couldn't load. Check your connection and refresh."),
      );
  }, [id]);

  if (error) return <div className="splash">{error}</div>;
  if (!ex || !catalog) return <div className="splash">Loading…</div>;

  const name = (list: { id: string; name: string }[], key: string) => list.find((x) => x.id === key)?.name ?? key;
  const muscle = (m: string) => name(catalog.muscles, m);
  const gear = (option: string[]) =>
    option.length === 0 ? "No equipment" : option.map((e) => name(catalog.equipment, e)).join(" + ");

  async function setPreference(next: Preference) {
    if (!ex) return;
    setSaving(true);
    try {
      await api(`/exercises/${ex.id}/preference`, { method: "PUT", body: { preference: next }, offline: () => QUEUED });
      setEx({ ...ex, preference: next });
    } finally {
      setSaving(false);
    }
  }

  const mine = today?.training.exercises.find((x) => x.exercise_id === id);
  const planned = today?.training.day.exercises.find((x) => x.exercise_id === id);
  const canSwap = !!mine && mine.logged.length === 0;

  async function useToday(withId: string) {
    if (!day) return;
    setSaving(true);
    try {
      await api(`/plan/days/${day}/exercises`, {
        method: "POST",
        body: { today: day, op: "replace", exercise_id: id, with_id: withId },
      });
      navigate("/", { replace: true });
    } catch (err) {
      setNote(err instanceof ApiError ? err.message : "Couldn't swap it. Try again.");
      setSaving(false);
    }
  }

  async function deleteOwn() {
    if (!ex || !window.confirm(`Delete ${ex.name}?`)) return;
    setSaving(true);
    try {
      await api(`/exercises/custom/${ex.id}`, { method: "DELETE" });
      navigate("/library", { replace: true });
    } catch (err) {
      setNote(err instanceof ApiError ? err.message : "Couldn't delete it. Try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="page detail">
      <header className="wizard-top">
        <button type="button" className="link" onClick={() => navigate(-1)}>
          Back
        </button>
        <span>{name(catalog.patterns, ex.pattern)}</span>
      </header>

      <div className="detail-head">
        <h1>{ex.name}</h1>
        <p className="muted">
          {ex.kind === "main" ? "Main lift" : "Accessory"}, {["", "beginner friendly", "some experience", "advanced"][ex.difficulty]}
          {ex.unilateral && ", one side at a time"}
        </p>
      </div>

      {mine && planned && today && (
        <section className="card today-card">
          <h2>Today</h2>
          <p className="today-target">{targetLine(mine.target, today.units, mine.load)}</p>
          <p className="muted small">
            {formatSets(planned)} · {effortLabel(planned.rir)} · rest {formatRest(planned.rest_seconds)}
          </p>
          <p>{mine.target.reason}</p>
          {mine.last && <p className="muted small">Last time · {lastLine(mine.last, today.units)}</p>}
          <Link className="secondary button-link" to={`/coach?ask=${encodeURIComponent(askAbout(ex.name))}`}>
            Ask the coach about this exercise
          </Link>
        </section>
      )}

      <div className="actions">
        <button
          type="button"
          className={ex.preference === "favorite" ? "primary" : "secondary"}
          disabled={saving}
          aria-pressed={ex.preference === "favorite"}
          onClick={() => setPreference(ex.preference === "favorite" ? "none" : "favorite")}
        >
          {ex.preference === "favorite" ? "★ Favorite" : "☆ Favorite"}
        </button>
        <button
          type="button"
          className="secondary"
          disabled={saving}
          aria-pressed={ex.preference === "hidden"}
          onClick={() => setPreference(ex.preference === "hidden" ? "none" : "hidden")}
        >
          {ex.preference === "hidden" ? "Show in plans again" : "Never suggest this"}
        </button>
      </div>

      {ex.custom && (
        <div className="advice-block">
          <p>
            You added this one. Plans don't pick it on their own: on the Today screen, use Pick alternative, or Edit and then
            Add an exercise.
          </p>
          <button type="button" className="link danger" disabled={saving} onClick={deleteOwn}>
            Delete it
          </button>
          {note && <p className="muted small">{note}</p>}
        </div>
      )}

      {(!ex.safe || !ex.available) && (
        <ul className="advice">
          {!ex.safe && (
            <li className="warning">
              This works your {ex.injury_conflicts.map((b) => name(catalog.body_parts, b).toLowerCase()).join(" and ")},
              which you marked as injured. It won't be planned for you; try an alternative below.
            </li>
          )}
          {!ex.available && <li>Your current gym doesn't have the equipment for this one.</li>}
        </ul>
      )}

      <section className="card mm-card">
        <MuscleMap primary={ex.primary} secondary={ex.secondary} size={300} />
        <div className="mm-legend">
          <p>
            <i className="dot primary" />
            {ex.primary.map(muscle).join(", ")}
          </p>
          {ex.secondary.length > 0 && (
            <p className="muted">
              <i className="dot secondary" />
              {ex.secondary.map(muscle).join(", ")}
            </p>
          )}
        </div>
      </section>

      <section className="card">
        <h2>You'll need</h2>
        <ul className="need">
          {ex.equipment.map((option, i) => (
            <li key={i}>
              <span className="ex-art">
                <EquipmentArt id={option[0] ?? "bodyweight"} size={30} />
              </span>
              {gear(option)}
              {i < ex.equipment.length - 1 && <span className="muted"> or</span>}
            </li>
          ))}
        </ul>
      </section>

      <section className="card how">
        <h2>How to do it</h2>
        <h3>Set up</h3>
        <ul>
          {ex.setup.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ul>
        <h3>Each rep</h3>
        <ol>
          {ex.execution.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>
        <h3>Breathing</h3>
        <p>{ex.breathing}</p>
      </section>

      <section className="card how">
        <h2>Common mistakes</h2>
        <ul>
          {ex.mistakes.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ul>
        <p className="safety">{ex.safety}</p>
      </section>

      <section className="stack-tight">
        <h2>Alternatives</h2>
        <p className="muted small">
          Same movement and muscles, using what your gym has.{canSwap && " Tap Use today to swap it into today's workout."}
        </p>
        {note && canSwap && <p className="error small">{note}</p>}
        {ex.alternatives.length === 0 ? (
          <p className="muted">No alternatives at your current gym. Add equipment in the Gym tab.</p>
        ) : (
          <ul className="ex-list">
            {ex.alternatives.map((a) => (
              <li key={a.id} className={canSwap ? "alt-row" : undefined}>
                <Link to={`/exercises/${a.id}${day ? `?day=${day}` : ""}`} className="ex-row">
                  <span className="ex-art">
                    <EquipmentArt id={artFor(a)} size={36} />
                  </span>
                  <span className="ex-text">
                    <strong>
                      {a.name}
                      {a.preference === "favorite" && <span className="star"> ★</span>}
                    </strong>
                    <small>{a.primary.map(muscle).join(", ")}</small>
                  </span>
                </Link>
                {canSwap && !today?.training.day.exercises.some((x) => x.exercise_id === a.id) && (
                  <button type="button" className="secondary use-btn" disabled={saving} onClick={() => useToday(a.id)}>
                    Use today
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <p className="footnote">
        A training aid, not medical advice. Stop if something hurts. <Link to="/library" className="link">Library</Link>
      </p>
    </main>
  );
}
