"""Planner tests.

Example tests pin down specific behaviour. Property tests generate thousands of
random (but valid) people, gyms, injuries, splits, history, skips and swaps, and
assert that `check_days` finds zero rule violations in every generated schedule,
and that days you trained never change.
"""

import os
from datetime import date, timedelta

from hypothesis import HealthCheck, given, settings
from hypothesis import strategies as st

from app.catalog import BODY_PART_IDS, EQUIPMENT_IDS, PRESETS
from app.engine.planner import (
    Override,
    PlanContext,
    Trained,
    apply_consecutive_limit,
    check_days,
    estimate_minutes,
    hard_muscles,
    schedule,
    trim_to_minutes,
)
from app.engine.splits import (
    MUSCLE_PATTERNS,
    SPLITS,
    TEMPLATES,
    recommend_split,
    template_from_muscles,
    template_with_extras,
)
from app.library import load_library

LIB = load_library()
EXERCISES = list(LIB.values())
FULL = frozenset(EQUIPMENT_IDS)
HOME = frozenset(next(p for p in PRESETS if p.id == "home").equipment)
MONDAY = date(2026, 11, 16)


def cycle(split_id: str):
    return [TEMPLATES[k] for k in SPLITS[split_id].cycle]


def ctx(**over) -> PlanContext:
    base = dict(
        experience="intermediate",
        goal="muscle_gain",
        training_days=(0, 2, 4),
        session_minutes=60,
        equipment=FULL,
    )
    return PlanContext(**(base | over))


def week(c: PlanContext, split, *, week_index: int = 0, today: date = MONDAY, **kw):
    """Monday to Sunday. `split` is a split id or a list of sessions."""
    cyc = cycle(split) if isinstance(split, str) else split
    return schedule(
        c,
        cyc,
        EXERCISES,
        start=MONDAY,
        days=7,
        today=today,
        started_on=MONDAY - timedelta(weeks=week_index),
        **kw,
    )


def planned(days):
    return [d for d in days if d.status == "planned"]


def did(day: date, split_id: str, key: str, c: PlanContext | None = None) -> Trained:
    """A day trained: the session as the planner would have built it."""
    t = TEMPLATES[key]
    plan = planned(
        schedule(
            c or ctx(),
            [t],
            EXERCISES,
            start=day,
            days=1,
            today=day,
            started_on=day,
            overrides={day: Override("swap", session_key=key)},
        )
    )
    return Trained(day, key, t.name, t.focus, tuple(plan[0].exercises))


# ---------------------------------------------------------------- split choice


def test_recommendations() -> None:
    assert recommend_split([0, 3], "beginner", "fat_loss")[0] == "full_body"
    assert recommend_split([0, 2, 4], "intermediate", "muscle_gain")[0] == "full_body"
    assert recommend_split([0, 1, 2], "intermediate", "muscle_gain")[0] == "ppl"
    assert recommend_split([0, 1, 3, 4], "intermediate", "muscle_gain")[0] == "upper_lower"
    assert recommend_split([0, 1, 3, 4], "advanced", "strength")[0] == "phul"
    assert recommend_split([0, 1, 2, 3, 4], "intermediate", "fat_loss")[0] == "ulppl"
    assert recommend_split([0, 1, 2, 3, 4, 5], "advanced", "muscle_gain")[0] == "ppl"
    for days in ([0], [0, 2, 4], [0, 1, 2, 3, 4, 5]):
        assert recommend_split(days, "beginner", "strength")[1]  # always explained


def test_every_split_uses_real_templates() -> None:
    for s in SPLITS.values():
        assert s.cycle and all(k in TEMPLATES for k in s.cycle)


# ---------------------------------------------------------------- the schedule


def test_full_body_three_days() -> None:
    w = week(ctx(), "full_body")
    assert [d.session_name for d in planned(w)] == ["Full body A", "Full body B", "Full body A"]
    assert [d.date.weekday() for d in planned(w)] == [0, 2, 4]
    assert check_days(w, ctx(), LIB) == []


