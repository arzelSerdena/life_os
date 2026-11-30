from datetime import date
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.schemas.common import Notes, Title, UtcDatetime

ProjectStatus = Literal["active", "on_hold", "done", "cancelled"]


def _reject_null(value: object) -> object:
    if value is None:
        raise ValueError("This field can't be null")
    return value


class SectionRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    project_id: UUID
    title: str
    sort_order: int


class ProjectProgress(BaseModel):
    """Done one-off tasks out of those not cancelled or archived. Calculated, never stored."""

    done: int
    total: int


class ProjectRead(BaseModel):
    id: UUID
    # None for a standalone project.
    life_area_id: UUID | None
    parent_project_id: UUID | None
    title: str
    notes: str | None
    start_date: date | None
    due_date: date | None
    status: ProjectStatus
    completed_at: UtcDatetime | None
    cancelled_at: UtcDatetime | None
    sort_order: int
    metrics_enabled: bool
    created_at: UtcDatetime
    updated_at: UtcDatetime
    sections: list[SectionRead]
    progress: ProjectProgress
    # Whether deleting it asks what happens to its contents.
    has_items: bool


class ProjectCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # Leave out for a standalone project. A sub-project takes its parent's.
    life_area_id: UUID | None = None
    parent_project_id: UUID | None = None
    title: Title
    notes: Notes | None = None
    start_date: date | None = None
    due_date: date | None = None
    metrics_enabled: bool = False


class ProjectUpdate(BaseModel):
    """Only the fields sent are changed. Moving and status changes have their own endpoints."""

    model_config = ConfigDict(extra="forbid")

    title: Title | None = None
    notes: Notes | None = None
    start_date: date | None = None
    due_date: date | None = None
    sort_order: Annotated[int, Field(ge=0)] | None = None
    metrics_enabled: bool | None = None

    _no_nulls = field_validator("title", "sort_order", "metrics_enabled", mode="before")(
        _reject_null
    )


class ProjectMove(BaseModel):
    """Move the project to another life area, or null to make it standalone. Everything in
    it moves too."""

    model_config = ConfigDict(extra="forbid")

    life_area_id: UUID | None


class ProjectReschedule(BaseModel):
    """New dates for a project, as when its bar is dragged or resized on the calendar.
    `start_date` left out keeps the project's start."""

    model_config = ConfigDict(extra="forbid")

    start_date: date | None = None
    due_date: date


class ProjectReorder(BaseModel):
    """The new order of projects. Projects not listed keep their order, after these."""

    model_config = ConfigDict(extra="forbid")

    project_ids: Annotated[list[UUID], Field(min_length=1, max_length=500)]


class ProjectChange(BaseModel):
    project: ProjectRead
    batch_id: str | None


class SectionCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: Title


class SectionUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: Title | None = None
    sort_order: Annotated[int, Field(ge=0)] | None = None

    _no_nulls = field_validator("title", "sort_order", mode="before")(_reject_null)


class SectionReorder(BaseModel):
    """The new order of sections in a project. Unlisted sections keep their order, after these."""

    model_config = ConfigDict(extra="forbid")

    section_ids: Annotated[list[UUID], Field(min_length=1, max_length=500)]
