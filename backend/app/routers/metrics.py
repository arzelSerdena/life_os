from datetime import date
from typing import Any
from uuid import UUID

from fastapi import APIRouter, status

from app.db import SessionDep
from app.models import Metric, MetricEntry, MetricTarget
from app.schemas.common import ErrorResponse
from app.schemas.metric import (
    EntryChange,
    EntryCreate,
    EntryRead,
    EntryUpdate,
    MetricChange,
    MetricCreate,
    MetricMove,
    MetricRead,
    MetricUpdate,
    PeriodRead,
    TargetCreate,
    TargetRead,
    TargetReplace,
)
from app.schemas.preview import ConfirmPreview
from app.services import metric_targets, previews
from app.services import metrics as service
from app.services.metric_entries import Entry

router = APIRouter(prefix="/api", tags=["metrics"])

NOT_FOUND: dict[int | str, dict[str, Any]] = {404: {"model": ErrorResponse}}
CONFLICT: dict[int | str, dict[str, Any]] = {409: {"model": ErrorResponse}}


def _period(result: metric_targets.PeriodResult | None) -> PeriodRead | None:
    if result is None:
        return None
    return PeriodRead(
        start=result.start,
        end=result.end,
        value=result.value,
        status=result.status,  # type: ignore[arg-type]
    )


def _target(metric: Metric, target: MetricTarget) -> TargetRead:
    state = metric_targets.evaluate(metric, target)
    return TargetRead(
        id=target.id,
        metric_id=target.metric_id,
        kind=target.kind,  # type: ignore[arg-type]
        target_value=target.target_value,
        target_max=target.target_max,
        start_value=target.start_value,
        period=target.period,  # type: ignore[arg-type]
        start_date=target.start_date,
        end_date=target.end_date,
        paused_on=target.paused_on,
        state=state.state,  # type: ignore[arg-type]
        value=state.value,
        current_period=_period(state.current_period),
        recent_periods=[p for p in map(_period, state.recent_periods) if p is not None],
        met_periods=state.met_periods,
        missed_periods=state.missed_periods,
    )


def _entry(metric_id: UUID, entry: Entry) -> EntryRead:
    if isinstance(entry, MetricEntry):
        return EntryRead.model_validate(entry)
    return EntryRead(
        id=None,
        metric_id=metric_id,
        date=entry.date,
        value=entry.value,
        note=None,
        created_at=None,
        updated_at=None,
    )


def _read(metric: Metric) -> MetricRead:
    return MetricRead(
        id=metric.id,
        life_area_id=metric.life_area_id,
        project_id=metric.project_id,
        title=metric.title,
        notes=metric.notes,
        format=metric.format,  # type: ignore[arg-type]
        unit=metric.unit,
        source=metric.source,  # type: ignore[arg-type]
        routine_step_id=metric.routine_step_id,
        routine_id=metric.routine_id,
        block_template_id=metric.block_template_id,
        aggregation=metric.aggregation,  # type: ignore[arg-type]
        direction=metric.direction,  # type: ignore[arg-type]
        show_in_log_today=metric.show_in_log_today,
        sort_order=metric.sort_order,
        archived_at=metric.archived_at,
        created_at=metric.created_at,
        updated_at=metric.updated_at,
        targets=[_target(metric, target) for target in metric.targets],
    )


# ---------- Metrics ----------


@router.get("/metrics")
def list_metrics(
    session: SessionDep,
    life_area_id: UUID | None = None,
    project_id: UUID | None = None,
    include_archived: bool = False,
) -> list[MetricRead]:
    """Metrics with their targets and how each target is going."""
    found = service.list_metrics(
        session,
        life_area_id=life_area_id,
        project_id=project_id,
        include_archived=include_archived,
    )
    return [_read(metric) for metric in found]


@router.post("/metrics", status_code=status.HTTP_201_CREATED, responses=CONFLICT)
def create_metric(session: SessionDep, data: MetricCreate) -> MetricRead:
    return _read(service.create_metric(session, data))


@router.get("/metrics/{metric_id}", responses=NOT_FOUND)
def get_metric(session: SessionDep, metric_id: UUID) -> MetricRead:
    return _read(service.get_metric(session, metric_id))


@router.patch("/metrics/{metric_id}", responses=NOT_FOUND)
def update_metric(session: SessionDep, metric_id: UUID, data: MetricUpdate) -> MetricRead:
    return _read(service.update_metric(session, metric_id, data))


@router.post("/metrics/{metric_id}/move", responses={**NOT_FOUND, **CONFLICT})
def move_metric(session: SessionDep, metric_id: UUID, data: MetricMove) -> MetricChange:
    metric, batch_id = service.move_metric(session, metric_id, data)
    return MetricChange(metric=_read(metric), batch_id=batch_id)