def test_the_cycle_continues_from_what_you_trained() -> None:
    # Upper/lower has 4 sessions. Last week you did three of them, so this week
    # starts with the fourth, then a new round.
    c = ctx()
    last = MONDAY - timedelta(days=7)
    history = {
        last: did(last, "upper_lower", "upper_a"),
        last + timedelta(days=2): did(last + timedelta(days=2), "upper_lower", "lower_a"),
        last + timedelta(days=4): did(last + timedelta(days=4), "upper_lower", "upper_b"),
    }
    w = week(c, "upper_lower", week_index=1, trained=history)
    assert [d.session_key for d in planned(w)] == ["lower_b", "upper_a", "lower_a"]


def test_days_you_trained_never_change() -> None:
    """The bug that started this: you did Upper A on Saturday, and on Sunday changing
    the day to Pull turned Saturday into Legs. Saturday is history: it stays."""
    c = ctx(training_days=(1, 3, 4, 5, 6))
    sat, sun = MONDAY + timedelta(days=5), MONDAY + timedelta(days=6)
    history = {sat: did(sat, "ulppl", "upper_a")}
    before = week(c, "ulppl", today=sun, trained=history)
    after = week(
        c,
        "ulppl",
        today=sun,
        trained=history,
        overrides={sun: Override("swap", session_key="pull")},
    )
    for w in (before, after):
        assert w[5].status == "done" and w[5].session_key == "upper_a"
        assert [e.exercise_id for e in w[5].exercises] == [
            e.exercise_id for e in history[sat].exercises
        ]
    assert after[6].session_key == "pull" and after[6].swapped


def test_past_days_without_training_are_just_rest() -> None:
    w = week(ctx(), "full_body", today=MONDAY + timedelta(days=3))
    assert [d.status for d in w[:3]] == ["rest", "rest", "rest"]  # nothing logged
    assert planned(w)[0].session_name == "Full body A"  # the split waits for you


def test_swap_counts_and_the_session_you_were_due_comes_next() -> None:
    c = ctx(training_days=(0, 2, 4))
    w = week(c, "ppl", overrides={MONDAY: Override("swap", session_key="legs")})
    assert w[0].session_key == "legs" and w[0].swapped
    assert [d.session_key for d in planned(w)[1:]] == ["push", "pull"]


def test_skipped_session_waits_for_the_next_day() -> None:
    c = ctx(training_days=(0, 2, 4))
    w = week(c, "ppl", overrides={MONDAY: Override("skip")})
    assert w[0].status == "skipped"
    assert [d.session_key for d in planned(w)] == ["push", "pull"]  # never crammed
    assert [d.date.weekday() for d in planned(w)] == [2, 4]


def test_training_on_a_rest_day_when_you_choose_to() -> None:
    tue = MONDAY + timedelta(days=1)
    w = week(ctx(), "full_body", today=tue, overrides={tue: Override("swap", session_key="full_b")})
    assert w[1].status == "planned" and w[1].session_key == "full_b"
    assert planned(w)[1].session_key == "full_a"  # Wednesday: the next one owed


def test_next_session_avoids_yesterdays_muscles_when_it_can() -> None:
    # Legs yesterday (Sunday): Monday's owed Lower A is pushed back for Upper A.
    c = ctx(training_days=(0, 2, 4, 6))
    sun = MONDAY - timedelta(days=1)
    history = {sun: did(sun, "upper_lower", "lower_b")}
    w = week(c, "upper_lower", trained=history, week_index=1)
    assert w[0].session_key == "upper_a"


def test_main_lifts_come_first_and_get_compound_prescriptions() -> None:
    day = planned(week(ctx(goal="strength"), "full_body"))[0]
    assert day.exercises[0].kind == "main"
    assert day.exercises[0].reps == (3, 5)  # strength goal: heavy main lifts
    accessory = next(e for e in day.exercises if e.kind == "accessory")
    assert accessory.reps == (10, 15)


def test_home_gym_only_uses_home_equipment() -> None:
    c = ctx(equipment=HOME, training_days=(0, 1, 3, 4))
    w = week(c, "upper_lower")
    assert check_days(w, c, LIB) == []
    assert all(len(d.exercises) >= 4 for d in planned(w))


