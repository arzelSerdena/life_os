import datetime as dt
from collections.abc import Sequence
from typing import Any, Literal
from uuid import UUID

from fastapi import APIRouter, status

from app import clock
from app.db import SessionDep
from app.models import Project, ProjectSection
from app.schemas.area_page import AreaProjectRead, ProjectPageRead
from app.schemas.common import ErrorResponse
from app.schemas.overview import DateRangeRead, OverviewPeriod
from app.schemas.preview import ConfirmPreview
from app.schemas.project import (
    ProjectChange,
    ProjectCreate,
    ProjectMove,
    ProjectProgress,
    ProjectRead,
    ProjectReorder,
    ProjectReschedule,
    ProjectUpdate,
    SectionCreate,
    SectionRead,
    SectionReorder,
    SectionUpdate,
)
from app.schemas.projects_overview import (
    NoNextStepRead,
    OverviewProjectRead,
    ProjectsBucketRead,
    ProjectsOverviewRead,
    ProjectTotalsRead,
    StalledProjectRead,
)
from app.schemas.trash import DeleteContents, DeleteMode, TrashChange
from app.services import area_page, cascades, previews, trash
from app.services import projects as service
from app.services import projects_overview as overview_service

router = APIRouter(prefix="/api", tags=["projects"])

NOT_FOUND: dict[int | str, dict[str, Any]] = {404: {"model": ErrorResponse}}
CONFLICT: dict[int | str, dict[str, Any]] = {409: {"model": ErrorResponse}}


def _reads(session: SessionDep, projects: Sequence[Project]) -> list[ProjectRead]:
    """Many projects at once: their sections, progress and contents in a few queries."""
    ids = [project.id for project in projects]
    sections = service.sections_by_project(session, ids)
    progress = service.progress_by_project(session, ids)
    holding = service.projects_with_items(session, ids)
    return [
        _build(
            project,
            sections.get(project.id, []),
            progress.get(project.id, service.Progress(0, 0)),
            project.id in holding,
        )
        for project in projects
    ]


def _read(session: SessionDep, project: Project) -> ProjectRead:
    return _reads(session, [project])[0]


def _build(
    project: Project,
    sections: Sequence[ProjectSection],
    progress: service.Progress,
    has_items: bool,
) -> ProjectRead:
    return ProjectRead(
        id=project.id,
        life_area_id=project.life_area_id,
        parent_project_id=project.parent_project_id,
        title=project.title,
        notes=project.notes,
        start_date=project.start_date,
        due_date=project.due_date,
        status=project.status,  # type: ignore[arg-type]
        completed_at=project.completed_at,
        cancelled_at=project.cancelled_at,
        sort_order=project.sort_order,
        metrics_enabled=project.metrics_enabled,
        created_at=project.created_at,
        updated_at=project.updated_at,
        sections=[SectionRead.model_validate(section) for section in sections],
        progress=ProjectProgress(done=progress.done, total=progress.total),
        has_items=has_items,
    )


@router.get("/projects")
def list_projects(
    session: SessionDep, life_area_id: UUID | None = None, include_archived: bool = False
) -> list[ProjectRead]:
    found = service.list_projects(
        session, life_area_id=life_area_id, include_archived=include_archived
    )
    return _reads(session, found)


@router.post("/projects/reorder", responses=NOT_FOUND)
def reorder_projects(session: SessionDep, data: ProjectReorder) -> list[ProjectRead]:
    """Set the display order of projects used in the sidebar."""
    return _reads(session, service.reorder_projects(session, data))


