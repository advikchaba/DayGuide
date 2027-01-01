"""Reports: task, timing and reward summaries over rolling windows."""

from __future__ import annotations

from datetime import date, datetime, time, timedelta, timezone
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import Date, cast, func
from sqlalchemy.orm import Session

from ..auth import get_current_profile
from ..config import settings
from ..database import get_db
from ..economy import today
from ..models import (
    DuelTaskCompletion,
    PerfectDay,
    Profile,
    Proof,
    Routine,
    Task,
    TaskCompletion,
)

router = APIRouter(tags=["reports"])

PeriodKey = Literal["3d", "week", "month"]

# ``month`` is a rolling 30-day window, matching the "last month" label.
PERIODS: dict[str, tuple[int, str]] = {
    "3d": (3, "Last 3 days"),
    "week": (7, "Weekly"),
    "month": (30, "Last month"),
}


def _date_range(start: date, end: date) -> list[date]:
    return [start + timedelta(days=offset) for offset in range((end - start).days + 1)]


def _summarize(completions: list[TaskCompletion], perfect_days: list[PerfectDay]) -> dict:
    tasks = len(completions)
    on_time = sum(1 for completion in completions if completion.on_time)
    coins = sum(completion.coins_awarded for completion in completions) + sum(
        perfect.coins_awarded for perfect in perfect_days
    )
    elo = sum(completion.elo_awarded for completion in completions) + sum(
        perfect.elo_awarded for perfect in perfect_days
    )
    active_days = len(
        {completion.done_on for completion in completions}
        | {perfect.done_on for perfect in perfect_days}
    )
    average_delta = (
        round(sum(completion.time_delta_minutes for completion in completions) / tasks, 1)
        if tasks
        else 0.0
    )
    return {
        "tasks_completed": tasks,
        "tasks_on_time": on_time,
        "tasks_late": tasks - on_time,
        "on_time_rate": round((on_time / tasks) * 100, 1) if tasks else 0.0,
        "perfect_routines": len(perfect_days),
        "active_days": active_days,
        "coins_earned": coins,
        "elo_earned": elo,
        "average_delta_minutes": average_delta,
    }


def _daily_rows(
    start: date,
    end: date,
    completions: list[TaskCompletion],
    perfect_days: list[PerfectDay],
) -> list[dict]:
    rows = {
        day: {
            "date": day.isoformat(),
            "label": f"{day.strftime('%b')} {day.day}",
            "weekday": day.strftime("%a"),
            "tasks": 0,
            "on_time": 0,
            "late": 0,
            "perfect": 0,
            "coins": 0,
            "elo": 0,
        }
        for day in _date_range(start, end)
    }

    for completion in completions:
        row = rows.get(completion.done_on)
        if row is None:
            continue
        row["tasks"] += 1
        row["on_time"] += 1 if completion.on_time else 0
        row["late"] += 0 if completion.on_time else 1
        row["coins"] += completion.coins_awarded
        row["elo"] += completion.elo_awarded

    for perfect in perfect_days:
        row = rows.get(perfect.done_on)
        if row is None:
            continue
        row["perfect"] += 1
        row["coins"] += perfect.coins_awarded
        row["elo"] += perfect.elo_awarded

    for row in rows.values():
        row["on_time_rate"] = (
            round((row["on_time"] / row["tasks"]) * 100, 1) if row["tasks"] else 0.0
        )
    return list(rows.values())


def _best_day(daily: list[dict]) -> dict | None:
    active = [row for row in daily if row["tasks"] or row["perfect"]]
    if not active:
        return None
    best = max(
        reversed(active),
        key=lambda row: (row["tasks"], row["perfect"], row["coins"], row["elo"]),
    )
    return {
        key: best[key]
        for key in ("date", "label", "weekday", "tasks", "on_time", "perfect", "coins", "elo")
    }


def _routine_rows(
    routines: list[Routine],
    completions: list[TaskCompletion],
    perfect_days: list[PerfectDay],
) -> list[dict]:
    by_routine = {
        routine.id: {
            "id": routine.id,
            "name": routine.name,
            "tasks_completed": 0,
            "tasks_on_time": 0,
            "perfect_routines": 0,
            "coins_earned": 0,
            "elo_earned": 0,
        }
        for routine in routines
    }
    task_to_routine = {
        task.id: routine.id for routine in routines for task in routine.tasks
    }

    for completion in completions:
        routine_id = task_to_routine.get(completion.task_id)
        row = by_routine.get(routine_id) if routine_id is not None else None
        if row is None:
            continue
        row["tasks_completed"] += 1
        row["tasks_on_time"] += 1 if completion.on_time else 0
        row["coins_earned"] += completion.coins_awarded
        row["elo_earned"] += completion.elo_awarded

    for perfect in perfect_days:
        row = by_routine.get(perfect.routine_id)
        if row is None:
            continue
        row["perfect_routines"] += 1
        row["coins_earned"] += perfect.coins_awarded
        row["elo_earned"] += perfect.elo_awarded

    for row in by_routine.values():
        row["on_time_rate"] = (
            round((row["tasks_on_time"] / row["tasks_completed"]) * 100, 1)
            if row["tasks_completed"]
            else 0.0
        )

    return sorted(
        by_routine.values(),
        key=lambda row: (-row["tasks_completed"], row["name"].lower()),
    )