def test_injury_keeps_loaded_exercises_out() -> None:
    c = ctx(injured=frozenset({"knee", "lower_back"}))
    for d in planned(week(c, "full_body")):
        for e in d.exercises:
            assert not set(LIB[e.exercise_id].loads) & {"knee", "lower_back"}


def test_favorites_are_picked_when_they_fit_the_slot() -> None:
    # A favorite main lift takes the main-lift slot...
    c = ctx(favorites=frozenset({"dumbbell_bench_press"}))
    press = planned(week(c, "full_body"))[0].exercises[1]
    assert press.exercise_id == "dumbbell_bench_press"
    # ...and a favorite accessory takes an accessory slot, without replacing the
    # day's heavy main lift.
    c = ctx(favorites=frozenset({"incline_dumbbell_press"}), training_days=(0, 2, 4))
    push = planned(week(c, "ppl"))[0]
    assert push.exercises[0].kind == "main" and push.exercises[0].exercise_id == "bench_press"
    assert "incline_dumbbell_press" in [e.exercise_id for e in push.exercises]


def test_exercises_per_session_fewer_keeps_main_lifts() -> None:
    default = planned(week(ctx(), "full_body"))[0]
    short = planned(week(ctx(exercises_per_session=3), "full_body"))[0]
    assert len(short.exercises) == 3 < len(default.exercises)
    mains = [e.exercise_id for e in default.exercises if e.kind == "main"]
    assert [e.exercise_id for e in short.exercises][: len(mains)] == mains[:3]


def test_exercises_you_ask_for_are_what_you_get() -> None:
    """More exercises than fit the time: sets are cut (to 2), never exercises."""
    for n in (8, 9, 10):
        tight = planned(week(ctx(session_minutes=30, exercises_per_session=n), "upper_lower"))
        for d in tight:
            assert len(d.exercises) == n
            assert all(e.sets >= 1 for e in d.exercises)
    roomy = planned(week(ctx(session_minutes=120, exercises_per_session=9), "upper_lower"))[0]
    assert len({e.exercise_id for e in roomy.exercises}) == 9  # no repeats


def test_sets_per_exercise() -> None:
    day = planned(week(ctx(sets_per_exercise=4, session_minutes=120), "full_body"))[0]
    assert {e.sets for e in day.exercises if not e.light} == {4}


def test_favorite_share_mixes_favourites_and_others() -> None:
    favs = frozenset(
        {"dumbbell_bench_press", "lat_pulldown", "cable_lateral_raise", "hammer_curl"}
    ) & set(LIB)
    assert len(favs) >= 3
    always = planned(week(ctx(favorites=favs), "upper_lower"))[0]
    some = planned(week(ctx(favorites=favs, favorite_share=0), "upper_lower"))[0]
    assert {e.exercise_id for e in always.exercises} & favs
    assert not {e.exercise_id for e in some.exercises} & favs  # 0%: none of them


def test_other_exercises_rotate_every_four_weeks() -> None:
    c = ctx(favorite_share=50)

    def first(i: int) -> list[str]:
        return [e.exercise_id for e in planned(week(c, "upper_lower", week_index=i))[0].exercises]

    assert first(0) == first(1) == first(3)  # stable within a 4-week block
    assert first(4) != first(0)  # then something changes


def test_default_plan_is_unchanged_without_preferences() -> None:
    a = planned(week(ctx(), "full_body", week_index=4))
    b = planned(week(ctx(), "full_body", week_index=0))
    first = [[e.exercise_id for e in d.exercises] for d in a]
    assert first == [[e.exercise_id for e in d.exercises] for d in b]


def test_hidden_exercises_are_never_planned() -> None:
    c = ctx(hidden=frozenset({"barbell_bench_press", "bench_press", "dumbbell_bench_press"}))
    assert all(
        e.exercise_id not in c.hidden for d in planned(week(c, "full_body")) for e in d.exercises
    )


def test_beginners_get_a_forced_rest_after_four_days_in_a_row() -> None:
    kept, dropped = apply_consecutive_limit((0, 1, 2, 3, 4, 5), "beginner")
    assert dropped == [4] and kept == [0, 1, 2, 3, 5]
    c = ctx(experience="beginner", training_days=(0, 1, 2, 3, 4, 5))
    w = week(c, "ppl")
    assert w[4].status == "rest" and any("Rest day" in n for n in w[4].notes)