@router.get("/projects/overview")
def get_projects_overview(
    session: SessionDep, period: OverviewPeriod = "quarter", date: dt.date | None = None
) -> ProjectsOverviewRead:
    """Every project over the week, month, quarter or year containing `date` (default:
    today): execution stats from project tasks, the active projects and those finished in
    the period, and the ones due next, stalled or without a next step."""
    found = overview_service.get_overview(session, period, date or clock.today())

    def totals(found_totals: overview_service.Totals) -> ProjectTotalsRead:
        return ProjectTotalsRead(**vars(found_totals))

    return ProjectsOverviewRead(
        period=found.period,  # type: ignore[arg-type]
        range=DateRangeRead(start=found.view.start, end=found.view.end),
        previous_range=DateRangeRead(start=found.previous_view.start, end=found.previous_view.end),
        today=found.today,
        has_projects=found.has_projects,
        totals=totals(found.totals),
        previous=totals(found.previous),
        open=found.open,
        open_projects=found.open_projects,
        overdue=found.overdue,
        overdue_projects=found.overdue_projects,
        buckets=[
            ProjectsBucketRead(
                start=bucket.start,
                end=bucket.end,
                totals=totals(bucket.totals),
                open=bucket.open,
                overdue=bucket.overdue,
            )
            for bucket in found.buckets
        ],
        projects=[
            OverviewProjectRead(
                id=row.project.id,
                life_area_id=row.project.life_area_id,
                title=row.project.title,
                status=row.project.status,  # type: ignore[arg-type]
                start=row.start,
                due_date=row.project.due_date,
                completed_on=row.completed_on,
                done=row.done,
                total=row.total,
                open=row.open,
                overdue=row.overdue,
                pace_status=row.pace_status,  # type: ignore[arg-type]
            )
            for row in found.projects
        ],
        due_next=[row.project.id for row in found.due_next],
        stalled=[
            StalledProjectRead(project_id=item.project.id, days=item.days) for item in found.stalled
        ],
        no_next_step=[
            NoNextStepRead(project_id=item.project.id, open=item.open)
            for item in found.no_next_step
        ],
    )


@router.post("/projects", status_code=status.HTTP_201_CREATED, responses=CONFLICT)
def create_project(session: SessionDep, data: ProjectCreate) -> ProjectRead:
    return _read(session, service.create_project(session, data))


@router.get("/projects/{project_id}", responses=NOT_FOUND)
def get_project(session: SessionDep, project_id: UUID) -> ProjectRead:
    return _read(session, service.get_project(session, project_id))


@router.patch("/projects/{project_id}", responses=NOT_FOUND)
def update_project(session: SessionDep, project_id: UUID, data: ProjectUpdate) -> ProjectRead:
    return _read(session, service.update_project(session, project_id, data))


@router.post("/projects/{project_id}/reschedule", responses={**NOT_FOUND, **CONFLICT})
def reschedule_project(
    session: SessionDep, project_id: UUID, data: ProjectReschedule
) -> ProjectChange:
    """New start and due dates (dragged or resized on the calendar), with an undo batch."""
    project, batch_id = service.reschedule_project(session, project_id, data)
    return ProjectChange(project=_read(session, project), batch_id=batch_id)


@router.post("/projects/{project_id}/move", responses={**NOT_FOUND, **CONFLICT})
def move_project(session: SessionDep, project_id: UUID, data: ProjectMove) -> ProjectChange:
    """Move the project, and everything in it, to another life area or none. Undoable."""
    project, batch_id = service.move_project(session, project_id, data)
    return ProjectChange(project=_read(session, project), batch_id=batch_id)


@router.get("/projects/{project_id}/delete-preview", responses=NOT_FOUND)
def preview_project_delete(session: SessionDep, project_id: UUID) -> DeleteContents:
    """What the project holds, sub-projects' items included, for the delete dialog."""
    counts = trash.count_contents(session, service.get_project(session, project_id))
    return DeleteContents(**vars(counts), total=counts.total)


@router.delete("/projects/{project_id}", responses={**NOT_FOUND, **CONFLICT})
def delete_project(
    session: SessionDep, project_id: UUID, mode: DeleteMode | None = None
) -> TrashChange:
    """Move the project and its sections to the Trash. With contents, `mode=cascade` sends
    them too and `mode=unlink` keeps them (sub-projects move up, items fall back to the
    life area or the Inbox); without a mode the API answers 409. Undoable."""
    return TrashChange(batch_id=service.delete_project(session, project_id, mode).batch_id)


