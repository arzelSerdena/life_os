from datetime import date
from typing import Any
from uuid import UUID

from fastapi import APIRouter, status

from app.db import SessionDep
from app.schemas.common import ErrorResponse
from app.schemas.event import (
    EventChange,
    EventCreate,
    EventDeleted,
    EventMove,
    EventRead,
    EventReschedule,
    EventUpdate,
    OccurrenceCancel,
    OccurrenceDelete,
    OccurrenceEdit,
    OccurrenceRead,
    OccurrenceScope,
)
from app.schemas.preview import EventDeletePreview
from app.schemas.tag import ItemTags
from app.services import events as service
from app.services import previews, tags

router = APIRouter(prefix="/api/events", tags=["events"])

NOT_FOUND: dict[int | str, dict[str, Any]] = {404: {"model": ErrorResponse}}
CONFLICT: dict[int | str, dict[str, Any]] = {409: {"model": ErrorResponse}}


def _change(change: service.EventChange) -> EventChange:
    return EventChange(event=EventRead.model_validate(change.event), batch_id=change.batch_id)


@router.get("")
def list_events(
    session: SessionDep,
    life_area_id: UUID | None = None,
    project_id: UUID | None = None,
    inbox: bool = False,
    include_cancelled: bool = False,
    include_archived: bool = False,
) -> list[EventRead]:
    """Events and series themselves. For what happens on which day, list occurrences.
    `inbox` keeps events with no life area and no project."""
    found = service.list_events(
        session,
        life_area_id=life_area_id,
        project_id=project_id,
        inbox=inbox,
        include_cancelled=include_cancelled,
        include_archived=include_archived,
    )
    return [EventRead.model_validate(event) for event in found]


@router.get("/occurrences")
def list_event_occurrences(
    session: SessionDep,
    first: date,
    last: date,
    life_area_id: UUID | None = None,
    project_id: UUID | None = None,
    include_cancelled: bool = False,
) -> list[OccurrenceRead]:
    """Every occurrence that overlaps first..last (inclusive, at most 366 days)."""
    filters = service.OccurrenceFilters(
        life_area_id=life_area_id, project_id=project_id, include_cancelled=include_cancelled
    )
    return [
        OccurrenceRead.from_occurrence(o)
        for o in service.list_occurrences(session, first, last, filters)
    ]


@router.post("", status_code=status.HTTP_201_CREATED, responses=CONFLICT)
def create_event(session: SessionDep, data: EventCreate) -> EventRead:
    return EventRead.model_validate(service.create_event(session, data))


@router.get("/{event_id}", responses=NOT_FOUND)
def get_event(session: SessionDep, event_id: UUID) -> EventRead:
    return EventRead.model_validate(service.get_event(session, event_id))


@router.patch("/{event_id}", responses=NOT_FOUND)
def update_event(session: SessionDep, event_id: UUID, data: EventUpdate) -> EventRead:
    return EventRead.model_validate(service.update_event(session, event_id, data))


@router.delete("/{event_id}", status_code=status.HTTP_204_NO_CONTENT, responses=NOT_FOUND)
def delete_event(session: SessionDep, event_id: UUID) -> None:
    """Delete the event with its one-off changes. For a series this deletes all of it."""
    service.delete_event(session, event_id)


@router.get("/{event_id}/delete-preview", responses=NOT_FOUND)
def preview_event_delete(
    session: SessionDep,
    event_id: UUID,
    day: date | None = None,
    scope: OccurrenceScope = "all",
) -> EventDeletePreview:
    """What deleting the event removes, for its confirmation. For one occurrence of a
    repeating event, pass its original date as `day` and the scope you'd delete with."""
    return previews.event_delete(session, service.get_event(session, event_id), day, scope)


