"""Exercise library endpoints: browse, details with alternatives, favorite/hide.

Everything is personalised to the logged-in user: "available" uses their active
gym's equipment, "safe" uses their injury areas, and alternatives respect their
favorites and hidden exercises.
"""

import secrets
from datetime import date
from typing import Literal

import asyncpg
from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import BaseModel, Field, field_validator

from app.auth.deps import CurrentUser, csrf_user, current_user, get_conn
from app.catalog import MUSCLE_IDS
from app.engine.alternatives import find_alternatives, is_available, is_safe
from app.library import CUSTOM_EQUIPMENT, Exercise, custom_exercise, is_custom, load_library

router = APIRouter(prefix="/exercises", tags=["exercises"])

Preference = Literal["favorite", "hidden", "none"]


class ExerciseSummary(BaseModel):
    id: str
    name: str
    pattern: str
    kind: str
    primary: list[str]
    secondary: list[str]
    equipment: list[list[str]]
    difficulty: int
    unilateral: bool
    available: bool  # you have the equipment at your active gym
    safe: bool  # doesn't load an area you marked as injured
    preference: Preference
    custom: bool = False  # one you added yourself


class ExerciseDetail(ExerciseSummary):
    loads: list[str]
    injury_conflicts: list[str]  # loaded areas that you marked as injured
    setup: list[str]
    execution: list[str]
    breathing: str
    mistakes: list[str]
    safety: str
    alternatives: list[ExerciseSummary]


class Context:
    """What we know about the user that affects exercise choices."""

    def __init__(self, equipment: frozenset[str], injured: frozenset[str], prefs: dict[str, str]):
        self.equipment = equipment
        self.injured = injured
        self.prefs = prefs

    @property
    def favorites(self) -> frozenset[str]:
        return frozenset(k for k, v in self.prefs.items() if v == "favorite")

    @property
    def hidden(self) -> frozenset[str]:
        return frozenset(k for k, v in self.prefs.items() if v == "hidden")


async def _context(conn: asyncpg.Connection, user: CurrentUser) -> Context:
    equipment = await conn.fetchval(
        "SELECT equipment FROM gyms WHERE user_id = $1 AND is_active", user.id
    )
    injured = await conn.fetchval("SELECT injury_areas FROM profiles WHERE user_id = $1", user.id)
    rows = await conn.fetch(
        "SELECT exercise_id, preference FROM exercise_preferences WHERE user_id = $1", user.id
    )
    return Context(
        frozenset(equipment or []),
        frozenset(injured or []),
        {r["exercise_id"]: r["preference"] for r in rows},
    )


def _summary(e: Exercise, ctx: Context) -> ExerciseSummary:
    return ExerciseSummary(
        id=e.id,
        name=e.name,
        pattern=e.pattern,
        kind=e.kind,
        primary=list(e.primary),
        secondary=list(e.secondary),
        equipment=[list(option) for option in e.equipment],
        difficulty=e.difficulty,
        unilateral=e.unilateral,
        available=is_custom(e.id) or is_available(e, ctx.equipment),
        safe=is_safe(e, ctx.injured),
        preference=ctx.prefs.get(e.id, "none"),  # type: ignore[arg-type]
        custom=is_custom(e.id),
    )


def _get(exercise_id: str) -> Exercise:
    exercise = load_library().get(exercise_id)
    if exercise is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Exercise not found")
    return exercise


@router.get("", response_model=list[ExerciseSummary])
async def list_exercises(
    user: CurrentUser = Depends(current_user), conn: asyncpg.Connection = Depends(get_conn)
) -> list[ExerciseSummary]:
    ctx = await _context(conn, user)
    return [_summary(e, ctx) for e in sorted(load_library().values(), key=lambda e: e.name)]


MAX_CUSTOM = 50
ALTERNATIVES_SHOWN = 8


@router.get("/for-day/{day}", response_model=dict[str, list[ExerciseSummary]])
async def alternatives_for_day(
    day: date,
    today: date,
    user: CurrentUser = Depends(current_user),
    conn: asyncpg.Connection = Depends(get_conn),
) -> dict[str, list[ExerciseSummary]]:
    """Alternatives for every exercise in a day's workout, for editing the whole day in
    one place. Nothing already in that workout is offered."""
    from app.api.plan import _week  # the plan module owns how a day is built

    week, _ = await _week(conn, user, day, today)
    plan = next(d for d in week.days if d.date == day)
    ctx = await _context(conn, user)
    lib = load_library()
    taken = {e.exercise_id for e in plan.exercises}
    out: dict[str, list[ExerciseSummary]] = {}
    for e in plan.exercises:
        options = find_alternatives(
            lib[e.exercise_id],
            (x for x in lib.values() if x.id not in taken),
            equipment=ctx.equipment,
            injured=ctx.injured,
            hidden=ctx.hidden,
            favorites=ctx.favorites,
            limit=ALTERNATIVES_SHOWN,
        )
        out[e.exercise_id] = [_summary(a, ctx) for a in options]
    return out