def _period_rows(
    db: Session,
    profile: Profile,
    start: date,
    end: date,
) -> tuple[list[TaskCompletion], list[PerfectDay]]:
    completions = (
        db.query(TaskCompletion)
        .filter(
            TaskCompletion.user_id == profile.id,
            TaskCompletion.done_on >= start,
            TaskCompletion.done_on <= end,
        )
        .all()
    )
    perfect_days = (
        db.query(PerfectDay)
        .filter(
            PerfectDay.user_id == profile.id,
            PerfectDay.done_on >= start,
            PerfectDay.done_on <= end,
        )
        .all()
    )
    return completions, perfect_days


def build_report(
    db: Session,
    profile: Profile,
    period: PeriodKey = "week",
    local_date: date | None = None,
) -> dict:
    """Return a rolling report for the last 3, 7 or 30 local days."""
    days, label = PERIODS[period]
    end = local_date or today()
    start = end - timedelta(days=days - 1)
    previous_end = start - timedelta(days=1)
    previous_start = previous_end - timedelta(days=days - 1)

    completions, perfect_days = _period_rows(db, profile, start, end)
    previous_completions, previous_perfect_days = _period_rows(
        db, profile, previous_start, previous_end
    )

    routines = (
        db.query(Routine)
        .filter(Routine.user_id == profile.id)
        .order_by(Routine.created_at.asc())
        .all()
    )
    daily = _daily_rows(start, end, completions, perfect_days)

    return {
        "range": period,
        "label": label,
        "start": start.isoformat(),
        "end": end.isoformat(),
        "days": days,
        "summary": _summarize(completions, perfect_days),
        "previous": _summarize(previous_completions, previous_perfect_days),
        "daily": daily,
        "routines": _routine_rows(routines, completions, perfect_days),
        "best_day": _best_day(daily),
        "streak": profile.streak,
        "best_streak": profile.best_streak,
    }


def _day_expr(column):
    """Expression that yields the stored calendar day on both dialects.

    ``CAST(x AS DATE)`` returns the year as an integer on SQLite, so local dev
    needs ``date(x)`` instead. Postgres uses the proper DATE cast.
    """
    return func.date(column) if settings.is_sqlite else cast(column, Date)


def _calendar_key(value: object) -> date | None:
    """Normalise the grouped day key; SQLite returns ``cast(...)`` as text."""
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    if isinstance(value, str):
        try:
            return date.fromisoformat(value[:10])
        except ValueError:
            return None
    return None


