"""Routines: steps due on the days a schedule says, checked off day by day."""

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, timedelta
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app import clock, rrules
from app.errors import ConflictError, NotFoundError, UnprocessableError
from app.models import (
    Metric,
    Routine,
    RoutineLog,
    RoutinePause,
    RoutineSchedule,
    RoutineStep,
)
from app.models.base import utc_now
from app.schemas.routine import (
    HistoryState,
    RoutineCreate,
    RoutineReorder,
    RoutineStepCreate,
    RoutineStepMove,
    RoutineStepUpdate,
    RoutineUpdate,
    ScheduleChange,
)
from app.services import trash
from app.services.history import ChangeRecorder
from app.services.ownership import ensure_owner_open, resolve_owner


@dataclass(frozen=True)
class StepDay:
    step: RoutineStep
    routine: Routine
    day: date
    status: str


@dataclass(frozen=True)
class Streaks:
    current: int
    best: int


# ---------- Which days are due ----------


def due_days(routine: Routine, step: RoutineStep, first: date, last: date) -> list[date]:
    """The days from first to last when the step is due.

    Each schedule row applies from its starts_on until the next row starts. Nothing is
    due before the step's own start date, or on a day the routine or step was paused.
    """
    pauses = [*routine.pauses, *step.pauses]
    return [
        day
        for day in _scheduled_days(routine, step, first, last)
        if not any(pause.covers(day) for pause in pauses)
    ]


def _scheduled_days(routine: Routine, step: RoutineStep, first: date, last: date) -> list[date]:
    """The days the schedule names from first to last, from the step's start, pauses ignored."""
    first = max(first, step.starts_on)
    rows = routine.schedules
    days: list[date] = []
    for index, row in enumerate(rows):
        row_last = last
        if index + 1 < len(rows):
            row_last = min(last, rows[index + 1].starts_on - timedelta(days=1))
        row_first = max(first, row.starts_on)
        if row_first <= row_last:
            days.extend(rrules.dates_between(row.rrule, row.starts_on, None, row_first, row_last))
    return days


def is_due(routine: Routine, step: RoutineStep, day: date) -> bool:
    return due_days(routine, step, day, day) == [day]


def day_status(step: RoutineStep, day: date) -> str:
    """done or skipped from the log; otherwise to-do, or missed once the day is over."""
    log = next((log for log in step.logs if log.date == day), None)
    if log is not None:
        return log.status
    return "missed" if day < clock.today() else "todo"


def streaks(routine: Routine, step: RoutineStep) -> Streaks:
    """Done due days in a row. A missed day resets the count; skipped days and today
    (still to do) neither count nor break it."""
    today = clock.today()
    statuses = {log.date: log.status for log in step.logs}
    run = best = 0
    for day in due_days(routine, step, step.starts_on, today):
        status = statuses.get(day) or ("missed" if day < today else "todo")
        if status == "done":
            run += 1
            best = max(best, run)
        elif status == "missed":
            run = 0
    return Streaks(current=run, best=best)


def is_paused(item: Routine | RoutineStep) -> bool:
    return any(pause.ends_on is None for pause in item.pauses)


def steps_for_day(
    session: Session,
    day: date,
    *,
    life_area_id: UUID | None = None,
    project_id: UUID | None = None,
) -> list[StepDay]:
    """Every active step due on `day`, in routine then step order."""
    found = steps_for_days(session, [day], life_area_id=life_area_id, project_id=project_id)
    return found[day]


def steps_for_days(
    session: Session,
    days: list[date],
    *,
    life_area_id: UUID | None = None,
    project_id: UUID | None = None,
) -> dict[date, list[StepDay]]:
    """Every active step due on each of `days`, loading the routines once."""
    found: dict[date, list[StepDay]] = {day: [] for day in days}
    for routine in active_routines(session):
        for step in _active_steps(routine):
            if life_area_id is not None and step.life_area_id != life_area_id:
                continue
            if project_id is not None and step.project_id != project_id:
                continue
            for day in days:
                if is_due(routine, step, day):
                    found[day].append(StepDay(step, routine, day, day_status(step, day)))
    return found


# ---------- History ----------

