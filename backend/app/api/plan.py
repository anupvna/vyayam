"""Plan endpoints: choose a split, see your days, skip or swap a day, edit a day's
exercises.

Upcoming days are worked out on every request from the profile, gym, preferences,
split and your changes, by the pure planner engine. Days you trained are history:
the session is written down when you log the first set (`record_trained`), and from
then on it reads the same, whatever you change later.

Dates come from the client (`?today=YYYY-MM-DD`) because "today" depends on the
user's time zone, not the server's.
"""

import json
from collections import defaultdict
from dataclasses import asdict, dataclass, field, replace
from datetime import date, timedelta
from typing import Literal
from uuid import UUID

import asyncpg
from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from pydantic import BaseModel, Field, field_validator, model_validator

from app.auth.deps import CurrentUser, csrf_user, current_user, get_conn
from app.catalog import MUSCLE_IDS
from app.engine.alternatives import is_safe
from app.engine.places import MAT, substitute_day
from app.engine.planner import (
    RIR_BY_EXPERIENCE,
    DayPlan,
    Override,
    PlanContext,
    PlannedExercise,
    Trained,
    monday_of,
    prescribe,
    schedule,
    trim_to_minutes,
    week_index,
)
from app.engine.splits import (
    SPLITS,
    TEMPLATES,
    SessionTemplate,
    recommend_split,
    template_from_muscles,
    template_with_extras,
)
from app.library import builtin_library, load_library

router = APIRouter(prefix="/plan", tags=["plan"])

MAX_CUSTOM_SESSIONS = 10


# ---------------------------------------------------------------- models


