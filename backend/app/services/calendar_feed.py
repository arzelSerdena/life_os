"""The outbound calendar feed: one secret link per user that calendar apps subscribe to.

The feed is off until the user turns it on, which makes its token. Regenerating replaces
the token, so the old link stops working at once; turning the feed off deletes it.
"""

import re
import secrets

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.errors import NotFoundError
from app.models import CalendarFeed
from app.schemas.calendar_sync import CalendarFeedUpdate
from app.tenancy import ALL_TENANTS, current_user_id

TOKEN_BYTES = 32
_TOKEN = re.compile(r"^[A-Za-z0-9_-]{32,128}$")


def feed_path(token: str) -> str:
    return f"/api/calendar/feed/{token}.ics"


def new_token() -> str:
    """32 random bytes, URL-safe (43 characters)."""
    return secrets.token_urlsafe(TOKEN_BYTES)


def get_feed(session: Session) -> CalendarFeed | None:
    return session.get(CalendarFeed, current_user_id(session))


def regenerate(session: Session) -> CalendarFeed:
    """Turn the feed on, or give it a new link if it is on. Its choices are kept."""
    feed = get_feed(session)
    if feed is None:
        feed = CalendarFeed(token=new_token())
        session.add(feed)
    else:
        feed.token = new_token()
    session.commit()
    return feed


def update_feed(session: Session, data: CalendarFeedUpdate) -> CalendarFeed:
    feed = get_feed(session)
    if feed is None:
        raise NotFoundError("The calendar feed is off. Turn it on first.")
    for name, value in data.model_dump(exclude_unset=True, exclude_none=True).items():
        setattr(feed, name, value)
    session.commit()
    return feed


def turn_off(session: Session) -> None:
    feed = get_feed(session)
    if feed is not None:
        session.delete(feed)
        session.commit()


def find_by_token(session: Session, token: str) -> CalendarFeed | None:
    """The feed a public link points at, across every user. Junk never reaches the
    database."""
    if not _TOKEN.match(token):
        return None
    return session.scalars(
        select(CalendarFeed).where(CalendarFeed.token == token).execution_options(**ALL_TENANTS)
    ).one_or_none()
