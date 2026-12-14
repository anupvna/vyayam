from datetime import date

from tests.conftest import UserFactory

MONDAY = "2026-11-16"
PROFILE = {
    "birth_year": date.today().year - 24,
    "sex": "male",
    "height_cm": 178,
    "weight_kg": 80,
    "experience": "intermediate",
    "goal": "muscle_gain",
    "training_days": [0, 2, 4],
    "session_minutes": 60,
    "injury_areas": [],
}
FULL_GYM = [
    "barbell",
    "dumbbells",
    "squat_rack",
    "flat_bench",
    "adjustable_bench",
    "pull_up_bar",
    "cable_station",
    "lat_pulldown",
    "leg_press",
    "leg_curl",
    "leg_extension",
]


async def _ready(client, split: str = "ppl", **profile) -> None:
    await client.put("/api/profile", json=PROFILE | profile)
    await client.post("/api/gyms", json={"name": "Gym", "equipment": FULL_GYM})
    resp = await client.put("/api/plan/split", json={"split_id": split, "today": MONDAY})
    assert resp.status_code == 200, resp.text


async def test_splits_need_a_profile_then_recommend(make_user: UserFactory) -> None:
    me = await make_user("a@example.com")
    assert (await me.get("/api/plan/splits")).status_code == 404
    await me.put("/api/profile", json=PROFILE)
    body = (await me.get("/api/plan/splits")).json()
    assert body["recommended"] == "full_body" and body["reason"]
    assert body["current"] is None
    ids = {s["id"] for s in body["splits"]}
    assert {"full_body", "upper_lower", "ppl", "bro", "arnold", "chest_back_legs"} <= ids
    bro = next(s for s in body["splits"] if s["id"] == "bro")
    assert bro["fit_note"]  # built for 5 days, user trains 3


async def test_week_follows_the_split(make_user: UserFactory) -> None:
    me = await make_user("a@example.com")
    await _ready(me, "ppl")
    week = (await me.get(f"/api/plan/week?today={MONDAY}")).json()
    assert [d["session_name"] for d in week["days"] if d["status"] == "planned"] == [
        "Push",
        "Pull",
        "Legs",
    ]
    assert [d["status"] for d in week["days"]] == [
        "planned",
        "rest",
        "planned",
        "rest",
        "planned",
        "rest",
        "rest",
    ]
    assert week["split"]["id"] == "ppl"


async def test_week_needs_a_split(make_user: UserFactory) -> None:
    me = await make_user("a@example.com")
    await me.put("/api/profile", json=PROFILE)
    assert (await me.get(f"/api/plan/week?today={MONDAY}")).status_code == 404


async def test_today_and_time_boxed_today(make_user: UserFactory) -> None:
    me = await make_user("a@example.com")
    await _ready(me, "ppl", session_minutes=90)
    full = (await me.get(f"/api/plan/today?today={MONDAY}")).json()
    assert full["status"] == "planned" and full["exercises"]
    short = (await me.get(f"/api/plan/today?today={MONDAY}&minutes=30")).json()
    assert short["minutes"] <= 30 < full["minutes"] or full["minutes"] <= 30
    assert short["exercises"][0]["exercise_id"] == full["exercises"][0]["exercise_id"]
    rest = (await me.get("/api/plan/today?today=2026-11-17")).json()
    assert rest["status"] == "rest" and rest["exercises"] == []


async def test_skip_moves_the_session_and_restore_undoes_it(make_user: UserFactory) -> None:
    me = await make_user("a@example.com")
    await _ready(me, "ppl")
    resp = await me.post(f"/api/plan/days/{MONDAY}/skip", json={"today": MONDAY})
    assert resp.status_code == 200
    week = resp.json()
    assert week["days"][0]["status"] == "skipped"
    planned = [d for d in week["days"] if d["status"] == "planned"]
    assert len(planned) == 2  # no cramming two sessions into one day
    assert planned[0]["session_name"] == "Push"  # the session waits for the next day

    assert (await me.delete(f"/api/plan/days/{MONDAY}")).status_code == 204
    week = (await me.get(f"/api/plan/week?today={MONDAY}")).json()
    assert week["days"][0]["session_name"] == "Push"


async def test_swap_to_another_session_and_freestyle(make_user: UserFactory) -> None:
    me = await make_user("a@example.com")
    await _ready(me, "ppl")
    week = (
        await me.post(
            f"/api/plan/days/{MONDAY}/swap", json={"session_key": "legs", "today": MONDAY}
        )
    ).json()
    assert week["days"][0]["session_name"] == "Legs" and week["days"][0]["swapped"]
    later = sorted(d["session_name"] for d in week["days"][1:] if d["status"] == "planned")
    assert later == ["Pull", "Push"]

    week = (
        await me.post(
            f"/api/plan/days/{MONDAY}/swap", json={"muscles": ["chest", "biceps"], "today": MONDAY}
        )
    ).json()
    assert week["days"][0]["session_name"] == "Your pick"


