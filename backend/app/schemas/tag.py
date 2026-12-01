from typing import Annotated
from uuid import UUID

from pydantic import BaseModel, BeforeValidator, ConfigDict, Field, StringConstraints

from app.schemas.common import UtcDatetime
from app.schemas.life_area import Color


def _drop_hash(value: object) -> object:
    """`#deep-work` and `deep-work` name the same tag."""
    return value.strip().lstrip("#") if isinstance(value, str) else value


TagName = Annotated[
    str,
    BeforeValidator(_drop_hash),
    StringConstraints(min_length=1, max_length=40, pattern=r"^[^\s#,]+$"),
]
TagIds = Annotated[list[UUID], Field(max_length=20)]


class TagRead(BaseModel):
    """A tag as items show it. `color` is a palette key, or None for neutral grey."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    name: str
    color: str | None


class TagSummary(TagRead):
    """A tag in Settings > Tags, with how many live tasks and events carry it."""

    task_count: int
    event_count: int
    created_at: UtcDatetime


class TagCreate(BaseModel):
    """A name of 1-40 characters with no spaces, commas or `#` (a leading `#` is dropped).
    Names are unique whatever their case."""

    model_config = ConfigDict(extra="forbid")

    name: TagName
    color: Color | None = None


class TagUpdate(BaseModel):
    """Only the fields sent are changed; send `color: null` for neutral grey."""

    model_config = ConfigDict(extra="forbid")

    name: TagName | None = None
    color: Color | None = None


class TagMerge(BaseModel):
    """Merge this tag into `into_tag_id`: its items take that tag, and this one is deleted."""

    model_config = ConfigDict(extra="forbid")

    into_tag_id: UUID


class ItemTags(BaseModel):
    """The item's whole set of tags (at most 20); tags left out are taken off."""

    model_config = ConfigDict(extra="forbid")

    tag_ids: TagIds
