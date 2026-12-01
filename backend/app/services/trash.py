"""The 30-day Trash: deleting moves items here, and they can be restored or purged.

Deleting sets `deleted_at` on the item and on everything that goes with it, all with the
same value, so that value names one delete: a "group" in the Trash. The group's root is
what the user deleted; the rest went with it. Every field change is recorded under one
batch id, so the delete can also be undone straight away.

Life areas and projects with contents are deleted in one of two ways:

- cascade: their contents go to the Trash with them;
- unlink: their contents stay. A life area's projects become standalone and its items lose
  their life area (metrics, which need an owner, go to the Trash with it). A project's
  sub-projects move up a level, and its items fall back to its life area (or the Inbox).

Restoring brings back the whole group. If the root's parent is in the Trash too, the
choice is to restore the parent with it, or to restore it alone into the Inbox. A parent
that was purged has already been unlinked, so the item comes back into the Inbox.
"""

from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any, Literal
from uuid import UUID

from sqlalchemy import delete, func, select, update
from sqlalchemy.orm import Session

from app.errors import ConflictError, NotFoundError, UnprocessableError
from app.models import (
    Base,
    BlockTemplateItem,
    Event,
    LifeArea,
    Metric,
    Project,
    ProjectSection,
    Routine,
    RoutineStep,
    Task,
    TaskTemplate,
)
from app.models.base import utc_now
from app.models.soft_delete import INCLUDE_DELETED
from app.services import attachments, tags
from app.services.history import ENTITY_TYPES, ChangeRecorder

RETENTION_DAYS = 30

DeleteMode = Literal["cascade", "unlink"]
RestoreMode = Literal["restore_with_parent", "restore_to_inbox"]

# Every table with a Trash, in the order a group's root is chosen: the biggest container
# in a group is what the user deleted.
TRASH_MODELS: dict[str, type[Base]] = {
    "life_area": LifeArea,
    "project": Project,
    "routine": Routine,
    "task_template": TaskTemplate,
    "event": Event,
    "metric": Metric,
    "routine_step": RoutineStep,
    "task": Task,
}
OWNED_MODELS: tuple[type[Any], ...] = (Task, TaskTemplate, Event, Metric, RoutineStep)
ITEM_MODELS: tuple[type[Any], ...] = (Project, *OWNED_MODELS)


@dataclass(frozen=True)
class TrashResult:
    batch_id: str | None


# ---------- Moving to the Trash ----------


class _Deleter:
    """One delete: a single deleted_at value, recorded under one batch."""

    def __init__(self, session: Session) -> None:
        self.session = session
        self.history = ChangeRecorder(session)
        self.stamp = _unique_stamp(session)
        self.trashed: list[Base] = []

    def trash(self, items: Iterable[Any]) -> None:
        for item in items:
            if item.deleted_at is None:
                self.history.set(item, "deleted_at", self.stamp)
                self.trashed.append(item)
                _leave_block_templates(self.session, item)

    def finish(self) -> TrashResult:
        self.session.commit()
        _forget(self.session, self.trashed)
        return TrashResult(self.history.batch_id)


def trash_item(session: Session, item: Any, with_items: Iterable[Any] = ()) -> TrashResult:
    """Move one item (and what goes with it, such as a routine's steps) to the Trash."""
    deleter = _Deleter(session)
    deleter.trash([item, *with_items])
    return deleter.finish()


def contents(session: Session, item: LifeArea | Project) -> list[Any]:
    """Everything a life area or project holds, sub-projects' items included."""
    if isinstance(item, LifeArea):
        found: list[Any] = []
        for model in ITEM_MODELS:
            found.extend(session.scalars(select(model).where(model.life_area_id == item.id)))
        return found
    project_ids = [item.id, *_sub_project_ids(session, item.id)]
    found = list(session.scalars(select(Project).where(Project.parent_project_id == item.id)))
    for model in OWNED_MODELS:
        found.extend(session.scalars(select(model).where(model.project_id.in_(project_ids))))
    return found


