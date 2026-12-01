"""Projects and their sections. Status changes and archiving come with the cascade engine,
because they change the project's tasks and events too."""

from collections import defaultdict
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import date
from uuid import UUID

from sqlalchemy import case, func, select, update
from sqlalchemy.orm import Session

from app.errors import ConflictError, NotFoundError, UnprocessableError
from app.models import (
    Event,
    LifeArea,
    Metric,
    Project,
    ProjectSection,
    RoutineStep,
    Task,
    TaskTemplate,
)
from app.schemas.project import (
    ProjectCreate,
    ProjectMove,
    ProjectReorder,
    ProjectReschedule,
    ProjectUpdate,
    SectionCreate,
    SectionReorder,
    SectionUpdate,
)
from app.services import trash
from app.services.history import ChangeRecorder
from app.services.ownership import ensure_owner_open
from app.services.visibility import in_live_area


@dataclass(frozen=True)
class Progress:
    done: int
    total: int


# ---------- Projects ----------


def list_projects(
    session: Session, *, life_area_id: UUID | None = None, include_archived: bool = False
) -> Sequence[Project]:
    query = select(Project)
    if life_area_id is not None:
        query = query.where(Project.life_area_id == life_area_id)
    if not include_archived:
        query = query.where(in_live_area(Project.life_area_id))
    return session.scalars(query.order_by(Project.sort_order, Project.id)).all()


def get_project(session: Session, project_id: UUID) -> Project:
    project = session.get(Project, project_id)
    if project is None:
        raise NotFoundError(f"Project {project_id} not found")
    return project


def sections_of(session: Session, project: Project) -> Sequence[ProjectSection]:
    return sections_by_project(session, [project.id]).get(project.id, [])


def sections_by_project(
    session: Session, project_ids: Iterable[UUID]
) -> dict[UUID, list[ProjectSection]]:
    """Each project's sections in order, for many projects in one query."""
    found: dict[UUID, list[ProjectSection]] = defaultdict(list)
    for section in session.scalars(
        select(ProjectSection)
        .where(ProjectSection.project_id.in_(list(project_ids)))
        .order_by(ProjectSection.sort_order, ProjectSection.id)
    ):
        found[section.project_id].append(section)
    return found


def progress_of(session: Session, project: Project) -> Progress:
    """Done one-off tasks out of all that aren't cancelled or archived.

    Recurring occurrences don't count: they are created a week at a time and would keep
    moving the total.
    """
    return progress_by_project(session, [project.id]).get(project.id, Progress(0, 0))


def progress_by_project(session: Session, project_ids: Iterable[UUID]) -> dict[UUID, Progress]:
    """`progress_of` for many projects in one query. Projects with no tasks are left out."""
    rows = session.execute(
        select(
            Task.project_id,
            func.count(case((Task.status == "done", 1))),
            func.count(Task.id),
        )
        .where(
            Task.project_id.in_(list(project_ids)),
            Task.occurrence_date.is_(None),
            in_live_area(Task.life_area_id),
            Task.status != "cancelled",
        )
        .group_by(Task.project_id)
    )
    return {
        project_id: Progress(done=done, total=total)
        for project_id, done, total in rows
        if project_id is not None
    }


def has_items(session: Session, project: Project) -> bool:
    """Whether anything belongs to the project, archived items included. Its sections
    don't count: they are deleted with it."""
    return project.id in projects_with_items(session, [project.id])


def projects_with_items(session: Session, project_ids: Iterable[UUID]) -> set[UUID]:
    """Which of these projects hold anything (`has_items`), in one query per kind."""
    ids = list(project_ids)
    if not ids:
        return set()
    found = set(
        session.scalars(
            select(Project.parent_project_id).where(Project.parent_project_id.in_(ids)).distinct()
        )
    )
    for model in (Task, TaskTemplate, Event, Metric, RoutineStep):
        found.update(
            session.scalars(select(model.project_id).where(model.project_id.in_(ids)).distinct())
        )
    return {project_id for project_id in found if project_id is not None}


