"""Rollover: unfinished tasks from past days move to today."""

from sqlalchemy import and_, or_, select
from sqlalchemy.orm import Session

from app import clock
from app.models import Task, TaskTemplate
from app.services.block_membership import release_moved_task
from app.services.task_rules import next_position
from app.services.visibility import in_live_area


def roll_over(session: Session) -> int:
    """Move every unfinished task scheduled before today onto today.

    One-off tasks always roll over; an occurrence of a recurring task only when its series
    says "Roll over if missed". A task that had a time loses it and lands as an all-day task,
    so it doesn't collide with today's schedule. It goes to the end of today's list, keeping
    its order with other moved tasks, and rollover_count goes up by 1 however many days it
    missed. Due dates don't change, and nothing is recorded for undo. Blocks never roll
    over: a task leaves its past block, which keeps a dimmed ghost of it. Running it again
    the same day changes nothing. Returns how many tasks moved.
    """
    today = clock.today()
    rolls_over = select(TaskTemplate.id).where(TaskTemplate.rollover_if_missed)
    overdue = session.scalars(
        select(Task)
        .where(
            Task.status == "todo",
            in_live_area(Task.life_area_id),
            or_(
                Task.occurrence_date.is_(None),
                and_(Task.template_id.is_not(None), Task.template_id.in_(rolls_over)),
            ),
            Task.scheduled_date < today,
        )
        .order_by(Task.scheduled_date, Task.sort_order, Task.id)
    ).all()
    if not overdue:
        return 0

    position = next_position(session, today)
    for task in overdue:
        task.scheduled_date = today
        task.scheduled_time = None
        task.scheduled_end_time = None
        task.sort_order = position
        task.rollover_count += 1
        position += 1
        release_moved_task(session, task, rolled_out=True)
    session.commit()
    return len(overdue)