class CustomSession(BaseModel):
    """One session of your own split: a session of a ready-made split (`base`), with
    any muscles you added, or a session built from the muscles you picked."""

    name: str = Field(min_length=1, max_length=30)
    base: str | None = None
    muscles: list[str] = Field(default_factory=list, max_length=8)

    @field_validator("name")
    @classmethod
    def _name(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("name is required")
        return v

    @field_validator("base")
    @classmethod
    def _base(cls, v: str | None) -> str | None:
        if v is not None and v not in TEMPLATES:
            raise ValueError("unknown session")
        return v

    @field_validator("muscles")
    @classmethod
    def _muscles(cls, v: list[str]) -> list[str]:
        unknown = set(v) - MUSCLE_IDS
        if unknown:
            raise ValueError(f"unknown muscles: {sorted(unknown)}")
        return list(dict.fromkeys(v))

    @model_validator(mode="after")
    def _something(self) -> "CustomSession":
        if self.base is None and not self.muscles:
            raise ValueError("Pick at least one muscle for each day")
        return self


class SplitIn(BaseModel):
    split_id: str
    custom_sessions: list[CustomSession] | None = Field(
        default=None, max_length=MAX_CUSTOM_SESSIONS
    )
    today: date

    @field_validator("split_id")
    @classmethod
    def _known(cls, v: str) -> str:
        if v != "custom" and v not in SPLITS:
            raise ValueError("unknown split")
        return v


class SessionOut(BaseModel):
    key: str
    name: str
    focus: list[str]


class SplitOut(BaseModel):
    id: str
    name: str
    blurb: str
    designed_for: list[int]
    sessions: list[SessionOut]
    fit_note: str | None = None


class SplitsOut(BaseModel):
    recommended: str
    reason: str
    current: str | None
    splits: list[SplitOut]


class CurrentSplitOut(SplitOut):
    # The split as editable sessions: what the "customise" screen starts from.
    editable: list[CustomSession]


class PlannedExerciseOut(BaseModel):
    exercise_id: str
    name: str
    kind: str
    primary: list[str]
    sets: int
    reps: tuple[int, int]
    rir: int
    rest_seconds: int
    light: bool


class DayOut(BaseModel):
    date: date
    status: Literal["rest", "planned", "skipped", "done"]
    session_key: str | None
    session_name: str | None
    focus: list[str]
    minutes: int
    exercises: list[PlannedExerciseOut]
    notes: list[str]
    swapped: bool
    logged_sets: int = 0
    place: str | None = None  # e.g. "home (mat only)" when not at the active gym
    edited: bool = False  # exercises swapped, removed or added for this day
    deload: bool = False


class WeekOut(BaseModel):
    start: date
    week_index: int
    deload: bool
    notes: list[str]
    split: SplitOut
    days: list[DayOut]


class SwapIn(BaseModel):
    session_key: str | None = None
    muscles: list[str] = Field(default_factory=list, max_length=6)
    today: date

    @field_validator("muscles")
    @classmethod
    def _muscles(cls, v: list[str]) -> list[str]:
        unknown = set(v) - MUSCLE_IDS
        if unknown:
            raise ValueError(f"unknown muscles: {sorted(unknown)}")
        return list(dict.fromkeys(v))


class TodayIn(BaseModel):
    today: date


@dataclass
class WeekView:
    start: date
    week_index: int
    deload: bool
    days: list[DayPlan]
    notes: list[str] = field(default_factory=list)


# ---------------------------------------------------------------- loading state


async def _context(conn: asyncpg.Connection, user: CurrentUser) -> PlanContext:
    profile = await conn.fetchrow(
        """SELECT experience, goal, training_days, session_minutes, injury_areas,
                  exercises_per_session, favorite_share, sets_per_exercise
           FROM profiles WHERE user_id = $1""",
        user.id,
    )
    if profile is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Finish setup first")
    equipment = await conn.fetchval(
        "SELECT equipment FROM gyms WHERE user_id = $1 AND is_active", user.id
    )
    prefs = await conn.fetch(
        "SELECT exercise_id, preference FROM exercise_preferences WHERE user_id = $1", user.id
    )
    return PlanContext(
        experience=profile["experience"],
        goal=profile["goal"],
        training_days=tuple(profile["training_days"]),
        session_minutes=profile["session_minutes"],
        equipment=frozenset(equipment or []),
        injured=frozenset(profile["injury_areas"]),
        favorites=frozenset(r["exercise_id"] for r in prefs if r["preference"] == "favorite"),
        hidden=frozenset(r["exercise_id"] for r in prefs if r["preference"] == "hidden"),
        exercises_per_session=profile["exercises_per_session"],
        favorite_share=profile["favorite_share"],
        sets_per_exercise=profile["sets_per_exercise"],
    )


def _cycle(split_id: str, custom: list[dict] | None) -> list[SessionTemplate]:
    if split_id == "custom":
        out = []
        for i, s in enumerate(custom or []):
            key = f"custom_{i}"
            base = TEMPLATES.get(s.get("base") or "")
            out.append(
                template_with_extras(base, key, s["name"], s.get("muscles", []))
                if base
                else template_from_muscles(key, s["name"], s["muscles"])
            )
        return out
    return [TEMPLATES[k] for k in SPLITS[split_id].cycle]


async def _split(conn: asyncpg.Connection, user: CurrentUser):
    row = await conn.fetchrow(
        "SELECT split_id, custom_sessions, started_on FROM user_splits WHERE user_id = $1",
        user.id,
    )
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Choose a split first")
    custom = json.loads(row["custom_sessions"]) if row["custom_sessions"] else None
    return row["split_id"], custom, row["started_on"]


async def _overrides(
    conn: asyncpg.Connection, user: CurrentUser, start: date, end: date
) -> dict[date, Override]:
    rows = await conn.fetch(
        """SELECT day, action, session_key, muscles FROM day_overrides
           WHERE user_id = $1 AND day BETWEEN $2 AND $3""",
        user.id,
        start,
        end,
    )
    return {r["day"]: Override(r["action"], r["session_key"], tuple(r["muscles"])) for r in rows}


def _num(x: float) -> str:
    """2.0 -> "2", 1.33 -> "1.3"."""
    return f"{x:.1f}".rstrip("0").rstrip(".")


def _split_out(split_id: str, custom: list[dict] | None, days: tuple[int, ...]) -> SplitOut:
    cyc = _cycle(split_id, custom)
    sessions = [SessionOut(key=t.key, name=t.name, focus=list(t.focus)) for t in cyc]
    if split_id == "custom":
        return SplitOut(
            id="custom",
            name="Your own split",
            blurb=f"{len(cyc)} sessions, done in order, one per training day.",
            designed_for=[len(cyc)],
            sessions=sessions,
        )
    s = SPLITS[split_id]
    fit = None
    if len(days) not in s.designed_for:
        per_week = len(days) / len(cyc)
        fit = (
            f"Built for {' or '.join(map(str, s.designed_for))} days a week. On your "
            f"{len(days)} days each session comes around about "
            + (
                f"{_num(per_week)} times a week."
                if per_week >= 1
                else f"every {_num(len(cyc) / len(days))} weeks."
            )
        )
    return SplitOut(
        id=s.id,
        name=s.name,
        blurb=s.blurb,
        designed_for=list(s.designed_for),
        sessions=sessions,
        fit_note=fit,
    )


FATIGUE_MIN_CHECKINS = 3
FATIGUE_SCORE = 45  # average readiness below this over recent days -> deload


async def _run_down(conn: asyncpg.Connection, user: CurrentUser, today: date) -> bool:
    """Fatigue signal: at least 3 check-ins in the last 10 days averaging below 45."""
    row = await conn.fetchrow(
        """SELECT count(*) AS n, avg(score) AS avg FROM readiness_checkins
           WHERE user_id = $1 AND day BETWEEN $2 AND $3""",
        user.id,
        today - timedelta(days=9),
        today,
    )
    return row["n"] >= FATIGUE_MIN_CHECKINS and float(row["avg"]) < FATIGUE_SCORE


# ---------------------------------------------------------------- history


def _ex_json(e: PlannedExercise) -> dict:
    d = asdict(e)
    d["primary"], d["secondary"], d["reps"] = list(e.primary), list(e.secondary), list(e.reps)
    return d


def _ex_from(d: dict) -> PlannedExercise | None:
    if d.get("exercise_id") not in load_library():
        return None  # an exercise of your own that you've since deleted
    return PlannedExercise(
        exercise_id=d["exercise_id"],
        name=d["name"],
        kind=d["kind"],
        primary=tuple(d["primary"]),
        secondary=tuple(d.get("secondary", ())),
        sets=d["sets"],
        reps=(d["reps"][0], d["reps"][1]),
        rir=d["rir"],
        rest_seconds=d["rest_seconds"],
        light=d.get("light", False),
    )


def _guess_session(muscles: set[str], cycle: list[SessionTemplate]) -> SessionTemplate | None:
    """For days trained before sessions were written down: the session of the split
    that best matches the muscles you trained."""
    if not cycle or not muscles:
        return None

    def overlap(t: SessionTemplate) -> int:
        return len(muscles & ({m for s in t.slots for m in s.muscles} | set(t.focus)))

    best = max(cycle, key=overlap)
    return best if overlap(best) else None


async def _trained(
    conn: asyncpg.Connection,
    user: CurrentUser,
    since: date,
    cycle: list[SessionTemplate],
    ctx: PlanContext,
    *,
    exclude: date | None = None,
) -> dict[date, Trained]:
    """Every day you trained since `since`. Days with sets but no session written
    down (from before this was kept) are matched to your split once, and saved."""
    rows = await conn.fetch(
        """SELECT day, session_key, session_name, focus, exercises FROM trained_sessions
           WHERE user_id = $1 AND day >= $2""",
        user.id,
        since,
    )
    out = {
        r["day"]: Trained(
            r["day"],
            r["session_key"],
            r["session_name"],
            tuple(r["focus"]),
            tuple(e for d in json.loads(r["exercises"]) if (e := _ex_from(d))),
        )
        for r in rows
    }
    missing = await conn.fetch(
        """SELECT day, exercise_id, count(*) AS n FROM set_logs
           WHERE user_id = $1 AND day >= $2
             AND day NOT IN (SELECT day FROM trained_sessions WHERE user_id = $1)
           GROUP BY day, exercise_id ORDER BY day""",
        user.id,
        since,
    )
    lib = load_library()
    by_day: dict[date, list[tuple[str, int]]] = defaultdict(list)
    for r in missing:
        if r["day"] != exclude and r["exercise_id"] in lib:
            by_day[r["day"]].append((r["exercise_id"], r["n"]))
    rir = RIR_BY_EXPERIENCE[ctx.experience]
    for day, done in by_day.items():
        exercises = []
        for ex_id, n in done:
            ex = lib[ex_id]
            reps, rest = prescribe(ex.kind, None, ctx.goal)
            exercises.append(
                PlannedExercise(
                    ex.id, ex.name, ex.kind, ex.primary, ex.secondary, n, reps, rir, rest
                )
            )
        t = _guess_session({m for e in exercises for m in e.primary}, cycle)
        key, name, focus = (t.key, t.name, t.focus) if t else ("freestyle", "Workout", ())
        out[day] = Trained(day, key, name, tuple(focus), tuple(exercises))
        await _save_trained(conn, user, out[day])
    return out


async def _save_trained(conn: asyncpg.Connection, user: CurrentUser, t: Trained) -> None:
    await conn.execute(
        """INSERT INTO trained_sessions (user_id, day, session_key, session_name, focus, exercises)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb) ON CONFLICT (user_id, day) DO NOTHING""",
        user.id,
        t.day,
        t.session_key,
        t.session_name,
        list(t.focus),
        json.dumps([_ex_json(e) for e in t.exercises]),
    )


async def record_trained(conn: asyncpg.Connection, user: CurrentUser, day: date) -> None:
    """Write down the session for a day when its first set is logged, so it never
    changes afterwards. Nothing to do without a plan (no split yet) or if it's done."""
    if await conn.fetchval(
        "SELECT 1 FROM trained_sessions WHERE user_id = $1 AND day = $2", user.id, day
    ):
        return
    if not await conn.fetchval("SELECT 1 FROM user_splits WHERE user_id = $1", user.id):
        return
    try:
        days = await _plan(conn, user, day, 1, day, edits=False, exclude=day)
    except HTTPException:
        return  # no profile yet
    d = days[0]
    if d.status != "planned":
        return  # a rest or skipped day: once sets are in, they're matched to your split
    await _save_trained(
        conn,
        user,
        Trained(
            day,
            d.session_key or "freestyle",
            d.session_name or "Workout",
            d.focus,
            tuple(d.exercises),
        ),
    )


async def forget_trained_if_empty(conn: asyncpg.Connection, user: CurrentUser, day: date) -> None:
    """All of a day's sets undone: the day is open again."""
    await conn.execute(
        """DELETE FROM trained_sessions WHERE user_id = $1 AND day = $2
           AND NOT EXISTS (SELECT 1 FROM set_logs WHERE user_id = $1 AND day = $2)""",
        user.id,
        day,
    )


# ---------------------------------------------------------------- planning days


async def _plan(
    conn: asyncpg.Connection,
    user: CurrentUser,
    start: date,
    days: int,
    today: date,
    *,
    extra_injured: frozenset[str] = frozenset(),
    edits: bool = True,
    exclude: date | None = None,
) -> list[DayPlan]:
    """`days` days from `start`: history before today, your split from today on."""
    ctx = await _context(conn, user)
    if extra_injured:  # areas that hurt today (from the readiness check-in)
        ctx = replace(ctx, injured=ctx.injured | extra_injured)
    split_id, custom, started_on = await _split(conn, user)
    cyc = _cycle(split_id, custom)
    library = list(builtin_library().values())  # your own exercises are never auto-planned
    end = max(start, today) + timedelta(days=days)
    trained = await _trained(conn, user, started_on, cyc, ctx, exclude=exclude)
    if exclude is not None:
        trained.pop(exclude, None)
    out = schedule(
        ctx,
        cyc,
        library,
        start=start,
        days=days,
        today=today,
        started_on=started_on,
        trained=trained,
        overrides=await _overrides(conn, user, min(start, today), end),
        run_down=await _run_down(conn, user, today),
    )
    places = await _places(conn, user, start, start + timedelta(days=days - 1))
    if places:
        lib = load_library()
        out = [
            substitute_day(
                d,
                lib,
                equipment=places[d.date][1],
                place_name=places[d.date][0],
                injured=ctx.injured,
                hidden=ctx.hidden,
                favorites=ctx.favorites,
            )
            if d.date in places and d.status == "planned"
            else d
            for d in out
        ]
        for d in out:
            if d.date in places and d.status == "planned":
                d.place = places[d.date][0]
    if edits:
        changes = await _exercise_changes(conn, user, start, start + timedelta(days=days - 1))
        for d in out:
            if d.date in changes and d.status in ("planned", "done"):
                apply_changes(d, changes[d.date], ctx)
    return out


async def _week(
    conn: asyncpg.Connection,
    user: CurrentUser,
    any_day: date,
    today: date,
    *,
    extra_injured: frozenset[str] = frozenset(),
) -> tuple[WeekView, SplitOut]:
    """The Monday-to-Sunday week that holds `any_day`."""
    start = monday_of(any_day)
    days = await _plan(conn, user, start, 7, today, extra_injured=extra_injured)
    split_id, custom, started_on = await _split(conn, user)
    ctx = await _context(conn, user)
    current = next((d for d in days if d.date == today), None)
    notes = []
    if current and current.deload and await _run_down(conn, user, today):
        notes.append("Your recent check-ins show you're run down, so this week is a deload.")
    return (
        WeekView(
            start=start,
            week_index=week_index(start, started_on),
            deload=any(d.deload for d in days),
            days=days,
            notes=notes,
        ),
        _split_out(split_id, custom, ctx.training_days),
    )


# ---------------------------------------------------------------- editing one day


async def _exercise_changes(
    conn: asyncpg.Connection, user: CurrentUser, start: date, end: date
) -> dict[date, list[dict]]:
    rows = await conn.fetch(
        """SELECT day, changes FROM day_exercise_changes
           WHERE user_id = $1 AND day BETWEEN $2 AND $3""",
        user.id,
        start,
        end,
    )
    return {r["day"]: json.loads(r["changes"]) for r in rows}


def _planned(ex_id: str, like: PlannedExercise | None, ctx: PlanContext) -> PlannedExercise:
    """An exercise for the day: a replacement keeps the sets, reps and rest it
    replaces; an added one gets an accessory prescription for your goal."""
    ex = load_library()[ex_id]
    if like is not None:
        return replace(
            like, exercise_id=ex.id, name=ex.name, primary=ex.primary, secondary=ex.secondary
        )
    reps, rest = prescribe("accessory", None, ctx.goal)
    return PlannedExercise(
        exercise_id=ex.id,
        name=ex.name,
        kind="accessory",
        primary=ex.primary,
        secondary=ex.secondary,
        sets=ctx.sets_per_exercise or 3,
        reps=reps,
        rir=RIR_BY_EXPERIENCE[ctx.experience],
        rest_seconds=rest,
    )


def apply_changes(day: DayPlan, changes: list[dict], ctx: PlanContext) -> None:
    """Replay a day's edits in order. Edits that no longer fit (the exercise left the
    plan, or an exercise was deleted) are skipped rather than failing the day."""
    lib = load_library()
    for c in changes:
        ids = [e.exercise_id for e in day.exercises]
        target = c.get("exercise_id")
        if c["op"] == "remove" and target in ids:
            day.exercises.pop(ids.index(target))
        elif c["op"] == "replace" and target in ids and c.get("with") in lib:
            if c["with"] not in ids:
                i = ids.index(target)
                day.exercises[i] = _planned(c["with"], day.exercises[i], ctx)
        elif c["op"] == "add" and target in lib and target not in ids:
            day.exercises.append(_planned(target, None, ctx))
        else:
            continue
        day.edited = True


MAT_PLACE = "home (mat only)"


async def _places(
    conn: asyncpg.Connection, user: CurrentUser, start: date, end: date
) -> dict[date, tuple[str, frozenset[str]]]:
    """Days trained somewhere other than the active gym: name and equipment."""
    rows = await conn.fetch(
        """SELECT p.day, p.mat_only, g.name, g.equipment FROM day_places p
           LEFT JOIN gyms g ON g.id = p.gym_id
           WHERE p.user_id = $1 AND p.day BETWEEN $2 AND $3""",
        user.id,
        start,
        end,
    )
    return {
        r["day"]: (MAT_PLACE, MAT) if r["mat_only"] else (r["name"], frozenset(r["equipment"]))
        for r in rows
    }


def _day_out(d: DayPlan) -> DayOut:
    return DayOut(
        date=d.date,
        status=d.status,
        session_key=d.session_key,
        session_name=d.session_name,
        focus=list(d.focus),
        minutes=d.minutes,
        exercises=[
            PlannedExerciseOut(
                exercise_id=e.exercise_id,
                name=e.name,
                kind=e.kind,
                primary=list(e.primary),
                sets=e.sets,
                reps=e.reps,
                rir=e.rir,
                rest_seconds=e.rest_seconds,
                light=e.light,
            )
            for e in d.exercises
        ],
        notes=d.notes,
        swapped=d.swapped,
        place=d.place,
        edited=d.edited,
        deload=d.deload,
    )


# ---------------------------------------------------------------- splits


@router.get("/splits", response_model=SplitsOut)
async def list_splits(
    days: str | None = None,
    user: CurrentUser = Depends(current_user),
    conn: asyncpg.Connection = Depends(get_conn),
) -> SplitsOut:
    """The splits, the one recommended, and how each fits. `days` ("0,2,4") previews
    other training days before saving them; without it, your saved days are used."""
    ctx = await _context(conn, user)
    training_days = ctx.training_days
    if days:
        try:
            picked = sorted({int(d) for d in days.split(",")})
        except ValueError:
            raise HTTPException(422, "days must look like 0,2,4") from None
        if not picked or len(picked) > 6 or any(d < 0 or d > 6 for d in picked):
            raise HTTPException(422, "Pick 1 to 6 days, 0 (Mon) to 6 (Sun)")
        training_days = tuple(picked)
    rec, reason = recommend_split(list(training_days), ctx.experience, ctx.goal)
    current = await conn.fetchval("SELECT split_id FROM user_splits WHERE user_id = $1", user.id)
    return SplitsOut(
        recommended=rec,
        reason=reason,
        current=current,
        splits=[_split_out(s, None, training_days) for s in SPLITS],
    )


@router.get("/split", response_model=CurrentSplitOut)
async def current_split(
    user: CurrentUser = Depends(current_user), conn: asyncpg.Connection = Depends(get_conn)
) -> CurrentSplitOut:
    """Your split, and its sessions in a form you can edit and save as your own."""
    split_id, custom, _ = await _split(conn, user)
    ctx = await _context(conn, user)
    out = _split_out(split_id, custom, ctx.training_days)
    if split_id == "custom":
        editable = [CustomSession(**s) for s in custom or []]
    else:
        editable = [CustomSession(name=TEMPLATES[k].name, base=k) for k in SPLITS[split_id].cycle]
    return CurrentSplitOut(**out.model_dump(), editable=editable)


@router.put("/split", response_model=SplitOut)
async def choose_split(
    body: SplitIn,
    user: CurrentUser = Depends(csrf_user),
    conn: asyncpg.Connection = Depends(get_conn),
) -> SplitOut:
    """Start a split (or your own). It starts with its first session from today on;
    days you already trained stay as they were."""
    ctx = await _context(conn, user)
    if body.split_id == "custom" and not body.custom_sessions:
        raise HTTPException(422, "Add at least one session")
    custom = (
        [s.model_dump(exclude_none=True) for s in body.custom_sessions]
        if body.split_id == "custom" and body.custom_sessions
        else None
    )
    async with conn.transaction():
        await conn.execute(
            """
            INSERT INTO user_splits (user_id, split_id, custom_sessions, started_on)
            VALUES ($1, $2, $3::jsonb, $4)
            ON CONFLICT (user_id) DO UPDATE SET split_id = EXCLUDED.split_id,
                custom_sessions = EXCLUDED.custom_sessions, started_on = EXCLUDED.started_on,
                updated_at = now()
            """,
            user.id,
            body.split_id,
            json.dumps(custom) if custom else None,
            body.today,
        )
        # Swaps and skips from today on referred to the old split's sessions.
        await conn.execute(
            "DELETE FROM day_overrides WHERE user_id = $1 AND day >= $2", user.id, body.today
        )
    return _split_out(body.split_id, custom, ctx.training_days)


# ---------------------------------------------------------------- days


async def _logged_counts(conn: asyncpg.Connection, user: CurrentUser, start: date, end: date):
    return dict(
        await conn.fetch(
            """SELECT day, count(*) FROM set_logs WHERE user_id = $1 AND day BETWEEN $2 AND $3
               GROUP BY day""",
            user.id,
            start,
            end,
        )
    )


@router.get("/week", response_model=WeekOut)
async def get_week(
    today: date,
    day: date | None = None,
    user: CurrentUser = Depends(current_user),
    conn: asyncpg.Connection = Depends(get_conn),
) -> WeekOut:
    week, split = await _week(conn, user, day or today, today)
    counts = await _logged_counts(conn, user, week.start, week.start + timedelta(days=6))
    days = [_day_out(d) for d in week.days]
    for d in days:
        d.logged_sets = counts.get(d.date, 0)
    return WeekOut(
        start=week.start,
        week_index=week.week_index,
        deload=week.deload,
        notes=week.notes,
        split=split,
        days=days,
    )


@router.get("/upcoming", response_model=list[DayOut])
async def upcoming(
    today: date,
    count: int = Query(default=6, ge=1, le=14),
    user: CurrentUser = Depends(current_user),
    conn: asyncpg.Connection = Depends(get_conn),
) -> list[DayOut]:
    """Your next sessions, from today on (today included until it's trained)."""
    days = await _plan(conn, user, today, 28, today)
    return [_day_out(d) for d in days if d.status in ("planned", "skipped")][:count]


@router.get("/today", response_model=DayOut)
async def get_today(
    today: date,
    minutes: int | None = Query(default=None, ge=20, le=180),
    user: CurrentUser = Depends(current_user),
    conn: asyncpg.Connection = Depends(get_conn),
) -> DayOut:
    day = (await _plan(conn, user, today, 1, today))[0]
    if minutes is not None and day.status == "planned" and day.minutes > minutes:
        day.exercises = trim_to_minutes(day.exercises, minutes)
        day.notes.append(
            f"Shortened to fit {minutes} minutes: main lifts kept, accessories trimmed."
        )
    return _day_out(day)


# ---------------------------------------------------------------- skip and swap


async def _check_open_day(conn: asyncpg.Connection, user: CurrentUser, day: date, today: date):
    if day < today:
        raise HTTPException(status.HTTP_409_CONFLICT, "Days gone by can't be changed.")
    if await conn.fetchval(
        "SELECT 1 FROM trained_sessions WHERE user_id = $1 AND day = $2", user.id, day
    ):
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "You've already started this session. Edit its exercises instead.",
        )