def test_deload_halves_sets_and_eases_effort() -> None:
    c = ctx()
    normal = planned(week(c, "full_body", week_index=0))[0].exercises[0]
    deload_week = week(c, "full_body", week_index=4)  # every 5th week for intermediates
    first = planned(deload_week)[0]
    assert first.deload
    assert first.exercises[0].sets < normal.sets and first.exercises[0].rir > normal.rir


def test_back_to_back_full_body_days_are_made_light_not_hard() -> None:
    c = ctx(training_days=(0, 1))
    w = week(c, "full_body")
    assert any(e.light for e in w[1].exercises)
    assert not (hard_muscles(w[0].exercises) & hard_muscles(w[1].exercises))
    assert check_days(w, c, LIB) == []


def test_a_session_you_picked_is_left_as_you_picked_it() -> None:
    """Choosing Pull the day after Upper A no longer quietly cuts it to 2 exercises."""
    c = ctx(training_days=(0, 1, 2, 3, 4, 5, 6))
    tue = MONDAY + timedelta(days=1)
    history = {MONDAY: did(MONDAY, "ulppl", "upper_a")}
    auto = week(c, "ulppl", today=tue, trained=history)
    picked = week(
        c,
        "ulppl",
        today=tue,
        trained=history,
        overrides={tue: Override("swap", session_key="pull")},
    )
    pull = picked[1]
    assert pull.session_key == "pull" and not any(e.light for e in pull.exercises)
    assert len(pull.exercises) >= 5
    assert any("yesterday" in n for n in pull.notes)
    assert auto[1].session_key != "upper_a"


def test_sessions_with_added_muscles() -> None:
    push_abs = template_with_extras(TEMPLATES["push"], "custom_0", "Push + abs", ["abs", "chest"])
    assert push_abs.slots[: len(TEMPLATES["push"].slots)] == TEMPLATES["push"].slots
    assert [s.muscles for s in push_abs.slots[len(TEMPLATES["push"].slots) :]] == [("abs",)]
    day = planned(week(ctx(session_minutes=120), [push_abs]))[0]
    assert any(LIB[e.exercise_id].pattern == "core" for e in day.exercises)


def test_a_long_custom_split_rotates_through_every_day() -> None:
    names = ["Chest", "Back", "Legs", "Shoulders", "Biceps", "Triceps", "Abs", "Calves"]
    muscles = ["chest", "lats", "quads", "side_delts", "biceps", "triceps", "abs", "calves"]
    cyc = [
        template_from_muscles(f"custom_{i}", n, [m])
        for i, (n, m) in enumerate(zip(names, muscles, strict=True))
    ]
    c = ctx(training_days=(0, 1, 2, 3, 4, 5))
    history: dict[date, Trained] = {}
    seen = []
    day = MONDAY
    for _ in range(10):
        w = schedule(
            c, cyc, EXERCISES, start=day, days=1, today=day, started_on=MONDAY, trained=history
        )
        d = w[0]
        if d.status == "planned":
            seen.append(d.session_name)
            history[day] = Trained(day, d.session_key, d.session_name, d.focus, tuple(d.exercises))
        day += timedelta(days=1)
    assert seen[:8] == names  # in order, one per training day, all eight


# ---------------------------------------------------------------- time


def test_time_boxed_session_keeps_main_lifts() -> None:
    day = planned(week(ctx(session_minutes=90), "upper_lower"))[0]
    short = trim_to_minutes(day.exercises, 35)
    assert estimate_minutes(short) <= 35
    mains = [e.exercise_id for e in day.exercises if e.kind == "main"]
    assert [e.exercise_id for e in short if e.kind == "main"] == mains
    assert len(short) < len(day.exercises)


@given(minutes=st.integers(min_value=20, max_value=120))
def test_trim_always_fits(minutes: int) -> None:
    day = planned(week(ctx(session_minutes=120), "upper_lower"))[0]
    assert estimate_minutes(trim_to_minutes(day.exercises, minutes)) <= minutes


