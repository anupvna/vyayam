"""Changes from real use: edit today's workout, your own exercises, gym time, and plan
preferences."""

from app.library import builtin_library
from tests.conftest import UserFactory
from tests.test_training_api import MONDAY, PROFILE, _ready, _set, _today

LIB = builtin_library()
TUESDAY, SUNDAY = "2026-11-17", "2026-11-15"


async def _ids(client, day: str = MONDAY) -> list[str]:
    return [e["exercise_id"] for e in (await _today(client, day))["exercises"]]


async def _change(client, op: str, exercise_id: str, with_id: str | None = None, day=MONDAY):
    body = {"today": MONDAY, "op": op, "exercise_id": exercise_id}
    if with_id:
        body["with_id"] = with_id
    return await client.post(f"/api/plan/days/{day}/exercises", json=body)


def _other(ids: list[str], like: str) -> str:
    """A library exercise for the same pattern that isn't in today's workout."""
    pattern = LIB[like].pattern
    return next(e.id for e in LIB.values() if e.pattern == pattern and e.id not in ids)


# ---------------------------------------------------------------- editing today


async def test_replace_an_exercise_for_today(make_user: UserFactory) -> None:
    me = await make_user("a@example.com")
    await _ready(me)
    ids = await _ids(me)
    old = ids[1]
    new = _other(ids, old)
    resp = await _change(me, "replace", old, new)
    assert resp.status_code == 200, resp.text
    assert resp.json()["edited"]
    after = await _ids(me)
    assert after[1] == new and old not in after  # same place in the workout
    # Log the one you actually did; the target and history follow it.
    assert (await me.post("/api/logs", json=_set(new, 40, 10))).status_code == 201
    row = next(e for e in (await _today(me))["exercises"] if e["exercise_id"] == new)
    assert len(row["logged"]) == 1
    # Other days keep the plan.
    week = (await me.get(f"/api/plan/week?today={MONDAY}")).json()
    assert not any(d["edited"] for d in week["days"] if d["date"] != MONDAY)


async def test_remove_add_and_reset(make_user: UserFactory) -> None:
    me = await make_user("a@example.com")
    await _ready(me)
    ids = await _ids(me)
    assert (await _change(me, "remove", ids[-1])).status_code == 200
    extra = next(e.id for e in LIB.values() if e.id not in ids and not e.loads)
    assert (await _change(me, "add", extra)).status_code == 200
    after = await _ids(me)
    assert ids[-1] not in after and after[-1] == extra
    added = (await _today(me))["exercises"][-1]
    assert added["target"]["reps"] > 0
    resp = await me.delete(f"/api/plan/days/{MONDAY}/exercises?today={MONDAY}")
    assert resp.status_code == 200 and not resp.json()["edited"]
    assert await _ids(me) == ids


async def test_edits_are_checked(make_user: UserFactory) -> None:
    me = await make_user("a@example.com")
    await _ready(me)
    ids = await _ids(me)
    assert (await _change(me, "remove", "not_planned_today")).status_code == 422
    assert (await _change(me, "add", ids[0])).status_code == 422  # already there
    assert (await _change(me, "add", "made_up")).status_code == 422
    assert (await _change(me, "replace", ids[0])).status_code == 422  # needs with_id
    assert (await _change(me, "remove", ids[0], day=TUESDAY)).status_code == 409  # rest day
    assert (await _change(me, "remove", ids[0], day=SUNDAY)).status_code == 409  # past
    # Sets already logged: undo them first.
    await me.post("/api/logs", json=_set(ids[0], 60, 8))
    assert (await _change(me, "remove", ids[0])).status_code == 409


async def test_cant_swap_in_something_that_loads_an_injury(make_user: UserFactory) -> None:
    me = await make_user("a@example.com")
    await me.put("/api/profile", json=PROFILE | {"injury_areas": ["knee"]})
    await me.post("/api/gyms", json={"name": "Gym", "equipment": ["barbell", "dumbbells"]})
    await me.put("/api/plan/split", json={"split_id": "full_body", "today": MONDAY})
    ids = await _ids(me)
    risky = next(e.id for e in LIB.values() if "knee" in e.loads and e.id not in ids)
    assert (await _change(me, "add", risky)).status_code == 422