def delete_container(
    session: Session, item: LifeArea | Project, mode: DeleteMode | None
) -> TrashResult:
    """Delete a life area or a project. With contents, `mode` must say what happens to
    them; without it the API answers 409 so a client never deletes contents by surprise."""
    held = contents(session, item)
    if held and mode is None:
        kind = "life area" if isinstance(item, LifeArea) else "project"
        raise ConflictError(
            f"This {kind} isn't empty. Choose whether its contents go to the Trash with it "
            "(mode=cascade) or stay without it (mode=unlink)."
        )
    deleter = _Deleter(session)
    if mode == "unlink" and held:
        if isinstance(item, LifeArea):
            _unlink_area(deleter, item, held)
        else:
            _unlink_project(deleter, item)
    else:
        deleter.trash(held)
    deleter.trash([item])
    return deleter.finish()


def _unlink_area(deleter: _Deleter, area: LifeArea, held: list[Any]) -> None:
    for item in held:
        if isinstance(item, Metric) and item.project_id is None:
            deleter.trash([item])  # a metric needs an owner
        else:
            deleter.history.set(item, "life_area_id", None)


def _unlink_project(deleter: _Deleter, project: Project) -> None:
    session = deleter.session
    for sub in session.scalars(select(Project).where(Project.parent_project_id == project.id)):
        deleter.history.set(sub, "parent_project_id", None)
    for model in OWNED_MODELS:
        for item in session.scalars(select(model).where(model.project_id == project.id)):
            if isinstance(item, Metric) and project.life_area_id is None:
                deleter.trash([item])  # a metric needs an owner
                continue
            deleter.history.set(item, "project_id", None)
            if hasattr(item, "section_id"):
                deleter.history.set(item, "section_id", None)


# ---------- What a delete would do ----------


@dataclass(frozen=True)
class ContentCounts:
    """What a life area or project holds, for the two-option delete dialog."""

    projects: int = 0
    tasks: int = 0
    events: int = 0
    templates: int = 0
    routine_steps: int = 0
    metrics: int = 0
    # Metrics that go to the Trash even when unlinking, because they would have no owner.
    metrics_trashed_on_unlink: int = 0

    @property
    def total(self) -> int:
        return (
            self.projects
            + self.tasks
            + self.events
            + self.templates
            + self.routine_steps
            + self.metrics
        )


def count_contents(session: Session, item: LifeArea | Project) -> ContentCounts:
    held = contents(session, item)

    def count(model: type) -> int:
        return sum(isinstance(found, model) for found in held)

    if isinstance(item, LifeArea):
        orphaned = sum(isinstance(found, Metric) and found.project_id is None for found in held)
    else:
        orphaned = (
            sum(isinstance(found, Metric) and found.project_id == item.id for found in held)
            if item.life_area_id is None
            else 0
        )
    return ContentCounts(
        projects=count(Project),
        tasks=count(Task),
        events=count(Event),
        templates=count(TaskTemplate),
        routine_steps=count(RoutineStep),
        metrics=count(Metric),
        metrics_trashed_on_unlink=orphaned,
    )


# ---------- Listing ----------


@dataclass(frozen=True)
class ParentRef:
    kind: str
    id: UUID
    title: str
    in_trash: bool


@dataclass
class TrashEntry:
    kind: str
    item: Any
    deleted_at: datetime
    expires_in_days: int
    # How many other items went to the Trash with it.
    with_items: int = 0
    parent: ParentRef | None = None
    others: list[Any] = field(default_factory=list)


