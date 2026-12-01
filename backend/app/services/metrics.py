"""Metrics, their entries and their targets."""

import re
from collections.abc import Sequence
from datetime import date, timedelta
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from app import clock
from app.errors import ConflictError, NotFoundError, UnprocessableError
from app.models import BlockTemplate, Metric, MetricEntry, MetricTarget, Routine, RoutineStep
from app.models.base import utc_now
from app.schemas.metric import (
    EntryCreate,
    EntryUpdate,
    MetricCreate,
    MetricMove,
    MetricUpdate,
    TargetCreate,
    TargetReplace,
)
from app.services import trash
from app.services.history import ChangeRecorder
from app.services.metric_entries import Entry, entries_of
from app.services.ownership import ensure_owner_open, resolve_owner

DEFAULT_CURRENCY = "PHP"
DEFAULT_COUNT_UNIT = "times"
CURRENCY_CODE = re.compile(r"[A-Z]{3}")
# How many of the second unit make one of the first, for converting stored values.
UNIT_FACTORS: dict[tuple[str, str], float] = {
    ("km", "mi"): 1 / 1.609344,
    ("mi", "km"): 1.609344,
    ("kg", "lb"): 1 / 0.45359237,
    ("lb", "kg"): 0.45359237,
    ("g", "kg"): 0.001,
    ("kg", "g"): 1000.0,
    ("ml", "L"): 0.001,
    ("L", "ml"): 1000.0,
    ("m", "km"): 0.001,
    ("km", "m"): 1000.0,
}
SOURCE_REFS = ("routine_step_id", "routine_id", "block_template_id")

# ---------- Metrics ----------


def list_metrics(
    session: Session,
    *,
    life_area_id: UUID | None = None,
    project_id: UUID | None = None,
    include_archived: bool = False,
) -> Sequence[Metric]:
    query = select(Metric).options(selectinload(Metric.entries), selectinload(Metric.targets))
    if life_area_id is not None:
        query = query.where(Metric.life_area_id == life_area_id)
    if project_id is not None:
        query = query.where(Metric.project_id == project_id)
    if not include_archived:
        query = query.where(Metric.archived_at.is_(None))
    return session.scalars(query.order_by(Metric.sort_order, Metric.id)).all()


def get_metric(session: Session, metric_id: UUID) -> Metric:
    metric = session.get(Metric, metric_id)
    if metric is None:
        raise NotFoundError(f"Metric {metric_id} not found")
    return metric


def create_metric(session: Session, data: MetricCreate) -> Metric:
    """A new metric. A manual one may log its current value as today's first entry."""
    owner = resolve_owner(
        session,
        life_area_id=data.life_area_id,
        project_id=data.project_id,
        section_id=None,
        allow_inbox=False,
    )
    if owner.project_id is not None:
        from app.models import Project

        project = session.get(Project, owner.project_id)
        if project is not None and not project.metrics_enabled:
            raise ConflictError(
                "Metrics aren't enabled for this project. Enable metrics on the project first."
            )
    assert owner.life_area_id is not None
    refs = _source_refs(session, data.source, data.model_dump(include=set(SOURCE_REFS)))
    if data.source != "manual":
        if data.current_value is not None:
            raise UnprocessableError(
                "This metric derives its values from its source, so it takes no current value."
            )
        given = data.model_dump(include={"format", "unit"}, exclude_unset=True)
        display_format, unit = _derived_display(data.source, data.aggregation, given)
    else:
        display_format, unit = _display(data.format, data.unit, data.aggregation)

    last_position = session.scalar(select(func.max(Metric.sort_order)))
    metric = Metric(
        title=data.title,
        notes=data.notes,
        format=display_format,
        unit=unit,
        aggregation=data.aggregation,
        direction=data.direction,
        source=data.source,
        **refs,
        show_in_log_today=data.show_in_log_today,
        life_area_id=owner.life_area_id,
        project_id=owner.project_id,
        sort_order=0 if last_position is None else last_position + 1,
    )
    if data.current_value is not None:
        metric.entries.append(MetricEntry(date=clock.today(), value=data.current_value))
    session.add(metric)
    return _save(session, metric)


