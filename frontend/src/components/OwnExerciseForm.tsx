// Add an exercise that isn't in the library: a name, the main muscle, and what it's
// done with (so weights are labelled and increased sensibly).
import { useState } from "react";

import { ApiError, api } from "../api";
import type { Catalog, CustomEquipment, ExerciseSummary } from "../types";

const EQUIPMENT: { id: CustomEquipment; label: string }[] = [
  { id: "cable", label: "Cable" },
  { id: "machine", label: "Machine" },
  { id: "dumbbell", label: "Dumbbells" },
  { id: "barbell", label: "Barbell" },
  { id: "bodyweight", label: "Bodyweight" },
  { id: "other", label: "Other" },
];

type Props = {
  catalog: Catalog;
  initialName?: string;
  initialMuscle?: string;
  submitLabel: string;
  cancelLabel: string;
  onCreated: (made: ExerciseSummary) => void | Promise<void>;
  onCancel: () => void;
};

export function OwnExerciseForm({ catalog, initialName = "", initialMuscle, submitLabel, cancelLabel, onCreated, onCancel }: Props) {
  const [name, setName] = useState(initialName);
  const [muscle, setMuscle] = useState(initialMuscle ?? catalog.muscles[0]?.id ?? "");
  const [equipment, setEquipment] = useState<CustomEquipment>("cable");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const made = await api<ExerciseSummary>("/exercises/custom", { method: "POST", body: { name, muscle, equipment } });
      await onCreated(made);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "That didn't work. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="own-form"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <label>
        <span className="hint">Name</span>
        <input value={name} maxLength={40} placeholder="e.g. Low row" onChange={(e) => setName(e.target.value)} />
      </label>
      <label>
        <span className="hint">Main muscle</span>
        <select className="select" value={muscle} onChange={(e) => setMuscle(e.target.value)}>
          {catalog.muscles.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
      </label>
      <div>
        <span className="hint">Done with</span>
        <div className="pills" role="group" aria-label="Done with">
          {EQUIPMENT.map((o) => (
            <button key={o.id} type="button" className="pill" aria-pressed={equipment === o.id} onClick={() => setEquipment(o.id)}>
              {o.label}
            </button>
          ))}
        </div>
      </div>
      <p className="hint">It's saved to your library, so you can log and track it any time.</p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="actions">
        <button type="submit" className="primary" disabled={busy || name.trim().length < 2}>
          {submitLabel}
        </button>
        <button type="button" className="link" onClick={onCancel}>
          {cancelLabel}
        </button>
      </div>
    </form>
  );
}
