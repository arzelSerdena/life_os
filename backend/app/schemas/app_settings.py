from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, field_validator

from app import clock
from app.schemas.common import UtcDatetime

OpenOnStart = Literal["home", "tasks", "calendar"]
TimeFormat = Literal["12h", "24h"]
Theme = Literal["system", "light", "dark"]
DayEndsAt = Annotated[int, Field(ge=0, le=4)]
# 0 is Monday, as in Python's `date.weekday()`.
WeekStartsOn = Annotated[int, Field(ge=0, le=6)]


def _known_timezone(value: str) -> str:
    if not clock.is_timezone(value):
        raise ValueError("Use an IANA time zone, such as Asia/Manila or UTC")
    return value


Timezone = Annotated[str, Field(min_length=1, max_length=64), AfterValidator(_known_timezone)]
ModuleKey = Annotated[str, Field(min_length=1, max_length=40, pattern=r"^[a-z][a-z0-9_]*$")]


class SettingsUpdate(BaseModel):
    """Only the fields sent are changed."""

    model_config = ConfigDict(extra="forbid")

    open_on_start: OpenOnStart | None = None
    time_format: TimeFormat | None = None
    day_ends_at: DayEndsAt | None = None
    theme: Theme | None = None
    timezone: Timezone | None = None
    week_starts_on: WeekStartsOn | None = None
    enabled_modules: Annotated[dict[ModuleKey, bool], Field(max_length=50)] | None = None

    @field_validator(
        "open_on_start",
        "time_format",
        "day_ends_at",
        "theme",
        "timezone",
        "week_starts_on",
        "enabled_modules",
        mode="before",
    )
    @classmethod
    def _reject_null(cls, value: object) -> object:
        if value is None:
            raise ValueError("This field can't be null")
        return value


class SettingsRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    open_on_start: OpenOnStart
    time_format: TimeFormat
    day_ends_at: int
    theme: Theme
    timezone: str
    week_starts_on: int
    enabled_modules: dict[str, bool]
    onboarding_seeded: bool
    onboarded_at: UtcDatetime | None
    updated_at: UtcDatetime


class OnboardingComplete(BaseModel):
    """The welcome dialog's answers. Finishing it again changes the settings sent but never
    adds the starter workspace a second time."""

    model_config = ConfigDict(extra="forbid")

    timezone: Timezone | None = None
    enabled_modules: Annotated[dict[ModuleKey, bool], Field(max_length=50)] | None = None
    starter_workspace: bool = True