def update_metric(session: Session, metric_id: UUID, data: MetricUpdate) -> Metric:
    """Changing aggregation or direction changes how every target is judged, past ones too.

    Changing format without a unit resets the unit to the format's default. Stored values
    are converted only with convert_values (see UNIT_FACTORS). A derived metric's format
    follows its source and aggregation.

    Changing the source checks the fields it needs; a new derived source's display
    replaces the old one, and switching back to manual starts from a plain number unless
    a format is given. Typed entries are kept either way.
    """
    metric = get_metric(session, metric_id)
    changes = data.model_dump(exclude_unset=True, exclude={"convert_values"})
    display = {field: changes.pop(field) for field in ("format", "unit") if field in changes}
    ref_changes = {field: changes.pop(field) for field in SOURCE_REFS if field in changes}
    source = changes.pop("source", metric.source)
    aggregation = changes.get("aggregation", metric.aggregation)
    source_changed = source != metric.source

    if source_changed or ref_changes:
        current = {field: getattr(metric, field) for field in SOURCE_REFS}
        wanted = ref_changes if source_changed else {**current, **ref_changes}
        for field, value in _source_refs(session, source, wanted).items():
            setattr(metric, field, value)

    old_unit = metric.unit
    if source != "manual":
        metric.format, metric.unit = _derived_display(source, aggregation, display)
    elif source_changed or display or "aggregation" in changes:
        display_format = display.get("format", "number" if source_changed else metric.format)
        if "unit" in display:
            unit = display["unit"]
        elif not source_changed and display_format == metric.format:
            unit = metric.unit
        else:
            unit = None
        metric.format, metric.unit = _display(display_format, unit, aggregation)
    metric.source = source

    if data.convert_values:
        _convert_values(metric, old_unit, metric.unit)

    for field, value in changes.items():
        setattr(metric, field, value)
    return _save(session, metric)


def unit_factor(old: str | None, new: str | None) -> float | None:
    """How many new units make one old one, when the two convert."""
    if old is None or new is None or old == new:
        return None
    return UNIT_FACTORS.get((old, new))


def _convert_values(metric: Metric, old: str | None, new: str | None) -> None:
    """Multiply the typed entries' and targets' values from old units into new ones."""
    factor = unit_factor(old, new)
    if metric.source != "manual" or factor is None:
        raise UnprocessableError(
            f"Values can't be converted from {old or 'no unit'} to {new or 'no unit'}."
        )
    for entry in metric.entries:
        entry.value = entry.value * factor
    for target in metric.targets:
        target.target_value = target.target_value * factor
        if target.target_max is not None:
            target.target_max = target.target_max * factor
        if target.start_value is not None:
            target.start_value = target.start_value * factor


def move_metric(session: Session, metric_id: UUID, data: MetricMove) -> tuple[Metric, str | None]:
    metric = get_metric(session, metric_id)
    owner = resolve_owner(
        session,
        life_area_id=data.life_area_id,
        project_id=data.project_id,
        section_id=None,
        allow_inbox=False,
    )
    if owner.project_id is not None:
        from app.models import Project

        project = session.get(Project, owner.project_id)
        if project is not None and not project.metrics_enabled:
            raise ConflictError(
                "Metrics aren't enabled for this project. Enable metrics on the project first."
            )
    history = ChangeRecorder(session)
    history.set(metric, "life_area_id", owner.life_area_id)
    return _save(session, metric), history.batch_id


def archive_metric(session: Session, metric_id: UUID) -> tuple[Metric, str | None]:
    """Hide the metric. Its entries and targets are kept."""
    metric = get_metric(session, metric_id)
    history = ChangeRecorder(session)
    if metric.archived_at is None:
        history.set(metric, "archived_at", utc_now())
    return _save(session, metric), history.batch_id


def unarchive_metric(session: Session, metric_id: UUID) -> tuple[Metric, str | None]:
    metric = get_metric(session, metric_id)
    history = ChangeRecorder(session)
    if metric.archived_at is not None:
        ensure_owner_open(session, metric.life_area_id, metric.project_id)
        history.set(metric, "archived_at", None)
    return _save(session, metric), history.batch_id


