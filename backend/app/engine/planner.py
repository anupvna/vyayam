"""The planner: turns a profile, a split, a gym and what you've trained so far into
your upcoming workouts.

Everything here is a pure function (no database, no clock, no randomness), so the
same inputs always give the same plan, and the rules can be checked by
property-based tests across thousands of generated schedules.

How the schedule works (`schedule`):
  - Days you trained are history. They show what you did and never change.
  - Your split is a cycle of sessions, done in order. The next session is the first
    one you haven't done in the current round; once all are done, a new round starts.
    Doing a different session than planned (a swap) counts that one as done, so the
    one you were due still comes next. Skipping a day just means the session waits.
  - Training days come from the weekdays you picked. A rest day stays a rest day
    unless you choose to train on it.

The rules the planner guarantees (see `check_days`):
  1. Recovery: a planned session never trains a muscle hard the day after it was
     trained hard. Where the cycle leaves no choice, those exercises are made light
     (at most 2 easy sets). A session you picked yourself is left as you picked it.
  2. Rest: at least one rest day a week, and no more training days in a row than
     the experience level allows.
  3. Volume: no single session gives one muscle more than 10 hard sets.
  4. Time: every planned session fits the time available, unless you asked for more
     exercises than fit, in which case sets are cut (to 2) before any exercise is.
  5. Your choices: the number of exercises and sets you asked for is what you get.
  6. Safety: every exercise is doable with the gym's equipment, doesn't load an
     injured area, and isn't one you hid.
"""

from collections import defaultdict
from dataclasses import dataclass, field, replace
from datetime import date, timedelta
from math import ceil
from typing import Literal

from app.engine.alternatives import is_available, is_safe
from app.engine.splits import MAJOR_MUSCLES, MUSCLE_PATTERNS, SessionTemplate, Slot
from app.library import Exercise

# ---------------------------------------------------------------- constants

WARMUP_MINUTES = 5
WORK_SECONDS_PER_SET = 40
MAX_SETS_PER_MUSCLE_PER_SESSION = 10
LIGHT_MAX_SETS = 2
LIGHT_RIR = 4  # "reps in reserve": 4 means stop well short of failure
MIN_SETS_WHEN_SHORT = 2  # time-boxing never cuts an exercise below this

RIR_BY_EXPERIENCE = {"beginner": 3, "intermediate": 2, "advanced": 1}
MAX_CONSECUTIVE_DAYS = {"beginner": 4, "intermediate": 6, "advanced": 6}
DELOAD_EVERY_WEEKS = {"beginner": 6, "intermediate": 5, "advanced": 5}
PREFERRED_DIFFICULTY = {"beginner": 1, "intermediate": 2, "advanced": 2}

# Weekly hard-set targets (low, high), for the progress screen. A set counts fully for an
# exercise's primary muscles and half for its secondary muscles.
WEEKLY_TARGETS = {
    "beginner": {"major": (6, 12), "minor": (3, 8)},
    "intermediate": {"major": (10, 16), "minor": (6, 12)},
    "advanced": {"major": (12, 20), "minor": (8, 14)},
}
ALL_MUSCLES = (
    "chest front_delts side_delts rear_delts lats upper_back traps biceps triceps forearms "
    "abs obliques lower_back glutes quads hamstrings adductors calves"
).split()

# With a favourites share set, the other exercises change every few weeks: long enough
# to progress on them, short enough for variety.
ROTATE_EVERY_WEEKS = 4

LIGHT_GEAR = frozenset({"resistance_bands", "suspension_trainer"})


# ---------------------------------------------------------------- data shapes


@dataclass(frozen=True)
class PlanContext:
    experience: str
    goal: str
    training_days: tuple[int, ...]  # weekdays, 0 = Monday
    session_minutes: int
    equipment: frozenset[str]
    injured: frozenset[str] = frozenset()
    favorites: frozenset[str] = frozenset()
    hidden: frozenset[str] = frozenset()
    # Personal choices. None = the planner decides.
    exercises_per_session: int | None = None  # 3 to 10
    favorite_share: int | None = None  # percent of each session from favourites
    sets_per_exercise: int | None = None  # 1 to 6, the same for every exercise


