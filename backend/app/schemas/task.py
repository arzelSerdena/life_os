from datetime import date, time
from typing import Annotated, Literal, Self
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.schemas.common import Notes, Title, UtcDatetime
from app.schemas.tag import TagIds, TagRead

Priority = Literal["high", "medium", "low", "none"]
TaskStatus = Literal["todo", "done", "cancelled"]
SubtaskStatus = Literal["todo", "done"]
EstimateMinutes = Annotated[int, Field(ge=1, le=1440)]


def _reject_null(value: object) -> object:
    if value is None:
        raise ValueError("This field can't be null")
    return value


class SubtaskRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    task_id: UUID
    title: str
    status: SubtaskStatus
    completed_at: UtcDatetime | None
    sort_order: int
    created_at: UtcDatetime
    updated_at: UtcDatetime


class SubtaskCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: Title


class SubtaskUpdate(BaseModel):
    """Only the fields sent are changed. Setting status also sets its timestamp."""

    model_config = ConfigDict(extra="forbid")

    title: Title | None = None
    status: SubtaskStatus | None = None
    sort_order: Annotated[int, Field(ge=0)] | None = None

    _no_nulls = field_validator("title", "status", "sort_order", mode="before")(_reject_null)


class BlockRef(BaseModel):
    """The block's day a task is in. Times are the block's (None without a start time);
    `item_count` is everything in the block that day, so a view showing only some of it
    can say how many others there are."""

    model_config = ConfigDict(from_attributes=True)

    schedule_id: UUID
    occurrence_date: date
    block_title: str
    start_time: time | None
    end_time: time | None
    item_count: int


class TaskRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    life_area_id: UUID | None
    project_id: UUID | None
    section_id: UUID | None
    template_id: UUID | None
    occurrence_date: date | None
    title: str
    notes: str | None
    status: TaskStatus
    priority: Priority
    scheduled_date: date | None
    scheduled_time: time | None
    scheduled_end_time: time | None
    due_date: date | None
    due_time: time | None
    completed_at: UtcDatetime | None
    cancelled_at: UtcDatetime | None
    sort_order: int
    estimate_minutes: int | None
    rollover_count: int
    created_at: UtcDatetime
    updated_at: UtcDatetime
    subtasks: list[SubtaskRead]
    tags: list[TagRead]
    # Confirmed files (`GET /api/tasks/{id}/attachments` lists them).
    attachment_count: int = 0
    # Filled in where tasks are listed rather than days: Tasks > All, project boards and
    # agendas (`services/block_refs.py`). None elsewhere.
    block_ref: BlockRef | None = None


class TaskCreate(BaseModel):
    """Send project_id for a project's task, life_area_id for a life area's, or neither for
    the Inbox. A project's task inherits the project's life area."""

    model_config = ConfigDict(extra="forbid")

    title: Title
    notes: Notes | None = None
    priority: Priority = "none"
    scheduled_date: date | None = None
    scheduled_time: time | None = None
    scheduled_end_time: time | None = None
    due_date: date | None = None
    due_time: time | None = None
    estimate_minutes: EstimateMinutes | None = None
    life_area_id: UUID | None = None
    project_id: UUID | None = None
    section_id: UUID | None = None
    subtasks: Annotated[list[Title], Field(max_length=100)] = []
    tag_ids: TagIds = []

    @model_validator(mode="after")
    def _time_needs_date(self) -> Self:
        if self.scheduled_time is not None and self.scheduled_date is None:
            raise ValueError("A scheduled time needs a scheduled date.")
        if self.scheduled_end_time is not None and self.scheduled_time is None:
            raise ValueError("A scheduled end time needs a scheduled start time.")
        if (
            self.scheduled_end_time is not None
            and self.scheduled_time is not None
            and self.scheduled_end_time < self.scheduled_time
        ):
            raise ValueError("Scheduled end time must be on or after scheduled start time.")
        if self.due_time is not None and self.due_date is None:
            raise ValueError("A due time needs a due date.")
        return self


class TaskUpdate(BaseModel):
    """Only the fields sent are changed. Owner and status have their own endpoints."""

    model_config = ConfigDict(extra="forbid")

    title: Title | None = None
    notes: Notes | None = None
    priority: Priority | None = None
    scheduled_date: date | None = None
    scheduled_time: time | None = None
    scheduled_end_time: time | None = None
    due_date: date | None = None
    due_time: time | None = None
    estimate_minutes: EstimateMinutes | None = None
    sort_order: Annotated[int, Field(ge=0)] | None = None

    _no_nulls = field_validator("title", "priority", "sort_order", mode="before")(_reject_null)


class TaskMove(BaseModel):
    """The task's whole new owner: a project (and optional section), a life area, or
    nothing for the Inbox. Fields left out mean none."""

    model_config = ConfigDict(extra="forbid")

    life_area_id: UUID | None = None
    project_id: UUID | None = None
    section_id: UUID | None = None


class TaskReorder(BaseModel):
    """The new order of a day's tasks, a project's tasks, or an explicit list.

    When `day` is sent (even null), all tasks must share that placement date.
    When `project_id` is sent (and `day` omitted), all tasks must belong to that project.
    When neither is sent, the listed tasks are reordered directly."""

    model_config = ConfigDict(extra="forbid")

    day: date | None = None
    project_id: UUID | None = None
    task_ids: Annotated[list[UUID], Field(min_length=1, max_length=500)]


class TaskChange(BaseModel):
    """The task after the change, and the batch to pass to undo (None if nothing changed)."""

    task: TaskRead
    batch_id: str | None


class UndoResult(BaseModel):
    restored_items: int


class TaskPromotion(BaseModel):
    """The project a task became, and how many of its subtasks became tasks."""

    project_id: UUID
    project_title: str
    tasks_created: int
