from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date
from uuid import UUID

from sqlalchemy import case, func, select
from sqlalchemy.orm import Session, selectinload

from app import clock
from app.errors import ConflictError, NotFoundError, UnprocessableError
from app.models import Subtask, Task
from app.models.base import utc_now
from app.schemas.task import (
    SubtaskCreate,
    SubtaskUpdate,
    TaskCreate,
    TaskMove,
    TaskReorder,
    TaskStatus,
    TaskUpdate,
)
from app.services import templates
from app.services.block_membership import release_moved_task
from app.services.history import ChangeRecorder
from app.services.ownership import ensure_owner_open, resolve_owner
from app.services.task_rules import cancel_open_subtasks, in_inbox, next_position, on_day

PRIORITY_RANK = case({"high": 0, "medium": 1, "low": 2, "none": 3}, value=Task.priority, else_=3)


@dataclass(frozen=True)
class TaskFilters:
    life_area_id: UUID | None = None
    project_id: UUID | None = None
    inbox: bool = False
    with_life_area: bool = False
    status: TaskStatus | None = None
    date_from: date | None = None
    date_to: date | None = None
    unscheduled: bool = False
    overdue: bool = False
    include_cancelled: bool = False
    include_archived: bool = False


@dataclass(frozen=True)
class TaskChange:
    task: Task
    batch_id: str | None


def list_tasks(session: Session, filters: TaskFilters) -> Sequence[Task]:
    """Tasks, filtered and dated by the placement rule: a task sits on its scheduled date,
    else on its due date, else it is Unscheduled. Overdue means open with a past due date."""
    if filters.unscheduled and (filters.date_from or filters.date_to or filters.overdue):
        raise UnprocessableError("Unscheduled tasks have no date.")
    if filters.overdue and filters.status not in (None, "todo"):
        raise UnprocessableError("Only to-do tasks can be overdue.")

    query = select(Task).options(selectinload(Task.subtasks))
    if filters.inbox:
        query = query.where(in_inbox())
    if filters.with_life_area:
        query = query.where(Task.life_area_id.is_not(None))
    if filters.life_area_id is not None:
        query = query.where(Task.life_area_id == filters.life_area_id)
    if filters.project_id is not None:
        query = query.where(Task.project_id == filters.project_id)
    if filters.status is not None:
        query = query.where(Task.status == filters.status)
    if filters.unscheduled:
        query = query.where(on_day(None))
    if filters.date_from is not None:
        query = query.where(Task.placement_date >= filters.date_from)
    if filters.date_to is not None:
        query = query.where(Task.placement_date <= filters.date_to)
    if filters.overdue:
        query = query.where(Task.status == "todo", Task.due_date < clock.today())
    if not filters.include_cancelled:
        query = query.where(Task.status != "cancelled")
    if not filters.include_archived:
        query = query.where(Task.archived_at.is_(None))

    query = query.order_by(Task.sort_order, Task.placement_date, PRIORITY_RANK, Task.id)
    return session.scalars(query).all()


def get_task(session: Session, task_id: UUID) -> Task:
    task = session.get(Task, task_id)
    if task is None:
        raise NotFoundError(f"Task {task_id} not found")
    return task


def create_task(session: Session, data: TaskCreate) -> Task:
    owner = resolve_owner(
        session,
        life_area_id=data.life_area_id,
        project_id=data.project_id,
        section_id=data.section_id,
        allow_inbox=True,
    )
    task = Task(
        **data.model_dump(exclude={"life_area_id", "project_id", "section_id", "subtasks"}),
        life_area_id=owner.life_area_id,
        project_id=owner.project_id,
        section_id=owner.section_id,
        sort_order=next_position(session, data.scheduled_date or data.due_date),
        subtasks=[
            Subtask(title=title, sort_order=position)
            for position, title in enumerate(data.subtasks)
        ],
    )
    session.add(task)
    return _save(session, task)