def list_trash(session: Session, query: str | None = None) -> list[TrashEntry]:
    """Everything in the Trash, one entry per delete, newest first."""
    groups: dict[datetime, list[Any]] = {}
    for model in TRASH_MODELS.values():
        rows = session.scalars(
            select(model)
            .where(model.deleted_at.is_not(None))  # type: ignore[attr-defined]
            .execution_options(**INCLUDE_DELETED)
        ).all()
        for row in rows:
            groups.setdefault(row.deleted_at, []).append(row)  # type: ignore[attr-defined]

    now = utc_now()
    entries = []
    for stamp, rows in groups.items():
        root = _root(rows)
        entry = TrashEntry(
            kind=ENTITY_TYPES[type(root)],
            item=root,
            deleted_at=stamp,
            expires_in_days=_expires_in_days(stamp, now),
            with_items=len(rows) - 1,
            parent=_parent(session, root),
        )
        if query and query.casefold() not in root.title.casefold():
            continue
        entries.append(entry)
    entries.sort(key=lambda entry: (entry.deleted_at, entry.item.id), reverse=True)
    return entries


def _expires_in_days(stamp: datetime, now: datetime) -> int:
    left = stamp + timedelta(days=RETENTION_DAYS) - now
    return max(0, left.days + (1 if left.seconds or left.microseconds else 0))


def _root(rows: Sequence[Any]) -> Any:
    ids = {row.id for row in rows}
    order = list(TRASH_MODELS.values())
    candidates = sorted(rows, key=lambda row: (order.index(type(row)), row.id))
    for row in candidates:
        if isinstance(row, Project) and row.parent_project_id in ids:
            continue
        return row
    return candidates[0]


def _parent(session: Session, item: Any) -> ParentRef | None:
    """The container the item belongs to: a routine step's routine, else its project or
    sub-project's parent, else its life area."""
    targets: list[tuple[type[Any], UUID | None]] = []
    if isinstance(item, RoutineStep):
        targets.append((Routine, item.routine_id))
    if isinstance(item, Project):
        targets.append((Project, item.parent_project_id))
    elif hasattr(item, "project_id"):
        targets.append((Project, item.project_id))
    if hasattr(item, "life_area_id"):
        targets.append((LifeArea, item.life_area_id))
    for model, parent_id in targets:
        if parent_id is None:
            continue
        parent = _get(session, model, parent_id)
        if parent is None:
            continue
        in_trash = parent.deleted_at is not None
        if in_trash or model is not Routine:
            return ParentRef(ENTITY_TYPES[model], parent.id, parent.title, in_trash)
    return None


# ---------- Restoring ----------


def restore(
    session: Session, kind: str, item_id: UUID, mode: RestoreMode = "restore_with_parent"
) -> TrashResult:
    """Bring a delete back: the item and everything that went with it.

    When its parent is in the Trash too, restore_with_parent brings the parent back as
    well; restore_to_inbox restores it alone, with no life area or project. A routine step
    always comes back with its routine, and a metric with its owner, since neither can be
    on its own.
    """
    item = _trashed(session, kind, item_id)
    history = ChangeRecorder(session)
    _restore(session, item, mode, history)
    session.commit()
    session.expire_all()
    return TrashResult(history.batch_id)


def _restore(session: Session, item: Any, mode: RestoreMode, history: ChangeRecorder) -> None:
    parent = _parent(session, item)
    if parent is not None and parent.in_trash:
        must_follow = isinstance(item, Metric) or (
            isinstance(item, RoutineStep) and parent.kind == "routine"
        )
        if mode == "restore_with_parent" or must_follow:
            _restore(session, _get(session, TRASH_MODELS[parent.kind], parent.id), mode, history)
        else:
            _to_inbox(item, history)
    if item.deleted_at is None:
        return
    group = _group(session, item.deleted_at)
    for row in group:
        history.set(row, "deleted_at", None)
    session.flush()
    for row in group:
        _follow_project_area(session, row, history)


def _follow_project_area(session: Session, item: Any, history: ChangeRecorder) -> None:
    """A project may have moved to another life area (or out of one) while the item was in
    the Trash; it takes the project's life area again."""
    if isinstance(item, Project):
        if item.parent_project_id is None:
            return
        parent = _get(session, Project, item.parent_project_id)
    elif getattr(item, "project_id", None) is not None:
        parent = _get(session, Project, item.project_id)
    else:
        return
    if parent is not None and item.life_area_id != parent.life_area_id:
        history.set(item, "life_area_id", parent.life_area_id)