async def test_bad_swaps_and_rest_days_are_rejected(make_user: UserFactory) -> None:
    me = await make_user("a@example.com")
    await _ready(me, "ppl")
    tuesday = "2026-11-17"
    assert (
        await me.post(f"/api/plan/days/{tuesday}/skip", json={"today": MONDAY})
    ).status_code == 409
    assert (
        await me.post(
            f"/api/plan/days/{MONDAY}/swap", json={"session_key": "arms", "today": MONDAY}
        )
    ).status_code == 422
    assert (
        await me.post(f"/api/plan/days/{MONDAY}/swap", json={"today": MONDAY})
    ).status_code == 422
    assert (
        await me.post(
            f"/api/plan/days/{MONDAY}/swap", json={"muscles": ["spleen"], "today": MONDAY}
        )
    ).status_code == 422
    assert (
        await me.post("/api/plan/days/2026-11-02/skip", json={"today": MONDAY})
    ).status_code == 409  # a past week


async def test_custom_split(make_user: UserFactory) -> None:
    me = await make_user("a@example.com")
    await me.put("/api/profile", json=PROFILE)
    await me.post("/api/gyms", json={"name": "Gym", "equipment": FULL_GYM})
    custom = [
        {"name": "Chest and biceps", "muscles": ["chest", "biceps"]},
        {"name": "Back and triceps", "muscles": ["lats", "upper_back", "triceps"]},
        {"name": "Legs", "muscles": ["quads", "hamstrings", "glutes", "calves"]},
    ]
    resp = await me.put(
        "/api/plan/split", json={"split_id": "custom", "custom_sessions": custom, "today": MONDAY}
    )
    assert resp.status_code == 200
    week = (await me.get(f"/api/plan/week?today={MONDAY}")).json()
    assert [d["session_name"] for d in week["days"] if d["status"] == "planned"] == [
        "Chest and biceps",
        "Back and triceps",
        "Legs",
    ]
    bad = await me.put("/api/plan/split", json={"split_id": "custom", "today": MONDAY})
    assert bad.status_code == 422
    unknown = await me.put("/api/plan/split", json={"split_id": "yolo", "today": MONDAY})
    assert unknown.status_code == 422


async def test_changing_split_clears_future_changes(make_user: UserFactory) -> None:
    me = await make_user("a@example.com")
    await _ready(me, "ppl")
    await me.post(f"/api/plan/days/{MONDAY}/skip", json={"today": MONDAY})
    await me.put("/api/plan/split", json={"split_id": "full_body", "today": MONDAY})
    week = (await me.get(f"/api/plan/week?today={MONDAY}")).json()
    assert week["days"][0]["status"] == "planned"


async def test_plan_requires_csrf_for_changes(make_user: UserFactory) -> None:
    me = await make_user("a@example.com")
    await _ready(me, "ppl")
    del me.headers["X-CSRF-Token"]
    assert (
        await me.post(f"/api/plan/days/{MONDAY}/skip", json={"today": MONDAY})
    ).status_code == 403


async def test_plans_are_private(make_user: UserFactory) -> None:
    alice = await make_user("alice@example.com")
    bob = await make_user("bob@example.com")
    await _ready(alice, "ppl")
    await _ready(bob, "ppl")
    await alice.post(f"/api/plan/days/{MONDAY}/skip", json={"today": MONDAY})
    bob_week = (await bob.get(f"/api/plan/week?today={MONDAY}")).json()
    assert bob_week["days"][0]["status"] == "planned"  # Alice's skip isn't Bob's
    await bob.delete(f"/api/plan/days/{MONDAY}")  # Bob can't undo Alice's skip either
    alice_week = (await alice.get(f"/api/plan/week?today={MONDAY}")).json()
    assert alice_week["days"][0]["status"] == "skipped"


async def test_splits_preview_other_days(make_user: UserFactory) -> None:
    client = await make_user("a@example.com")
    await _ready(client)
    five = (await client.get("/api/plan/splits?days=0,1,2,3,4")).json()
    assert five["recommended"] == "ulppl"
    ul = next(s for s in five["splits"] if s["id"] == "upper_lower")
    assert ul["fit_note"]  # built for 4 days, you picked 5
    assert (await client.get("/api/plan/splits?days=0,9")).status_code == 422
    assert (await client.get("/api/plan/splits?days=x")).status_code == 422


def _log(exercise_id: str, day: str, weight: float = 20, reps: int = 10) -> dict:
    import uuid

    return {
        "id": str(uuid.uuid4()),
        "day": day,
        "exercise_id": exercise_id,
        "set_index": 1,
        "weight_kg": weight,
        "reps": reps,
    }