def update_task(session: Session, task_id: UUID, data: TaskUpdate) -> TaskChange:
    """Change the fields sent. Every change but notes is recorded, so filing a task (a date,
    a priority) can be undone; notes are saved as they're typed and undone in the editor."""
    task = get_task(session, task_id)
    changes = data.model_dump(exclude_unset=True)
    # Check the result before touching the task, so a refused edit leaves nothing behind.
    scheduled_date = changes.get("scheduled_date", task.scheduled_date)
    if scheduled_date is None and "scheduled_time" not in changes:
        changes["scheduled_time"] = None
    scheduled_time = changes.get("scheduled_time", task.scheduled_time)
    if scheduled_time is not None and scheduled_date is None:
        raise UnprocessableError("A scheduled time needs a scheduled date.")
    if scheduled_time is None and "scheduled_end_time" not in changes:
        changes["scheduled_end_time"] = None
    scheduled_end_time = changes.get("scheduled_end_time", task.scheduled_end_time)
    if scheduled_end_time is not None and scheduled_time is None:
        raise UnprocessableError("A scheduled end time needs a scheduled start time.")
    if (
        scheduled_end_time is not None
        and scheduled_time is not None
        and scheduled_end_time < scheduled_time
    ):
        raise UnprocessableError("Scheduled end time must be on or after scheduled start time.")
    due_date = changes.get("due_date", task.due_date)
    if changes.get("due_time", task.due_time) is not None and due_date is None:
        raise UnprocessableError("A due time needs a due date.")
    history = ChangeRecorder(session)
    day_before = task.placement_date
    for field, value in changes.items():
        if field == "notes":
            task.notes = value
        else:
            history.set(task, field, value)
    if task.placement_date != day_before:
        # A task that lands on another day (or in Unscheduled) goes to the end of it, and
        # leaves the block it was in on its old day.
        history.set(task, "sort_order", next_position(session, task.placement_date))
        release_moved_task(session, task, clear_times="scheduled_time" not in changes)
    return TaskChange(_save(session, task), history.batch_id)


def reorder_tasks(session: Session, data: TaskReorder) -> list[Task]:
    """Set the order of a day's tasks, a project's tasks, or an explicit list in one step."""
    if len(set(data.task_ids)) != len(data.task_ids):
        raise UnprocessableError("A task can only appear once in the new order.")
    listed = [get_task(session, task_id) for task_id in data.task_ids]
    if "day" in data.model_fields_set and data.project_id is None:
        for task in listed:
            if task.placement_date != data.day:
                where = data.day or "Unscheduled"
                raise UnprocessableError(f"Task {task.id} isn't on {where}.")
        others = session.scalars(
            select(Task)
            .where(on_day(data.day), Task.id.not_in(data.task_ids))
            .order_by(Task.sort_order, Task.id)
        ).all()
        for position, task in enumerate([*listed, *others]):
            task.sort_order = position
    elif data.project_id is not None:
        for task in listed:
            if task.project_id != data.project_id:
                raise UnprocessableError(f"Task {task.id} isn't in project {data.project_id}.")
        others = session.scalars(
            select(Task)
            .where(Task.project_id == data.project_id, Task.id.not_in(data.task_ids))
            .order_by(Task.sort_order, Task.id)
        ).all()
        for position, task in enumerate([*listed, *others]):
            task.sort_order = position
    else:
        for position, task in enumerate(listed):
            task.sort_order = position
    session.commit()
    return listed


def move_task(session: Session, task_id: UUID, data: TaskMove) -> TaskChange:
    """Give the task a new owner. Moving to another project clears its section."""
    task = get_task(session, task_id)
    owner = resolve_owner(
        session,
        life_area_id=data.life_area_id,
        project_id=data.project_id,
        section_id=data.section_id,
        allow_inbox=True,
    )
    history = ChangeRecorder(session)
    history.set(task, "life_area_id", owner.life_area_id)
    history.set(task, "project_id", owner.project_id)
    history.set(task, "section_id", owner.section_id)
    return TaskChange(_save(session, task), history.batch_id)


def complete_task(session: Session, task_id: UUID) -> TaskChange:
    return _finish(session, task_id, status="done", timestamp_field="completed_at")


def cancel_task(session: Session, task_id: UUID) -> TaskChange:
    return _finish(session, task_id, status="cancelled", timestamp_field="cancelled_at")


