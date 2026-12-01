"""Subscribed calendars: the SSRF guard, reading and expanding feeds, and the API."""

import io
import socket
from collections.abc import Callable
from datetime import date, time, timedelta
from typing import Any
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app import clock
from app.config import get_settings
from app.models import ExternalCalendarEvent, ExternalCalendarFeed
from app.models.base import utc_now
from app.services import ics_inbound
from app.services.ics_inbound import Download, FeedError, Response, Window

B = {"X-Dev-User-Id": "user_b"}
TODAY = date(2026, 11, 18)
SECRET = "s3cret-for-cron"
CRON = {"Authorization": f"Bearer {SECRET}"}
PUBLIC = "93.184.216.34"
WINDOW = Window.around(TODAY)


@pytest.fixture(autouse=True)
def _today(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(clock, "today", lambda: TODAY)


def _ics(*events: str) -> bytes:
    body = "\r\n".join(event.strip().replace("\n", "\r\n") for event in events)
    return (
        f"BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Test//EN\r\n{body}\r\nEND:VCALENDAR\r\n"
    ).encode()


def _resolver(table: dict[str, list[str]]) -> Callable[[str, int], list[str]]:
    def resolve(host: str, port: int) -> list[str]:
        return table.get(host, [host])

    return resolve


class _Server:
    """Answers each request from a list of responses, recording what was asked."""

    def __init__(self, *responses: Response) -> None:
        self.responses = list(responses)
        self.calls: list[tuple[str, str, str, dict[str, str]]] = []

    def __call__(
        self,
        address: str,
        host: str,
        port: int,
        target: str,
        headers: dict[str, str],
        deadline: float,
    ) -> Response:
        self.calls.append((address, host, target, headers))
        return self.responses.pop(0)


# ---------- the SSRF guard


@pytest.mark.parametrize(
    ("url", "expected"),
    [
        ("webcal://calendar.example.com/a.ics", "https://calendar.example.com/a.ics"),
        ("  https://Calendar.Example.com:8443/a.ics?x=1#frag ", None),
    ],
)
def test_addresses_are_normalized_to_https(url: str, expected: str | None) -> None:
    result = ics_inbound.normalize_url(url)

    if expected:
        assert result == expected
    else:
        assert result == "https://calendar.example.com:8443/a.ics?x=1"


@pytest.mark.parametrize(
    "url",
    [
        "http://calendar.example.com/a.ics",
        "ftp://calendar.example.com/a.ics",
        "file:///etc/passwd",
        "https://user:pass@calendar.example.com/a.ics",
        "https:///nohost",
        "https://calendar.example.com:99999/",
        "https://example.com/" + "a" * 2000,
    ],
)
def test_addresses_that_arent_plain_https_are_refused(url: str) -> None:
    with pytest.raises(FeedError):
        ics_inbound.normalize_url(url)


@pytest.mark.parametrize(
    "address",
    [
        "127.0.0.1",
        "10.0.0.5",
        "172.16.3.4",
        "192.168.1.1",
        "169.254.169.254",
        "100.64.0.1",
        "0.0.0.0",
        "224.0.0.1",
        "::1",
        "fe80::1",
        "fc00::1",
        "::ffff:127.0.0.1",
        "::ffff:169.254.169.254",
        "not-an-ip",
    ],
)
def test_private_and_special_addresses_are_not_public(address: str) -> None:
    assert not ics_inbound.is_public_address(address)


@pytest.mark.parametrize("address", [PUBLIC, "8.8.8.8", "2606:4700:4700::1111"])
def test_internet_addresses_are_public(address: str) -> None:
    assert ics_inbound.is_public_address(address)


@pytest.mark.parametrize(
    "url",
    [
        "https://localhost/calendar.ics",
        "https://127.0.0.1/calendar.ics",
        "https://169.254.169.254/latest/meta-data/",
        "https://[::1]/calendar.ics",
        "https://sneaky.example.com/calendar.ics",
    ],
)
def test_hosts_resolving_to_private_addresses_are_never_requested(url: str) -> None:
    server = _Server()
    resolve = _resolver(
        {"localhost": ["127.0.0.1", "::1"], "sneaky.example.com": [PUBLIC, "10.0.0.7"]}
    )

    with pytest.raises(FeedError, match="private network"):
        ics_inbound.download(url, resolver=resolve, requester=server)

    assert server.calls == []


def test_a_redirect_to_a_private_address_is_refused() -> None:
    server = _Server(
        Response(302, {"location": "https://internal.example.com/secret.ics"}),
        Response(200, {}, _ics()),
    )
    resolve = _resolver(
        {"calendar.example.com": [PUBLIC], "internal.example.com": ["169.254.169.254"]}
    )

    with pytest.raises(FeedError, match="private network"):
        ics_inbound.download(
            "https://calendar.example.com/a.ics", resolver=resolve, requester=server
        )

    assert len(server.calls) == 1


def test_a_redirect_to_plain_http_is_refused() -> None:
    server = _Server(Response(301, {"location": "http://calendar.example.com/a.ics"}))

    with pytest.raises(FeedError, match="https"):
        ics_inbound.download(
            "https://calendar.example.com/a.ics",
            resolver=_resolver({"calendar.example.com": [PUBLIC]}),
            requester=server,
        )


def test_public_redirects_are_followed_to_the_checked_address() -> None:
    server = _Server(
        Response(301, {"location": "/moved.ics"}),
        Response(307, {"location": "https://cdn.example.net/final.ics?v=2"}),
        Response(200, {"etag": '"v2"'}, _ics()),
    )
    resolve = _resolver({"calendar.example.com": [PUBLIC], "cdn.example.net": ["8.8.8.8"]})

    got = ics_inbound.download(
        "webcal://calendar.example.com/a.ics", resolver=resolve, requester=server
    )

    assert got == Download(_ics(), '"v2"')
    assert [(address, host, target) for address, host, target, _ in server.calls] == [
        (PUBLIC, "calendar.example.com", "/a.ics"),
        (PUBLIC, "calendar.example.com", "/moved.ics"),
        ("8.8.8.8", "cdn.example.net", "/final.ics?v=2"),
    ]


def test_too_many_redirects_stop() -> None:
    loop = [Response(302, {"location": "/again"}) for _ in range(10)]

    with pytest.raises(FeedError, match="too many"):
        ics_inbound.download(
            "https://calendar.example.com/",
            resolver=_resolver({"calendar.example.com": [PUBLIC]}),
            requester=_Server(*loop),
        )


def test_an_unchanged_calendar_answers_304_with_the_etag_sent() -> None:
    server = _Server(Response(304, {}))

    got = ics_inbound.download(
        "https://calendar.example.com/a.ics",
        '"v1"',
        resolver=_resolver({"calendar.example.com": [PUBLIC]}),
        requester=server,
    )

    assert got is None
    assert server.calls[0][3]["If-None-Match"] == '"v1"'


def test_an_error_status_is_reported() -> None:
    server = _Server(Response(404, {}))

    with pytest.raises(FeedError, match="404"):
        ics_inbound.download(
            "https://calendar.example.com/a.ics",
            resolver=_resolver({"calendar.example.com": [PUBLIC]}),
            requester=server,
        )


def test_a_body_over_5_mb_is_refused() -> None:
    body = io.BytesIO(b"x" * (ics_inbound.MAX_BYTES + 1))
    far = 10**12

    with pytest.raises(FeedError, match="5 MB"):
        ics_inbound.read_capped(body.read, None, far)
    with pytest.raises(FeedError, match="5 MB"):
        ics_inbound.read_capped(io.BytesIO(b"").read, str(ics_inbound.MAX_BYTES + 1), far)
    assert ics_inbound.read_capped(io.BytesIO(b"BEGIN").read, "5", far) == b"BEGIN"


def test_a_slow_body_runs_out_of_time() -> None:
    with pytest.raises(FeedError, match="too long"):
        ics_inbound.read_capped(io.BytesIO(b"x" * 10).read, None, 0)


def test_the_connection_goes_to_the_checked_address_not_a_new_lookup(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    dialled: list[tuple[str, int]] = []

    def create_connection(address: tuple[str, int], *args: Any, **kwargs: Any) -> socket.socket:
        dialled.append(address)
        raise ConnectionRefusedError

    monkeypatch.setattr(ics_inbound.socket, "create_connection", create_connection)

    with pytest.raises(FeedError, match="Couldn't reach"):
        ics_inbound.request(PUBLIC, "calendar.example.com", 443, "/a.ics", {}, 10**12)

    assert dialled == [(PUBLIC, 443)]


# ---------- reading a calendar


def _read(content: bytes, zone: str = "UTC") -> list[ics_inbound.Occurrence]:
    return ics_inbound.read_occurrences(content, ZoneInfo(zone), WINDOW)


def test_a_weekly_series_expands_with_exdates_overrides_and_cancellations() -> None:
    content = _ics(
        """
BEGIN:VEVENT
UID:weekly-1
SUMMARY:Stand-up
DTSTART;TZID=America/New_York:20261102T090000
DTEND;TZID=America/New_York:20261102T093000
RRULE:FREQ=WEEKLY;COUNT=5
EXDATE;TZID=America/New_York:20261109T090000
END:VEVENT
""",
        """
BEGIN:VEVENT
UID:weekly-1
RECURRENCE-ID;TZID=America/New_York:20261116T090000
SUMMARY:Stand-up (moved)
DTSTART;TZID=America/New_York:20261117T100000
DTEND;TZID=America/New_York:20261117T103000
END:VEVENT
""",
        """
BEGIN:VEVENT
UID:weekly-1
RECURRENCE-ID;TZID=America/New_York:20261123T090000
STATUS:CANCELLED
DTSTART;TZID=America/New_York:20261123T090000
END:VEVENT
""",
        """
BEGIN:VEVENT
UID:gone
SUMMARY:Cancelled meeting
STATUS:CANCELLED
DTSTART:20261120T090000Z
END:VEVENT
""",
    )

    found = _read(content, "America/New_York")

    assert [(o.title, o.start_date, o.start_time, o.end_time) for o in found] == [
        ("Stand-up", date(2026, 11, 2), time(9), time(9, 30)),
        ("Stand-up (moved)", date(2026, 11, 17), time(10), time(10, 30)),
        ("Stand-up", date(2026, 11, 30), time(9), time(9, 30)),
    ]
    assert {o.uid for o in found} == {"weekly-1"}


def test_times_move_to_the_users_zone_and_keep_wall_time_across_dst() -> None:
    content = _ics(
        """
BEGIN:VEVENT
UID:dst
SUMMARY:Call
DTSTART;TZID=Europe/London:20261020T090000
DURATION:PT1H
RRULE:FREQ=WEEKLY;UNTIL=20261103T235959Z
END:VEVENT
"""
    )

    found = _read(content, "Asia/Manila")

    # 09:00 London is 16:00 in Manila in summer time and 17:00 once the clocks go back.
    assert [(o.start_date, o.start_time, o.end_time) for o in found] == [
        (date(2026, 10, 20), time(16), time(17)),
        (date(2026, 10, 27), time(17), time(18)),
        (date(2026, 11, 3), time(17), time(18)),
    ]


def test_all_day_and_multi_day_events_keep_their_dates() -> None:
    content = _ics(
        """
BEGIN:VEVENT
UID:holiday
SUMMARY:Holiday
DTSTART;VALUE=DATE:20261224
DTEND;VALUE=DATE:20261227
END:VEVENT
""",
        """
BEGIN:VEVENT
UID:birthday
SUMMARY:Birthday
DTSTART;VALUE=DATE:20000105
RRULE:FREQ=YEARLY
END:VEVENT
""",
    )

    found = {(o.title, o.start_date): o for o in _read(content, "Pacific/Auckland")}

    holiday = found[("Holiday", date(2026, 12, 24))]
    assert (holiday.end_date, holiday.start_time) == (date(2026, 12, 26), None)
    # A yearly series from 2000 shows only its occurrence inside the window.
    assert [key for key in found if key[0] == "Birthday"] == [("Birthday", date(2027, 1, 5))]


def test_events_outside_the_window_are_left_out() -> None:
    content = _ics(
        """
BEGIN:VEVENT
UID:old
SUMMARY:Long ago
DTSTART:20200101T090000Z
END:VEVENT
""",
        """
BEGIN:VEVENT
UID:far
SUMMARY:Far ahead
DTSTART:20290101T090000Z
END:VEVENT
""",
        """
BEGIN:VEVENT
UID:near
SUMMARY:Soon
DTSTART:20261201T090000Z
END:VEVENT
""",
    )

    assert [o.title for o in _read(content)] == ["Soon"]


def test_a_broken_event_is_skipped_and_the_rest_are_read() -> None:
    content = _ics(
        """
BEGIN:VEVENT
UID:broken
SUMMARY:No start
END:VEVENT
""",
        """
BEGIN:VEVENT
UID:fine
DTSTART:20261201T090000Z
DTEND:20261201T100000Z
END:VEVENT
""",
    )

    assert [(o.uid, o.title) for o in _read(content)] == [("fine", "(No title)")]


def test_content_that_isnt_a_calendar_is_an_error() -> None:
    with pytest.raises(FeedError, match=r"\.ics"):
        _read(b"<html>Sign in</html>")


# ---------- subscribing through the API

FEED = _ics(
    """
BEGIN:VEVENT
UID:team-1
SUMMARY:Team lunch
LOCATION:Cafe
DTSTART:20261118T120000Z
DTEND:20261118T130000Z
END:VEVENT
""",
    """
BEGIN:VEVENT
UID:team-2
SUMMARY:Offsite
DTSTART;VALUE=DATE:20261120
DTEND;VALUE=DATE:20261122
END:VEVENT
""",
)


@pytest.fixture
def remote(monkeypatch: pytest.MonkeyPatch) -> dict[str, Any]:
    """The calendars on the 'internet': address → content, or a FeedError to raise."""
    calendars: dict[str, Any] = {}
    seen: list[tuple[str, str | None]] = []

    def download(url: str, etag: str | None = None, **_: Any) -> Download | None:
        seen.append((url, etag))
        found = calendars[ics_inbound.normalize_url(url)]
        if isinstance(found, Exception):
            raise found
        if found == "unchanged":
            return None
        return Download(found, '"etag-1"')

    monkeypatch.setattr(ics_inbound, "download", download)
    calendars["seen"] = seen
    return calendars


def _subscribe(client: TestClient, url: str, **extra: Any) -> dict[str, Any]:
    response = client.post(
        "/api/calendar/subscriptions", json={"name": "Team", "url": url, **extra}
    )
    assert response.status_code == 201, response.text
    return response.json()


def _external(client: TestClient, start: str = "2026-11-16", count: int = 7) -> list[Any]:
    days = client.get("/api/days", params={"start": start, "count": count}).json()["days"]
    return [(day["day"], event["title"]) for day in days for event in day["external_events"]]


def test_subscribing_fetches_the_calendar_and_shows_it_read_only(
    client: TestClient, remote: dict[str, Any]
) -> None:
    remote["https://team.example.com/cal.ics"] = FEED

    made = _subscribe(client, "webcal://team.example.com/cal.ics", color="teal")

    assert made["url"] == "https://team.example.com/cal.ics"
    assert (made["event_count"], made["last_error"], made["visible"]) == (2, None, True)
    assert made["last_fetched_at"] is not None
    assert _external(client) == [
        ("2026-11-18", "Team lunch"),
        ("2026-11-20", "Offsite"),
        ("2026-11-21", "Offsite"),
    ]
    day = client.get("/api/days", params={"start": "2026-11-18", "count": 1}).json()["days"][0]
    lunch = day["external_events"][0]
    assert lunch["is_external"] is True
    assert (lunch["calendar_name"], lunch["color"], lunch["location"]) == ("Team", "teal", "Cafe")
    assert day["events"] == []
    # Leave them out on request, and on boards filtered to an owner.
    hidden = client.get("/api/days", params={"start": "2026-11-18", "include_external": False})
    assert hidden.json()["days"][0]["external_events"] == []
    assert (
        client.get("/api/week", params={"start": "2026-11-18"}).json()["days"][2]["external_events"]
        == []
    )


def test_home_shows_todays_and_coming_external_events(
    client: TestClient, remote: dict[str, Any]
) -> None:
    remote["https://team.example.com/cal.ics"] = FEED
    _subscribe(client, "https://team.example.com/cal.ics")

    home = client.get("/api/home").json()

    assert [event["title"] for event in home["external_events"]] == ["Team lunch"]
    assert [event["title"] for event in home["coming_up"]["external_events"]] == ["Offsite"]


def test_a_hidden_calendar_shows_nothing_until_shown_again(
    client: TestClient, remote: dict[str, Any]
) -> None:
    remote["https://team.example.com/cal.ics"] = FEED
    made = _subscribe(client, "https://team.example.com/cal.ics")

    hidden = client.patch(f"/api/calendar/subscriptions/{made['id']}", json={"visible": False})

    assert hidden.json()["visible"] is False
    assert _external(client) == []
    client.patch(f"/api/calendar/subscriptions/{made['id']}", json={"visible": True})
    assert len(_external(client)) == 3


@pytest.mark.parametrize(
    "url", ["http://team.example.com/cal.ics", "ftp://x.example.com/", "not a url"]
)
def test_subscribing_refuses_addresses_that_arent_https(client: TestClient, url: str) -> None:
    response = client.post("/api/calendar/subscriptions", json={"name": "Team", "url": url})

    assert response.status_code == 422
    assert client.get("/api/calendar/subscriptions").json() == []


def test_a_private_address_subscribes_with_an_error_and_fetches_nothing(
    client: TestClient,
) -> None:
    # No stub: the real guard runs, with the tests' resolver giving a private address.
    def resolve(host: str, port: int) -> list[str]:
        return ["169.254.169.254"]

    original = ics_inbound.resolve
    ics_inbound.resolve = resolve
    try:
        made = _subscribe(client, "https://metadata.example.com/latest")
    finally:
        ics_inbound.resolve = original

    assert "private network" in made["last_error"]
    assert (made["event_count"], made["last_fetched_at"]) == (0, None)


def test_a_failed_refresh_keeps_the_last_good_events(
    client: TestClient, remote: dict[str, Any]
) -> None:
    url = "https://team.example.com/cal.ics"
    remote[url] = FEED
    made = _subscribe(client, url)
    remote[url] = FeedError("The calendar's server took too long to answer.")

    refreshed = client.post(f"/api/calendar/subscriptions/{made['id']}/refresh").json()

    assert refreshed["last_error"] == "The calendar's server took too long to answer."
    assert refreshed["event_count"] == 2
    assert len(_external(client)) == 3
    listed = client.get("/api/calendar/subscriptions").json()
    assert [(c["name"], c["last_error"] is not None) for c in listed] == [("Team", True)]

    remote[url] = FEED
    again = client.post(f"/api/calendar/subscriptions/{made['id']}/refresh").json()
    assert again["last_error"] is None


def test_a_new_address_replaces_the_events(client: TestClient, remote: dict[str, Any]) -> None:
    remote["https://team.example.com/cal.ics"] = FEED
    remote["https://other.example.com/cal.ics"] = _ics(
        """
BEGIN:VEVENT
UID:other
SUMMARY:Other thing
DTSTART:20261119T120000Z
END:VEVENT
"""
    )
    made = _subscribe(client, "https://team.example.com/cal.ics")

    changed = client.patch(
        f"/api/calendar/subscriptions/{made['id']}",
        json={"url": "https://other.example.com/cal.ics", "name": "Other"},
    ).json()

    assert (changed["name"], changed["event_count"]) == ("Other", 1)
    assert _external(client) == [("2026-11-19", "Other thing")]


def test_unsubscribing_removes_the_calendar_and_its_events(
    client: TestClient, session: Session, remote: dict[str, Any]
) -> None:
    remote["https://team.example.com/cal.ics"] = FEED
    made = _subscribe(client, "https://team.example.com/cal.ics")

    assert client.delete(f"/api/calendar/subscriptions/{made['id']}").status_code == 204

    assert client.get("/api/calendar/subscriptions").json() == []
    assert session.scalars(select(ExternalCalendarEvent)).all() == []


def test_subscriptions_are_capped(
    client: TestClient, remote: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(ics_inbound, "MAX_FEEDS", 2)
    remote["https://team.example.com/cal.ics"] = FEED
    _subscribe(client, "https://team.example.com/cal.ics")
    _subscribe(client, "https://team.example.com/cal.ics")

    response = client.post(
        "/api/calendar/subscriptions",
        json={"name": "Third", "url": "https://team.example.com/cal.ics"},
    )

    assert response.status_code == 409


def test_another_users_calendars_stay_theirs(client: TestClient, remote: dict[str, Any]) -> None:
    remote["https://team.example.com/cal.ics"] = FEED
    made = _subscribe(client, "https://team.example.com/cal.ics")

    assert client.get("/api/calendar/subscriptions", headers=B).json() == []
    assert _external(client) != []
    days = client.get("/api/days", params={"start": "2026-11-16"}, headers=B).json()["days"]
    assert all(day["external_events"] == [] for day in days)
    response = client.post(f"/api/calendar/subscriptions/{made['id']}/refresh", headers=B)
    assert response.status_code == 404


def test_changing_time_zone_reads_calendars_again(
    client: TestClient, session: Session, remote: dict[str, Any]
) -> None:
    remote["https://team.example.com/cal.ics"] = FEED
    _subscribe(client, "https://team.example.com/cal.ics")

    client.patch("/api/settings", json={"timezone": "Asia/Manila"})

    session.expire_all()
    feed = session.scalars(select(ExternalCalendarFeed)).one()
    assert (feed.etag, feed.last_attempted_at) == (None, None)


def test_the_backup_keeps_subscriptions_but_not_their_cache(
    client: TestClient, remote: dict[str, Any]
) -> None:
    remote["https://team.example.com/cal.ics"] = FEED
    _subscribe(client, "https://team.example.com/cal.ics")

    backup = client.get("/api/export/json").json()

    tables = backup.get("tables", backup)
    assert [row["name"] for row in tables["external_calendar_feeds"]] == ["Team"]
    assert "external_calendar_events" not in tables


# ---------- the cron job


@pytest.fixture
def cron_secret(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "cron_secret", SECRET)


@pytest.mark.usefixtures("cron_secret")
def test_the_cron_job_refreshes_every_users_stale_calendars(
    client: TestClient, session: Session, remote: dict[str, Any]
) -> None:
    url = "https://team.example.com/cal.ics"
    remote[url] = FEED
    mine = _subscribe(client, url)
    theirs = client.post(
        "/api/calendar/subscriptions", json={"name": "B's", "url": url}, headers=B
    ).json()
    fresh = _subscribe(client, url)
    session.execute(
        update(ExternalCalendarFeed)
        .where(ExternalCalendarFeed.id.in_([mine["id"], theirs["id"]]))
        .values(last_attempted_at=utc_now() - timedelta(hours=1))
        .execution_options(all_tenants=True)
    )
    session.commit()
    remote[url] = "unchanged"
    remote["seen"].clear()

    response = client.post("/api/internal/cron/refresh-ics", headers=CRON)

    assert response.json() == {"refreshed": 2}
    # Calendars with events cached send their ETag, so an unchanged one costs nothing.
    assert remote["seen"] == [(url, '"etag-1"'), (url, '"etag-1"')]
    session.expire_all()
    feeds = {
        feed.id: feed
        for feed in session.scalars(
            select(ExternalCalendarFeed).execution_options(all_tenants=True)
        )
    }
    recent = utc_now() - timedelta(minutes=1)
    for made in (mine, theirs):
        feed = feeds[made["id"]]
        assert feed.last_attempted_at is not None and feed.last_attempted_at > recent
        assert feed.last_error is None
    # Nothing is due again until 15 minutes have passed.
    again = client.post("/api/internal/cron/refresh-ics", headers=CRON)
    assert again.json() == {"refreshed": 0}
    # The fresh one wasn't due, and kept its events; A sees both of their calendars.
    assert feeds[fresh["id"]].last_error is None
    assert len(_external(client)) == 6


def test_stored_events_are_scoped_to_their_owner(
    client: TestClient, session: Session, remote: dict[str, Any]
) -> None:
    remote["https://team.example.com/cal.ics"] = FEED
    client.post(
        "/api/calendar/subscriptions",
        json={"name": "B's", "url": "https://team.example.com/cal.ics"},
        headers=B,
    )

    rows = session.execute(
        select(ExternalCalendarEvent.user_id).execution_options(all_tenants=True)
    ).scalars()

    assert set(rows) == {"user_b"}
    assert session.scalars(select(ExternalCalendarEvent)).all() == []


def test_window_spans_three_months_back_and_twelve_ahead() -> None:
    assert (WINDOW.start, WINDOW.end) == (date(2026, 8, 18), date(2027, 11, 18))
