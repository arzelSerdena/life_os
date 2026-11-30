"""What lists show: tasks and projects have no archive of their own, so they are hidden
while their life area is archived. Rows in the Trash are left out by every query anyway
(app.models.soft_delete)."""

from typing import Any
from uuid import UUID

from sqlalchemy import ColumnElement, or_, select
from sqlalchemy.orm import Session

from app.models import LifeArea


def in_live_area(life_area_id: Any) -> ColumnElement[bool]:
    """The item has no life area, or its life area isn't archived."""
    archived = select(LifeArea.id).where(LifeArea.archived_at.is_not(None))
    return or_(life_area_id.is_(None), life_area_id.not_in(archived))


def area_is_live(session: Session, life_area_id: UUID | None) -> bool:
    if life_area_id is None:
        return True
    area = session.get(LifeArea, life_area_id)
    return area is not None and area.archived_at is None