def delete_metric(session: Session, metric_id: UUID) -> None:
    """Move the metric to the Trash, with its entries and targets."""
    trash.trash_item(session, get_metric(session, metric_id))


# ---------- Entries ----------


def list_entries(
    session: Session, metric_id: UUID, first: date | None, last: date | None
) -> list[Entry]:
    """The metric's entries, typed in or, for a routine-step metric, derived."""
    metric = get_metric(session, metric_id)
    return [
        entry
        for entry in entries_of(metric)
        if (first is None or entry.date >= first) and (last is None or entry.date <= last)
    ]


def add_entry(
    session: Session, metric_id: UUID, data: EntryCreate
) -> tuple[MetricEntry, str | None]:
    """Logs a value. Recorded for undo, which removes the entry if it is unchanged since."""
    metric = _get_active(session, metric_id)
    if metric.source != "manual":
        raise ConflictError(
            f"Metric {metric_id} derives its values from its source, so it takes no typed entries."
        )
    day = data.date or clock.today()
    _check_entry_day(day)
    entry = MetricEntry(metric_id=metric.id, date=day, value=data.value, note=data.note)
    session.add(entry)
    history = ChangeRecorder(session)
    history.created(entry)
    return _save_entry(session, entry), history.batch_id


def update_entry(session: Session, entry_id: UUID, data: EntryUpdate) -> MetricEntry:
    entry = _get_entry(session, entry_id)
    _get_active(session, entry.metric_id)
    changes = data.model_dump(exclude_unset=True)
    if "date" in changes:
        _check_entry_day(changes["date"])
    for field, value in changes.items():
        setattr(entry, field, value)
    return _save_entry(session, entry)


def delete_entry(session: Session, entry_id: UUID) -> None:
    session.delete(_get_entry(session, entry_id))
    session.commit()


# ---------- Targets ----------


def add_target(session: Session, metric_id: UUID, data: TargetCreate) -> MetricTarget:
    metric = _get_active(session, metric_id)
    target = MetricTarget(
        metric_id=metric.id,
        kind=data.kind,
        target_value=data.target_value,
        target_max=data.target_max,
        start_value=data.start_value,
        period=data.period,
        start_date=data.start_date or clock.today(),
        end_date=data.end_date,
    )
    _check_target(session, target)
    session.add(target)
    session.commit()
    session.refresh(target)
    return target


def replace_target(session: Session, target_id: UUID, data: TargetReplace) -> MetricTarget:
    """End the target yesterday and start a changed copy today, keeping its history.

    A target that started today, or hasn't started yet, is simply changed instead.
    """
    target = _get_target(session, target_id)
    _get_active(session, target.metric_id)
    today = clock.today()
    if target.end_date is not None and target.end_date < today:
        raise ConflictError(f"Target {target_id} has already ended.")

    changes = data.model_dump(exclude_unset=True)
    if "period" in changes and target.kind != "per_period":
        raise UnprocessableError("Only a per-period target has a period.")

    if target.start_date >= today:
        for field, value in changes.items():
            setattr(target, field, value)
        _check_target(session, target)
        session.commit()
        session.refresh(target)
        return target

    replacement = MetricTarget(
        metric_id=target.metric_id,
        kind=target.kind,
        target_value=changes.get("target_value", target.target_value),
        target_max=changes.get("target_max", target.target_max),
        start_value=changes.get("start_value", target.start_value),
        period=changes.get("period", target.period),
        start_date=today,
        end_date=changes.get("end_date", target.end_date),
    )
    target.end_date = today - timedelta(days=1)
    _check_target(session, replacement, ignore=target)
    session.add(replacement)
    session.commit()
    session.refresh(replacement)
    return replacement


def pause_target(session: Session, target_id: UUID) -> MetricTarget:
    """Stop judging the target from today (or its start, if later) until it is resumed."""
    target = _get_target(session, target_id)
    _get_active(session, target.metric_id)
    today = clock.today()
    if target.end_date is not None and target.end_date < today:
        raise ConflictError(f"Target {target_id} has already ended.")
    if target.paused_on is None:
        target.paused_on = max(today, target.start_date)
        session.commit()
        session.refresh(target)
    return target