@router.get("/reports/calendar")
def read_calendar(
    month: str | None = Query(default=None, description="YYYY-MM, defaults to the current month"),
    local_date: date | None = Query(default=None),
    profile: Profile = Depends(get_current_profile),
    db: Session = Depends(get_db),
) -> dict:
    """One month of history for the calendar page.

    Each day answers "did I use the app, did I finish a routine, and what did I
    earn". Days with no activity still come back so the grid is complete.
    """
    reference = local_date or today()
    if month:
        try:
            year_text, month_text = month.split("-")
            first = date(int(year_text), int(month_text), 1)
        except (ValueError, TypeError):
            raise HTTPException(status_code=400, detail="Use a month in the form YYYY-MM.") from None
    else:
        first = reference.replace(day=1)

    next_month = date(first.year + (1 if first.month == 12 else 0), 1 if first.month == 12 else first.month + 1, 1)
    last = next_month - timedelta(days=1)

    completions = (
        db.query(TaskCompletion, Routine.name)
        .join(Task, Task.id == TaskCompletion.task_id)
        .join(Routine, Routine.id == Task.routine_id)
        .filter(
            TaskCompletion.user_id == profile.id,
            TaskCompletion.done_on >= first,
            TaskCompletion.done_on <= last,
        )
        .all()
    )
    perfect_days = (
        db.query(PerfectDay, Routine.name)
        .join(Routine, Routine.id == PerfectDay.routine_id)
        .filter(
            PerfectDay.user_id == profile.id,
            PerfectDay.done_on >= first,
            PerfectDay.done_on <= last,
        )
        .all()
    )
    # ``cast(..., Date)`` groups on the stored calendar day and works on both
    # SQLite (local dev) and Postgres (production).
    proof_date = _day_expr(Proof.created_at)
    proof_days = (
        db.query(proof_date, func.count(Proof.id))
        .filter(
            Proof.user_id == profile.id,
            Proof.status == "approved",
            proof_date >= first,
            proof_date <= last,
        )
        .group_by(proof_date)
        .all()
    )
    duel_date = _day_expr(DuelTaskCompletion.completed_at)
    duel_days = (
        db.query(duel_date, func.count(DuelTaskCompletion.id))
        .filter(
            DuelTaskCompletion.user_id == profile.id,
            duel_date >= first,
            duel_date <= last,
        )
        .group_by(duel_date)
        .all()
    )

    days: dict[date, dict] = {}
    for offset in range((last - first).days + 1):
        day = first + timedelta(days=offset)
        days[day] = {
            "date": day.isoformat(),
            "day": day.day,
            "weekday": day.strftime("%a"),
            "iso_weekday": day.isoweekday(),
            "tasks": 0,
            "on_time": 0,
            "late": 0,
            "perfect": 0,
            "coins": 0,
            "elo": 0,
            "proofs": 0,
            "duel_tasks": 0,
            "active": False,
            "perfect_routines": [],
            "routine_tasks": {},
        }

    for completion, routine_name in completions:
        row = days.get(completion.done_on)
        if row is None:
            continue
        row["tasks"] += 1
        row["on_time"] += 1 if completion.on_time else 0
        row["late"] += 0 if completion.on_time else 1
        row["coins"] += completion.coins_awarded
        row["elo"] += completion.elo_awarded
        row["routine_tasks"][routine_name] = row["routine_tasks"].get(routine_name, 0) + 1

    for perfect, routine_name in perfect_days:
        row = days.get(perfect.done_on)
        if row is None:
            continue
        row["perfect"] += 1
        row["coins"] += perfect.coins_awarded
        row["elo"] += perfect.elo_awarded
        if routine_name not in row["perfect_routines"]:
            row["perfect_routines"].append(routine_name)

    for day_value, count in proof_days:
        row = days.get(_calendar_key(day_value))
        if row is not None:
            row["proofs"] += count

    for day_value, count in duel_days:
        row = days.get(_calendar_key(day_value))
        if row is not None:
            row["duel_tasks"] += count

    for row in days.values():
        row["active"] = bool(row["tasks"] or row["perfect"] or row["proofs"] or row["duel_tasks"])

    day_rows = list(days.values())
    active_days = [row for row in day_rows if row["active"]]
    return {
        "month": f"{first.year:04d}-{first.month:02d}",
        "label": first.strftime("%B %Y"),
        "start": first.isoformat(),
        "end": last.isoformat(),
        "first_weekday": first.isoweekday(),
        "days": day_rows,
        "summary": {
            "active_days": len(active_days),
            "tasks": sum(row["tasks"] for row in day_rows),
            "perfect_routines": sum(row["perfect"] for row in day_rows),
            "coins": sum(row["coins"] for row in day_rows),
            "elo": sum(row["elo"] for row in day_rows),
            "proofs": sum(row["proofs"] for row in day_rows),
            "duel_tasks": sum(row["duel_tasks"] for row in day_rows),
        },
    }


@router.get("/reports/heatmap")
def read_heatmap(
    local_date: date | None = Query(default=None),
    profile: Profile = Depends(get_current_profile),
    db: Session = Depends(get_db),
) -> dict:
    """Last 12 months of daily activity for the profile heatmap."""
    reference = local_date or today()
    month_index = reference.year * 12 + (reference.month - 1) - 11
    start = date(month_index // 12, month_index % 12 + 1, 1)
    start = start - timedelta(days=start.weekday())
    end = reference + timedelta(days=6 - reference.weekday())

    rows: list[dict] = []
    cursor = date(start.year, start.month, 1)
    while cursor <= end:
        month_data = read_calendar(
            month=f"{cursor.year:04d}-{cursor.month:02d}",
            local_date=reference,
            profile=profile,
            db=db,
        )
        rows.extend(month_data["days"])
        cursor = date(cursor.year + (1 if cursor.month == 12 else 0), 1 if cursor.month == 12 else cursor.month + 1, 1)

    days = [
        row
        for row in rows
        if start.isoformat() <= row["date"] <= end.isoformat()
    ]
    active = [row for row in days if row["active"]]
    return {
        "start": start.isoformat(),
        "end": end.isoformat(),
        "today": reference.isoformat(),
        "days": days,
        "summary": {
            "active_days": len(active),
            "tasks": sum(row["tasks"] for row in days),
            "perfect_routines": sum(row["perfect"] for row in days),
            "coins": sum(row["coins"] for row in days),
        },
        "note": "All activity data uses your local dates.",
    }


@router.get("/reports")
def read_report(
    period: PeriodKey = Query(default="week", alias="range"),
    local_date: date | None = Query(default=None),
    profile: Profile = Depends(get_current_profile),
    db: Session = Depends(get_db),
) -> dict:
    return build_report(db, profile, period, local_date)
