"""Task helpers shared by the tasks and templates services."""

from datetime import date, timedelta

from sqlalchemy import ColumnElement, and_, func, or_, select
from sqlalchemy.orm import Session

from app.models import Subtask, Task, TaskTemplate


def on_day(day: date | None) -> ColumnElement[bool]:
    """Tasks the placement rule puts on `day`, or in Unscheduled when `day` is None."""
    return Task.placement_date.is_(None) if day is None else Task.placement_date == day


def in_inbox() -> ColumnElement[bool]:
    """The Inbox: tasks that still need sorting. That is any task with no owner (no life
    area and no project), and a one-off task with no scheduled date or no priority.
    Recurring occurrences are dated and prioritised by their series, so only a missing owner
    puts them here."""
    return or_(
        and_(Task.life_area_id.is_(None), Task.project_id.is_(None)),
        and_(
            Task.occurrence_date.is_(None),
            or_(Task.scheduled_date.is_(None), Task.priority == "none"),
        ),
    )


def next_position(session: Session, day: date | None) -> int:
    """New tasks go to the end of their day (by the placement rule), or of Unscheduled."""
    last_position = session.scalar(select(func.max(Task.sort_order)).where(on_day(day)))
    return 0 if last_position is None else last_position + 1


def task_from_template(
    template: TaskTemplate,
    *,
    scheduled_date: date | None,
    occurrence_date: date | None,
    base_date: date,
    sort_order: int,
) -> Task:
    """A new task copied from the template, including its checklist.

    base_date is what the due-date offset counts from: the occurrence date for a
    recurring task, or the day a task is created from the template by hand.
    """
    due_date = (
        base_date + timedelta(days=template.due_offset_days)
        if template.due_offset_days is not None
        else None
    )
    return Task(
        life_area_id=template.life_area_id,
        project_id=template.project_id,
        section_id=template.section_id,
        template_id=template.id,
        occurrence_date=occurrence_date,
        title=template.title,
        notes=template.notes,
        priority=template.priority,
        scheduled_date=scheduled_date,
        due_date=due_date,
        due_time=template.due_time if due_date is not None else None,
        sort_order=sort_order,
        subtasks=[
            Subtask(title=item.title, sort_order=item.sort_order) for item in template.subtasks
        ],
    )