def resume_target(session: Session, target_id: UUID) -> MetricTarget:
    """Judge the target again. A per-period target paused after it started ends the day
    before its pause and a copy starts today, so the paused periods are never judged;
    otherwise the pause is simply cleared. Returns the target now in use."""
    target = _get_target(session, target_id)
    _get_active(session, target.metric_id)
    if target.paused_on is None:
        return target
    today = clock.today()
    if target.end_date is not None and target.end_date < today:
        raise ConflictError(f"Target {target_id} has already ended.")
    paused_on = target.paused_on
    target.paused_on = None
    if target.kind == "reach_by" or paused_on <= target.start_date:
        if target.kind == "per_period":
            target.start_date = max(target.start_date, today)
        _check_target(session, target)
        session.commit()
        session.refresh(target)
        return target

    resumed = MetricTarget(
        metric_id=target.metric_id,
        kind=target.kind,
        target_value=target.target_value,
        target_max=target.target_max,
        period=target.period,
        start_date=today,
        end_date=target.end_date,
    )
    target.end_date = paused_on - timedelta(days=1)
    _check_target(session, resumed, ignore=target)
    session.add(resumed)
    session.commit()
    session.refresh(resumed)
    return resumed


def delete_target(session: Session, target_id: UUID) -> None:
    session.delete(_get_target(session, target_id))
    session.commit()


# ---------- Helpers ----------


def _display(display_format: str, unit: str | None, aggregation: str) -> tuple[str, str | None]:
    """A manual metric's format and unit, checked: a number's unit is an optional suffix,
    a currency's is an ISO 4217 code (default PHP), and percent and duration have none.
    A count is a number of entries, "times" unless another unit is given."""
    if aggregation == "count":
        if display_format != "number":
            raise UnprocessableError("A count is a number: how many entries have a value.")
        return display_format, unit or DEFAULT_COUNT_UNIT
    if display_format == "currency":
        code = (unit or DEFAULT_CURRENCY).upper()
        if not CURRENCY_CODE.fullmatch(code):
            raise UnprocessableError("A currency needs a three-letter ISO 4217 code, like PHP.")
        return display_format, code
    if display_format in ("percent", "duration") and unit is not None:
        raise UnprocessableError(f"A {display_format} metric has no unit.")
    return display_format, unit


def derived_display(source: str, aggregation: str) -> tuple[str, str | None]:
    """A derived metric's format and unit: a count is days with a value; routine sources
    count days done (sum) or a completion rate (average); block and event time are
    durations; task counts are tasks."""
    if aggregation == "count":
        return "number", "days"
    if source in ("routine_step", "routine"):
        if aggregation == "sum":
            return "number", "days"
        if aggregation == "average":
            return "percent", None
        raise UnprocessableError(
            "A routine metric adds up days done (sum), counts them (count) or shows its "
            "completion rate (average)."
        )
    if source in ("block_time", "event_time"):
        return "duration", None
    return "number", "tasks"


def _derived_display(
    source: str, aggregation: str, given: dict[str, str | None]
) -> tuple[str, str | None]:
    display_format, unit = derived_display(source, aggregation)
    expected = {"format": display_format, "unit": unit}
    if any(expected[field] != value for field, value in given.items()):
        raise UnprocessableError(
            "This metric's format and unit follow from its source and aggregation."
        )
    return display_format, unit


SOURCE_REF = {
    "routine_step": "routine_step_id",
    "routine": "routine_id",
    "block_time": "block_template_id",
}


def _source_refs(
    session: Session, source: str, given: dict[str, UUID | None]
) -> dict[str, UUID | None]:
    """The source fields a metric stores, checked: each source takes only its own (a
    routine step, a routine, or optionally a block)."""
    refs: dict[str, UUID | None] = dict.fromkeys(SOURCE_REFS)
    own = SOURCE_REF.get(source)
    for field, value in given.items():
        if value is not None and field != own:
            raise UnprocessableError(f"A {source.replace('_', ' ')} metric has no {field}.")
    if source == "routine_step":
        refs["routine_step_id"] = _source_step(session, given.get("routine_step_id")).id
    elif source == "routine":
        refs["routine_id"] = _source_routine(session, given.get("routine_id")).id
    elif source == "block_time":
        block_id = given.get("block_template_id")
        if block_id is not None:
            refs["block_template_id"] = _source_block(session, block_id).id
    return refs