@dataclass(frozen=True)
class Override:
    """A change you made to one upcoming day."""

    action: Literal["skip", "swap"]
    session_key: str | None = None  # another session of your split...
    muscles: tuple[str, ...] = ()  # ...or a session for the muscles you picked


@dataclass
class PlannedExercise:
    exercise_id: str
    name: str
    kind: str
    primary: tuple[str, ...]
    secondary: tuple[str, ...]
    sets: int
    reps: tuple[int, int]
    rir: int
    rest_seconds: int
    light: bool = False

    @property
    def seconds(self) -> int:
        return self.sets * (WORK_SECONDS_PER_SET + self.rest_seconds)


@dataclass(frozen=True)
class Trained:
    """A day you trained: the session, and the exercises planned when you started."""

    day: date
    session_key: str
    session_name: str
    focus: tuple[str, ...]
    exercises: tuple[PlannedExercise, ...]


@dataclass
class DayPlan:
    date: date
    status: Literal["rest", "planned", "skipped", "done"]
    session_key: str | None = None
    session_name: str | None = None
    focus: tuple[str, ...] = ()
    exercises: list[PlannedExercise] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)
    swapped: bool = False  # you picked this session for the day
    place: str | None = None  # training somewhere other than the active gym (places.py)
    edited: bool = False  # you swapped, removed or added exercises for this day
    deload: bool = False

    @property
    def minutes(self) -> int:
        if not self.exercises:
            return 0
        return WARMUP_MINUTES + ceil(sum(e.seconds for e in self.exercises) / 60)


# ---------------------------------------------------------------- small helpers


def monday_of(d: date) -> date:
    return d - timedelta(days=d.weekday())


def hard_muscles(exercises: list[PlannedExercise] | tuple[PlannedExercise, ...]) -> frozenset[str]:
    """Muscles trained hard: primary muscles of any exercise that isn't light."""
    return frozenset(m for e in exercises if not e.light for m in e.primary)


def estimate_minutes(exercises: list[PlannedExercise]) -> int:
    return DayPlan(date.min, "planned", exercises=exercises).minutes


def session_primary_sets(exercises: list[PlannedExercise]) -> dict[str, int]:
    sets: dict[str, int] = defaultdict(int)
    for e in exercises:
        for m in e.primary:
            sets[m] += e.sets
    return sets


def apply_consecutive_limit(days: tuple[int, ...], experience: str) -> tuple[list[int], list[int]]:
    """Return (training days, days turned into rest). Within Mon-Sun, a run longer
    than the limit gets its extra days turned into rest days."""
    limit = MAX_CONSECUTIVE_DAYS[experience]
    kept, dropped, run = [], [], 0
    for d in range(7):
        if d in days:
            run += 1
            if run > limit:
                dropped.append(d)
                run = 0
            else:
                kept.append(d)
        else:
            run = 0
    return kept, dropped


def target_range(muscle: str, experience: str) -> tuple[int, int]:
    group = "major" if muscle in MAJOR_MUSCLES else "minor"
    return WEEKLY_TARGETS[experience][group]


