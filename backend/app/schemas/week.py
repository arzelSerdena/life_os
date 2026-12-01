from datetime import date

from pydantic import BaseModel

from app.schemas.block import BlockDayRead
from app.schemas.calendar_sync import ExternalEventRead
from app.schemas.event import OccurrenceRead
from app.schemas.routine import RoutineStepDay
from app.schemas.task import TaskRead


class DayRead(BaseModel):
    day: date
    tasks: list[TaskRead]
    events: list[OccurrenceRead]
    routine_steps: list[RoutineStepDay]
    # Blocks on the day, by start time; left out when the board is filtered to an area
    # or project, or with include_blocks=false.
    blocks: list[BlockDayRead] = []
    # Subscribed calendars' events on the day (read-only); none when filtered to an owner.
    external_events: list[ExternalEventRead] = []


class WeekRead(BaseModel):
    """Monday to Sunday. A task sits on its scheduled date, else its due date; Unscheduled
    holds every to-do task with neither."""

    week_start: date
    week_end: date
    today: date
    unscheduled: list[TaskRead]
    days: list[DayRead]


class DaysRead(BaseModel):
    """A run of days from `start` to `end` (Next 7 days: today and the six after it), placed
    as on the week board, plus Unscheduled."""

    start: date
    end: date
    today: date
    unscheduled: list[TaskRead]
    days: list[DayRead]
