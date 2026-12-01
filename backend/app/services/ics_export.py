"""Calendars out: the one-time `.ics` download of every event, and the subscribed feed.

Event times are floating local times, so they are written in the user's time zone (with
its VTIMEZONE), or in UTC for a user on UTC. A repeating event stays one series: its rule
(with `repeat_ends_on` as UNTIL), cancelled occurrences as EXDATEs, and changed ones as
RECURRENCE-ID overrides.

The feed can also hold timed tasks, all-day tasks and blocks (`CalendarFeed` flags), over
a window around today: tasks 30 days back to a year ahead, blocks a week back to four
weeks ahead. Everything is stamped with the rows' own `updated_at`, so the same data gives
the same bytes and the feed's ETag only changes when something did.
"""

from collections.abc import Iterable
from datetime import UTC, date, datetime, time, timedelta, tzinfo

from icalendar import Calendar
from icalendar import Event as VEvent
from icalendar.prop import vRecur
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app import clock
from app.models import CalendarFeed, Event, Task
from app.services import block_instances, events
from app.services.ics_import import OWN_UID_SUFFIX, own_uid
from app.services.visibility import in_live_area

PRODID = "-//Evern//Calendar//EN"
TASKS_BACK_DAYS = 30
TASKS_AHEAD_DAYS = 365
BLOCKS_BACK_DAYS = 7
BLOCKS_AHEAD_DAYS = 28
DEFAULT_TASK_MINUTES = 30
DONE_MARK = "✓ "
_EPOCH = datetime(2026, 1, 1)


def events_file(session: Session) -> tuple[str, bytes]:
    """The file name (evern-events-2026-12-01.ics) and every live event as a calendar."""
    calendar = _calendar("Evern events")
    for event in _events(session):
        _add_event(calendar, event)
    return f"evern-events-{clock.today().isoformat()}.ics", _finish(calendar)


def feed_file(session: Session, feed: CalendarFeed) -> bytes:
    """The feed's calendar, with what its flags pick."""
    calendar = _calendar("Evern")
    calendar.add("REFRESH-INTERVAL", timedelta(hours=1), parameters={"VALUE": "DURATION"})
    calendar.add("X-PUBLISHED-TTL", "PT1H")
    if feed.include_events:
        for event in _events(session):
            _add_event(calendar, event)
    if feed.include_timed_tasks or feed.include_all_day_tasks:
        for task in _tasks(
            session, timed=feed.include_timed_tasks, all_day=feed.include_all_day_tasks
        ):
            _add_task(calendar, task)
    if feed.include_blocks:
        _add_blocks(calendar, session)
    return _finish(calendar)


# ---------- Building ----------


def _calendar(name: str) -> Calendar:
    calendar = Calendar()
    calendar.add("PRODID", PRODID)
    calendar.add("VERSION", "2.0")
    calendar.add("CALSCALE", "GREGORIAN")
    calendar.add("X-WR-CALNAME", name)
    return calendar


def _finish(calendar: Calendar) -> bytes:
    calendar.add_missing_timezones()
    return calendar.to_ical()


def _zone() -> tzinfo:
    return clock.timezone()


def _at(day: date, moment: time) -> datetime:
    return datetime.combine(day, moment, tzinfo=_zone())


def _stamp(updated_at: datetime | None) -> datetime:
    return (updated_at or _EPOCH).replace(tzinfo=UTC)


def _vevent(uid: str, title: str, updated_at: datetime | None) -> VEvent:
    component = VEvent()
    component.add("UID", uid)
    component.add("DTSTAMP", _stamp(updated_at))
    component.add("SUMMARY", title)
    return component


def _set_timing(
    component: VEvent,
    start_date: date,
    end_date: date | None,
    start_time: time | None,
    end_time: time | None,
) -> None:
    last = end_date or start_date
    if start_time is None:
        component.add("DTSTART", start_date)
        component.add("DTEND", last + timedelta(days=1))
        return
    component.add("DTSTART", _at(start_date, start_time))
    if end_time is not None:
        component.add("DTEND", _at(last, end_time))
    elif end_date is not None and end_date > start_date:
        component.add("DTEND", _at(end_date + timedelta(days=1), time()))


def _set_details(component: VEvent, notes: str | None, location: str | None) -> None:
    if notes:
        component.add("DESCRIPTION", notes)
    if location:
        component.add("LOCATION", location)


# ---------- Events ----------


def _events(session: Session) -> Iterable[Event]:
    return session.scalars(
        select(Event)
        .options(selectinload(Event.exceptions))
        .where(Event.archived_at.is_(None), Event.cancelled_at.is_(None))
        .order_by(Event.start_date, Event.id)
    )


