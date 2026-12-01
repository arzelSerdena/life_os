"""Deleting an account: every row the user owns, their stored files, then their Clerk user."""

import json
import logging
import urllib.error
import urllib.request
from urllib.parse import quote

from sqlalchemy import delete
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models import Base
from app.storage import Storage, get_storage, user_prefix
from app.tenancy import current_user_id

logger = logging.getLogger(__name__)


class SignInAccountError(RuntimeError):
    """The data is gone, but Clerk wouldn't delete the sign-in account."""


def delete_user_rows(session: Session) -> int:
    """Delete every row the session's user owns, Trash included, in one transaction.

    Children go before their parents (the reverse of the tables' dependency order), so no
    foreign key is left pointing at a deleted row. Core statements skip the tenancy filter,
    so each one names the user itself. Returns how many rows went.
    """
    user_id = current_user_id(session)
    connection = session.connection()
    deleted = 0
    for table in reversed(Base.metadata.sorted_tables):
        if "user_id" in table.c:
            deleted += connection.execute(delete(table).where(table.c.user_id == user_id)).rowcount
    session.commit()
    session.expunge_all()
    return deleted


def delete_clerk_user(user_id: str) -> None:
    """Remove the user from Clerk, when a Clerk secret key is configured. A user Clerk no
    longer knows counts as removed, so a retry after a half-finished deletion succeeds."""
    settings = get_settings()
    if not settings.clerk_secret_key:
        return
    request = urllib.request.Request(
        f"{settings.clerk_api_url.rstrip('/')}/users/{quote(user_id, safe='')}",
        method="DELETE",
        headers={"Authorization": f"Bearer {settings.clerk_secret_key}"},
    )
    try:
        with urllib.request.urlopen(request, timeout=10) as response:
            json.load(response)
    except urllib.error.HTTPError as error:
        if error.code == 404:
            return
        logger.error("Clerk refused to delete a user: HTTP %s", error.code)
        raise SignInAccountError from error
    except (urllib.error.URLError, TimeoutError) as error:
        logger.error("Couldn't reach Clerk to delete a user: %s", error)
        raise SignInAccountError from error


def delete_user_files(user_id: str, storage: Storage | None = None) -> int:
    """Delete every file the user stored (everything under `users/{user_id}/`)."""
    return (storage or get_storage()).delete_prefix(user_prefix(user_id))


def delete_account(session: Session) -> None:
    """Delete the user's data and files, then their sign-in. The data goes first: if Clerk
    fails, the user can still sign in (to an empty account) and try again, never the other
    way round, where their data would be left behind with no way in."""
    user_id = current_user_id(session)
    delete_user_rows(session)
    delete_user_files(user_id)
    delete_clerk_user(user_id)
