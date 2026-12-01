"""Crash reports: off without a DSN, and nothing private ever leaves in one."""

from typing import Any

import pytest

from app import monitoring
from app.config import Settings
from app.log_scrub import REDACTED
from app.security import content_security_policy

JWT = "eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ1c2VyXzEifQ.c2lnbmF0dXJl"


def test_nothing_starts_without_a_dsn(monkeypatch: pytest.MonkeyPatch) -> None:
    started: list[dict[str, Any]] = []
    monkeypatch.setattr(monitoring.sentry_sdk, "init", lambda **kw: started.append(kw))

    assert monitoring.install(Settings()) is False
    assert started == []


def test_a_dsn_starts_it_without_personal_data(monkeypatch: pytest.MonkeyPatch) -> None:
    started: list[dict[str, Any]] = []
    monkeypatch.setattr(monitoring.sentry_sdk, "init", lambda **kw: started.append(kw))

    dsn = "https://key@o1.ingest.sentry.io/2"
    assert monitoring.install(Settings(sentry_dsn=dsn)) is True

    [options] = started
    assert options["dsn"] == dsn
    assert options["traces_sample_rate"] == 0
    assert options["max_request_body_size"] == "never"
    collection = options["data_collection"]
    assert collection["user_info"] is False
    assert collection["cookies"] == {"mode": "off"}
    assert collection["http_headers"] == {"request": {"mode": "off"}}
    assert collection["http_bodies"] == []
    assert collection["url_query_params"] == {"mode": "off"}
    assert collection["database_query_data"] is False
    assert collection["stack_frame_variables"] is False
    assert options["before_send"] is monitoring.scrub_event


def test_events_are_scrubbed_everywhere() -> None:
    event = {
        "message": f"Bearer {JWT} failed",
        "exception": {
            "values": [{"value": 'bad body {"notes": "my diary"}', "stacktrace": {"frames": []}}]
        },
        "request": {"url": "https://evern.app/api/calendar/feed/secret-token.ics"},
        "breadcrumbs": [("GET /x?sig=abcdef", 3)],
        "level": "error",
    }

    scrubbed = monitoring.scrub_event(event)

    text = repr(scrubbed)
    assert JWT not in text
    assert "my diary" not in text
    assert "secret-token" not in text
    assert "abcdef" not in text
    assert REDACTED in scrubbed["message"]
    assert scrubbed["level"] == "error"
    assert scrubbed["breadcrumbs"][0][1] == 3


def test_the_csp_reaches_sentry_only_when_the_browser_reports() -> None:
    assert "sentry" not in content_security_policy(Settings())
    policy = content_security_policy(
        Settings(sentry_browser_dsn="https://key@o1.ingest.us.sentry.io/3")
    )
    connect = next(part for part in policy.split("; ") if part.startswith("connect-src"))
    assert "https://o1.ingest.us.sentry.io" in connect