def _to_inbox(item: Any, history: ChangeRecorder) -> None:
    if isinstance(item, Project):
        history.set(item, "parent_project_id", None)
        history.set(item, "life_area_id", None)
        return
    for column in ("section_id", "project_id", "life_area_id"):
        if hasattr(item, column):
            history.set(item, column, None)


# ---------- Purging ----------


def purge(session: Session, kind: str, item_id: UUID) -> None:
    """Delete one Trash entry for good: the item and everything deleted with it."""
    item = _trashed(session, kind, item_id)
    _, files = _purge_groups(session, [item.deleted_at])
    session.commit()
    session.expire_all()
    attachments.delete_objects(files)


def empty(session: Session) -> int:
    """Delete everything in the Trash for good. Returns how many items went."""
    return purge_older_than(session, None)


def purge_older_than(session: Session, cutoff: datetime | None) -> int:
    """Purge every group deleted before `cutoff` (everything when None). The 30-day clean-up
    runs this with now minus 30 days."""
    stamps: set[datetime] = set()
    for model in TRASH_MODELS.values():
        column = model.deleted_at  # type: ignore[attr-defined]
        query = select(column).where(column.is_not(None)).distinct()
        if cutoff is not None:
            query = query.where(column < cutoff)
        stamps.update(session.scalars(query.execution_options(**INCLUDE_DELETED)))
    count, files = _purge_groups(session, sorted(stamps))
    # Deleted tags aren't listed in the Trash, but they leave with it.
    tags.purge_deleted(session, cutoff)
    session.commit()
    session.expire_all()
    attachments.delete_objects(files)
    return count


def _purge_groups(session: Session, stamps: Sequence[datetime]) -> tuple[int, list[str]]:
    """Hard-delete every row deleted at one of `stamps`. Rows elsewhere that point at them
    (items deleted on their own earlier, tasks made from a template) are unlinked first.

    Returns how many items went, and the stored files of purged tasks: their rows go by
    cascade, and the caller deletes the objects once the transaction is committed."""
    if not stamps:
        return 0, []
    ids: dict[type[Any], list[UUID]] = {}
    for model in TRASH_MODELS.values():
        column = model.deleted_at  # type: ignore[attr-defined]
        ids[model] = list(
            session.scalars(
                select(model.id).where(column.in_(stamps)).execution_options(**INCLUDE_DELETED)  # type: ignore[attr-defined]
            )
        )

    gone = ids
    area_ids, project_ids = gone[LifeArea], gone[Project]
    template_ids, step_ids = gone[TaskTemplate], gone[RoutineStep]

    # Unlink what stays from what goes.
    if template_ids:
        session.execute(
            update(Task)
            .where(Task.template_id.in_(template_ids), Task.id.not_in(gone[Task]))
            .values(template_id=None, occurrence_date=None)
        )
    if step_ids:
        session.execute(
            update(Metric)
            .where(Metric.routine_step_id.in_(step_ids), Metric.id.not_in(gone[Metric]))
            .values(routine_step_id=None, source="manual")
        )
    if gone[Routine]:
        session.execute(
            update(Metric)
            .where(Metric.routine_id.in_(gone[Routine]), Metric.id.not_in(gone[Metric]))
            .values(routine_id=None, source="manual")
        )
    if project_ids:
        session.execute(
            update(Project)
            .where(Project.parent_project_id.in_(project_ids), Project.id.not_in(project_ids))
            .values(parent_project_id=None)
        )
        for model in OWNED_MODELS:
            staying = model.project_id.in_(project_ids) & model.id.not_in(gone[model])
            if model is Metric:
                # A metric left without an owner goes too.
                gone[Metric] += list(session.scalars(select(Metric.id).where(staying)))
                continue
            values: dict[str, Any] = {"project_id": None}
            if hasattr(model, "section_id"):
                values["section_id"] = None
            session.execute(update(model).where(staying).values(**values))
    if area_ids:
        session.execute(
            update(Project)
            .where(Project.life_area_id.in_(area_ids), Project.id.not_in(project_ids))
            .values(life_area_id=None)
        )
        for model in OWNED_MODELS:
            staying = model.life_area_id.in_(area_ids) & model.id.not_in(gone[model])
            if model is Metric:
                gone[Metric] += list(
                    session.scalars(select(Metric.id).where(staying, Metric.project_id.is_(None)))
                )
                continue
            session.execute(update(model).where(staying).values(life_area_id=None))

    files = attachments.keys_for_tasks(session, gone[Task])
    # Then delete, children before parents.
    count = 0
    order = (Task, TaskTemplate, Event, Metric, RoutineStep, Routine)
    for model in order:
        if gone[model]:
            count += session.execute(delete(model).where(model.id.in_(gone[model]))).rowcount  # type: ignore[attr-defined]
    if project_ids:
        session.execute(delete(ProjectSection).where(ProjectSection.project_id.in_(project_ids)))
        # Sub-projects before their parents.
        session.execute(
            update(Project).where(Project.id.in_(project_ids)).values(parent_project_id=None)
        )
        count += session.execute(delete(Project).where(Project.id.in_(project_ids))).rowcount  # type: ignore[attr-defined]
    if area_ids:
        count += session.execute(delete(LifeArea).where(LifeArea.id.in_(area_ids))).rowcount  # type: ignore[attr-defined]
    return count, files