@router.post("/metrics/{metric_id}/archive", responses=NOT_FOUND)
def archive_metric(session: SessionDep, metric_id: UUID) -> MetricChange:
    metric, batch_id = service.archive_metric(session, metric_id)
    return MetricChange(metric=_read(metric), batch_id=batch_id)


@router.post("/metrics/{metric_id}/unarchive", responses={**NOT_FOUND, **CONFLICT})
def unarchive_metric(session: SessionDep, metric_id: UUID) -> MetricChange:
    metric, batch_id = service.unarchive_metric(session, metric_id)
    return MetricChange(metric=_read(metric), batch_id=batch_id)


@router.get("/metrics/{metric_id}/delete-preview", responses=NOT_FOUND)
def preview_metric_delete(session: SessionDep, metric_id: UUID) -> ConfirmPreview:
    """What the delete removes, for its confirmation."""
    return ConfirmPreview(groups=previews.metric_delete(service.get_metric(session, metric_id)))


@router.delete("/metrics/{metric_id}", status_code=status.HTTP_204_NO_CONTENT, responses=NOT_FOUND)
def delete_metric(session: SessionDep, metric_id: UUID) -> None:
    """Delete the metric with all its entries and targets. This can't be undone."""
    service.delete_metric(session, metric_id)


# ---------- Entries ----------


@router.get("/metrics/{metric_id}/entries", responses=NOT_FOUND)
def list_metric_entries(
    session: SessionDep, metric_id: UUID, first: date | None = None, last: date | None = None
) -> list[EntryRead]:
    """Typed-in entries, or a derived metric's entries from its source."""
    entries = service.list_entries(session, metric_id, first, last)
    return [_entry(metric_id, entry) for entry in entries]


@router.post(
    "/metrics/{metric_id}/entries",
    status_code=status.HTTP_201_CREATED,
    responses={**NOT_FOUND, **CONFLICT},
)
def create_metric_entry(session: SessionDep, metric_id: UUID, data: EntryCreate) -> EntryChange:
    """Logs a value; the batch undoes it."""
    entry, batch_id = service.add_entry(session, metric_id, data)
    return EntryChange(entry=EntryRead.model_validate(entry), batch_id=batch_id)


@router.patch("/metric-entries/{entry_id}", responses={**NOT_FOUND, **CONFLICT})
def update_metric_entry(session: SessionDep, entry_id: UUID, data: EntryUpdate) -> EntryRead:
    return EntryRead.model_validate(service.update_entry(session, entry_id, data))


@router.delete(
    "/metric-entries/{entry_id}", status_code=status.HTTP_204_NO_CONTENT, responses=NOT_FOUND
)
def delete_metric_entry(session: SessionDep, entry_id: UUID) -> None:
    service.delete_entry(session, entry_id)


# ---------- Targets ----------


@router.post(
    "/metrics/{metric_id}/targets",
    status_code=status.HTTP_201_CREATED,
    responses={**NOT_FOUND, **CONFLICT},
)
def create_metric_target(session: SessionDep, metric_id: UUID, data: TargetCreate) -> TargetRead:
    target = service.add_target(session, metric_id, data)
    return _target(service.get_metric(session, metric_id), target)


@router.post("/metric-targets/{target_id}/replace", responses={**NOT_FOUND, **CONFLICT})
def replace_metric_target(session: SessionDep, target_id: UUID, data: TargetReplace) -> TargetRead:
    """Change a target: it ends yesterday and the changed one starts today."""
    target = service.replace_target(session, target_id, data)
    return _target(service.get_metric(session, target.metric_id), target)


@router.post("/metric-targets/{target_id}/pause", responses={**NOT_FOUND, **CONFLICT})
def pause_metric_target(session: SessionDep, target_id: UUID) -> TargetRead:
    """Stop judging the target from today until it is resumed."""
    target = service.pause_target(session, target_id)
    return _target(service.get_metric(session, target.metric_id), target)


@router.post("/metric-targets/{target_id}/resume", responses={**NOT_FOUND, **CONFLICT})
def resume_metric_target(session: SessionDep, target_id: UUID) -> TargetRead:
    """Judge the target again; returns the target now in use (a per-period target paused
    after it started continues as a new target from today)."""
    target = service.resume_target(session, target_id)
    return _target(service.get_metric(session, target.metric_id), target)


@router.delete(
    "/metric-targets/{target_id}", status_code=status.HTTP_204_NO_CONTENT, responses=NOT_FOUND
)
def delete_metric_target(session: SessionDep, target_id: UUID) -> None:
    service.delete_target(session, target_id)
