"""Rate limits for the heavy and public endpoints (search, export, uploads, cron, `.ics`).

A sliding window kept in memory: enough for the one API process the app runs as. Signed-in
endpoints count per user, public ones per client address. Over the limit is a 429 with
`Retry-After`.
"""

import math
import threading
import time
from collections import defaultdict, deque
from typing import Any

from fastapi import Depends, HTTPException, Request, status

from app.auth import UserIdDep
from app.config import get_settings

WINDOW_SECONDS = 60


class RateLimiter:
    def __init__(self) -> None:
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def hit(self, key: str, limit: int, window: float = WINDOW_SECONDS) -> float | None:
        """Count one request. None when allowed, else the seconds until the next one is."""
        now = time.monotonic()
        with self._lock:
            hits = self._hits[key]
            while hits and hits[0] <= now - window:
                hits.popleft()
            if len(hits) >= limit:
                return hits[0] + window - now
            hits.append(now)
            if len(self._hits) > 10_000:
                self._forget_idle(now, window)
            return None

    def _forget_idle(self, now: float, window: float) -> None:
        for key in [
            key for key, hits in self._hits.items() if not hits or hits[-1] <= now - window
        ]:
            del self._hits[key]

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()


limiter = RateLimiter()


def _check(name: str, who: str, per_minute: int) -> None:
    if not get_settings().rate_limits_enabled:
        return
    wait = limiter.hit(f"{name}:{who}", per_minute)
    if wait is not None:
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            "Too many requests. Try again in a moment.",
            headers={"Retry-After": str(max(1, math.ceil(wait)))},
        )


def rate_limit(name: str, per_minute: int) -> Any:
    """A route dependency: at most `per_minute` requests a minute for each user."""

    def check(user_id: UserIdDep) -> None:
        _check(name, user_id, per_minute)

    return Depends(check)


def client_address(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def rate_limit_by_ip(name: str, per_minute: int) -> Any:
    """A route dependency for public endpoints: at most `per_minute` a minute per address."""

    def check(request: Request) -> None:
        _check(name, client_address(request), per_minute)

    return Depends(check)
