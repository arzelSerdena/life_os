from collections.abc import Sequence
from datetime import date
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Query, status

from app.db import SessionDep
from app.models import Task
from app.schemas.common import ErrorResponse
from app.schemas.tag import ItemTags
from app.schemas.task import (
    SubtaskCreate,
    SubtaskRead,
    SubtaskUpdate,
    TaskChange,
    TaskCreate,
    TaskMove,
    TaskPromotion,
    TaskRead,
    TaskReorder,
    TaskStatus,
    TaskUpdate,
)
from app.schemas.task_template import SeriesCancel, SeriesCancelResult, SeriesEdit, TaskTemplateRead
from app.services import block_refs, tags, templates
from app.services import tasks as service

router = APIRouter(prefix="/api", tags=["tasks"])

NOT_FOUND: dict[int | str, dict[str, Any]] = {404: {"model": ErrorResponse}}
CONFLICT: dict[int | str, dict[str, Any]] = {409: {"model": ErrorResponse}}


def _reads(session: SessionDep, tasks: Sequence[Task]) -> list[TaskRead]:
    """The tasks with the block's day each is in."""
    block_refs.attach(session, tasks)
    return [TaskRead.model_validate(task) for task in tasks]


def _change(session: SessionDep, change: service.TaskChange) -> TaskChange:
    return TaskChange(task=_reads(session, [change.task])[0], batch_id=change.batch_id)


@router.get("/tasks")
def list_tasks(
    session: SessionDep,
    life_area_id: UUID | None = None,
    project_id: UUID | None = None,
    inbox: bool = False,
    with_life_area: bool = False,
    task_status: Annotated[TaskStatus | None, Query(alias="status")] = None,
    date_from: date | None = None,
    date_to: date | None = None,
    unscheduled: bool = False,
    overdue: bool = False,
    include_cancelled: bool = False,
    include_archived: bool = False,
) -> list[TaskRead]:
    """Tasks by the placement rule: each sits on its scheduled date, else its due date.

    `date_from`/`date_to` bound that date; `unscheduled` means neither date; `overdue` means
    to-do with a due date before today; `inbox` means still to sort (no life area, or a
    one-off task with no scheduled date or no priority); `with_life_area` leaves out tasks
    with no life area (the Unscheduled view is `unscheduled` + `with_life_area` +
    `status=todo`)."""
    filters = service.TaskFilters(
        life_area_id=life_area_id,
        project_id=project_id,
        inbox=inbox,
        with_life_area=with_life_area,
        status=task_status,
        date_from=date_from,
        date_to=date_to,
        unscheduled=unscheduled,
        overdue=overdue,
        include_cancelled=include_cancelled,
        include_archived=include_archived,
    )
    return _reads(session, service.list_tasks(session, filters))


@router.post("/tasks", status_code=status.HTTP_201_CREATED, responses=CONFLICT)
def create_task(session: SessionDep, data: TaskCreate) -> TaskRead:
    return TaskRead.model_validate(service.create_task(session, data))


@router.post("/tasks/reorder", responses=NOT_FOUND)
def reorder_tasks(session: SessionDep, data: TaskReorder) -> list[TaskRead]:
    """Set the order of a day's tasks, or of Unscheduled. Returns the listed tasks."""
    return _reads(session, service.reorder_tasks(session, data))


@router.get("/tasks/{task_id}", responses=NOT_FOUND)
def get_task(session: SessionDep, task_id: UUID) -> TaskRead:
    return _reads(session, [service.get_task(session, task_id)])[0]


@router.patch("/tasks/{task_id}", responses=NOT_FOUND)
def update_task(session: SessionDep, task_id: UUID, data: TaskUpdate) -> TaskChange:
    """Change the fields sent. The batch undoes every change except to notes."""
    return _change(session, service.update_task(session, task_id, data))


