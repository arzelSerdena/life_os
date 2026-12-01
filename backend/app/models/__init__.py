"""Import every model here so Alembic autogenerate can see it through `Base.metadata`."""

from app import tenancy  # noqa: F401  (registers the per-user filter)
from app.models import soft_delete  # noqa: F401  (registers the Trash filter)
from app.models.app_settings import AppSettings
from app.models.attachment import Attachment
from app.models.base import Base, BaseMixin
from app.models.block import (
    BlockInstance,
    BlockInstanceItem,
    BlockPause,
    BlockSchedule,
    BlockStep,
    BlockTemplate,
    BlockTemplateItem,
    DurationPreset,
)
from app.models.calendar_feed import CalendarFeed
from app.models.event import Event, EventException
from app.models.external_calendar import ExternalCalendarEvent, ExternalCalendarFeed
from app.models.life_area import LifeArea
from app.models.metric import Metric, MetricEntry, MetricTarget
from app.models.project import Project, ProjectSection
from app.models.routine import (
    Routine,
    RoutineLog,
    RoutinePause,
    RoutineSchedule,
    RoutineStep,
)
from app.models.status_change import StatusChange
from app.models.tag import EventTag, Tag, TaskTag
from app.models.task import Subtask, Task
from app.models.task_template import TaskTemplate, TaskTemplateSubtask

__all__ = [
    "AppSettings",
    "Attachment",
    "Base",
    "BaseMixin",
    "BlockInstance",
    "BlockInstanceItem",
    "BlockPause",
    "BlockSchedule",
    "BlockStep",
    "BlockTemplate",
    "BlockTemplateItem",
    "CalendarFeed",
    "DurationPreset",
    "Event",
    "EventException",
    "EventTag",
    "ExternalCalendarEvent",
    "ExternalCalendarFeed",
    "LifeArea",
    "Metric",
    "MetricEntry",
    "MetricTarget",
    "Project",
    "ProjectSection",
    "Routine",
    "RoutineLog",
    "RoutinePause",
    "RoutineSchedule",
    "RoutineStep",
    "StatusChange",
    "Subtask",
    "Tag",
    "Task",
    "TaskTag",
    "TaskTemplate",
    "TaskTemplateSubtask",
]
