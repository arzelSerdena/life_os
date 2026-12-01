from datetime import UTC, date, datetime, tzinfo

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app import clock
from app.auth import DEFAULT_USER_ID
from app.models import AppSettings, Task

DEFAULTS = {
    "open_on_start": "home",
    "time_format": "12h",
    "day_ends_at": 0,
    "theme": "system",
    "timezone": "UTC",
    "week_starts_on": 0,
    "enabled_modules": {},
    "onboarding_seeded": False,
    "onboarded_at": None,
}
MANILA = "Asia/Manila"


def _utc(local: datetime, zone: str = MANILA) -> datetime:
    """The naive UTC timestamp of a wall-clock time in `zone`, as `_at` columns are stored."""
    return local.replace(tzinfo=clock.zone(zone)).astimezone(UTC).replace(tzinfo=None)


def _freeze_utc(monkeypatch: pytest.MonkeyPatch, moment: datetime) -> None:
    """Pin the real clock to one UTC instant, so `clock.now()` still reads it in the
    user's zone."""

    class Frozen(datetime):
        @classmethod
        def now(cls, tz: tzinfo | None = None) -> datetime:  # type: ignore[override]
            return moment.replace(tzinfo=UTC).astimezone(tz)

    monkeypatch.setattr(clock, "datetime", Frozen)


def test_first_read_creates_the_defaults(client: TestClient, session: Session) -> None:
    response = client.get("/api/settings")

    assert response.status_code == 200
    body = response.json()
    assert {key: body[key] for key in DEFAULTS} == DEFAULTS
    assert session.get(AppSettings, DEFAULT_USER_ID) is not None


def test_update_changes_only_the_fields_sent(client: TestClient) -> None:
    client.patch("/api/settings", json={"time_format": "24h"})
    response = client.patch("/api/settings", json={"theme": "dark"})

    assert response.status_code == 200
    body = response.json()
    assert body["time_format"] == "24h"
    assert body["theme"] == "dark"
    assert client.get("/api/settings").json() == body


@pytest.mark.parametrize(
    "change",
    [
        {"open_on_start": "areas"},
        {"time_format": "am/pm"},
        {"day_ends_at": 5},
        {"day_ends_at": -1},
        {"time_format": None},
        {"day_ends_at": None},
        {"theme": "sepia"},
        {"theme": None},
        {"timezone": "Mars/Olympus_Mons"},
        {"timezone": "../etc/passwd"},
        {"timezone": ""},
        {"timezone": None},
        {"week_starts_on": 7},
        {"enabled_modules": {"Not A Key": True}},
        {"enabled_modules": None},
    ],
)
def test_invalid_changes_are_rejected(client: TestClient, change: dict[str, object]) -> None:
    response = client.patch("/api/settings", json=change)

    assert response.status_code == 422


def test_each_user_has_one_settings_row(session: Session) -> None:
    session.add(AppSettings())
    session.commit()

    with pytest.raises(IntegrityError):
        session.execute(
            text("INSERT INTO settings (user_id) VALUES (:user)"), {"user": DEFAULT_USER_ID}
        )


@pytest.mark.parametrize(
    ("column", "value"),
    [
        ("day_ends_at", 5),
        ("open_on_start", "areas"),
        ("theme", "sepia"),
        ("week_starts_on", 7),
        ("timezone", ""),
    ],
)
def test_the_database_rejects_values_outside_the_rules(
    session: Session, column: str, value: object
) -> None:
    with pytest.raises(IntegrityError):
        session.execute(
            text(f"INSERT INTO settings (user_id, {column}) VALUES ('someone', :value)"),
            {"value": value},
        )


@pytest.mark.parametrize(
    ("day_ends_at", "wall_clock", "expected"),
    [
        (0, datetime(2026, 11, 17, 0, 30), date(2026, 11, 17)),
        (2, datetime(2026, 11, 17, 1, 59), date(2026, 11, 16)),
        (2, datetime(2026, 11, 17, 2, 0), date(2026, 11, 17)),
        (4, datetime(2026, 11, 17, 3, 30), date(2026, 11, 16)),
    ],
)
def test_today_waits_for_the_day_to_end(
    monkeypatch: pytest.MonkeyPatch, day_ends_at: int, wall_clock: datetime, expected: date
) -> None:
    monkeypatch.setattr(clock, "now", lambda: wall_clock)
    clock.set_day_ends_at(day_ends_at)

    assert clock.today() == expected


def test_a_timestamp_before_the_day_end_counts_for_the_day_before() -> None:
    clock.set_timezone(MANILA)
    done_at = _utc(datetime(2026, 11, 17, 1, 30))

    assert clock.local_date(done_at) == date(2026, 11, 17)
    clock.set_day_ends_at(2)
    assert clock.local_date(done_at) == date(2026, 11, 16)
    assert clock.local_date(_utc(datetime(2026, 11, 17, 2, 0))) == date(2026, 11, 17)