def create_project(session: Session, data: ProjectCreate) -> Project:
    """A project in a life area, or standalone with none. A sub-project takes its parent's
    life area."""
    values = data.model_dump()
    if data.parent_project_id is not None:
        parent = session.get(Project, data.parent_project_id)
        if parent is None:
            raise UnprocessableError(f"Parent project {data.parent_project_id} not found")
        if parent.parent_project_id is not None:
            raise UnprocessableError("Sub-projects can't be nested more than one level.")
        if "life_area_id" in data.model_fields_set and data.life_area_id != parent.life_area_id:
            raise UnprocessableError("A sub-project must belong to its parent project's life area.")
        if data.metrics_enabled:
            raise UnprocessableError("Sub-projects cannot enable metrics.")
        ensure_owner_open(session, parent.life_area_id, parent.id)
        values["life_area_id"] = parent.life_area_id
    elif data.life_area_id is not None:
        _open_life_area(session, data.life_area_id)
    _check_dates(data.start_date, data.due_date)
    last_position = session.scalar(
        select(func.max(Project.sort_order)).where(
            Project.life_area_id.is_(None)
            if values["life_area_id"] is None
            else Project.life_area_id == values["life_area_id"]
        )
    )
    project = Project(**values, sort_order=0 if last_position is None else last_position + 1)
    session.add(project)
    return _save(session, project)


def update_project(session: Session, project_id: UUID, data: ProjectUpdate) -> Project:
    project = get_project(session, project_id)
    changes = data.model_dump(exclude_unset=True)
    if changes.get("metrics_enabled") is True and project.parent_project_id is not None:
        raise UnprocessableError("Sub-projects cannot enable metrics.")
    if (
        changes.get("metrics_enabled") is False
        and session.scalar(select(Metric.id).where(Metric.project_id == project.id).limit(1))
        is not None
    ):
        raise ConflictError(
            "This project has metrics. Delete or move them before turning metrics off."
        )
    _check_dates(
        changes.get("start_date", project.start_date), changes.get("due_date", project.due_date)
    )
    for field, value in changes.items():
        setattr(project, field, value)
    return _save(session, project)


def reorder_projects(session: Session, data: ProjectReorder) -> Sequence[Project]:
    """Set the display order of projects, in one step."""
    if len(set(data.project_ids)) != len(data.project_ids):
        raise UnprocessableError("A project can only appear once in the new order.")
    listed = [get_project(session, project_id) for project_id in data.project_ids]
    others = session.scalars(
        select(Project)
        .where(Project.id.not_in(data.project_ids))
        .order_by(Project.sort_order, Project.id)
    ).all()
    for position, project in enumerate([*listed, *others]):
        project.sort_order = position
    session.commit()
    return list_projects(session)


def _check_dates(start_date: date | None, due_date: date | None) -> None:
    if start_date is not None and due_date is not None and due_date < start_date:
        raise UnprocessableError("The due date can't be before the start date.")


def reschedule_project(
    session: Session, project_id: UUID, data: ProjectReschedule
) -> tuple[Project, str | None]:
    """New start and due dates (a bar dragged or resized on the calendar), recorded so the
    change can be undone. A finished project keeps its dates."""
    project = get_project(session, project_id)
    if not project.is_open:
        raise ConflictError(f"Project {project_id} is finished. Reopen it first.")
    changes = data.model_dump(exclude_unset=True)
    start_date = changes.get("start_date", project.start_date)
    _check_dates(start_date, data.due_date)
    history = ChangeRecorder(session)
    history.set(project, "start_date", start_date)
    history.set(project, "due_date", data.due_date)
    return _save(session, project), history.batch_id