class CustomIn(BaseModel):
    name: str = Field(min_length=2, max_length=40)
    muscle: str  # the main muscle it works
    equipment: Literal["barbell", "dumbbell", "machine", "cable", "bodyweight", "other"]

    @field_validator("name")
    @classmethod
    def _name(cls, v: str) -> str:
        v = " ".join(v.split())
        if len(v) < 2:
            raise ValueError("Give it a name")
        return v

    @field_validator("muscle")
    @classmethod
    def _muscle(cls, v: str) -> str:
        if v not in MUSCLE_IDS:
            raise ValueError("unknown muscle")
        return v


@router.post("/custom", response_model=ExerciseSummary, status_code=status.HTTP_201_CREATED)
async def add_custom(
    body: CustomIn,
    user: CurrentUser = Depends(csrf_user),
    conn: asyncpg.Connection = Depends(get_conn),
) -> ExerciseSummary:
    """Add an exercise that isn't in the library. It can be logged, swapped in and
    charted like any other; the planner never picks it on its own."""
    assert body.equipment in CUSTOM_EQUIPMENT
    if any(e.name.lower() == body.name.lower() for e in load_library().values()):
        raise HTTPException(status.HTTP_409_CONFLICT, "There's already an exercise with that name.")
    count = await conn.fetchval("SELECT count(*) FROM custom_exercises WHERE user_id = $1", user.id)
    if count >= MAX_CUSTOM:
        raise HTTPException(status.HTTP_409_CONFLICT, f"You can add up to {MAX_CUSTOM} exercises.")
    new_id = "c_" + secrets.token_hex(6)
    await conn.execute(
        """INSERT INTO custom_exercises (id, user_id, name, muscle, equipment)
           VALUES ($1, $2, $3, $4, $5)""",
        new_id,
        user.id,
        body.name,
        body.muscle,
        body.equipment,
    )
    return _summary(
        custom_exercise(new_id, body.name, body.muscle, body.equipment),
        await _context(conn, user),
    )


@router.delete("/custom/{exercise_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_custom(
    exercise_id: str,
    user: CurrentUser = Depends(csrf_user),
    conn: asyncpg.Connection = Depends(get_conn),
) -> Response:
    logged = await conn.fetchval(
        "SELECT count(*) FROM set_logs WHERE user_id = $1 AND exercise_id = $2",
        user.id,
        exercise_id,
    )
    if logged:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "You've logged sets of this one, so it stays to keep your history complete.",
        )
    done = await conn.execute(
        "DELETE FROM custom_exercises WHERE id = $1 AND user_id = $2", exercise_id, user.id
    )
    if done == "DELETE 0":
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Exercise not found")
    await conn.execute(
        "DELETE FROM exercise_preferences WHERE user_id = $1 AND exercise_id = $2",
        user.id,
        exercise_id,
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/{exercise_id}", response_model=ExerciseDetail)
async def get_exercise(
    exercise_id: str,
    user: CurrentUser = Depends(current_user),
    conn: asyncpg.Connection = Depends(get_conn),
) -> ExerciseDetail:
    exercise = _get(exercise_id)
    ctx = await _context(conn, user)
    alternatives = find_alternatives(
        exercise,
        load_library().values(),
        equipment=ctx.equipment,
        injured=ctx.injured,
        hidden=ctx.hidden,
        favorites=ctx.favorites,
        limit=ALTERNATIVES_SHOWN,
    )
    return ExerciseDetail(
        **_summary(exercise, ctx).model_dump(),
        loads=list(exercise.loads),
        injury_conflicts=sorted(set(exercise.loads) & ctx.injured),
        setup=list(exercise.setup),
        execution=list(exercise.execution),
        breathing=exercise.breathing,
        mistakes=list(exercise.mistakes),
        safety=exercise.safety,
        alternatives=[_summary(a, ctx) for a in alternatives],
    )


class PreferenceIn(BaseModel):
    preference: Preference


@router.put("/{exercise_id}/preference", response_model=PreferenceIn)
async def set_preference(
    exercise_id: str,
    body: PreferenceIn,
    user: CurrentUser = Depends(csrf_user),
    conn: asyncpg.Connection = Depends(get_conn),
) -> PreferenceIn:
    _get(exercise_id)  # 404 for unknown exercises
    if body.preference == "none":
        await conn.execute(
            "DELETE FROM exercise_preferences WHERE user_id = $1 AND exercise_id = $2",
            user.id,
            exercise_id,
        )
    else:
        await conn.execute(
            """
            INSERT INTO exercise_preferences (user_id, exercise_id, preference)
            VALUES ($1, $2, $3)
            ON CONFLICT (user_id, exercise_id)
            DO UPDATE SET preference = EXCLUDED.preference, updated_at = now()
            """,
            user.id,
            exercise_id,
            body.preference,
        )
    return body