def test_freestyle_swap_builds_a_session_for_chosen_muscles() -> None:
    o = Override("swap", muscles=("chest", "biceps"))
    day = week(ctx(), "full_body", overrides={MONDAY: o})[0]
    assert day.session_name == "Your pick"
    assert {"chest", "biceps"} <= {m for e in day.exercises for m in e.primary}


def test_template_from_muscles_covers_every_muscle() -> None:
    for m in MUSCLE_PATTERNS:
        t = template_from_muscles("x", "X", [m])
        assert t.slots and all(m in s.muscles for s in t.slots)


# ---------------------------------------------------------------- properties

SPLIT_IDS = sorted(SPLITS)
MUSCLES = sorted(MUSCLE_PATTERNS)


# CI checks 3,000 generated schedules per run. For a thorough run, raise it:
#   PLANNER_EXAMPLES=25000 pytest tests/test_planner.py -k no_generated
PLANNER_EXAMPLES = int(os.environ.get("PLANNER_EXAMPLES", "3000"))


@st.composite
def scenarios(draw):
    experience = draw(st.sampled_from(["beginner", "intermediate", "advanced"]))
    days = tuple(sorted(draw(st.sets(st.integers(0, 6), min_size=1, max_size=6))))
    gym = draw(
        st.one_of(
            st.sampled_from([FULL, HOME] + [frozenset(p.equipment) for p in PRESETS]),
            st.frozensets(st.sampled_from(sorted(EQUIPMENT_IDS))),
        )
    )
    c = PlanContext(
        experience=experience,
        goal=draw(st.sampled_from(["fat_loss", "muscle_gain", "recomposition", "strength"])),
        training_days=days,
        session_minutes=draw(st.sampled_from([20, 30, 35, 45, 60, 75, 90, 120])),
        equipment=gym,
        injured=draw(st.frozensets(st.sampled_from(sorted(BODY_PART_IDS)), max_size=3)),
        favorites=draw(st.frozensets(st.sampled_from(sorted(LIB)), max_size=6)),
        hidden=draw(st.frozensets(st.sampled_from(sorted(LIB)), max_size=8)),
        exercises_per_session=draw(st.one_of(st.none(), st.integers(3, 10))),
        favorite_share=draw(st.one_of(st.none(), st.integers(0, 100))),
        sets_per_exercise=draw(st.one_of(st.none(), st.integers(1, 6))),
    )
    if draw(st.booleans()):
        cyc = cycle(draw(st.sampled_from(SPLIT_IDS)))
    elif draw(st.booleans()):  # your own split: 1-10 sessions of 1-4 muscles each
        cyc = [
            template_from_muscles(
                f"custom_{i}",
                f"Day {i}",
                draw(st.lists(st.sampled_from(MUSCLES), min_size=1, max_size=4, unique=True)),
            )
            for i in range(draw(st.integers(1, 10)))
        ]
    else:  # a ready-made split with muscles added to its sessions
        base = cycle(draw(st.sampled_from(SPLIT_IDS)))
        cyc = [
            template_with_extras(
                t, f"custom_{i}", t.name, draw(st.lists(st.sampled_from(MUSCLES), max_size=2))
            )
            for i, t in enumerate(base)
        ]
    today = MONDAY + timedelta(days=draw(st.integers(0, 6)))
    # History: some days before today were trained, with sessions from the split.
    trained = {}
    for back in draw(st.sets(st.integers(1, 13), max_size=6)):
        d = today - timedelta(days=back)
        t = draw(st.sampled_from(cyc))
        exercises = draw(st.lists(st.sampled_from(EXERCISES), max_size=4, unique=True))
        trained[d] = Trained(
            d,
            t.key,
            t.name,
            t.focus,
            tuple(PlannedExercise_like(e) for e in exercises),
        )
    overrides = {}
    for offset in draw(st.sets(st.integers(0, 6), max_size=3)):
        d = today + timedelta(days=offset)
        if draw(st.booleans()):
            overrides[d] = Override("skip")
        elif draw(st.booleans()):
            overrides[d] = Override("swap", session_key=draw(st.sampled_from([t.key for t in cyc])))
        else:
            overrides[d] = Override(
                "swap",
                muscles=tuple(
                    draw(st.lists(st.sampled_from(MUSCLES), min_size=1, max_size=3, unique=True))
                ),
            )
    started_on = MONDAY - timedelta(weeks=draw(st.integers(0, 20)))
    return c, cyc, trained, overrides, today, started_on


