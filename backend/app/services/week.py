"""The day boards: Unscheduled plus a run of days with their tasks, event occurrences and
routine steps. The week board is Monday to Sunday; Next 7 days runs from today.

Tasks are placed by the placement rule: on their scheduled date, else their due date, else
in Unscheduled.
"""

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, timedelta
from uuid import UUID

from sqlalchemy.orm import Session

from app import clock
from app.models import Task
from app.services import (
    block_instances,
    events,
    ics_inbound,
    rollover,
    routines,
    tasks,
    templates,
)


@dataclass(frozen=True)
class WeekFilters:
    life_area_id: UUID | None = None
    project_id: UUID | None = None
    include_cancelled: bool = False
    include_routines: bool = True
    include_blocks: bool = True
    # Subscribed calendars' events; left out when filtered to an area or project.
    include_external: bool = True


@dataclass(frozen=True)
class Day:
    day: date
    tasks: list[Task]
    events: list[events.Occurrence]
    routine_steps: list[routines.StepDay]
    blocks: list[block_instances.BlockDay]
    external_events: list[ics_inbound.ExternalOccurrence]


@dataclass(frozen=True)
class Week:
    start: date
    end: date
    today: date
    unscheduled: Sequence[Task]
    days: list[Day]


def get_week(session: Session, any_day: date, filters: WeekFilters) -> Week:
    """The Monday-to-Sunday week containing `any_day`. See `get_days`."""
    start = any_day - timedelta(days=any_day.weekday())
    return get_days(session, start, 7, filters)


def get_days(session: Session, start: date, count: int, filters: WeekFilters) -> Week:
    """`count` days from `start`, with Unscheduled.

    Rolls unfinished tasks from past days over to today and creates the range's missing
    recurring tasks first. Both are safe to repeat: a second call changes nothing.
    """
    end = start + timedelta(days=count - 1)

    rollover.roll_over(session)
    templates.generate_occurrences(session, start, end)
    placed = tasks.list_tasks(
        session,
        tasks.TaskFilters(
            life_area_id=filters.life_area_id,
            project_id=filters.project_id,
            date_from=start,
            date_to=end,
            include_cancelled=filters.include_cancelled,
        ),
    )
    unscheduled = tasks.list_tasks(
        session,
        tasks.TaskFilters(
            life_area_id=filters.life_area_id,
            project_id=filters.project_id,
            status="todo",
            unscheduled=True,
        ),
    )
    occurrences = events.list_occurrences(
        session,
        start,
        end,
        events.OccurrenceFilters(
            life_area_id=filters.life_area_id,
            project_id=filters.project_id,
            include_cancelled=filters.include_cancelled,
        ),
    )

    week_days = [start + timedelta(days=offset) for offset in range(count)]
    due_steps = (
        routines.steps_for_days(
            session, week_days, life_area_id=filters.life_area_id, project_id=filters.project_id
        )
        if filters.include_routines
        else {day: [] for day in week_days}
    )
    # Blocks have no owner, so a board filtered to an area or project shows the blocks
    # holding one of its tasks or events, and only those items inside them.
    day_blocks = (
        block_instances.blocks_for_days(
            session, week_days, include_cancelled=filters.include_cancelled
        )
        if filters.include_blocks
        else {day: [] for day in week_days}
    )
    owned_only = filters.life_area_id is not None or filters.project_id is not None
    external = (
        ics_inbound.events_between(session, start, end)
        if filters.include_external and not owned_only
        else []
    )
    if owned_only:
        day_blocks = {
            day: [block for block in found if _holds_owned(block, filters)]
            for day, found in day_blocks.items()
        }

    days = []
    for day in week_days:
        days.append(
            Day(
                day=day,
                # The placement rule: the scheduled date, else the due date.
                tasks=[task for task in placed if task.placement_date == day],
                # A multi-day event appears on every day it covers.
                events=[o for o in occurrences if o.start_date <= day <= o.end_date],
                routine_steps=due_steps[day],
                blocks=day_blocks[day],
                external_events=[
                    found
                    for found in external
                    if found.event.start_date <= day <= found.event.end_date
                ],
            )
        )
    return Week(start=start, end=end, today=clock.today(), unscheduled=unscheduled, days=days)


def _holds_owned(block: block_instances.BlockDay, filters: WeekFilters) -> bool:
    """Whether the block's day holds a task or event belonging to the filtered owner."""
    for item in block.items:
        owner = item.task if item.task is not None else item.event.event if item.event else None
        if owner is None:
            continue
        if filters.project_id is not None and owner.project_id != filters.project_id:
            continue
        if filters.life_area_id is not None and owner.life_area_id != filters.life_area_id:
            continue
        return True
    return False