def _source_step(session: Session, step_id: UUID | None) -> RoutineStep:
    if step_id is None:
        raise UnprocessableError("A routine-step metric needs routine_step_id.")
    step = session.get(RoutineStep, step_id)
    if step is None:
        raise UnprocessableError(f"Routine step {step_id} not found")
    if step.archived_at is not None or step.routine.archived_at is not None:
        raise ConflictError(f"Routine step {step_id} is archived. Restore it first.")
    return step


def _source_routine(session: Session, routine_id: UUID | None) -> Routine:
    if routine_id is None:
        raise UnprocessableError("A routine metric needs routine_id.")
    routine = session.get(Routine, routine_id)
    if routine is None:
        raise UnprocessableError(f"Routine {routine_id} not found")
    if routine.archived_at is not None:
        raise ConflictError(f"Routine {routine_id} is archived. Restore it first.")
    return routine


def _source_block(session: Session, block_id: UUID) -> BlockTemplate:
    block = session.get(BlockTemplate, block_id)
    if block is None:
        raise UnprocessableError(f"Block {block_id} not found")
    if block.archived_at is not None:
        raise ConflictError(f"Block {block_id} is archived. Restore it first.")
    return block


def _check_entry_day(day: date) -> None:
    if day > clock.today():
        raise UnprocessableError("An entry can't be for a day that hasn't come yet.")


def _check_target(
    session: Session, target: MetricTarget, *, ignore: MetricTarget | None = None
) -> None:
    """The target rules, checked before saving so the API gives a clear error."""
    if target.kind == "reach_by":
        if target.end_date is None:
            raise UnprocessableError("A reach-by target needs an end date: its deadline.")
        if target.period is not None:
            raise UnprocessableError("Only a per-period target has a period.")
    elif target.period is None:
        raise UnprocessableError(
            "A per-period target needs a period: day, week, month, quarter or year."
        )
    elif target.start_value is not None:
        raise UnprocessableError("Only a reach-by target has a start value.")
    if target.target_max is not None and target.target_max < target.target_value:
        raise UnprocessableError("A range's top can't be below its bottom.")
    if target.end_date is not None and target.end_date < target.start_date:
        raise UnprocessableError("The end date can't be before the start date.")

    others = session.scalars(
        select(MetricTarget).where(
            MetricTarget.metric_id == target.metric_id, MetricTarget.kind == target.kind
        )
    ).all()
    for other in others:
        if other is target or other is ignore:
            continue
        if _overlaps(target, other):
            raise ConflictError(
                f"Target {other.id} of the same kind already covers some of these dates. "
                "Change that one instead."
            )


def _overlaps(a: MetricTarget, b: MetricTarget) -> bool:
    a_end = a.end_date or date.max
    b_end = b.end_date or date.max
    return a.start_date <= b_end and b.start_date <= a_end


def _get_active(session: Session, metric_id: UUID) -> Metric:
    metric = get_metric(session, metric_id)
    if metric.archived_at is not None:
        raise ConflictError(f"Metric {metric_id} is archived. Restore it first.")
    return metric


def _get_entry(session: Session, entry_id: UUID) -> MetricEntry:
    entry = session.get(MetricEntry, entry_id)
    if entry is None:
        raise NotFoundError(f"Entry {entry_id} not found")
    return entry


def _get_target(session: Session, target_id: UUID) -> MetricTarget:
    target = session.get(MetricTarget, target_id)
    if target is None:
        raise NotFoundError(f"Target {target_id} not found")
    return target


def _save(session: Session, metric: Metric) -> Metric:
    session.commit()
    session.refresh(metric)
    return metric


def _save_entry(session: Session, entry: MetricEntry) -> MetricEntry:
    session.commit()
    session.refresh(entry)
    return entry