def PlannedExercise_like(e):  # noqa: N802 - a logged exercise, as history stores it
    from app.engine.planner import PlannedExercise

    return PlannedExercise(e.id, e.name, e.kind, e.primary, e.secondary, 3, (8, 12), 2, 90)


@settings(
    max_examples=PLANNER_EXAMPLES, deadline=None, suppress_health_check=[HealthCheck.too_slow]
)
@given(scenarios())
def test_no_generated_schedule_ever_breaks_a_rule(scenario) -> None:
    """The headline property: across thousands of random people, gyms, injuries,
    splits, history, skips and swaps, every rule holds, and history never moves."""
    c, cyc, trained, overrides, today, started_on = scenario
    start = today - timedelta(days=7)
    days = schedule(
        c,
        cyc,
        EXERCISES,
        start=start,
        days=21,
        today=today,
        started_on=started_on,
        trained=trained,
        overrides=overrides,
    )
    assert len(days) == 21
    previous = trained.get(start - timedelta(days=1))
    previous_hard = hard_muscles(previous.exercises) if previous else frozenset()
    assert check_days(days, c, LIB, previous_hard) == [] or _only_history_runs(days, c)
    for d in days:
        if d.date < today:  # history: exactly what was trained, or nothing
            t = trained.get(d.date)
            assert (d.status, d.session_key) == (("done", t.session_key) if t else ("rest", None))
        elif d.status == "planned" and not d.swapped:
            assert d.date.weekday() in c.training_days  # only your own days
            if c.exercises_per_session is not None:
                # As many as you asked for, unless the gym can't fill them.
                assert len(d.exercises) <= c.exercises_per_session


def _only_history_runs(days, c) -> bool:
    """History can hold more days in a row than the plan would choose; that's yours.
    Every other rule must still hold."""
    problems = check_days(days, c, LIB)
    return all("training days in a row" in p or "two days in a row" in p for p in problems) and all(
        _clash_involves_history(days, p) for p in problems if "two days in a row" in p
    )


def _clash_involves_history(days, problem: str) -> bool:
    day = date.fromisoformat(problem.split(":")[0])
    prev = next(d for d in days if d.date == day - timedelta(days=1))
    return prev.status == "done"


@settings(max_examples=300, deadline=None)
@given(scenarios())
def test_planning_is_deterministic(scenario) -> None:
    c, cyc, trained, overrides, today, started_on = scenario
    kw = dict(
        start=today,
        days=14,
        today=today,
        started_on=started_on,
        trained=trained,
        overrides=overrides,
    )
    a = schedule(c, cyc, EXERCISES, **kw)
    b = schedule(c, cyc, EXERCISES, **kw)
    assert [(d.session_key, [(e.exercise_id, e.sets) for e in d.exercises]) for d in a] == [
        (d.session_key, [(e.exercise_id, e.sets) for e in d.exercises]) for d in b
    ]


@settings(max_examples=300, deadline=None)
@given(scenarios())
def test_changing_today_never_changes_the_past(scenario) -> None:
    """Whatever you do today (skip, swap, nothing), every earlier day reads the same."""
    c, cyc, trained, _, today, started_on = scenario
    start = today - timedelta(days=13)
    base = schedule(
        c, cyc, EXERCISES, start=start, days=14, today=today, started_on=started_on, trained=trained
    )
    for o in (Override("skip"), Override("swap", session_key=cyc[-1].key)):
        changed = schedule(
            c,
            cyc,
            EXERCISES,
            start=start,
            days=14,
            today=today,
            started_on=started_on,
            trained=trained,
            overrides={today: o},
        )
        assert [(d.status, d.session_key) for d in changed[:-1]] == [
            (d.status, d.session_key) for d in base[:-1]
        ]