@router.post("/days/{day}/skip", response_model=WeekOut)
async def skip_day(
    day: date,
    body: TodayIn,
    user: CurrentUser = Depends(csrf_user),
    conn: asyncpg.Connection = Depends(get_conn),
) -> WeekOut:
    await _check_open_day(conn, user, day, body.today)
    ctx = await _context(conn, user)
    override = await conn.fetchrow(
        "SELECT action FROM day_overrides WHERE user_id = $1 AND day = $2", user.id, day
    )
    if day.weekday() not in ctx.training_days and override is None:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "That's a rest day already. Rest days stay rest days."
        )
    await _clear_edits(conn, user, day)
    await conn.execute(
        """INSERT INTO day_overrides (user_id, day, action) VALUES ($1, $2, 'skip')
           ON CONFLICT (user_id, day) DO UPDATE SET action = 'skip', session_key = NULL,
           muscles = '{}', created_at = now()""",
        user.id,
        day,
    )
    return await get_week(today=body.today, day=day, user=user, conn=conn)


@router.post("/days/{day}/swap", response_model=WeekOut)
async def swap_day(
    day: date,
    body: SwapIn,
    user: CurrentUser = Depends(csrf_user),
    conn: asyncpg.Connection = Depends(get_conn),
) -> WeekOut:
    """Do another session of your split that day, or one for muscles you pick. Works
    on a rest day too: you're at the gym, so let's train."""
    await _check_open_day(conn, user, day, body.today)
    split_id, custom, _ = await _split(conn, user)
    keys = {t.key for t in _cycle(split_id, custom)}
    if body.session_key is None and not body.muscles:
        raise HTTPException(422, "Pick a session or some muscles")
    if body.session_key is not None and body.session_key not in keys:
        raise HTTPException(422, "That session isn't in your split")
    await _clear_edits(conn, user, day)
    await conn.execute(
        """INSERT INTO day_overrides (user_id, day, action, session_key, muscles)
           VALUES ($1, $2, 'swap', $3, $4)
           ON CONFLICT (user_id, day) DO UPDATE SET action = 'swap',
           session_key = EXCLUDED.session_key, muscles = EXCLUDED.muscles, created_at = now()""",
        user.id,
        day,
        body.session_key,
        [] if body.session_key else body.muscles,
    )
    return await get_week(today=body.today, day=day, user=user, conn=conn)