@router.post(
    "/projects/{project_id}/sections",
    status_code=status.HTTP_201_CREATED,
    responses={**NOT_FOUND, **CONFLICT},
)
def create_section(session: SessionDep, project_id: UUID, data: SectionCreate) -> SectionRead:
    return SectionRead.model_validate(service.create_section(session, project_id, data))


@router.post("/projects/{project_id}/sections/reorder", responses=NOT_FOUND)
def reorder_sections(
    session: SessionDep, project_id: UUID, data: SectionReorder
) -> list[SectionRead]:
    return [
        SectionRead.model_validate(section)
        for section in service.reorder_sections(session, project_id, data)
    ]


@router.patch("/sections/{section_id}", responses=NOT_FOUND)
def update_section(session: SessionDep, section_id: UUID, data: SectionUpdate) -> SectionRead:
    return SectionRead.model_validate(service.update_section(session, section_id, data))


@router.delete(
    "/sections/{section_id}", status_code=status.HTTP_204_NO_CONTENT, responses=NOT_FOUND
)
def delete_section(session: SessionDep, section_id: UUID) -> None:
    """Delete a section. Its tasks and templates stay in the project, unsectioned."""
    service.delete_section(session, section_id)


# ---------- Status and archiving (cascades) ----------


@router.get("/projects/{project_id}/page", responses=NOT_FOUND)
def get_project_page(
    session: SessionDep,
    project_id: UUID,
    period: OverviewPeriod = "quarter",
    date: dt.date | None = None,
) -> ProjectPageRead:
    """One project over the week, month, quarter or year containing `date` (default:
    today): its metrics, timeline, routine steps, task lists, agenda and pace."""
    page = area_page.get_project_page(session, project_id, period, date or clock.today())
    assert page.project is not None
    return ProjectPageRead.from_page(  # type: ignore[return-value]
        page,
        project=_read(session, page.project),
        parent_project=(
            _read(session, page.parent_project) if page.parent_project is not None else None
        ),
        sub_projects=[
            AreaProjectRead(
                id=item.project.id,
                title=item.project.title,
                status=item.project.status,  # type: ignore[arg-type]
                start=item.start,
                due_date=item.project.due_date,
                completed_on=item.completed_on,
                done=item.done,
                total=item.total,
            )
            for item in page.sub_projects
        ],
        pace=page.pace,
        pace_status=page.pace_status,
    )


@router.get("/projects/{project_id}/preview", responses=NOT_FOUND)
def preview_project_change(
    session: SessionDep, project_id: UUID, action: Literal["complete", "cancel"]
) -> ConfirmPreview:
    """What completing or cancelling the project would do to its items."""
    plan = cascades.plan_project(session, project_id, action)
    return ConfirmPreview(groups=previews.cascade(session, plan))


def _change(session: SessionDep, result: cascades.CascadeResult) -> ProjectChange:
    return ProjectChange(project=_read(session, result.item), batch_id=result.batch_id)  # type: ignore[arg-type]


@router.post("/projects/{project_id}/complete", responses={**NOT_FOUND, **CONFLICT})
def complete_project(session: SessionDep, project_id: UUID) -> ProjectChange:
    """Done: cancels open tasks and upcoming events, ends repeating events from today, and
    archives templates, routine steps and metrics. One change, undoable."""
    return _change(session, cascades.finish_project(session, project_id, "done"))


@router.post("/projects/{project_id}/cancel", responses={**NOT_FOUND, **CONFLICT})
def cancel_project(session: SessionDep, project_id: UUID) -> ProjectChange:
    """Cancelled, with the same effects on the project's items as completing it."""
    return _change(session, cascades.finish_project(session, project_id, "cancelled"))


@router.post("/projects/{project_id}/hold", responses={**NOT_FOUND, **CONFLICT})
def hold_project(session: SessionDep, project_id: UUID) -> ProjectChange:
    """Put an active project on hold. Its items stay as they are. Undoable."""
    return _change(session, cascades.hold_project(session, project_id))


@router.post("/projects/{project_id}/reopen", responses={**NOT_FOUND, **CONFLICT})
def reopen_project(session: SessionDep, project_id: UUID) -> ProjectChange:
    return _change(session, cascades.reopen_project(session, project_id))
