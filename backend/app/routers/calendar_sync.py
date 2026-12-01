"""Calendar sync: the `.ics` download and import, and the subscribed feed's settings.

The feed itself (`public_router`) needs no sign-in: calendar apps fetch it with the secret
token in its path. It sits outside the per-user API and the generated client.
"""

import hashlib
from dataclasses import asdict
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Header, HTTPException, Response, status

from app import clock
from app.db import SessionDep, SystemSessionDep
from app.models import AppSettings, CalendarFeed
from app.rate_limit import rate_limit, rate_limit_by_ip
from app.schemas.calendar_sync import (
    CalendarFeedRead,
    CalendarFeedUpdate,
    ExternalCalendarCreate,
    ExternalCalendarRead,
    ExternalCalendarUpdate,
    IcsImportRequest,
    IcsImportResult,
)
from app.services import calendar_feed, ics_export, ics_import, ics_inbound
from app.tenancy import bind_user

router = APIRouter(prefix="/api", tags=["calendar sync"])

ICS_TYPE = "text/calendar; charset=utf-8"
# How long a calendar app or proxy may reuse the feed before asking again.
FEED_MAX_AGE_SECONDS = 15 * 60


def _read(feed: CalendarFeed | None) -> CalendarFeedRead:
    if feed is None:
        return CalendarFeedRead(
            enabled=False,
            path=None,
            include_events=True,
            include_timed_tasks=True,
            include_all_day_tasks=False,
            include_blocks=False,
        )
    return CalendarFeedRead(
        enabled=True,
        path=calendar_feed.feed_path(feed.token),
        include_events=feed.include_events,
        include_timed_tasks=feed.include_timed_tasks,
        include_all_day_tasks=feed.include_all_day_tasks,
        include_blocks=feed.include_blocks,
    )


@router.get(
    "/export/events.ics",
    dependencies=[rate_limit("export", 6)],
    response_class=Response,
    responses={200: {"content": {"text/calendar": {"schema": {"type": "string"}}}}},
)
def export_events_ics(session: SessionDep) -> Response:
    name, content = ics_export.events_file(session)
    return Response(
        content=content,
        media_type=ICS_TYPE,
        headers={"Content-Disposition": f'attachment; filename="{name}"'},
    )


@router.post("/import/ics", dependencies=[rate_limit("import", 4)])
def import_ics(session: SessionDep, data: IcsImportRequest) -> IcsImportResult:
    """Add a calendar file's events, skipping those already here (same UID)."""
    result = ics_import.import_ics(session, data.content, data.life_area_id)
    return IcsImportResult(**asdict(result))


@router.get("/calendar/feed")
def get_calendar_feed(session: SessionDep) -> CalendarFeedRead:
    return _read(calendar_feed.get_feed(session))


@router.patch("/calendar/feed")
def update_calendar_feed(session: SessionDep, data: CalendarFeedUpdate) -> CalendarFeedRead:
    return _read(calendar_feed.update_feed(session, data))


@router.post("/calendar/feed/regenerate", dependencies=[rate_limit("feed-regenerate", 10)])
def regenerate_calendar_feed(session: SessionDep) -> CalendarFeedRead:
    """Turn the feed on, or replace its link so the old one stops working."""
    return _read(calendar_feed.regenerate(session))


@router.delete("/calendar/feed", status_code=status.HTTP_204_NO_CONTENT)
def turn_off_calendar_feed(session: SessionDep) -> None:
    calendar_feed.turn_off(session)


def _calendar(found: ics_inbound.FeedSummary) -> ExternalCalendarRead:
    feed = found.feed
    return ExternalCalendarRead(
        id=feed.id,
        name=feed.name,
        url=feed.url,
        color=feed.color,
        visible=feed.visible,
        last_error=feed.last_error,
        last_fetched_at=feed.last_fetched_at,
        event_count=found.event_count,
    )


@router.get("/calendar/subscriptions")
def list_calendar_subscriptions(session: SessionDep) -> list[ExternalCalendarRead]:
    """The calendars the user subscribes to, oldest first."""
    return [_calendar(found) for found in ics_inbound.list_feeds(session)]


@router.post(
    "/calendar/subscriptions",
    status_code=status.HTTP_201_CREATED,
    dependencies=[rate_limit("calendar-subscribe", 10)],
)
def create_calendar_subscription(
    session: SessionDep, data: ExternalCalendarCreate
) -> ExternalCalendarRead:
    """Subscribe to an https:// or webcal:// calendar and fetch it at once. A fetch that
    fails still subscribes; `last_error` says why, and the cron job tries again."""
    feed = ics_inbound.create_feed(session, name=data.name, url=data.url, color=data.color)
    return _calendar(ics_inbound.summary(session, feed))


@router.patch("/calendar/subscriptions/{subscription_id}")
def update_calendar_subscription(
    session: SessionDep, subscription_id: UUID, data: ExternalCalendarUpdate
) -> ExternalCalendarRead:
    """Rename, recolour, show or hide a calendar. A new address replaces its events."""
    feed = ics_inbound.update_feed(
        session,
        subscription_id,
        ics_inbound.FeedChanges(
            name=data.name, url=data.url, color=data.color, visible=data.visible
        ),
    )
    return _calendar(ics_inbound.summary(session, feed))


@router.post(
    "/calendar/subscriptions/{subscription_id}/refresh",
    dependencies=[rate_limit("calendar-refresh", 20)],
)
def refresh_calendar_subscription(
    session: SessionDep, subscription_id: UUID
) -> ExternalCalendarRead:
    """Fetch the calendar again now, even if its server says it hasn't changed."""
    feed = ics_inbound.get_feed(session, subscription_id)
    ics_inbound.refresh(session, feed, force=True)
    return _calendar(ics_inbound.summary(session, feed))


@router.delete("/calendar/subscriptions/{subscription_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_calendar_subscription(session: SessionDep, subscription_id: UUID) -> None:
    """Unsubscribe: the calendar's events go with it."""
    ics_inbound.delete_feed(session, subscription_id)


public_router = APIRouter(prefix="/api/calendar/feed", include_in_schema=False)


@public_router.get("/{token}.ics", dependencies=[rate_limit_by_ip("ics-feed", 30)])
def calendar_feed_ics(
    token: str,
    session: SystemSessionDep,
    if_none_match: Annotated[str | None, Header()] = None,
) -> Response:
    feed = calendar_feed.find_by_token(session, token)
    if feed is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Not Found")
    # From here on, the session sees only the feed owner's rows, in their time zone.
    session.info.pop("all_tenants", None)
    bind_user(session, feed.user_id)
    settings = session.get(AppSettings, feed.user_id)
    clock.use_settings(
        timezone=settings.timezone if settings else clock.DEFAULT_TIMEZONE,
        day_ends_at=settings.day_ends_at if settings else 0,
        week_starts_on=settings.week_starts_on if settings else 0,
    )
    content = ics_export.feed_file(session, feed)
    etag = '"' + hashlib.sha256(content).hexdigest()[:32] + '"'
    headers = {"ETag": etag, "Cache-Control": f"private, max-age={FEED_MAX_AGE_SECONDS}"}
    if if_none_match and etag in {tag.strip() for tag in if_none_match.split(",")}:
        return Response(status_code=status.HTTP_304_NOT_MODIFIED, headers=headers)
    return Response(content=content, media_type=ICS_TYPE, headers=headers)
