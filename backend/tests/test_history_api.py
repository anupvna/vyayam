import uuid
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


async def _ready(client) -> None:
    await client.put("/api/profile", json=PROFILE)
    await client.post(
        "/api/gyms",
        json={
            "name": "Gym",
            "equipment": [
                "barbell",
                "dumbbells",
                "squat_rack",
                "flat_bench",
                "cable_station",
                "lat_pulldown",
            ],
        },
    )
    await client.put("/api/plan/split", json={"split_id": "ppl", "today": MONDAY})


def _set(exercise_id: str, weight: float, reps: int, day: str = MONDAY) -> dict:
    return {
        "id": str(uuid.uuid4()),
        "day": day,
        "exercise_id": exercise_id,
        "set_index": 1,
        "weight_kg": weight,
        "reps": reps,
    }


async def test_calendar_shows_what_you_did(make_user: UserFactory) -> None:
    me = await make_user("a@example.com")
    await _ready(me)
    today = (await me.get(f"/api/plan/today?today={MONDAY}")).json()
    first = today["exercises"][0]["exercise_id"]
    await me.post("/api/logs", json=_set(first, 60, 8))
    await me.post("/api/logs", json=_set(first, 65, 6))
    await me.put(
        f"/api/training/visits/{MONDAY}",
        json={"started_at": "2026-11-16T08:00:00Z", "ended_at": "2026-11-16T09:10:00Z"},
    )
    await me.post(
        "/api/activities",
        json={
            "id": str(uuid.uuid4()),
            "day": "2026-11-17",
            "activity": "treadmill",
            "minutes": 20,
            "calories": 180,
        },
    )

    month = (await me.get("/api/history/month?month=2026-11")).json()
    assert [d["date"] for d in month] == [MONDAY, "2026-11-17"]
    assert month[0]["session_name"] == "Push" and month[0]["sets"] == 2
    assert month[0]["gym_minutes"] == 70
    assert month[1]["session_name"] is None and month[1]["cardio_minutes"] == 20

    day = (await me.get(f"/api/history/days/{MONDAY}")).json()
    assert day["lifts"][0]["exercise_id"] == first
    assert [s["weight_kg"] for s in day["lifts"][0]["sets"]] == [60, 65]
    cardio = (await me.get("/api/history/days/2026-11-17")).json()["cardio"]
    assert cardio[0]["minutes"] == 20 and cardio[0]["calories"] == 180

    empty = (await me.get("/api/history/days/2026-11-20")).json()
    assert empty["lifts"] == [] and empty["sets"] == 0
    assert (await me.get("/api/history/month?month=nope")).status_code == 422


async def test_history_is_private(make_user: UserFactory) -> None:
    me = await make_user("a@example.com")
    await _ready(me)
    today = (await me.get(f"/api/plan/today?today={MONDAY}")).json()
    await me.post("/api/logs", json=_set(today["exercises"][0]["exercise_id"], 60, 8))
    other = await make_user("b@example.com")
    assert (await other.get("/api/history/month?month=2026-11")).json() == []