# How far ahead to look for a step's next due day: a year and a bit covers yearly rules.
_NEXT_DUE_HORIZON = 400


@dataclass(frozen=True)
class StepHistory:
    step: RoutineStep
    # One (day, state) per day of the range. State: done, skipped, missed, todo (today),
    # upcoming, paused, not_due, or none (before the step started).
    days: list[tuple[date, HistoryState]]
    next_due: date | None
    paused_since: date | None


@dataclass(frozen=True)
class RoutineHistory:
    routine: Routine
    rrule: str
    paused_since: date | None
    steps: list[StepHistory]


def history(session: Session, first: date, last: date) -> list[RoutineHistory]:
    """Every active routine with its active steps, and each step's state on each day from
    first to last (the Routines board, the routine page and the Routines overview)."""
    return [
        RoutineHistory(
            routine=routine,
            rrule=current_rule(routine),
            paused_since=paused_since(routine),
            steps=[_step_history(routine, step, first, last) for step in _active_steps(routine)],
        )
        for routine in active_routines(session)
    ]


def current_rule(routine: Routine) -> str:
    """The rule in force today, or the first one if the routine hasn't started yet."""
    today = clock.today()
    rows = routine.schedules
    started = [row for row in rows if row.starts_on <= today]
    return (started[-1] if started else rows[0]).rrule


def paused_since(item: Routine | RoutineStep) -> date | None:
    """The start of the open pause, if there is one."""
    return next((pause.starts_on for pause in item.pauses if pause.ends_on is None), None)


def next_due(routine: Routine, step: RoutineStep) -> date | None:
    """The first due day from today on (today itself when it is due)."""
    today = clock.today()
    for offset in range(0, _NEXT_DUE_HORIZON, 31):
        first = today + timedelta(days=offset)
        found = due_days(routine, step, first, first + timedelta(days=30))
        if found:
            return found[0]
    return None


def _step_history(routine: Routine, step: RoutineStep, first: date, last: date) -> StepHistory:
    return StepHistory(
        step=step,
        days=step_states(routine, step, first, last),
        next_due=next_due(routine, step),
        paused_since=paused_since(step),
    )


def step_states(
    routine: Routine, step: RoutineStep, first: date, last: date
) -> list[tuple[date, HistoryState]]:
    """The step's state on each day from first to last."""
    today = clock.today()
    scheduled = set(_scheduled_days(routine, step, first, last))
    pauses = [*routine.pauses, *step.pauses]
    logs = {log.date: log.status for log in step.logs}
    days: list[tuple[date, HistoryState]] = []
    day = first
    while day <= last:
        state: HistoryState
        if day < step.starts_on or day < routine.schedules[0].starts_on:
            state = "none"
        elif day not in scheduled:
            state = "not_due"
        elif any(pause.covers(day) for pause in pauses):
            state = "paused"
        elif day in logs:
            state = "done" if logs[day] == "done" else "skipped"
        else:
            state = "missed" if day < today else "todo" if day == today else "upcoming"
        days.append((day, state))
        day += timedelta(days=1)
    return days


def active_routines(session: Session) -> Sequence[Routine]:
    return session.scalars(
        select(Routine)
        .options(
            selectinload(Routine.schedules),
            selectinload(Routine.pauses),
            selectinload(Routine.steps).selectinload(RoutineStep.pauses),
            selectinload(Routine.steps).selectinload(RoutineStep.logs),
        )
        .where(Routine.archived_at.is_(None))
        .order_by(Routine.sort_order, Routine.id)
    ).all()


def _active_steps(routine: Routine) -> list[RoutineStep]:
    return [step for step in routine.steps if step.archived_at is None]


# ---------- Routines ----------


def list_routines(session: Session, *, include_archived: bool = False) -> Sequence[Routine]:
    query = select(Routine)
    if not include_archived:
        query = query.where(Routine.archived_at.is_(None))
    return session.scalars(query.order_by(Routine.sort_order, Routine.id)).all()


def get_routine(session: Session, routine_id: UUID) -> Routine:
    routine = session.get(Routine, routine_id)
    if routine is None:
        raise NotFoundError(f"Routine {routine_id} not found")
    return routine