class PlaceIn(BaseModel):
    today: date
    gym_id: UUID | None = None  # one of your gyms...
    mat: bool = False  # ...or at home with just a mat

    @model_validator(mode="after")
    def _one(self) -> "PlaceIn":
        if self.mat == (self.gym_id is not None):
            raise ValueError("Choose either a gym or the mat")
        return self


@router.put("/days/{day}/place", response_model=DayOut)
async def set_place(
    day: date,
    body: PlaceIn,
    user: CurrentUser = Depends(csrf_user),
    conn: asyncpg.Connection = Depends(get_conn),
) -> DayOut:
    """Train somewhere else for one day; the active gym stays the default."""
    if day < body.today or day > body.today + timedelta(days=13):
        raise HTTPException(status.HTTP_409_CONFLICT, "Pick today or a day in the next two weeks.")
    if body.gym_id is not None:
        gym = await conn.fetchrow(
            "SELECT is_active FROM gyms WHERE id = $1 AND user_id = $2", body.gym_id, user.id
        )
        if gym is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Gym not found")
        if gym["is_active"]:  # back to the usual gym: nothing to override
            await conn.execute(
                "DELETE FROM day_places WHERE user_id = $1 AND day = $2", user.id, day
            )
            return await get_today(today=day, minutes=None, user=user, conn=conn)
    await conn.execute(
        """INSERT INTO day_places (user_id, day, gym_id, mat_only) VALUES ($1, $2, $3, $4)
           ON CONFLICT (user_id, day) DO UPDATE SET gym_id = EXCLUDED.gym_id,
           mat_only = EXCLUDED.mat_only""",
        user.id,
        day,
        body.gym_id,
        body.mat,
    )
    return await get_today(today=day, minutes=None, user=user, conn=conn)


