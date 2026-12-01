"""A metric's entries: typed in (manual) or derived on read from another source.

A derived metric stores no entries. Each source makes at most one entry per day:

- routine_step: each of the step's due days. Done counts, missed counts as nothing,
  and skipped days, paused days, days that aren't due and today (until it's done) are
  left out.
- routine: each day any of the routine's steps is due, by the share of due steps done
  (skipped ones left out); today only once every due step is done.
- block_time: minutes spent in the block (or in every block) on each day.
- task_count: tasks completed in the metric's owner on each day.
- event_time: minutes of timed events in the metric's owner on each day, up to today.

Derived entries are cached on the session until its next flush.
"""

from collections import defaultdict
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from uuid import UUID

from sqlalchemy import event, func, select
from sqlalchemy.orm import Session, object_session, selectinload

from app import clock
from app.models import (
    BlockInstance,
    BlockInstanceItem,
    BlockSchedule,
    Event,
    Metric,
    MetricEntry,
    Task,
)
from app.services.events import occurrences_between
from app.services.routines import due_days

# How far back event time is expanded: repeating events have no stored occurrences.
EVENT_LOOKBACK_DAYS = 730
_CACHE_KEY = "derived_metric_entries"


@dataclass(frozen=True)
class DerivedEntry:
    date: date
    value: float


# Both have a date and a value, which is all a target or chart needs.
type Entry = MetricEntry | DerivedEntry


@event.listens_for(Session, "after_flush")
def _forget_derived(session: Session, _context: object) -> None:
    session.info.pop(_CACHE_KEY, None)


def entries_of(metric: Metric) -> Sequence[Entry]:
    """The metric's entries in date order, then logging order."""
    if metric.source == "manual":
        return metric.entries
    session = object_session(metric)
    if session is None:
        return _derive(metric)
    cache: dict[tuple[UUID, str, str, date], list[DerivedEntry]] = session.info.setdefault(
        _CACHE_KEY, {}
    )
    key = (metric.id, metric.source, metric.aggregation, clock.today())
    if key not in cache:
        cache[key] = _derive(metric)
    return cache[key]


def _derive(metric: Metric) -> list[DerivedEntry]:
    derive: dict[str, Callable[[Metric], list[DerivedEntry]]] = {
        "routine_step": step_entries,
        "routine": routine_entries,
        "block_time": block_time_entries,
        "task_count": task_count_entries,
        "event_time": event_time_entries,
    }
    return derive[metric.source](metric)


def _done_value(metric: Metric) -> float:
    """A done day is worth 1 for a sum or count (days done) and 100 for an average, so the
    average reads as a completion rate from 0 to 100."""
    return 100.0 if metric.aggregation == "average" else 1.0


def _last_day(*archived: datetime | None) -> date:
    """Today, or the day the source was archived: no new days are added after it, and
    that day is treated like today (it counts only if it was done)."""
    last = clock.today()
    for archived_at in archived:
        if archived_at is not None:
            last = min(last, clock.local_date(archived_at))
    return last


def step_entries(metric: Metric) -> list[DerivedEntry]:
    """One entry per due day of the metric's routine step."""
    step = metric.routine_step
    assert step is not None
    routine = step.routine
    last = _last_day(step.archived_at, routine.archived_at)
    done_value = _done_value(metric)
    statuses = {log.date: log.status for log in step.logs}
    entries: list[DerivedEntry] = []
    for day in due_days(routine, step, step.starts_on, last):
        status = statuses.get(day)
        if status == "done":
            entries.append(DerivedEntry(day, done_value))
        elif status is None and day < last:
            entries.append(DerivedEntry(day, 0.0))
    return entries


