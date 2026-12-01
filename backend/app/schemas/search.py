from uuid import UUID

from pydantic import BaseModel

from app.services.search import MatchedIn, SearchHit, SearchKind


class SearchHitRead(BaseModel):
    """One item the palette can jump to. `status` is set for projects and tasks. The life
    area fields describe the item's area (an area's own, for an area); a task in the Inbox
    has none. `project_*` is set for a task in a project."""

    kind: SearchKind
    id: UUID
    title: str
    status: str | None
    life_area_id: UUID | None
    life_area_title: str | None
    life_area_color: str | None
    project_id: UUID | None
    project_title: str | None
    # Where the query matched; `snippet` shows it when that isn't the title: the stretch of
    # the notes, the subtask's title or the tag's name.
    matched_in: MatchedIn
    snippet: str | None

    @classmethod
    def of(cls, hit: SearchHit) -> SearchHitRead:
        return cls(**hit.__dict__)