@router.put("/tasks/{task_id}/tags", responses=NOT_FOUND)
def set_task_tags(session: SessionDep, task_id: UUID, data: ItemTags) -> TaskRead:
    """Replace the task's tags with `tag_ids` (an empty list takes them all off)."""
    task = tags.set_task_tags(session, service.get_task(session, task_id), data.tag_ids)
    return _reads(session, [task])[0]


@router.post("/tasks/{task_id}/move", responses={**NOT_FOUND, **CONFLICT})
def move_task(session: SessionDep, task_id: UUID, data: TaskMove) -> TaskChange:
    return _change(session, service.move_task(session, task_id, data))


@router.post("/tasks/{task_id}/complete", responses={**NOT_FOUND, **CONFLICT})
def complete_task(session: SessionDep, task_id: UUID) -> TaskChange:
    return _change(session, service.complete_task(session, task_id))


@router.post("/tasks/{task_id}/cancel", responses={**NOT_FOUND, **CONFLICT})
def cancel_task(session: SessionDep, task_id: UUID) -> TaskChange:
    return _change(session, service.cancel_task(session, task_id))


@router.post("/tasks/{task_id}/reopen", responses={**NOT_FOUND, **CONFLICT})
def reopen_task(session: SessionDep, task_id: UUID) -> TaskChange:
    return _change(session, service.reopen_task(session, task_id))


@router.delete(
    "/tasks/{task_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    responses={**NOT_FOUND, **CONFLICT},
)
def delete_task(session: SessionDep, task_id: UUID) -> None:
    service.delete_task(session, task_id)


@router.post("/tasks/{task_id}/promote-to-project", responses={**NOT_FOUND, **CONFLICT})
def promote_task_to_project(session: SessionDep, task_id: UUID) -> TaskPromotion:
    """Turn an open task into a project: its subtasks become the project's tasks and the
    task goes to the Trash."""
    promotion = service.promote_to_project(session, task_id)
    return TaskPromotion(
        project_id=promotion.project.id,
        project_title=promotion.project.title,
        tasks_created=promotion.tasks_created,
    )


@router.post("/tasks/{task_id}/subtasks", status_code=status.HTTP_201_CREATED, responses=NOT_FOUND)
def create_subtask(session: SessionDep, task_id: UUID, data: SubtaskCreate) -> SubtaskRead:
    return SubtaskRead.model_validate(service.create_subtask(session, task_id, data))


@router.patch("/subtasks/{subtask_id}", responses=NOT_FOUND)
def update_subtask(session: SessionDep, subtask_id: UUID, data: SubtaskUpdate) -> SubtaskRead:
    return SubtaskRead.model_validate(service.update_subtask(session, subtask_id, data))


@router.delete(
    "/subtasks/{subtask_id}", status_code=status.HTTP_204_NO_CONTENT, responses=NOT_FOUND
)
def delete_subtask(session: SessionDep, subtask_id: UUID) -> None:
    service.delete_subtask(session, subtask_id)


@router.post("/tasks/{task_id}/series-edit", responses={**NOT_FOUND, **CONFLICT})
def edit_task_series(session: SessionDep, task_id: UUID, data: SeriesEdit) -> TaskTemplateRead:
    """Change a recurring task from this occurrence: this and following, or all.

    To change only this occurrence, edit the task itself."""
    return TaskTemplateRead.model_validate(templates.edit_series(session, task_id, data))


@router.post("/tasks/{task_id}/series-cancel", responses={**NOT_FOUND, **CONFLICT})
def cancel_task_series(
    session: SessionDep, task_id: UUID, data: SeriesCancel
) -> SeriesCancelResult:
    """Cancel a recurring task from this occurrence: this and following, or all.

    To cancel only this occurrence, cancel the task itself."""
    template, batch_id = templates.cancel_series(session, task_id, data.scope)
    return SeriesCancelResult(template=TaskTemplateRead.model_validate(template), batch_id=batch_id)