def test_requests_follow_the_stored_setting(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Monday 1:30 AM: with the day ending at 3 AM, it's still Sunday, in last week.
    monkeypatch.setattr(clock, "now", lambda: datetime(2026, 11, 16, 1, 30))

    assert client.get("/api/week").json()["today"] == "2026-11-16"

    client.patch("/api/settings", json={"day_ends_at": 3})
    week = client.get("/api/week").json()

    assert week["today"] == "2026-11-15"
    assert week["week_start"] == "2026-11-09"


def test_rollover_waits_for_the_day_to_end(
    client: TestClient, session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    """At 1 AM before a 2 AM day end, Sunday's task stays on Sunday."""
    monkeypatch.setattr(clock, "now", lambda: datetime(2026, 11, 16, 1, 0))
    session.add(AppSettings(day_ends_at=2))
    task = Task(title="Write journal", scheduled_date=date(2026, 11, 15))
    session.add(task)
    session.commit()

    week = client.get("/api/week", params={"start": "2026-11-15"}).json()

    sunday = next(day for day in week["days"] if day["day"] == "2026-11-15")
    assert [item["title"] for item in sunday["tasks"]] == ["Write journal"]


def test_a_timestamp_counts_for_its_date_in_the_users_zone() -> None:
    evening_in_utc = datetime(2026, 11, 16, 20, 0)

    assert clock.local_date(evening_in_utc) == date(2026, 11, 16)
    clock.set_timezone(MANILA)  # UTC+8: already 4 AM the next day
    assert clock.local_date(evening_in_utc) == date(2026, 11, 17)


def test_the_first_request_takes_the_browsers_time_zone(
    client: TestClient, session: Session
) -> None:
    response = client.get("/api/settings", headers={"X-Timezone": MANILA})

    assert response.json()["timezone"] == MANILA
    settings = session.get(AppSettings, DEFAULT_USER_ID)
    assert settings is not None
    assert settings.timezone == MANILA


def test_an_unknown_browser_time_zone_is_ignored(client: TestClient) -> None:
    response = client.get("/api/settings", headers={"X-Timezone": "Nowhere/Special"})

    assert response.json()["timezone"] == "UTC"


def test_a_saved_zone_is_never_changed_by_the_browser(client: TestClient, session: Session) -> None:
    """Only the first request takes the browser's zone. After that the app offers the
    browser's zone and the user decides, even for a row still on the UTC default."""
    session.add(AppSettings())
    session.commit()

    assert client.get("/api/settings", headers={"X-Timezone": MANILA}).json()["timezone"] == "UTC"
    client.patch("/api/settings", json={"timezone": MANILA})
    later = client.get("/api/settings", headers={"X-Timezone": "Europe/Paris"}).json()
    assert later["timezone"] == MANILA


def test_settings_can_change_the_zone_week_start_and_modules(client: TestClient) -> None:
    response = client.patch(
        "/api/settings",
        json={
            "timezone": "America/New_York",
            "week_starts_on": 6,
            "enabled_modules": {"routines": True, "blocks": False},
        },
    )

    assert response.status_code == 200
    body = response.json()
    assert body["timezone"] == "America/New_York"
    assert body["week_starts_on"] == 6
    assert body["enabled_modules"] == {"routines": True, "blocks": False}


def test_each_user_sees_today_in_their_own_zone(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Noon UTC on Monday: already Tuesday on Kiritimati (UTC+14), still Monday in Pago Pago
    # (UTC-11).
    _freeze_utc(monkeypatch, datetime(2026, 11, 16, 12, 0))
    ahead = {"X-Dev-User-Id": "user_ahead", "X-Timezone": "Pacific/Kiritimati"}
    behind = {"X-Dev-User-Id": "user_behind", "X-Timezone": "Pacific/Pago_Pago"}

    assert client.get("/api/week", headers=ahead).json()["today"] == "2026-11-17"
    assert client.get("/api/week", headers=behind).json()["today"] == "2026-11-16"
    assert client.get("/api/week", headers=ahead).json()["today"] == "2026-11-17"
    # A request with no user header is the default user, still on UTC.
    assert client.get("/api/week").json()["today"] == "2026-11-16"


def test_clock_settings_stay_inside_their_context() -> None:
    import contextvars

    def in_manila() -> str:
        clock.use_settings(timezone=MANILA, day_ends_at=3, week_starts_on=6)
        return str(clock.timezone())

    assert contextvars.copy_context().run(in_manila) == MANILA
    assert clock.timezone() is UTC
    assert clock.day_ends_at() == 0
    assert clock.week_starts_on() == 0