async def test_skipping_the_day_clears_its_edits(make_user: UserFactory) -> None:
    me = await make_user("a@example.com")
    await _ready(me)
    ids = await _ids(me)
    await _change(me, "remove", ids[-1])
    await me.post(f"/api/plan/days/{MONDAY}/skip", json={"today": MONDAY})
    await me.delete(f"/api/plan/days/{MONDAY}")
    assert await _ids(me) == ids


# ---------------------------------------------------------------- your own exercises


async def test_custom_exercise_works_like_any_other(make_user: UserFactory) -> None:
    me = await make_user("a@example.com")
    await _ready(me)
    resp = await me.post(
        "/api/exercises/custom",
        json={"name": "  Rope  row ", "muscle": "upper_back", "equipment": "cable"},
    )
    assert resp.status_code == 201, resp.text
    custom = resp.json()
    assert custom["name"] == "Rope row" and custom["custom"] and custom["available"]
    assert any(e["id"] == custom["id"] for e in (await me.get("/api/exercises")).json())
    # Swap it in, log it, and it gets a target and a load like any other.
    ids = await _ids(me)
    assert (await _change(me, "replace", ids[1], custom["id"])).status_code == 200
    await me.post("/api/logs", json=_set(custom["id"], 50, 12))
    row = next(e for e in (await _today(me))["exercises"] if e["exercise_id"] == custom["id"])
    assert row["load"] == "machine_upper" and len(row["logged"]) == 1
    assert (await me.get(f"/api/exercises/{custom['id']}")).status_code == 200
    # Never planned on its own, even as a favourite.
    await me.put(f"/api/exercises/{custom['id']}/preference", json={"preference": "favorite"})
    week = (await me.get(f"/api/plan/week?today={MONDAY}")).json()
    other_days = [d for d in week["days"] if d["date"] != MONDAY]
    assert all(custom["id"] not in [e["exercise_id"] for e in d["exercises"]] for d in other_days)
    # Progress pages and the coach handle it too.
    for path in ("volume", "calendar", "recovery", "summary", "exercises"):
        resp = await me.get(f"/api/stats/{path}?today={MONDAY}")
        assert resp.status_code == 200, (path, resp.text)
    names = [e["name"] for e in (await me.get(f"/api/stats/exercises?today={MONDAY}")).json()]
    assert "Rope row" in names
    reply = await me.post("/api/coach/messages", json={"text": "How am I doing?", "today": MONDAY})
    assert reply.status_code == 200, reply.text
    # Logged, so it can't be deleted (that would orphan your history).
    assert (await me.delete(f"/api/exercises/custom/{custom['id']}")).status_code == 409


async def test_custom_exercises_are_private_and_checked(make_user: UserFactory) -> None:
    me = await make_user("a@example.com")
    you = await make_user("b@example.com")
    await _ready(me)
    await _ready(you)
    bad = {"name": "Thing", "muscle": "wings", "equipment": "cable"}
    assert (await me.post("/api/exercises/custom", json=bad)).status_code == 422
    dupe = {"name": LIB["back_squat"].name.upper(), "muscle": "quads", "equipment": "barbell"}
    assert (await me.post("/api/exercises/custom", json=dupe)).status_code == 409
    mine = (
        await me.post(
            "/api/exercises/custom",
            json={"name": "Band thing", "muscle": "side_delts", "equipment": "other"},
        )
    ).json()
    theirs = await you.get("/api/exercises")
    assert all(e["id"] != mine["id"] for e in theirs.json())
    assert (await you.get(f"/api/exercises/{mine['id']}")).status_code == 404
    assert (await you.post("/api/logs", json=_set(mine["id"], 0, 10))).status_code == 422
    assert (await you.delete(f"/api/exercises/custom/{mine['id']}")).status_code == 404
    # Not logged yet: it can go.
    assert (await me.delete(f"/api/exercises/custom/{mine['id']}")).status_code == 204