def event_uid(event: Event) -> str:
    return event.ical_uid or own_uid(event.id)


def _occurrence_start(event: Event, day: date) -> date | datetime:
    """How an occurrence of the series is named in EXDATE and RECURRENCE-ID."""
    return day if event.start_time is None else _at(day, event.start_time)


def _add_event(calendar: Calendar, event: Event) -> None:
    uid = event_uid(event)
    component = _vevent(uid, event.title, event.updated_at)
    _set_timing(component, event.start_date, event.end_date, event.start_time, event.end_time)
    _set_details(component, event.notes, event.location)
    if event.rrule is None:
        calendar.add_component(component)
        return

    rule = vRecur.from_ical(event.rrule)
    if event.repeat_ends_on is not None:
        until: date | datetime = event.repeat_ends_on
        if event.start_time is not None:
            # With a zoned start, UNTIL must be in UTC.
            until = _at(event.repeat_ends_on, event.start_time).astimezone(UTC)
        rule["UNTIL"] = [until]
    component.add("RRULE", rule)
    cancelled = sorted(e.occurrence_date for e in event.exceptions if e.is_cancelled)
    if cancelled:
        component.add("EXDATE", [_occurrence_start(event, day) for day in cancelled])
    calendar.add_component(component)

    for exception in sorted(event.exceptions, key=lambda e: e.occurrence_date):
        if exception.is_cancelled or not exception.has_changes:
            continue
        occurrence = events.occurrences_between(
            event, exception.occurrence_date, exception.occurrence_date
        )
        changed = next(
            (o for o in occurrence if o.occurrence_date == exception.occurrence_date), None
        )
        if changed is None:
            continue
        override = _vevent(uid, changed.title, exception.updated_at)
        override.add("RECURRENCE-ID", _occurrence_start(event, exception.occurrence_date))
        end_date = changed.end_date if changed.end_date != changed.start_date else None
        _set_timing(override, changed.start_date, end_date, changed.start_time, changed.end_time)
        _set_details(override, changed.notes, changed.location)
        calendar.add_component(override)


# ---------- Tasks ----------


def _tasks(session: Session, *, timed: bool, all_day: bool) -> list[Task]:
    today = clock.today()
    first, last = today - timedelta(days=TASKS_BACK_DAYS), today + timedelta(days=TASKS_AHEAD_DAYS)
    query = (
        select(Task)
        .where(
            in_live_area(Task.life_area_id),
            Task.status != "cancelled",
            Task.placement_date.between(first, last),
        )
        .order_by(Task.placement_date, Task.scheduled_time, Task.id)
    )
    found = []
    for task in session.scalars(query):
        is_timed = task.scheduled_date is not None and task.scheduled_time is not None
        if (is_timed and timed) or (not is_timed and all_day and task.status == "todo"):
            found.append(task)
    return found


def _add_task(calendar: Calendar, task: Task) -> None:
    title = (DONE_MARK if task.status == "done" else "") + task.title
    component = _vevent(f"task-{task.id}{OWN_UID_SUFFIX}", title, task.updated_at)
    day = task.placement_date
    assert day is not None
    if task.scheduled_date is not None and task.scheduled_time is not None:
        start = task.scheduled_time
        end = task.scheduled_end_time
        if end is None or end <= start:
            minutes = task.estimate_minutes or DEFAULT_TASK_MINUTES
            ends = datetime.combine(day, start) + timedelta(minutes=minutes)
            end = ends.time() if ends.date() == day else time(23, 59)
        _set_timing(component, day, None, start, end)
    else:
        _set_timing(component, day, None, None, None)
    _set_details(component, task.notes, None)
    calendar.add_component(component)


# ---------- Blocks ----------


def _add_blocks(calendar: Calendar, session: Session) -> None:
    today = clock.today()
    days = [
        today + timedelta(days=offset) for offset in range(-BLOCKS_BACK_DAYS, BLOCKS_AHEAD_DAYS + 1)
    ]
    for day, found in block_instances.blocks_for_days(session, days).items():
        for block in found:
            start = block.start_time or block.scheduled_start
            if block.is_cancelled or start is None:
                continue
            updated = block.instance.updated_at if block.instance else block.schedule.updated_at
            component = _vevent(
                f"block-{block.schedule.id}-{day.isoformat()}{OWN_UID_SUFFIX}",
                block.template.title,
                updated,
            )
            end = block.end_time if block.end_time is not None and block.end_time > start else None
            _set_timing(component, day, None, start, end)
            calendar.add_component(component)