@router.put("/{event_id}/tags", responses=NOT_FOUND)
def set_event_tags(session: SessionDep, event_id: UUID, data: ItemTags) -> EventRead:
    """Replace the event's tags with `tag_ids` (an empty list takes them all off)."""
    event = tags.set_event_tags(session, service.get_event(session, event_id), data.tag_ids)
    return EventRead.model_validate(event)


@router.post("/{event_id}/move", responses={**NOT_FOUND, **CONFLICT})
def move_event(session: SessionDep, event_id: UUID, data: EventMove) -> EventChange:
    return _change(service.move_event(session, event_id, data))


@router.post("/{event_id}/reschedule", responses={**NOT_FOUND, **CONFLICT})
def reschedule_event(session: SessionDep, event_id: UUID, data: EventReschedule) -> EventChange:
    """New dates for a one-off event (dragged or resized on the calendar), with an undo batch.
    A repeating event is refused: move one occurrence with `.../occurrences/{day}/edit`."""
    return _change(service.reschedule_event(session, event_id, data))


@router.post("/{event_id}/cancel", responses={**NOT_FOUND, **CONFLICT})
def cancel_event(session: SessionDep, event_id: UUID) -> EventChange:
    return _change(service.cancel_event(session, event_id))


@router.post("/{event_id}/uncancel", responses={**NOT_FOUND, **CONFLICT})
def uncancel_event(session: SessionDep, event_id: UUID) -> EventChange:
    return _change(service.uncancel_event(session, event_id))


@router.post("/{event_id}/archive", responses=NOT_FOUND)
def archive_event(session: SessionDep, event_id: UUID) -> EventChange:
    return _change(service.archive_event(session, event_id))


@router.post("/{event_id}/unarchive", responses={**NOT_FOUND, **CONFLICT})
def unarchive_event(session: SessionDep, event_id: UUID) -> EventChange:
    return _change(service.unarchive_event(session, event_id))


@router.get("/{event_id}/occurrences/{day}", responses=NOT_FOUND)
def get_event_occurrence(session: SessionDep, event_id: UUID, day: date) -> OccurrenceRead:
    """One occurrence of a repeating event by its original date, even if moved or cancelled."""
    return OccurrenceRead.from_occurrence(service.get_occurrence(session, event_id, day))


@router.post("/{event_id}/occurrences/{day}/edit", responses={**NOT_FOUND, **CONFLICT})
def edit_event_occurrence(
    session: SessionDep, event_id: UUID, day: date, data: OccurrenceEdit
) -> EventChange:
    """Change the occurrence on `day` (its original date): this one, this and following,
    or all. Returns the event holding the change, which is a new series after a split.
    Changing this one (but only its notes) has an undo batch; series edits have none."""
    return _change(service.edit_occurrence(session, event_id, day, data))


@router.post("/{event_id}/occurrences/{day}/cancel", responses={**NOT_FOUND, **CONFLICT})
def cancel_event_occurrence(
    session: SessionDep, event_id: UUID, day: date, data: OccurrenceCancel
) -> EventChange:
    event, batch_id = service.cancel_occurrence(session, event_id, day, data.scope)
    return EventChange(event=EventRead.model_validate(event), batch_id=batch_id)


@router.post("/{event_id}/occurrences/{day}/delete", responses=NOT_FOUND)
def delete_event_occurrence(
    session: SessionDep, event_id: UUID, day: date, data: OccurrenceDelete
) -> EventDeleted:
    """Delete the occurrence on `day` (its original date): this one (cancels it), this
    and following (ends the series the day before), or all (deletes the series)."""
    event = service.delete_occurrence(session, event_id, day, data.scope)
    return EventDeleted(event=None if event is None else EventRead.model_validate(event))


@router.delete("/{event_id}/occurrences/{day}", responses=NOT_FOUND)
def restore_event_occurrence(session: SessionDep, event_id: UUID, day: date) -> EventRead:
    """Remove every one-off change to the occurrence on `day`, including cancelling it."""
    return EventRead.model_validate(service.restore_occurrence(session, event_id, day))
