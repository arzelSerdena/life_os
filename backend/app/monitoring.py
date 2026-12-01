"""Crash reports to Sentry, off unless `LIFE_OS_SENTRY_DSN` is set.

Reports carry no personal data: no user details, cookies, headers, request bodies, query
strings, SQL parameters or local variables, and every string left in an event goes through
the same scrubbing as the logs (`app.log_scrub`), so tokens and notes never leave the server.
"""

from typing import Any

import sentry_sdk

from app.config import Settings
from app.log_scrub import scrub

_OFF: Any = {"mode": "off"}


def scrub_event(event: Any, _hint: Any = None) -> Any:
    """Scrub every string in an event, keys included, wherever it sits."""
    if isinstance(event, str):
        return scrub(event)
    if isinstance(event, dict):
        return {
            (scrub(key) if isinstance(key, str) else key): scrub_event(value)
            for key, value in event.items()
        }
    if isinstance(event, list | tuple):
        return [scrub_event(value) for value in event]
    return event


def install(settings: Settings) -> bool:
    """Start reporting crashes when a DSN is set. Returns whether it started."""
    if not settings.sentry_dsn:
        return False
    sentry_sdk.init(
        dsn=settings.sentry_dsn,
        environment=settings.app_env,
        traces_sample_rate=0,
        max_request_body_size="never",
        data_collection={
            "user_info": False,
            "cookies": _OFF,
            "http_headers": {"request": _OFF},
            "http_bodies": [],
            "url_query_params": _OFF,
            "database_query_data": False,
            "stack_frame_variables": False,
        },
        before_send=scrub_event,
        before_breadcrumb=scrub_event,
    )
    return True