def create_routine(session: Session, data: RoutineCreate) -> Routine:
    """Create the routine and its first steps in one transaction."""
    last_position = session.scalar(select(Routine.sort_order).order_by(Routine.sort_order.desc()))
    starts_on = data.starts_on or clock.today()
    steps: list[RoutineStep] = []
    for position, new_step in enumerate(data.steps):
        owner = resolve_owner(
            session,
            life_area_id=new_step.life_area_id,
            project_id=new_step.project_id,
            section_id=None,
            allow_inbox=True,
        )
        steps.append(
            RoutineStep(
                title=new_step.title,
                life_area_id=owner.life_area_id,
                project_id=owner.project_id,
                starts_on=starts_on,
                sort_order=position,
            )
        )
    routine = Routine(
        title=data.title,
        notes=data.notes,
        start_time=data.start_time,
        end_time=data.end_time,
        sort_order=0 if last_position is None else last_position + 1,
        schedules=[RoutineSchedule(rrule=data.rrule, starts_on=starts_on)],
        steps=steps,
    )
    session.add(routine)
    return _save(session, routine)


def reorder_routines(session: Session, data: RoutineReorder) -> Sequence[Routine]:
    """Set the order used by the sidebar, the Routines board and the overview, in one step."""
    if len(set(data.routine_ids)) != len(data.routine_ids):
        raise UnprocessableError("A routine can only appear once in the new order.")
    listed = [get_routine(session, routine_id) for routine_id in data.routine_ids]
    others = session.scalars(
        select(Routine)
        .where(Routine.id.not_in(data.routine_ids))
        .order_by(Routine.sort_order, Routine.id)
    ).all()
    for position, routine in enumerate([*listed, *others]):
        routine.sort_order = position
    session.commit()
    return list_routines(session)


def update_routine(session: Session, routine_id: UUID, data: RoutineUpdate) -> Routine:
    routine = get_routine(session, routine_id)
    changes = data.model_dump(exclude_unset=True)
    if "start_time" in changes and changes["start_time"] is None and "end_time" not in changes:
        changes["end_time"] = None
    next_start = changes.get("start_time", routine.start_time)
    next_end = changes.get("end_time", routine.end_time)
    if next_end is not None and next_start is None:
        raise UnprocessableError("End time requires a start time.")
    for field, value in changes.items():
        setattr(routine, field, value)
    return _save(session, routine)


def change_schedule(session: Session, routine_id: UUID, data: ScheduleChange) -> Routine:
    """Change which days are due, keeping the past ("following") or not ("all")."""
    routine = get_routine(session, routine_id)
    first_start = routine.schedules[0].starts_on
    if data.scope == "all":
        _replace_schedules(session, routine, [], data.rrule, data.starts_on or first_start)
        return _save(session, routine)

    day = data.starts_on or clock.today()
    kept = [] if day <= first_start else [row for row in routine.schedules if row.starts_on < day]
    _replace_schedules(session, routine, kept, data.rrule, day)
    return _save(session, routine)


def pause_routine(session: Session, routine_id: UUID) -> Routine:
    """Pause from today: no step is due until it resumes. Pausing twice changes nothing."""
    routine = _get_active_routine(session, routine_id)
    if not is_paused(routine):
        routine.pauses.append(RoutinePause(starts_on=clock.today()))
    return _save(session, routine)


def resume_routine(session: Session, routine_id: UUID) -> Routine:
    """Resume from today, along with every step, including steps paused on their own."""
    routine = _get_active_routine(session, routine_id)
    today = clock.today()
    for pause in [*routine.pauses, *(p for step in routine.steps for p in step.pauses)]:
        if pause.ends_on is None:
            pause.ends_on = max(today, pause.starts_on)
    return _save(session, routine)


def skip_day(session: Session, routine_id: UUID, day: date) -> tuple[list[StepDay], str | None]:
    """Skip the whole routine on one day: every due step not already checked is skipped.

    Recorded for undo, which removes the skips it added.
    """
    routine = _get_active_routine(session, routine_id)
    history = ChangeRecorder(session)
    for step in routine.steps:
        already_checked = any(log.date == day for log in step.logs)
        if step.archived_at is None and not already_checked and is_due(routine, step, day):
            log = RoutineLog(date=day, status="skipped")
            step.logs.append(log)
            history.created(log)
    session.commit()
    steps = [
        StepDay(step, routine, day, day_status(step, day))
        for step in routine.steps
        if step.archived_at is None and is_due(routine, step, day)
    ]
    return steps, history.batch_id