@router.delete("/days/{day}/place", status_code=status.HTTP_204_NO_CONTENT)
async def reset_place(
    day: date,
    user: CurrentUser = Depends(csrf_user),
    conn: asyncpg.Connection = Depends(get_conn),
) -> Response:
    await conn.execute("DELETE FROM day_places WHERE user_id = $1 AND day = $2", user.id, day)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete("/days/{day}", status_code=status.HTTP_204_NO_CONTENT)
async def restore_day(
    day: date,
    user: CurrentUser = Depends(csrf_user),
    conn: asyncpg.Connection = Depends(get_conn),
) -> Response:
    """Back to the plan for that day. A session you've started stays as it is."""
    if await conn.fetchval(
        "SELECT 1 FROM trained_sessions WHERE user_id = $1 AND day = $2", user.id, day
    ):
        raise HTTPException(
            status.HTTP_409_CONFLICT, "You've already started this session, so it stays."
        )
    await conn.execute("DELETE FROM day_overrides WHERE user_id = $1 AND day = $2", user.id, day)
    await _clear_edits(conn, user, day)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


async def _clear_edits(conn: asyncpg.Connection, user: CurrentUser, day: date) -> None:
    """A different session for the day makes its exercise edits meaningless."""
    await conn.execute(
        "DELETE FROM day_exercise_changes WHERE user_id = $1 AND day = $2", user.id, day
    )