# ---------------------------------------------------------------- the library


def test_new_exercises_wait_to_be_chosen() -> None:
    """Additions are in the library (and the 'something new' rotation) but don't
    replace anything in existing plans."""
    extra = [e for e in LIB.values() if not e.planned]
    assert len(extra) >= 20
    assert all(e.kind == "accessory" for e in extra)  # cables and single-purpose machines
    assert "prone" in LIB["lying_leg_curl"].name.lower()
    assert "low row" in LIB["seated_cable_row"].name.lower()  # findable by its gym name


# ---------------------------------------------------------------- time at the gym


async def test_check_in_and_out(make_user: UserFactory) -> None:
    me = await make_user("a@example.com")
    await _ready(me)
    start = "2026-11-16T18:02:00-05:00"
    resp = await me.put(f"/api/training/visits/{MONDAY}", json={"started_at": start})
    assert resp.status_code == 200 and resp.json()["minutes"] is None
    assert (await _today(me))["visit"]["started_at"].startswith("2026-11-16T23:02")
    body = {"started_at": start, "ended_at": "2026-11-16T19:17:30-05:00"}
    resp = await me.put(f"/api/training/visits/{MONDAY}", json=body)
    assert resp.json()["minutes"] == 76
    resend = await me.put(f"/api/training/visits/{MONDAY}", json=body)  # offline replay
    assert resend.json()["minutes"] == 76
    other = await make_user("b@example.com")
    await _ready(other)
    assert (await _today(other))["visit"] is None


async def test_bad_visits_are_rejected(make_user: UserFactory) -> None:
    me = await make_user("a@example.com")
    await _ready(me)
    url = f"/api/training/visits/{MONDAY}"
    backwards = {"started_at": "2026-11-16T18:00:00Z", "ended_at": "2026-11-16T17:00:00Z"}
    too_long = {"started_at": "2026-11-16T08:00:00Z", "ended_at": "2026-11-16T20:00:00Z"}
    no_zone = {"started_at": "2026-11-16T18:00:00"}
    wrong_day = {"started_at": "2026-11-10T18:00:00Z"}
    for body in (backwards, too_long, no_zone, wrong_day):
        assert (await me.put(url, json=body)).status_code == 422, body
    assert (await me.delete(url)).status_code == 204


# ---------------------------------------------------------------- plan preferences


async def test_plan_preferences(make_user: UserFactory) -> None:
    me = await make_user("a@example.com")
    await _ready(me)
    prefs = (await me.get("/api/plan/preferences")).json()
    assert prefs == {"exercises_per_session": None, "favorite_share": None}
    default = len(await _ids(me))
    resp = await me.put("/api/plan/preferences", json={"exercises_per_session": 3})
    assert resp.status_code == 200
    assert len(await _ids(me)) == 3 < default
    bad = {"exercises_per_session": 30, "favorite_share": 120}
    assert (await me.put("/api/plan/preferences", json=bad)).status_code == 422
    resp = await me.put("/api/plan/preferences", json={"favorite_share": 60})
    assert resp.json() == {"exercises_per_session": None, "favorite_share": 60}
    assert len(await _ids(me)) == default


async def test_alternatives_for_the_whole_day(make_user: UserFactory) -> None:
    me = await make_user("a@example.com")
    await _ready(me)
    ids = await _ids(me)
    resp = await me.get(f"/api/exercises/for-day/{MONDAY}?today={MONDAY}")
    assert resp.status_code == 200
    options = resp.json()
    assert list(options) == ids
    for ex_id, alts in options.items():
        assert alts and len(alts) <= 8
        assert not {a["id"] for a in alts} & set(ids)  # nothing already in the workout
        assert LIB[alts[0]["id"]].pattern == LIB[ex_id].pattern  # same movement first
    detail = (await me.get(f"/api/exercises/{ids[0]}")).json()
    assert 3 < len(detail["alternatives"]) <= 8  # the full list, not just three
