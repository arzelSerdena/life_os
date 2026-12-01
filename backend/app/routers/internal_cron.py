"""Jobs an outside scheduler runs (a Cloudflare Workers Cron Trigger or GitHub Actions).

Each call must carry `Authorization: Bearer <cron_secret>`. These work across every user,
so they use the system session and sit outside the per-user API (no sign-in, no settings).
"""

import hmac
from datetime import timedelta
from typing import Annotated

from fastapi import APIRouter, Depends, Header, HTTPException, status
from pydantic import BaseModel

from app.config import get_settings
from app.db import SystemSessionDep
from app.models.base import utc_now
from app.rate_limit import rate_limit_by_ip
from app.services import attachments, ics_inbound, trash

# Uploads never confirmed after this long are abandoned.
PENDING_UPLOAD_HOURS = 24


def require_cron_secret(authorization: Annotated[str | None, Header()] = None) -> None:
    secret = get_settings().cron_secret
    if not secret:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Cron jobs aren't set up")
    scheme, _, token = (authorization or "").partition(" ")
    if scheme.lower() != "bearer" or not hmac.compare_digest(token.encode(), secret.encode()):
        raise HTTPException(
            status.HTTP_401_UNAUTHORIZED,
            "A valid cron secret is required",
            headers={"WWW-Authenticate": "Bearer"},
        )


router = APIRouter(
    prefix="/api/internal/cron",
    include_in_schema=False,  # for the scheduler, not the generated client
    dependencies=[rate_limit_by_ip("cron", 30), Depends(require_cron_secret)],
)


class PurgeTrashResult(BaseModel):
    purged: int
    # Abandoned uploads cleared (pending for over a day).
    uploads: int = 0


class RefreshIcsResult(BaseModel):
    refreshed: int


@router.post("/purge-trash")
def purge_trash(session: SystemSessionDep) -> PurgeTrashResult:
    """Delete for good everything that has been in any user's Trash for 30 days, with the
    files of purged tasks, and uploads left pending for over a day."""
    now = utc_now()
    purged = trash.purge_older_than(session, now - timedelta(days=trash.RETENTION_DAYS))
    uploads = attachments.purge_pending(session, now - timedelta(hours=PENDING_UPLOAD_HOURS))
    return PurgeTrashResult(purged=purged, uploads=uploads)


@router.post("/refresh-ics")
def refresh_ics(session: SystemSessionDep) -> RefreshIcsResult:
    """Refresh subscribed calendars not tried in the last 15 minutes, every user's, up to
    50 a call (run it every 15 to 30 minutes)."""
    return RefreshIcsResult(refreshed=ics_inbound.refresh_due(session))