MAX_EXERCISES_PER_DAY = 12


class ExerciseChangeIn(BaseModel):
    today: date
    op: Literal["replace", "remove", "add"]
    exercise_id: str  # the one to replace or remove, or the one to add
    with_id: str | None = None  # replace: the exercise you're doing instead

    @model_validator(mode="after")
    def _with(self) -> "ExerciseChangeIn":
        if (self.op == "replace") != (self.with_id is not None):
            raise ValueError("Replacing needs with_id; removing and adding don't")
        return self


@router.post("/days/{day}/exercises", response_model=DayOut)
async def change_exercise(
    day: date,
    body: ExerciseChangeIn,
    user: CurrentUser = Depends(csrf_user),
    conn: asyncpg.Connection = Depends(get_conn),
) -> DayOut:
    """Edit one day's workout: do something else instead of an exercise, drop one, or
    add one. Today or later, on a day with a session (started or not)."""
    if day < body.today:
        raise HTTPException(status.HTTP_409_CONFLICT, "Days gone by can't be changed.")
    plan = (await _plan(conn, user, day, 1, body.today))[0]
    if plan.status not in ("planned", "done"):
        raise HTTPException(status.HTTP_409_CONFLICT, "There's no workout planned that day.")
    ids = [e.exercise_id for e in plan.exercises]
    lib = load_library()
    new = body.with_id if body.op == "replace" else body.exercise_id
    if body.op in ("replace", "remove"):
        if body.exercise_id not in ids:
            raise HTTPException(422, "That exercise isn't in this workout")
        logged = await conn.fetchval(
            "SELECT count(*) FROM set_logs WHERE user_id = $1 AND day = $2 AND exercise_id = $3",
            user.id,
            day,
            body.exercise_id,
        )
        if logged:
            raise HTTPException(
                status.HTTP_409_CONFLICT,
                "You've logged sets for this one. Undo them first, or keep it and add another.",
            )
    if body.op in ("replace", "add"):
        if new not in lib:
            raise HTTPException(422, "Unknown exercise")
        if new in ids:
            raise HTTPException(422, "That's already in this workout")
        ctx = await _context(conn, user)
        if not is_safe(lib[new], ctx.injured):
            raise HTTPException(422, "That one loads an area you marked as injured. Pick another.")
        if body.op == "add" and len(ids) >= MAX_EXERCISES_PER_DAY:
            raise HTTPException(
                status.HTTP_409_CONFLICT,
                f"{MAX_EXERCISES_PER_DAY} exercises is plenty for one day.",
            )
    change = {"op": body.op, "exercise_id": body.exercise_id}
    if body.op == "replace":
        change["with"] = body.with_id
    await conn.execute(
        """INSERT INTO day_exercise_changes (user_id, day, changes) VALUES ($1, $2, $3::jsonb)
           ON CONFLICT (user_id, day)
           DO UPDATE SET changes = day_exercise_changes.changes || EXCLUDED.changes""",
        user.id,
        day,
        json.dumps([change]),
    )
    return await get_today(today=day, minutes=None, user=user, conn=conn)


