"""Tags: labels on tasks and events, managed in Settings > Tags.

Names are unique per user whatever their case (`#Work` and `#work` are one tag). Deleting a
tag takes it off every item and moves it out of sight (`deleted_at`); merging moves its
items onto another tag first. Neither is undone: the Trash purge removes the row after 30
days, and the name is free again at once.
"""

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import Uuid, delete, func, literal, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.errors import ConflictError, NotFoundError, UnprocessableError
from app.models import Event, EventTag, Tag, Task, TaskTag
from app.models.base import utc_now
from app.models.soft_delete import INCLUDE_DELETED
from app.schemas.tag import TagCreate, TagUpdate
from app.services.visibility import in_live_area


@dataclass(frozen=True)
class TagSummary:
    id: UUID
    name: str
    color: str | None
    task_count: int
    event_count: int
    created_at: datetime


def get_tag(session: Session, tag_id: UUID) -> Tag:
    tag = session.get(Tag, tag_id)
    if tag is None:
        raise NotFoundError(f"Tag {tag_id} not found")
    return tag


def list_tags(session: Session) -> list[TagSummary]:
    """Every live tag by name, with how many live tasks and events carry it."""
    task_counts = (
        select(TaskTag.tag_id, func.count().label("n"))
        .join(Task, Task.id == TaskTag.task_id)
        .where(in_live_area(Task.life_area_id))
        .group_by(TaskTag.tag_id)
        .subquery()
    )
    event_counts = (
        select(EventTag.tag_id, func.count().label("n"))
        .join(Event, Event.id == EventTag.event_id)
        .where(Event.archived_at.is_(None))
        .group_by(EventTag.tag_id)
        .subquery()
    )
    rows = session.execute(
        select(Tag, task_counts.c.n, event_counts.c.n)
        .outerjoin(task_counts, task_counts.c.tag_id == Tag.id)
        .outerjoin(event_counts, event_counts.c.tag_id == Tag.id)
        .order_by(func.lower(Tag.name), Tag.id)
    )
    return [
        TagSummary(tag.id, tag.name, tag.color, tasks or 0, events or 0, tag.created_at)
        for tag, tasks, events in rows
    ]


def _check_name_free(session: Session, name: str, keep: UUID | None = None) -> None:
    query = select(Tag.id).where(func.lower(Tag.name) == name.lower())
    if keep is not None:
        query = query.where(Tag.id != keep)
    if session.scalar(query) is not None:
        raise ConflictError(f"There is already a tag named #{name}.")


def create_tag(session: Session, data: TagCreate) -> Tag:
    _check_name_free(session, data.name)
    tag = Tag(name=data.name, color=data.color)
    session.add(tag)
    session.commit()
    session.refresh(tag)
    return tag


def update_tag(session: Session, tag_id: UUID, data: TagUpdate) -> Tag:
    tag = get_tag(session, tag_id)
    changes = data.model_dump(exclude_unset=True)
    name = changes.get("name")
    if name is not None:
        _check_name_free(session, name, keep=tag.id)
        tag.name = name
    if "color" in changes:
        tag.color = changes["color"]
    session.commit()
    session.refresh(tag)
    return tag


def delete_tag(session: Session, tag_id: UUID) -> None:
    tag = get_tag(session, tag_id)
    _unlink(session, tag.id)
    tag.deleted_at = utc_now()
    session.commit()
    session.expire_all()  # items loaded earlier still list the tag


def merge_tag(session: Session, tag_id: UUID, into_tag_id: UUID) -> Tag:
    """Give every item of `tag_id` the tag `into_tag_id` (items with both keep one), then
    delete `tag_id`. Returns the tag merged into."""
    source = get_tag(session, tag_id)
    target = get_tag(session, into_tag_id)
    if source.id == target.id:
        raise UnprocessableError("A tag can't be merged into itself.")
    links: tuple[tuple[type[Any], Any], ...] = (
        (TaskTag, TaskTag.task_id),
        (EventTag, EventTag.event_id),
    )
    for link, item in links:
        moved = select(item, link.user_id, literal(target.id, Uuid)).where(link.tag_id == source.id)
        session.execute(
            insert(link)
            .from_select([item.key, "user_id", "tag_id"], moved)
            .on_conflict_do_nothing()
        )
    _unlink(session, source.id)
    source.deleted_at = utc_now()
    session.commit()
    session.expire_all()
    return target


def _unlink(session: Session, tag_id: UUID) -> None:
    session.execute(delete(TaskTag).where(TaskTag.tag_id == tag_id))
    session.execute(delete(EventTag).where(EventTag.tag_id == tag_id))


def _live_tags(session: Session, tag_ids: Sequence[UUID]) -> list[UUID]:
    wanted = list(dict.fromkeys(tag_ids))
    found = set(session.scalars(select(Tag.id).where(Tag.id.in_(wanted))))
    missing = [tag_id for tag_id in wanted if tag_id not in found]
    if missing:
        raise UnprocessableError(f"Tag {missing[0]} not found")
    return wanted


def add_task_tags(session: Session, task: Task, tag_ids: Sequence[UUID]) -> None:
    """Link a new task (not yet committed) to its tags."""
    for tag_id in _live_tags(session, tag_ids):
        session.add(TaskTag(task_id=task.id, tag_id=tag_id))


def set_task_tags(session: Session, task: Task, tag_ids: Sequence[UUID]) -> Task:
    _replace_links(session, TaskTag, TaskTag.task_id, task.id, _live_tags(session, tag_ids))
    session.commit()
    session.refresh(task)
    return task


def set_event_tags(session: Session, event: Event, tag_ids: Sequence[UUID]) -> Event:
    _replace_links(session, EventTag, EventTag.event_id, event.id, _live_tags(session, tag_ids))
    session.commit()
    session.refresh(event)
    return event


def _replace_links(
    session: Session, link: type[Any], item_column: Any, item_id: UUID, tag_ids: list[UUID]
) -> None:
    current = set(session.scalars(select(link.tag_id).where(item_column == item_id)))
    gone = current - set(tag_ids)
    if gone:
        session.execute(delete(link).where(item_column == item_id, link.tag_id.in_(gone)))
    for tag_id in tag_ids:
        if tag_id not in current:
            session.add(link(**{item_column.key: item_id, "tag_id": tag_id}))
    session.flush()


def purge_deleted(session: Session, cutoff: datetime | None) -> int:
    """Remove for good tags deleted before `cutoff` (all deleted ones when None)."""
    query = delete(Tag).where(Tag.deleted_at.is_not(None))
    if cutoff is not None:
        query = query.where(Tag.deleted_at < cutoff)
    return session.execute(query.execution_options(**INCLUDE_DELETED)).rowcount  # type: ignore[attr-defined]
