from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app import clock
from app.models import AppSettings
from app.schemas.app_settings import SettingsUpdate
from app.tenancy import current_user_id


def ensure_settings(session: Session, browser_timezone: str | None = None) -> AppSettings:
    """The user's settings row, made with the defaults on their first request.

    Safe when two first requests race: the insert does nothing if the row already exists.
    The browser's zone (the `X-Timezone` header) becomes the user's zone when the row is
    made, and also while it is still the "UTC" default, which is where rows from before
    time zones start.
    """
    user_id = current_user_id(session)
    zone = browser_timezone if clock.is_timezone(browser_timezone) else None
    settings = session.get(AppSettings, user_id)
    if settings is None:
        session.execute(
            insert(AppSettings)
            .values(user_id=user_id, timezone=zone or clock.DEFAULT_TIMEZONE)
            .on_conflict_do_nothing(index_elements=[AppSettings.user_id])
        )
        session.commit()
        settings = session.get(AppSettings, user_id)
        assert settings is not None
    elif zone and settings.timezone == clock.DEFAULT_TIMEZONE and zone != settings.timezone:
        settings.timezone = zone
        session.commit()
    return settings


def get_settings(session: Session) -> AppSettings:
    return ensure_settings(session)


def update_settings(session: Session, data: SettingsUpdate) -> AppSettings:
    settings = ensure_settings(session)
    for field, value in data.model_dump(exclude_unset=True).items():
        setattr(settings, field, value)
    session.commit()
    session.refresh(settings)
    return settings


def apply_user_settings(session: Session, browser_timezone: str | None) -> tuple[str, int, int]:
    """The (timezone, day_ends_at, week_starts_on) this request's clock should follow,
    provisioning the user's settings on their first request."""
    settings = ensure_settings(session, browser_timezone)
    return settings.timezone, settings.day_ends_at, settings.week_starts_on