def week_index(day: date, started_on: date) -> int:
    """Weeks since the split started (for deloads and exercise rotation)."""
    return max(0, (monday_of(day) - monday_of(started_on)).days // 7)


def is_deload_week(index: int, experience: str) -> bool:
    every = DELOAD_EVERY_WEEKS[experience]
    return index % every == every - 1


# ---------------------------------------------------------------- prescriptions


def prescribe(kind: str, style: str | None, goal: str) -> tuple[tuple[int, int], int]:
    """(rep range, rest seconds) for an exercise."""
    if kind == "main" and (style == "power" or (goal == "strength" and style != "hypertrophy")):
        return (3, 5), 180
    if kind == "main":
        return (6, 10), 150
    return (10, 15), 90


def loading_rank(exercise: Exercise, equipment: frozenset[str]) -> int:
    """0 = can be loaded with weights/machines/cables, 1 = bands or straps,
    2 = bodyweight only. In a well-equipped gym, loadable exercises progress better."""
    usable = [set(o) for o in exercise.equipment if set(o) <= equipment]
    if any(o and not o <= LIGHT_GEAR for o in usable):
        return 0
    if any(o for o in usable):
        return 1
    return 2


def choose_exercise(
    slot: Slot,
    ctx: PlanContext,
    library: list[Exercise],
    used: set[str],
    *,
    favorites_first: bool = True,
    rotation: int = 0,
) -> Exercise | None:
    """Best exercise for a slot. Hard filters: equipment, injuries, hidden, not
    already in this session. Ranking: pattern order, same kind, favorites, loading
    (weights > bands > bodyweight), difficulty closest to experience, name.

    `favorites_first=False` ranks favourites last instead (a slot meant for something
    else). `rotation` picks the next equally good exercise instead of the first, so
    those slots change every few weeks; 0 gives the usual pick."""
    ok = [
        e
        for e in library
        if e.id not in used
        and e.id not in ctx.hidden
        and is_available(e, ctx.equipment)
        and is_safe(e, ctx.injured)
        # Exercises not planned by default still come in as favourites or for variety.
        and (e.planned or e.id in ctx.favorites or not favorites_first)
    ]
    want = PREFERRED_DIFFICULTY[ctx.experience]

    def fav(e: Exercise) -> bool:
        return (e.id not in ctx.favorites) if favorites_first else (e.id in ctx.favorites)

    def pick(candidates: list[Exercise], core) -> Exercise:
        best = min(core(e) for e in candidates)
        tier = sorted(
            (e for e in candidates if core(e) == best),
            key=lambda e: (abs(e.difficulty - want), e.name),
        )
        return tier[rotation % len(tier)]

    by_pattern = [e for e in ok if e.pattern in slot.patterns]
    if by_pattern:
        return pick(
            by_pattern,
            lambda e: (
                slot.patterns.index(e.pattern),
                e.kind != slot.kind,
                fav(e),
                loading_rank(e, ctx.equipment),
            ),
        )
    by_muscle = [e for e in ok if set(e.primary) & set(slot.muscles)]
    if by_muscle:
        return pick(
            by_muscle,
            lambda e: (
                e.kind != slot.kind,
                -len(set(e.primary) & set(slot.muscles)),
                fav(e),
                loading_rank(e, ctx.equipment),
            ),
        )
    return None


def build_session(
    template: SessionTemplate,
    ctx: PlanContext,
    library: list[Exercise],
    deload: bool,
    *,
    rotation: int = 0,
) -> tuple[list[PlannedExercise], list[str]]:
    exercises: list[PlannedExercise] = []
    notes: list[str] = []
    used: set[str] = set()
    rir = RIR_BY_EXPERIENCE[ctx.experience]
    slots = list(template.slots)
    # More exercises than the template: extra accessories for the session's muscles.
    if ctx.exercises_per_session and ctx.exercises_per_session > len(slots):
        muscles = list(dict.fromkeys(m for sl in template.slots for m in sl.muscles))
        for i in range(ctx.exercises_per_session - len(slots)):
            m = muscles[i % len(muscles)] if muscles else None
            if m:
                slots.append(Slot(MUSCLE_PATTERNS[m], "accessory", (m,), 2))
    favorite_budget = (
        round(min(len(slots), ctx.exercises_per_session or len(slots)) * ctx.favorite_share / 100)
        if ctx.favorite_share is not None
        else None
    )

    for slot in slots:
        if favorite_budget is None:  # the default: a favourite always wins its slot
            ex = choose_exercise(slot, ctx, library, used)
        else:
            ex = choose_exercise(slot, ctx, library, used) if favorite_budget > 0 else None
            if ex is not None and ex.id in ctx.favorites:
                favorite_budget -= 1
            else:  # this slot is for something else, which changes every few weeks
                ex = choose_exercise(
                    slot, ctx, library, used, favorites_first=False, rotation=rotation
                )
        if ex is None:
            if slot in template.slots:
                notes.append(
                    f"No safe {slot.patterns[0].replace('_', ' ')} exercise at this gym; skipped."
                )
            continue
        used.add(ex.id)
        reps, rest = prescribe(slot.kind, template.style, ctx.goal)
        sets = ctx.sets_per_exercise or (
            slot.sets + (1 if slot.kind == "main" and ctx.experience == "advanced" else 0)
        )
        exercises.append(
            PlannedExercise(
                exercise_id=ex.id,
                name=ex.name,
                kind=slot.kind,
                primary=ex.primary,
                secondary=ex.secondary,
                sets=max(1, ceil(sets / 2)) if deload else sets,
                reps=reps,
                rir=min(rir + 2, LIGHT_RIR) if deload else rir,
                rest_seconds=rest,
            )
        )
    # Fewer exercises than the template: drop accessories from the end, then mains.
    if ctx.exercises_per_session:
        while len(exercises) > ctx.exercises_per_session:
            accessories = [i for i, e in enumerate(exercises) if e.kind != "main"]
            exercises.pop(accessories[-1] if accessories else -1)
    return exercises, notes


# ---------------------------------------------------------------- volume, recovery, time


def cap_session_volume(exercises: list[PlannedExercise]) -> None:
    """No muscle gets more than 10 hard sets in one session: take sets off the
    biggest accessory for that muscle first (never below 1)."""
    for _ in range(200):
        over = [
            m
            for m, s in session_primary_sets(exercises).items()
            if s > MAX_SETS_PER_MUSCLE_PER_SESSION
        ]
        if not over:
            return
        options = [
            (e.kind == "main", -e.sets, -i, i)
            for i, e in enumerate(exercises)
            if over[0] in e.primary and e.sets > 1
        ]
        if not options:
            return
        exercises[min(options)[-1]].sets -= 1


def lighten(exercises: list[PlannedExercise], yesterday: frozenset[str]) -> list[str]:
    """Exercises for muscles trained hard yesterday become light (2 easy sets).
    Returns their names."""
    names = []
    for e in exercises:
        if set(e.primary) & yesterday and not e.light:
            e.light, e.sets, e.rir = True, min(e.sets, LIGHT_MAX_SETS), LIGHT_RIR
            names.append(e.name)
    return names


def trim_to_minutes(
    exercises: list[PlannedExercise], minutes: int, *, keep_count: bool = False
) -> list[PlannedExercise]:
    """Fit a session into `minutes`: cut accessories from the end (least important
    last), then trim main-lift sets. With `keep_count` (you chose how many exercises),
    only sets are cut, down to 2 each, and every exercise stays. Returns a new list."""
    out = [replace(e) for e in exercises]
    while out and estimate_minutes(out) > minutes:
        if keep_count:
            trimmable = [i for i, e in enumerate(out) if e.sets > MIN_SETS_WHEN_SHORT]
            if not trimmable:
                break
            # Accessories first, the biggest first, from the end.
            i = min(trimmable, key=lambda i: (out[i].kind == "main", -out[i].sets, -i))
            out[i].sets -= 1
            continue
        accessories = [i for i, e in enumerate(out) if e.kind != "main"]
        if accessories:
            i = accessories[-1]
            if out[i].sets > MIN_SETS_WHEN_SHORT:
                out[i].sets -= 1
            else:
                out.pop(i)
            continue
        mains = [i for i, e in enumerate(out) if e.sets > MIN_SETS_WHEN_SHORT]
        if mains:
            out[mains[-1]].sets -= 1
        elif len(out) > 1:
            out.pop()
        else:
            out[0].sets = max(1, out[0].sets - 1)
            if out[0].sets == 1:
                break
    return out


# ---------------------------------------------------------------- the cycle


def _majors(t: SessionTemplate) -> frozenset[str]:
    return frozenset(m for s in t.slots if s.kind == "main" for m in s.muscles) | (
        frozenset(t.focus) & MAJOR_MUSCLES
    )


class Rounds:
    """Where you are in your split. A round is one pass through all its sessions."""

    def __init__(self, cycle: list[SessionTemplate]) -> None:
        self.cycle = cycle
        self.keys = [t.key for t in cycle]
        self.done: list[str] = []

    def record(self, key: str) -> None:
        if key not in self.keys:
            return  # a freestyle session doesn't move the split along
        if key in self.done:  # doing one again: the round moves on
            self.done = []
        self.done.append(key)
        if set(self.done) >= set(self.keys):
            self.done = []

    def owed(self) -> list[SessionTemplate]:
        """Sessions still to do this round, in split order."""
        return [t for t in self.cycle if t.key not in self.done]

    def next_for(self, yesterday: frozenset[str]) -> SessionTemplate:
        """The next session, unless its big muscles were trained hard yesterday and
        another owed session isn't; then that one goes first."""
        owed = self.owed()
        for t in owed:
            if not (_majors(t) & yesterday):
                return t
        return owed[0]


def schedule(
    ctx: PlanContext,
    cycle: list[SessionTemplate],
    library: list[Exercise],
    *,
    start: date,
    days: int,
    today: date,
    started_on: date,
    trained: dict[date, Trained] | None = None,
    overrides: dict[date, Override] | None = None,
    templates: dict[str, SessionTemplate] | None = None,
    run_down: bool = False,
) -> list[DayPlan]:
    """Plan `days` days from `start`. Days before today show what you trained (or
    nothing); today and later continue your split from there.

    `trained` holds every day you trained since the split started (history before
    `start` still decides where you are in the cycle). `templates` resolves a swap to
    a session by key. `run_down` makes the current week a deload."""
    trained = trained or {}
    overrides = overrides or {}
    templates = templates or {t.key: t for t in cycle}
    by_key = {t.key: t for t in cycle}
    end = start + timedelta(days=days)
    train_days, forced_rest = apply_consecutive_limit(ctx.training_days, ctx.experience)

    rounds = Rounds(cycle)
    for d in sorted(trained):
        if d < today:
            rounds.record(trained[d].session_key)

    out: list[DayPlan] = []
    yesterday: frozenset[str] = frozenset()
    first = min(start, today)
    d = first
    while d < end:
        index = week_index(d, started_on)
        deload = is_deload_week(index, ctx.experience) or (
            run_down and monday_of(d) == monday_of(today)
        )
        if d < today or d in trained:  # history
            t = trained.get(d)
            if t is None:
                day = DayPlan(d, "rest")
            else:
                day = DayPlan(
                    d,
                    "done",
                    session_key=t.session_key,
                    session_name=t.session_name,
                    focus=t.focus,
                    exercises=[replace(e) for e in t.exercises],
                    deload=deload,
                )
                if d >= today:
                    rounds.record(t.session_key)
            yesterday = hard_muscles(day.exercises)
        else:
            day = _plan_one(
                d,
                ctx,
                library,
                rounds,
                by_key,
                templates,
                overrides.get(d),
                train_days,
                forced_rest,
                yesterday,
                deload,
                index,
            )
            yesterday = hard_muscles(day.exercises) if day.status == "planned" else frozenset()
        if d >= start:
            out.append(day)
        d += timedelta(days=1)
    return out


def _plan_one(
    d: date,
    ctx: PlanContext,
    library: list[Exercise],
    rounds: Rounds,
    by_key: dict[str, SessionTemplate],
    templates: dict[str, SessionTemplate],
    override: Override | None,
    train_days: list[int],
    forced_rest: list[int],
    yesterday: frozenset[str],
    deload: bool,
    index: int,
) -> DayPlan:
    chosen = False
    if override and override.action == "skip":
        return DayPlan(d, "skipped", notes=["Skipped. Your next session waits for your next day."])
    if override and override.action == "swap":
        t = (
            templates.get(override.session_key or "")
            if override.session_key
            else _freestyle(override.muscles)
        )
        chosen = t is not None
    if not chosen:
        if d.weekday() not in train_days:
            notes = (
                [
                    f"Rest day: more than {MAX_CONSECUTIVE_DAYS[ctx.experience]} training days "
                    "in a row slows recovery."
                ]
                if d.weekday() in forced_rest
                else []
            )
            return DayPlan(d, "rest", notes=notes)
        t = rounds.next_for(yesterday)
    assert t is not None
    if t.key in by_key:
        rounds.record(t.key)

    exercises, notes = build_session(t, ctx, library, deload, rotation=index // ROTATE_EVERY_WEEKS)
    cap_session_volume(exercises)
    clash = hard_muscles(exercises) & yesterday
    if clash and chosen:
        notes.append("You trained some of these muscles yesterday. Go easier if they're sore.")
    elif clash:
        names = lighten(exercises, yesterday)
        notes.append("Trained yesterday, so kept light today: " + ", ".join(names) + ".")
    exercises = trim_to_minutes(
        exercises, ctx.session_minutes, keep_count=ctx.exercises_per_session is not None
    )
    if deload:
        notes.insert(
            0, "Deload: fewer sets and easier effort, so you recover and come back stronger."
        )
    return DayPlan(
        d,
        "planned",
        session_key=t.key,
        session_name=t.name,
        focus=t.focus,
        exercises=exercises,
        notes=notes,
        swapped=chosen,
        deload=deload,
    )


def _freestyle(muscles: tuple[str, ...]) -> SessionTemplate | None:
    from app.engine.splits import template_from_muscles

    return template_from_muscles("freestyle", "Your pick", list(muscles)) if muscles else None


# ---------------------------------------------------------------- checking


def check_days(
    days: list[DayPlan],
    ctx: PlanContext,
    library: dict[str, Exercise],
    previous_hard: frozenset[str] = frozenset(),
) -> list[str]:
    """Every rule the planner promises for the days it planned. Returns the
    violations (empty = valid). Used by the tests, and to check the coach's changes."""
    problems: list[str] = []
    yesterday = previous_hard
    run = longest = 0
    keep_count = ctx.exercises_per_session is not None
    for d in days:
        hard = hard_muscles(d.exercises) if d.status in ("planned", "done") else frozenset()
        if d.status == "planned" and not d.swapped and hard & yesterday:
            problems.append(f"{d.date}: {sorted(hard & yesterday)} trained hard two days in a row")
        yesterday = hard
        run = run + 1 if d.status in ("planned", "done") else 0
        longest = max(longest, run)
        if d.status != "planned":
            continue
        if d.minutes > ctx.session_minutes and not (
            keep_count and all(e.sets <= MIN_SETS_WHEN_SHORT for e in d.exercises)
        ):
            problems.append(f"{d.date}: {d.minutes} min exceeds {ctx.session_minutes}")
        for m, s in session_primary_sets(d.exercises).items():
            if s > MAX_SETS_PER_MUSCLE_PER_SESSION:
                problems.append(f"{d.date}: {s} sets for {m} in one session")
        for e in d.exercises:
            ex = library[e.exercise_id]
            if not is_available(ex, ctx.equipment):
                problems.append(f"{d.date}: {e.exercise_id} needs equipment you don't have")
            if not is_safe(ex, ctx.injured):
                problems.append(f"{d.date}: {e.exercise_id} loads an injured area")
            if e.exercise_id in ctx.hidden:
                problems.append(f"{d.date}: {e.exercise_id} is hidden")
            if e.light and (e.sets > LIGHT_MAX_SETS or e.rir < LIGHT_RIR):
                problems.append(f"{d.date}: {e.exercise_id} marked light but isn't")
    if longest > MAX_CONSECUTIVE_DAYS[ctx.experience]:
        problems.append(f"{longest} training days in a row")
    return problems
