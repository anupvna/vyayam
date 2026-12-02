// Injuries, changed on their own: tap the areas to keep out of your plan.
import { useState } from "react";

import { ApiError, api } from "../api";
import type { Catalog, Profile } from "../types";

export function InjuriesCard({ profile, onSaved }: { profile: Profile; onSaved: (p: Profile) => void }) {
  const [editing, setEditing] = useState(false);
  const [parts, setParts] = useState<Catalog["body_parts"]>([]);
  const [picked, setPicked] = useState<string[]>(profile.injury_areas);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const name = (id: string) => parts.find((p) => p.id === id)?.name ?? id.charAt(0).toUpperCase() + id.slice(1).replace("_", " ");

  async function open() {
    setPicked(profile.injury_areas);
    setEditing(true);
    if (parts.length === 0) {
      try {
        setParts((await api<Catalog>("/catalog")).body_parts);
      } catch {
        setError("Couldn't load. Check your connection.");
      }
    }
  }

  async function save() {
    setBusy(true);
    setError(null);
    try {
      onSaved(await api<Profile>("/profile/injuries", { method: "PUT", body: { injury_areas: picked } }));
      setEditing(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't save. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <div className="card-head">
        <h2>Injuries</h2>
        {!editing && (
          <button type="button" className="link small" onClick={open}>
            Change
          </button>
        )}
      </div>
      {!editing ? (
        <p className={profile.injury_areas.length ? "" : "muted"}>
          {profile.injury_areas.length ? profile.injury_areas.map(name).join(", ") : "None. Exercises for every area can be planned."}
        </p>
      ) : (
        <>
          <p className="muted small">Tap any area that hurts. Exercises that load it are kept out of your plan.</p>
          <div className="pills">
            {parts.map((p) => {
              const on = picked.includes(p.id);
              return (
                <button
                  key={p.id}
                  type="button"
                  className="pill"
                  aria-pressed={on}
                  onClick={() => setPicked(on ? picked.filter((x) => x !== p.id) : [...picked, p.id])}
                >
                  {p.name}
                </button>
              );
            })}
          </div>
          <div className="actions">
            <button type="button" className="primary" disabled={busy} onClick={save}>
              Save
            </button>
            <button type="button" className="link" onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </>
      )}
      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