async def test_a_day_you_trained_never_changes(make_user: UserFactory) -> None:
    """Train Saturday, then change Sunday: Saturday stays what you did."""
    me = await make_user("a@example.com")
    await _ready(me, "ulppl", training_days=[1, 3, 4, 5, 6])
    sat, sun = "2026-11-21", "2026-11-22"
    saturday = (await me.get(f"/api/plan/today?today={sat}")).json()
    await me.post("/api/logs", json=_log(saturday["exercises"][0]["exercise_id"], sat))
    resp = await me.post(f"/api/plan/days/{sun}/swap", json={"session_key": "pull", "today": sun})
    assert resp.status_code == 200, resp.text
    days = {d["date"]: d for d in resp.json()["days"]}
    assert days[sat]["status"] == "done"
    assert days[sat]["session_name"] == saturday["session_name"]
    assert [e["exercise_id"] for e in days[sat]["exercises"]] == [
        e["exercise_id"] for e in saturday["exercises"]
    ]
    assert days[sun]["session_key"] == "pull"
    # A started day can't be swapped or skipped any more; its exercises can be edited.
    again = await me.post(f"/api/plan/days/{sat}/skip", json={"today": sat})
    assert again.status_code == 409
    # Changing preferences later doesn't rewrite it either.
    await me.put("/api/plan/preferences", json={"exercises_per_session": 3})
    week = (await me.get(f"/api/plan/week?today={sun}")).json()
    sat_now = next(d for d in week["days"] if d["date"] == sat)
    assert len(sat_now["exercises"]) == len(saturday["exercises"])


async def test_undoing_every_set_opens_the_day_again(make_user: UserFactory) -> None:
    me = await make_user("a@example.com")
    await _ready(me)
    day = (await me.get(f"/api/plan/today?today={MONDAY}")).json()
    s = _log(day["exercises"][0]["exercise_id"], MONDAY)
    await me.post("/api/logs", json=s)
    assert (await me.get(f"/api/plan/today?today={MONDAY}")).json()["status"] == "done"
    # Fix the set's numbers.
    edited = await me.put(f"/api/logs/{s['id']}", json={"weight_kg": 22.5, "reps": 8})
    assert edited.status_code == 200 and edited.json()["weight_kg"] == 22.5
    assert (await me.delete(f"/api/logs/{s['id']}")).status_code == 204
    assert (await me.get(f"/api/plan/today?today={MONDAY}")).json()["status"] == "planned"
    assert (
        await me.post(f"/api/plan/days/{MONDAY}/skip", json={"today": MONDAY})
    ).status_code == 200


async def test_the_split_continues_from_what_you_did(make_user: UserFactory) -> None:
    """Missed Wednesday: Friday is Pull (the one you were due), not Legs."""
    me = await make_user("a@example.com")
    await _ready(me)
    monday = (await me.get(f"/api/plan/today?today={MONDAY}")).json()
    assert monday["session_key"] == "push"
    await me.post("/api/logs", json=_log(monday["exercises"][0]["exercise_id"], MONDAY))
    friday = (await me.get("/api/plan/today?today=2026-11-20")).json()
    assert friday["session_key"] == "pull"
    upcoming = (await me.get("/api/plan/upcoming?today=2026-11-20&count=3")).json()
    assert [d["session_key"] for d in upcoming] == ["pull", "legs", "push"]


async def test_train_on_a_rest_day(make_user: UserFactory) -> None:
    me = await make_user("a@example.com")
    await _ready(me)
    tue = "2026-11-17"
    resp = await me.post(f"/api/plan/days/{tue}/swap", json={"session_key": "legs", "today": tue})
    assert resp.status_code == 200
    assert (await me.get(f"/api/plan/today?today={tue}")).json()["session_key"] == "legs"


async def test_your_own_split_with_added_muscles_and_extra_days(make_user: UserFactory) -> None:
    me = await make_user("a@example.com")
    await _ready(me)
    current = (await me.get("/api/plan/split")).json()
    assert [s["base"] for s in current["editable"]] == ["push", "pull", "legs"]
    sessions = current["editable"]
    sessions[0]["muscles"] = ["abs"]  # abs on push day
    sessions.append({"name": "Arms", "muscles": ["biceps", "triceps"]})  # a fourth day
    resp = await me.put(
        "/api/plan/split",
        json={"split_id": "custom", "custom_sessions": sessions, "today": MONDAY},
    )
    assert resp.status_code == 200, resp.text
    split = resp.json()
    assert [s["name"] for s in split["sessions"]] == ["Push", "Pull", "Legs", "Arms"]
    assert "abs" in split["sessions"][0]["focus"]
    again = (await me.get("/api/plan/split")).json()
    assert again["editable"][0] == {"name": "Push", "base": "push", "muscles": ["abs"]}
    bad = [{"name": "Nothing", "muscles": []}]
    resp = await me.put(
        "/api/plan/split", json={"split_id": "custom", "custom_sessions": bad, "today": MONDAY}
    )
    assert resp.status_code == 422
