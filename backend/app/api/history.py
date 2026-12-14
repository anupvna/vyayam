"""Your training history, for the Activity calendar: what you did each day (session,
sets, cardio, time at the gym), a month at a time, and one day in full.
"""

from collections import defaultdict
from datetime import date, datetime, timedelta

import asyncpg
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel

from app.api.activities import ActivityOut, _between, counts_as_cardio
from app.api.plan import _context, _cycle, _split, _trained
from app.auth.deps import CurrentUser, current_user, get_conn
from app.library import load_library

router = APIRouter(prefix="/history", tags=["history"])


class DaySummary(BaseModel):
    date: date
    session_key: str | None  # None: no lifting that day (cardio only)
    session_name: str | None
    focus: list[str]
    sets: int
    exercises: int
    cardio_minutes: int
    gym_minutes: int | None


class LoggedSetOut(BaseModel):
    weight_kg: float
    reps: int


class ExerciseDone(BaseModel):
    exercise_id: str
    name: str
    primary: list[str]
    sets: list[LoggedSetOut]


class DayDetail(DaySummary):
    started_at: datetime | None
    ended_at: datetime | None
    lifts: list[ExerciseDone]
    cardio: list[ActivityOut]


def _month(value: str) -> tuple[date, date]:
    try:
        first = datetime.strptime(value, "%Y-%m").date()
    except ValueError:
        raise HTTPException(422, "month must look like 2026-12") from None
    nxt = (first.replace(day=28) + timedelta(days=4)).replace(day=1)
    return first, nxt - timedelta(days=1)


async def _sessions(conn: asyncpg.Connection, user: CurrentUser, start: date, end: date):
    """Session per trained day. Days logged before sessions were written down are
    matched to your split (and saved) on the way."""
    if await conn.fetchval("SELECT 1 FROM user_splits WHERE user_id = $1", user.id):
        split_id, custom, _ = await _split(conn, user)
        await _trained(conn, user, start, _cycle(split_id, custom), await _context(conn, user))
    rows = await conn.fetch(
        """SELECT day, session_key, session_name, focus FROM trained_sessions
           WHERE user_id = $1 AND day BETWEEN $2 AND $3""",
        user.id,
        start,
        end,
    )
    return {r["day"]: r for r in rows}


async def _summaries(
    conn: asyncpg.Connection, user: CurrentUser, start: date, end: date
) -> list[DaySummary]:
    sessions = await _sessions(conn, user, start, end)
    lifts = await conn.fetch(
        """SELECT day, count(*) AS sets, count(DISTINCT exercise_id) AS exercises
           FROM set_logs WHERE user_id = $1 AND day BETWEEN $2 AND $3 GROUP BY day""",
        user.id,
        start,
        end,
    )
    cardio: dict[date, float] = defaultdict(float)
    for a in await conn.fetch(
        """SELECT day, activity, part, minutes FROM activity_logs
           WHERE user_id = $1 AND day BETWEEN $2 AND $3""",
        user.id,
        start,
        end,
    ):
        if counts_as_cardio(a["activity"], a["part"]):
            cardio[a["day"]] += float(a["minutes"])
    visits = {
        r["day"]: r
        for r in await conn.fetch(
            """SELECT day, started_at, ended_at FROM gym_visits
               WHERE user_id = $1 AND day BETWEEN $2 AND $3""",
            user.id,
            start,
            end,
        )
    }
    lifted = {r["day"]: r for r in lifts}
    out = []
    for day in sorted(set(lifted) | set(cardio) | set(visits)):
        s, lift, v = sessions.get(day), lifted.get(day), visits.get(day)
        out.append(
            DaySummary(
                date=day,
                session_key=s["session_key"] if s and lift else None,
                session_name=s["session_name"] if s and lift else None,
                focus=list(s["focus"]) if s and lift else [],
                sets=lift["sets"] if lift else 0,
                exercises=lift["exercises"] if lift else 0,
                cardio_minutes=round(cardio.get(day, 0)),
                gym_minutes=round((v["ended_at"] - v["started_at"]).total_seconds() / 60)
                if v and v["ended_at"]
                else None,
            )
        )
    return out


@router.get("/month", response_model=list[DaySummary])
async def month(
    month: str = Query(description="YYYY-MM"),
    user: CurrentUser = Depends(current_user),
    conn: asyncpg.Connection = Depends(get_conn),
) -> list[DaySummary]:
    """Every day of the month with something logged: lifting, cardio or gym time."""
    start, end = _month(month)
    return await _summaries(conn, user, start, end)


@router.get("/days/{day}", response_model=DayDetail)
async def day_detail(
    day: date,
    user: CurrentUser = Depends(current_user),
    conn: asyncpg.Connection = Depends(get_conn),
) -> DayDetail:
    """One day in full: every set of every exercise, cardio, and time at the gym."""
    found = await _summaries(conn, user, day, day)
    summary = (
        found[0]
        if found
        else DaySummary(
            date=day,
            session_key=None,
            session_name=None,
            focus=[],
            sets=0,
            exercises=0,
            cardio_minutes=0,
            gym_minutes=None,
        )
    )
    lib = load_library()
    by_ex: dict[str, list[LoggedSetOut]] = defaultdict(list)
    for r in await conn.fetch(
        """SELECT exercise_id, weight_kg, reps FROM set_logs WHERE user_id = $1 AND day = $2
           ORDER BY logged_at, id""",
        user.id,
        day,
    ):
        by_ex[r["exercise_id"]].append(LoggedSetOut(weight_kg=r["weight_kg"], reps=r["reps"]))
    visit = await conn.fetchrow(
        "SELECT started_at, ended_at FROM gym_visits WHERE user_id = $1 AND day = $2",
        user.id,
        day,
    )
    return DayDetail(
        **summary.model_dump(),
        started_at=visit["started_at"] if visit else None,
        ended_at=visit["ended_at"] if visit else None,
        lifts=[
            ExerciseDone(
                exercise_id=ex_id,
                name=lib[ex_id].name if ex_id in lib else "Deleted exercise",
                primary=list(lib[ex_id].primary) if ex_id in lib else [],
                sets=sets,
            )
            for ex_id, sets in by_ex.items()
        ],
        cardio=await _between(conn, user, day, day),
    )
