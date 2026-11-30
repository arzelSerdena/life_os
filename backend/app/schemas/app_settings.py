from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.schemas.common import UtcDatetime

OpenOnStart = Literal["home", "tasks", "calendar"]
TimeFormat = Literal["12h", "24h"]
Theme = Literal["system", "light", "dark"]
DayEndsAt = Annotated[int, Field(ge=0, le=4)]


class SettingsUpdate(BaseModel):
    """Only the fields sent are changed."""

    model_config = ConfigDict(extra="forbid")

    open_on_start: OpenOnStart | None = None
    time_format: TimeFormat | None = None
    day_ends_at: DayEndsAt | None = None
    theme: Theme | None = None

    @field_validator(
        "open_on_start",
        "time_format",
        "day_ends_at",
        "theme",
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
    updated_at: UtcDatetime