def archive_routine(session: Session, routine_id: UUID) -> tuple[Routine, str | None]:
    routine = get_routine(session, routine_id)
    history = ChangeRecorder(session)
    if routine.archived_at is None:
        history.set(routine, "archived_at", utc_now())
    return _save(session, routine), history.batch_id


def unarchive_routine(session: Session, routine_id: UUID) -> tuple[Routine, str | None]:
    routine = get_routine(session, routine_id)
    history = ChangeRecorder(session)
    history.set(routine, "archived_at", None)
    return _save(session, routine), history.batch_id


def delete_routine(session: Session, routine_id: UUID) -> None:
    """Move the routine to the Trash with its steps. Refused while it, or one of its
    steps, feeds a metric."""
    routine = get_routine(session, routine_id)
    _ensure_no_metrics(session, [step.id for step in routine.steps], [routine.id])
    trash.trash_item(session, routine, routine.steps)


# ---------- Steps ----------


def get_step(session: Session, step_id: UUID) -> RoutineStep:
    step = session.get(RoutineStep, step_id)
    if step is None:
        raise NotFoundError(f"Routine step {step_id} not found")
    return step


def create_step(session: Session, routine_id: UUID, data: RoutineStepCreate) -> RoutineStep:
    routine = _get_active_routine(session, routine_id)
    owner = resolve_owner(
        session,
        life_area_id=data.life_area_id,
        project_id=data.project_id,
        section_id=None,
        allow_inbox=True,
    )
    step = RoutineStep(
        title=data.title,
        notes=data.notes,
        life_area_id=owner.life_area_id,
        project_id=owner.project_id,
        starts_on=data.starts_on or clock.today(),
        sort_order=len(routine.steps),
    )
    routine.steps.append(step)
    session.commit()
    session.refresh(step)
    return step


def update_step(session: Session, step_id: UUID, data: RoutineStepUpdate) -> RoutineStep:
    step = get_step(session, step_id)
    for field, value in data.model_dump(exclude_unset=True).items():
        setattr(step, field, value)
    return _save_step(session, step)


def move_step(
    session: Session, step_id: UUID, data: RoutineStepMove
) -> tuple[RoutineStep, str | None]:
    """Give the step a new owner, recorded for undo."""
    step = get_step(session, step_id)
    owner = resolve_owner(
        session,
        life_area_id=data.life_area_id,
        project_id=data.project_id,
        section_id=None,
        allow_inbox=True,
    )
    history = ChangeRecorder(session)
    history.set(step, "life_area_id", owner.life_area_id)
    history.set(step, "project_id", owner.project_id)
    return _save_step(session, step), history.batch_id


def pause_step(session: Session, step_id: UUID) -> RoutineStep:
    step = _get_active_step(session, step_id)
    if not is_paused(step):
        step.pauses.append(RoutinePause(starts_on=clock.today()))
    return _save_step(session, step)


def resume_step(session: Session, step_id: UUID) -> RoutineStep:
    """Resume the step. While its routine is paused, the step still isn't due."""
    step = _get_active_step(session, step_id)
    for pause in step.pauses:
        if pause.ends_on is None:
            pause.ends_on = max(clock.today(), pause.starts_on)
    return _save_step(session, step)


def archive_step(session: Session, step_id: UUID) -> tuple[RoutineStep, str | None]:
    step = get_step(session, step_id)
    history = ChangeRecorder(session)
    if step.archived_at is None:
        history.set(step, "archived_at", utc_now())
    return _save_step(session, step), history.batch_id


def unarchive_step(session: Session, step_id: UUID) -> tuple[RoutineStep, str | None]:
    step = get_step(session, step_id)
    history = ChangeRecorder(session)
    if step.archived_at is not None:
        ensure_owner_open(session, step.life_area_id, step.project_id)
        history.set(step, "archived_at", None)
    return _save_step(session, step), history.batch_id