def reopen_task(session: Session, task_id: UUID) -> TaskChange:
    """Back to to-do. Subtasks the task cancelled stay cancelled; undo restores them."""
    task = _get_unarchived(session, task_id)
    if task.status == "todo":
        raise ConflictError(f"Task {task_id} is already to-do.")
    ensure_owner_open(session, task.life_area_id, task.project_id)
    history = ChangeRecorder(session)
    history.set(task, "status", "todo")
    history.set(task, "completed_at", None)
    history.set(task, "cancelled_at", None)
    return TaskChange(_save(session, task), history.batch_id)


def archive_task(session: Session, task_id: UUID) -> TaskChange:
    """Hide the task and cancel its open subtasks. Archiving twice changes nothing."""
    task = get_task(session, task_id)
    history = ChangeRecorder(session)
    if task.archived_at is None:
        history.set(task, "archived_at", utc_now())
        cancel_open_subtasks(task, history)
    return TaskChange(_save(session, task), history.batch_id)


def unarchive_task(session: Session, task_id: UUID) -> TaskChange:
    task = get_task(session, task_id)
    history = ChangeRecorder(session)
    if task.archived_at is not None:
        ensure_owner_open(session, task.life_area_id, task.project_id)
        history.set(task, "archived_at", None)
    return TaskChange(_save(session, task), history.batch_id)


def delete_task(session: Session, task_id: UUID) -> None:
    task = get_task(session, task_id)
    if task.occurrence_date is not None:
        # A deleted occurrence would be generated again on the next visit to its week.
        raise ConflictError(
            f"Task {task_id} is an occurrence of a recurring task. Cancel it instead."
        )
    session.delete(task)
    session.commit()


def create_subtask(session: Session, task_id: UUID, data: SubtaskCreate) -> Subtask:
    task = get_task(session, task_id)
    last_position = session.scalar(
        select(func.max(Subtask.sort_order)).where(Subtask.task_id == task.id)
    )
    subtask = Subtask(
        task_id=task.id,
        title=data.title,
        sort_order=0 if last_position is None else last_position + 1,
    )
    session.add(subtask)
    return _save(session, subtask)


def update_subtask(session: Session, subtask_id: UUID, data: SubtaskUpdate) -> Subtask:
    subtask = _get_subtask(session, subtask_id)
    changes = data.model_dump(exclude_unset=True)
    new_status = changes.pop("status", None)
    for field, value in changes.items():
        setattr(subtask, field, value)
    if new_status is not None and new_status != subtask.status:
        # Status and its timestamps change together, in one UPDATE.
        now = utc_now()
        subtask.status = new_status
        subtask.completed_at = now if new_status == "done" else None
        subtask.cancelled_at = now if new_status == "cancelled" else None
    return _save(session, subtask)


def delete_subtask(session: Session, subtask_id: UUID) -> None:
    session.delete(_get_subtask(session, subtask_id))
    session.commit()


def _finish(session: Session, task_id: UUID, *, status: str, timestamp_field: str) -> TaskChange:
    """Mark the task done or cancelled, and cancel its open subtasks, as one undoable batch."""
    task = _get_unarchived(session, task_id)
    if task.status != "todo":
        raise ConflictError(f"Task {task_id} is already {task.status}. Reopen it first.")
    history = ChangeRecorder(session)
    history.set(task, "status", status)
    history.set(task, timestamp_field, utc_now())
    cancel_open_subtasks(task, history)
    templates.after_occurrence_finished(session, task, history)
    return TaskChange(_save(session, task), history.batch_id)


def _get_unarchived(session: Session, task_id: UUID) -> Task:
    task = get_task(session, task_id)
    if task.archived_at is not None:
        raise ConflictError(f"Task {task_id} is archived. Restore it first.")
    return task


def _get_subtask(session: Session, subtask_id: UUID) -> Subtask:
    subtask = session.get(Subtask, subtask_id)
    if subtask is None:
        raise NotFoundError(f"Subtask {subtask_id} not found")
    return subtask


def _save[T: (Task, Subtask)](session: Session, item: T) -> T:
    session.commit()
    session.refresh(item)  # picks up database-set values such as updated_at
    return item
