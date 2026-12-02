// How to do one exercise, and nothing else: the muscles it works, how to set up and do
// each rep, breathing, common mistakes and safety, and what you need. Swapping lives
// on the Today screen (Swap); asking for more goes to the coach.
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";

import { ApiError, QUEUED, api } from "../api";
import { EquipmentArt } from "../components/EquipmentArt";
import { MuscleMap } from "../components/MuscleMap";
import { askAbout } from "../coach";
import type { Catalog, ExerciseDetail, Preference } from "../types";

export function ExercisePage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [ex, setEx] = useState<ExerciseDetail | null>(null);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<string | null>(null);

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
  const gear = (option: string[]) => (option.length === 0 ? "No equipment" : option.map((e) => name(catalog.equipment, e)).join(" + "));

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

  const favorite = ex.preference === "favorite";

  return (
    <main className="page detail">
      <header className="detail-top">
        <button type="button" className="pill-btn" onClick={() => navigate(-1)}>
          ← Back
        </button>
        <button
          type="button"
          className={`pill-btn ${favorite ? "on" : ""}`}
          disabled={saving}
          aria-pressed={favorite}
          onClick={() => setPreference(favorite ? "none" : "favorite")}
        >
          {favorite ? "★ Favourite" : "☆ Favourite"}
        </button>
      </header>

      <div className="detail-head">
        <h1>{ex.name}</h1>
        <p className="muted">{ex.primary.map(muscle).join(", ")}</p>
      </div>

      {!ex.safe && (
        <p className="warning-line">
          This works your {ex.injury_conflicts.map((b) => name(catalog.body_parts, b).toLowerCase()).join(" and ")}, which you marked as
          injured, so it won't be planned for you.
        </p>
      )}

      <section className="card how">
        <h2>Set up</h2>
        <ul>
          {ex.setup.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ul>
        <h2>Each rep</h2>
        <ol>
          {ex.execution.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>
        <h2>Breathing</h2>
        <p>{ex.breathing}</p>
      </section>

      <section className="card how">
        <h2>Watch out for</h2>
        <ul>
          {ex.mistakes.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ul>
        <p className="safety">{ex.safety}</p>
      </section>

      <section className="card how-muscles">
        <MuscleMap primary={ex.primary} secondary={ex.secondary} size={220} />
        <div className="how-side">
          <h2>Works</h2>
          <p>{ex.primary.map(muscle).join(", ")}</p>
          {ex.secondary.length > 0 && <p className="muted small">Also: {ex.secondary.map(muscle).join(", ")}</p>}
          <h2>You'll need</h2>
          <ul className="need">
            {ex.equipment.map((option, i) => (
              <li key={i}>
                <EquipmentArt id={option[0] ?? "bodyweight"} size={24} />
                <span>
                  {gear(option)}
                  {i < ex.equipment.length - 1 && <span className="muted"> or</span>}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <Link className="primary button-link" to={`/coach?ask=${encodeURIComponent(askAbout(ex.name))}`}>
        Ask the coach about this exercise
      </Link>

      <div className="detail-foot">
        {ex.custom ? (
          <button type="button" className="link small danger" disabled={saving} onClick={deleteOwn}>
            Delete this exercise
          </button>
        ) : (
          <button
            type="button"
            className="link small quiet"
            disabled={saving}
            aria-pressed={ex.preference === "hidden"}
            onClick={() => setPreference(ex.preference === "hidden" ? "none" : "hidden")}
          >
            {ex.preference === "hidden" ? "Suggest this in plans again" : "Never suggest this in my plans"}
          </button>
        )}
        {note && <p className="muted small">{note}</p>}
      </div>
    </main>
  );
}
