"""The exercise library: loaded once from app/data/exercises.json and validated.

Like the equipment catalog, the library is versioned data that ships with the code,
so every change is reviewed and tested. Validation runs at import time: a typo in an
equipment id or muscle name stops the app from starting rather than silently
producing wrong plans.

Sources (see docs/LICENSES.md): exercise facts are cross-checked against
free-exercise-db (public domain); all cues, mistakes and safety notes are written
for Vyayam.
"""

import json
from contextvars import ContextVar
from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.catalog import BODY_PART_IDS, EQUIPMENT_IDS, MUSCLE_IDS, PATTERN_IDS

DATA_FILE = Path(__file__).resolve().parent / "data" / "exercises.json"


class Exercise(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    id: str
    name: str
    pattern: str
    kind: Literal["main", "accessory"]  # main = heavy compound, trimmed last
    primary: tuple[str, ...] = Field(min_length=1)
    secondary: tuple[str, ...]
    # Any ONE of these option sets is enough. [] means "bodyweight, always available".
    equipment: tuple[tuple[str, ...], ...] = Field(min_length=1)
    difficulty: int = Field(ge=1, le=3)
    unilateral: bool
    loads: tuple[str, ...]  # joints/areas this exercise stresses (for injury exclusion)
    setup: tuple[str, ...] = Field(min_length=1)
    execution: tuple[str, ...] = Field(min_length=1)
    breathing: str
    mistakes: tuple[str, ...] = Field(min_length=1)
    safety: str
    source: str | None
    # False: in the library to choose yourself (swap in, favourite, or the rotating
    # "something new" slots), but not picked by default. New additions start this way so
    # an update never changes the exercises someone is already progressing on.
    planned: bool = True

    @field_validator("pattern")
    @classmethod
    def _pattern(cls, v: str) -> str:
        if v not in PATTERN_IDS:
            raise ValueError(f"unknown pattern {v!r}")
        return v

    @field_validator("primary", "secondary")
    @classmethod
    def _muscles(cls, v: tuple[str, ...]) -> tuple[str, ...]:
        unknown = set(v) - MUSCLE_IDS
        if unknown:
            raise ValueError(f"unknown muscles {sorted(unknown)}")
        return v

    @field_validator("equipment")
    @classmethod
    def _equipment(cls, v: tuple[tuple[str, ...], ...]) -> tuple[tuple[str, ...], ...]:
        unknown = {e for option in v for e in option} - EQUIPMENT_IDS
        if unknown:
            raise ValueError(f"unknown equipment {sorted(unknown)}")
        return v

    @field_validator("loads")
    @classmethod
    def _loads(cls, v: tuple[str, ...]) -> tuple[str, ...]:
        unknown = set(v) - BODY_PART_IDS
        if unknown:
            raise ValueError(f"unknown body parts {sorted(unknown)}")
        return v

    @model_validator(mode="after")
    def _no_overlap(self) -> "Exercise":
        if set(self.primary) & set(self.secondary):
            raise ValueError(f"{self.id}: a muscle can't be both primary and secondary")
        return self


@lru_cache
def builtin_library() -> dict[str, Exercise]:
    """The shipped exercises by id. Cached: the file is read once per process."""
    raw = json.loads(DATA_FILE.read_text(encoding="utf-8"))
    exercises = [Exercise.model_validate(item) for item in raw]
    by_id = {e.id: e for e in exercises}
    if len(by_id) != len(exercises):
        raise ValueError("duplicate exercise ids in exercises.json")
    return by_id


# The signed-in user's own exercises, set once per request when the user is looked up
# (app.auth.deps.current_user). A context variable is per request, so users never see
# each other's. Everything that names, logs or charts an exercise reads
# load_library(), so custom exercises work everywhere without passing them around.
_custom: ContextVar[dict[str, Exercise] | None] = ContextVar("custom_exercises", default=None)


def use_custom_exercises(exercises: dict[str, Exercise]) -> None:
    _custom.set(exercises or None)


def load_library() -> dict[str, Exercise]:
    """Every exercise this request may use: the library plus the user's own."""
    extra = _custom.get()
    return {**builtin_library(), **extra} if extra else builtin_library()


def is_custom(exercise_id: str) -> bool:
    return exercise_id.startswith("c_")


# How a custom exercise is loaded, as equipment the progression maths understands.
CUSTOM_EQUIPMENT: dict[str, tuple[tuple[str, ...], ...]] = {
    "barbell": (("barbell",),),
    "dumbbell": (("dumbbells",),),
    "machine": (("leg_press",),),  # any machine: increments follow upper/lower body
    "cable": (("cable_station",),),
    "bodyweight": ((),),
    "other": ((),),
}


def custom_exercise(id: str, name: str, muscle: str, equipment: str) -> Exercise:
    """Turn a user's own exercise into a library entry. The pattern comes from the
    muscle, so alternatives, volume counts and plate increments work as usual."""
    from app.engine.splits import MUSCLE_PATTERNS  # avoid an import cycle

    return Exercise(
        id=id,
        name=name,
        pattern=MUSCLE_PATTERNS[muscle][0],
        kind="accessory",
        primary=(muscle,),
        secondary=(),
        equipment=CUSTOM_EQUIPMENT[equipment],
        difficulty=2,
        unilateral=False,
        loads=(),
        setup=("Your own exercise: set up the way you normally do.",),
        execution=("Control the weight both ways, through a range that feels good.",),
        breathing="Breathe out as you push or pull, in as you return.",
        mistakes=("Rushing the reps.",),
        safety="Stop if anything hurts sharply.",
        source=None,
        planned=False,
    )