def delete_step(session: Session, step_id: UUID) -> None:
    """Move the step to the Trash. Refused while it feeds a metric."""
    step = get_step(session, step_id)
    _ensure_no_metrics(session, [step.id])
    trash.trash_item(session, step)


def set_log(session: Session, step_id: UUID, day: date, status: str) -> tuple[StepDay, str | None]:
    """Mark the step done or skipped on a due day, recorded for undo. Done can't be in the
    future."""
    step = _get_active_step(session, step_id)
    routine = get_routine(session, step.routine_id)
    if not is_due(routine, step, day):
        raise UnprocessableError(f"Routine step {step_id} isn't due on {day}.")
    if status == "done" and day > clock.today():
        raise UnprocessableError("A step can't be done on a day that hasn't come yet.")
    history = ChangeRecorder(session)
    log = next((log for log in step.logs if log.date == day), None)
    if log is None:
        log = RoutineLog(date=day, status=status)
        step.logs.append(log)
        history.created(log)
    else:
        history.set(log, "status", status)
    session.commit()
    return StepDay(step, routine, day, day_status(step, day)), history.batch_id


def clear_log(session: Session, step_id: UUID, day: date) -> StepDay:
    """Back to to-do (or missed, for a day that's over)."""
    step = get_step(session, step_id)
    log = next((log for log in step.logs if log.date == day), None)
    if log is None:
        raise NotFoundError(f"Routine step {step_id} has nothing checked on {day}.")
    step.logs.remove(log)
    session.commit()
    return StepDay(step, get_routine(session, step.routine_id), day, day_status(step, day))


# ---------- Helpers ----------


def metrics_using(
    session: Session, step_ids: list[UUID], routine_ids: Sequence[UUID] = ()
) -> list[Metric]:
    """Metrics fed by these steps (or these whole routines), archived ones included:
    they still need their source."""
    fed = Metric.routine_step_id.in_(step_ids)
    if routine_ids:
        fed = fed | Metric.routine_id.in_(routine_ids)
    return list(session.scalars(select(Metric).where(fed).order_by(Metric.id)).all())


def _ensure_no_metrics(
    session: Session, step_ids: list[UUID], routine_ids: Sequence[UUID] = ()
) -> None:
    metrics = metrics_using(session, step_ids, routine_ids)
    if metrics:
        names = ", ".join(f'"{metric.title}"' for metric in metrics)
        raise ConflictError(
            f"The metric {names} counts this routine's days. Delete the metric first."
            if len(metrics) == 1 and routine_ids and metrics[0].routine_id is not None
            else f"The metric {names} counts this step's days. Delete the metric first."
            if len(metrics) == 1
            else f"The metrics {names} count these steps' days. Delete the metrics first."
        )


def _replace_schedules(
    session: Session, routine: Routine, kept: list[RoutineSchedule], rule: str, starts_on: date
) -> None:
    """Keep `kept` and add the new rule from starts_on.

    Removed rows are deleted before the new one is added, since a new row may reuse a
    removed row's start date and the start dates are unique per routine.
    """
    for row in [row for row in routine.schedules if row not in kept]:
        routine.schedules.remove(row)
    session.flush()
    routine.schedules.append(RoutineSchedule(rrule=rule, starts_on=starts_on))


def _get_active_routine(session: Session, routine_id: UUID) -> Routine:
    routine = get_routine(session, routine_id)
    if routine.archived_at is not None:
        raise ConflictError(f"Routine {routine_id} is archived. Restore it first.")
    return routine


def _get_active_step(session: Session, step_id: UUID) -> RoutineStep:
    step = get_step(session, step_id)
    if step.archived_at is not None:
        raise ConflictError(f"Routine step {step_id} is archived. Restore it first.")
    _get_active_routine(session, step.routine_id)
    return step


def _save(session: Session, routine: Routine) -> Routine:
    session.commit()
    session.refresh(routine)
    return routine


def _save_step(session: Session, step: RoutineStep) -> RoutineStep:
    session.commit()
    session.refresh(step)
    return step