def move_project(
    session: Session, project_id: UUID, data: ProjectMove
) -> tuple[Project, str | None]:
    """Move the project to another life area, or out of any (standalone). Its sub-projects
    and every item in them move too. Undo moves them all back.

    The (project_id, life_area_id) keys carry items along when the project had a life area;
    a standalone project's items have none, so the keys skip them and they are moved here.
    """
    project = get_project(session, project_id)
    if project.parent_project_id is not None:
        raise UnprocessableError("A sub-project belongs to its parent project's life area.")
    if data.life_area_id is not None:
        _open_life_area(session, data.life_area_id)
    history = ChangeRecorder(session)
    if project.life_area_id != data.life_area_id:
        # Load everything before the move: the database's cascade would otherwise change
        # the items first, and the change wouldn't be recorded for undo.
        subs = session.scalars(select(Project).where(Project.parent_project_id == project.id)).all()
        project_ids = [project.id, *(sub.id for sub in subs)]
        items = [
            item
            for model in (Task, TaskTemplate, Event, Metric, RoutineStep)
            for item in session.scalars(select(model).where(model.project_id.in_(project_ids)))
        ]
        # The project first, so its items' keys point at a row that exists.
        history.set(project, "life_area_id", data.life_area_id)
        session.flush()
        for sub in subs:
            history.set(sub, "life_area_id", data.life_area_id)
        session.flush()
        for item in items:
            history.set(item, "life_area_id", data.life_area_id)
    return _save(session, project), history.batch_id


def delete_project(
    session: Session, project_id: UUID, mode: trash.DeleteMode | None = None
) -> trash.TrashResult:
    """Move the project to the Trash, its sections with it. With contents, `mode` says
    whether they go with it (cascade) or stay, falling back to its life area (unlink)."""
    return trash.delete_container(session, get_project(session, project_id), mode)


# ---------- Sections ----------


def get_section(session: Session, section_id: UUID) -> ProjectSection:
    section = session.get(ProjectSection, section_id)
    if section is None:
        raise NotFoundError(f"Section {section_id} not found")
    return section


def create_section(session: Session, project_id: UUID, data: SectionCreate) -> ProjectSection:
    project = get_project(session, project_id)
    ensure_owner_open(session, project.life_area_id, project.id)
    last_position = session.scalar(
        select(func.max(ProjectSection.sort_order)).where(ProjectSection.project_id == project.id)
    )
    section = ProjectSection(
        project_id=project.id,
        title=data.title,
        sort_order=0 if last_position is None else last_position + 1,
    )
    session.add(section)
    return _save_section(session, section)


def update_section(session: Session, section_id: UUID, data: SectionUpdate) -> ProjectSection:
    section = get_section(session, section_id)
    for field, value in data.model_dump(exclude_unset=True).items():
        setattr(section, field, value)
    return _save_section(session, section)


def reorder_sections(
    session: Session, project_id: UUID, data: SectionReorder
) -> Sequence[ProjectSection]:
    """Set the display order of a project's sections, in one step."""
    if len(set(data.section_ids)) != len(data.section_ids):
        raise UnprocessableError("A section can only appear once in the new order.")
    project = get_project(session, project_id)
    listed = [get_section(session, section_id) for section_id in data.section_ids]
    if any(section.project_id != project.id for section in listed):
        raise UnprocessableError("Every section must belong to this project.")
    others = session.scalars(
        select(ProjectSection)
        .where(
            ProjectSection.project_id == project.id,
            ProjectSection.id.not_in(data.section_ids),
        )
        .order_by(ProjectSection.sort_order, ProjectSection.id)
    ).all()
    for position, section in enumerate([*listed, *others]):
        section.sort_order = position
    session.commit()
    return sections_of(session, project)


def delete_section(session: Session, section_id: UUID) -> None:
    """Delete a section. Its tasks and templates stay in the project, unsectioned.

    Clearing only section_id keeps project_id; SQLite's ON DELETE SET NULL on the
    composite key would have cleared both.
    """
    section = get_section(session, section_id)
    for model in (Task, TaskTemplate):
        session.execute(update(model).where(model.section_id == section.id).values(section_id=None))
    session.delete(section)
    session.commit()


# ---------- Helpers ----------


def _open_life_area(session: Session, life_area_id: UUID) -> None:
    life_area = session.get(LifeArea, life_area_id)
    if life_area is None:
        raise UnprocessableError(f"Life area {life_area_id} not found")
    if life_area.archived_at is not None:
        raise ConflictError(f"Life area {life_area_id} is archived. Restore it first.")


def _save(session: Session, project: Project) -> Project:
    session.commit()
    session.refresh(project)
    return project


def _save_section(session: Session, section: ProjectSection) -> ProjectSection:
    session.commit()
    session.refresh(section)
    return section