# ---------- Helpers ----------


def _group(session: Session, stamp: datetime) -> list[Any]:
    rows: list[Any] = []
    for model in TRASH_MODELS.values():
        rows.extend(
            session.scalars(
                select(model)
                .where(model.deleted_at == stamp)  # type: ignore[attr-defined]
                .execution_options(**INCLUDE_DELETED)
            )
        )
    return rows


def _get(session: Session, model: type[Any], item_id: UUID) -> Any:
    return session.get(model, item_id, execution_options=INCLUDE_DELETED)


def _trashed(session: Session, kind: str, item_id: UUID) -> Any:
    model = TRASH_MODELS.get(kind)
    if model is None:
        raise UnprocessableError(f"Unknown kind {kind}")
    item = _get(session, model, item_id)
    if item is None or item.deleted_at is None:
        raise NotFoundError(f"No {kind} {item_id} in the Trash")
    return item


def _leave_block_templates(session: Session, item: Any) -> None:
    """A trashed event or recurring task leaves the block templates it was in, as deleting
    it did before the Trash. Restoring it doesn't put it back."""
    if isinstance(item, Event):
        session.execute(delete(BlockTemplateItem).where(BlockTemplateItem.event_id == item.id))
    elif isinstance(item, TaskTemplate):
        session.execute(
            delete(BlockTemplateItem).where(BlockTemplateItem.task_template_id == item.id)
        )


def _sub_project_ids(session: Session, project_id: UUID) -> list[UUID]:
    return list(session.scalars(select(Project.id).where(Project.parent_project_id == project_id)))


def _unique_stamp(session: Session) -> datetime:
    """A deleted_at no earlier delete used, since the value identifies the group."""
    stamp = utc_now()
    while any(
        session.scalar(
            select(func.count())
            .select_from(model)
            .where(model.deleted_at == stamp)  # type: ignore[attr-defined]
            .execution_options(**INCLUDE_DELETED)
        )
        for model in TRASH_MODELS.values()
    ):
        stamp += timedelta(microseconds=1)
    return stamp


def _forget(session: Session, items: Iterable[Base]) -> None:
    """Drop trashed rows from the session, so later reads in it don't see them."""
    for item in items:
        if item in session:
            session.expunge(item)
    session.expire_all()


__all__ = [
    "RETENTION_DAYS",
    "ContentCounts",
    "DeleteMode",
    "RestoreMode",
    "TrashEntry",
    "TrashResult",
    "contents",
    "count_contents",
    "delete_container",
    "empty",
    "list_trash",
    "purge",
    "purge_older_than",
    "restore",
    "trash_item",
]