@router.delete("/days/{day}/exercises", response_model=DayOut)
async def reset_exercises(
    day: date,
    today: date,
    user: CurrentUser = Depends(csrf_user),
    conn: asyncpg.Connection = Depends(get_conn),
) -> DayOut:
    """Back to the planned exercises for that day."""
    await _clear_edits(conn, user, day)
    return await get_today(today=day, minutes=None, user=user, conn=conn)


# ---------------------------------------------------------------- plan preferences


class PlanPrefs(BaseModel):
    exercises_per_session: int | None = Field(default=None, ge=3, le=10)
    favorite_share: int | None = Field(default=None, ge=0, le=100)
    sets_per_exercise: int | None = Field(default=None, ge=1, le=6)


@router.get("/preferences", response_model=PlanPrefs)
async def get_prefs(
    user: CurrentUser = Depends(current_user), conn: asyncpg.Connection = Depends(get_conn)
) -> PlanPrefs:
    row = await conn.fetchrow(
        """SELECT exercises_per_session, favorite_share, sets_per_exercise
           FROM profiles WHERE user_id = $1""",
        user.id,
    )
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Finish setup first")
    return PlanPrefs(**dict(row))


@router.put("/preferences", response_model=PlanPrefs)
async def set_prefs(
    body: PlanPrefs,
    user: CurrentUser = Depends(csrf_user),
    conn: asyncpg.Connection = Depends(get_conn),
) -> PlanPrefs:
    """How many exercises per session, how much of each from favourites, and sets per
    exercise. Null = let the planner decide. Days you've trained keep what they had."""
    done = await conn.execute(
        """UPDATE profiles SET exercises_per_session = $2, favorite_share = $3,
               sets_per_exercise = $4, updated_at = now()
           WHERE user_id = $1""",
        user.id,
        body.exercises_per_session,
        body.favorite_share,
        body.sets_per_exercise,
    )
    if done == "UPDATE 0":
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Finish setup first")
    return body