def routine_entries(metric: Metric) -> list[DerivedEntry]:
    """One entry per day any of the routine's steps was due: the share of due steps done
    (an average), or 1 when every one was done (a sum or count)."""
    routine = metric.routine
    assert routine is not None
    routine_last = _last_day(routine.archived_at)
    due: dict[date, int] = defaultdict(int)
    done: dict[date, int] = defaultdict(int)
    for step in routine.steps:
        last = min(routine_last, _last_day(step.archived_at))
        statuses = {log.date: log.status for log in step.logs}
        for day in due_days(routine, step, step.starts_on, last):
            status = statuses.get(day)
            if status == "skipped":
                continue
            due[day] += 1
            done[day] += status == "done"

    average = metric.aggregation == "average"
    entries: list[DerivedEntry] = []
    for day in sorted(due):
        all_done = done[day] == due[day]
        if day >= routine_last and not all_done:
            continue  # today, until it's finished
        if average:
            entries.append(DerivedEntry(day, 100.0 * done[day] / due[day]))
        else:
            entries.append(DerivedEntry(day, 1.0 if all_done else 0.0))
    return entries


def block_time_entries(metric: Metric) -> list[DerivedEntry]:
    """Minutes spent in the block, or in every block, per day."""
    session = _session(metric)
    query = (
        select(BlockInstance.occurrence_date, func.sum(BlockInstanceItem.actual_seconds_spent))
        .join(BlockInstanceItem, BlockInstanceItem.block_instance_id == BlockInstance.id)
        .join(BlockSchedule, BlockSchedule.id == BlockInstance.block_schedule_id)
        .where(
            BlockInstance.occurrence_date <= clock.today(),
            BlockInstanceItem.actual_seconds_spent > 0,
        )
        .group_by(BlockInstance.occurrence_date)
        .order_by(BlockInstance.occurrence_date)
    )
    if metric.block_template_id is not None:
        query = query.where(BlockSchedule.block_template_id == metric.block_template_id)
    return [
        DerivedEntry(day, round(seconds / 60, 1))
        for day, seconds in session.execute(query).tuples()
        if seconds
    ]


def task_count_entries(metric: Metric) -> list[DerivedEntry]:
    """Tasks completed per day in the metric's owner (an area counts its projects' tasks)."""
    session = _session(metric)
    query = select(Task.completed_at).where(Task.status == "done", Task.completed_at.is_not(None))
    if metric.project_id is not None:
        query = query.where(Task.project_id == metric.project_id)
    else:
        query = query.where(Task.life_area_id == metric.life_area_id)
    today = clock.today()
    counts: dict[date, int] = defaultdict(int)
    for completed_at in session.scalars(query):
        if completed_at is None:
            continue
        day = clock.local_date(completed_at)
        if day <= today:
            counts[day] += 1
    return [DerivedEntry(day, float(counts[day])) for day in sorted(counts)]


def event_time_entries(metric: Metric) -> list[DerivedEntry]:
    """Minutes of timed events in the metric's owner per day, from two years back up to
    today. A timed event running past midnight counts on the day it starts."""
    session = _session(metric)
    query = (
        select(Event)
        .options(selectinload(Event.exceptions))
        .where(Event.archived_at.is_(None), Event.cancelled_at.is_(None))
    )
    if metric.project_id is not None:
        query = query.where(Event.project_id == metric.project_id)
    else:
        query = query.where(Event.life_area_id == metric.life_area_id)
    today = clock.today()
    first = today - timedelta(days=EVENT_LOOKBACK_DAYS)
    minutes: dict[date, float] = defaultdict(float)
    for found in session.scalars(query):
        for occurrence in occurrences_between(found, first, today):
            if occurrence.is_cancelled or not first <= occurrence.start_date <= today:
                continue
            if occurrence.start_time is None or occurrence.end_time is None:
                continue
            start = datetime.combine(occurrence.start_date, occurrence.start_time)
            end = datetime.combine(occurrence.end_date, occurrence.end_time)
            if end > start:
                minutes[occurrence.start_date] += (end - start).total_seconds() / 60
    return [DerivedEntry(day, round(minutes[day], 1)) for day in sorted(minutes)]


def _session(metric: Metric) -> Session:
    session = object_session(metric)
    assert session is not None, "A derived metric needs its session to read its source."
    return session
