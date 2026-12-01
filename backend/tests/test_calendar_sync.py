from datetime import date, datetime, time
from typing import Any

import pytest
from fastapi.testclient import TestClient
from icalendar import Calendar
from icalendar import Event as VEvent
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import clock
from app.log_scrub import scrub
from app.models import Event
from app.services.ics_import import own_uid
from tests.factories import make_life_area
from tests.test_block_days import _learning

B = {"X-Dev-User-Id": "user_b"}
TODAY = date(2026, 11, 18)


@pytest.fixture(autouse=True)
def _today(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(clock, "today", lambda: TODAY)


def _ics(*events: str) -> str:
    body = "\r\n".join(event.strip().replace("\n", "\r\n") for event in events)
    return f"BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Test//EN\r\n{body}\r\nEND:VCALENDAR\r\n"


def _import(client: TestClient, content: str, **extra: Any) -> dict[str, Any]:
    response = client.post("/api/import/ics", json={"content": content, **extra})
    assert response.status_code == 200, response.text
    return response.json()


def _events(session: Session) -> dict[str, Event]:
    session.expire_all()
    return {event.title: event for event in session.scalars(select(Event))}


def _times(vevent: VEvent) -> tuple[datetime, datetime]:
    start, end = vevent.start, vevent.end
    assert isinstance(start, datetime) and isinstance(end, datetime)
    return start, end


def _use_timezone(client: TestClient, name: str) -> None:
    response = client.patch("/api/settings", json={"timezone": name})
    assert response.status_code == 200, response.text


# ---------- Importing an .ics file


WINDOWS_ZONE = """
BEGIN:VEVENT
UID:win-1
SUMMARY:Stand-up
DTSTART;TZID=Pacific Standard Time:20261203T090000
DTEND;TZID=Pacific Standard Time:20261203T093000
LOCATION:Room 4
DESCRIPTION:Daily sync
END:VEVENT
"""


def test_windows_and_utc_times_become_local_times_in_the_users_zone(
    client: TestClient, session: Session
) -> None:
    _use_timezone(client, "Asia/Manila")
    utc = """
BEGIN:VEVENT
UID:utc-1
SUMMARY:Call
DTSTART:20261203T230000Z
DURATION:PT2H
END:VEVENT
"""
    result = _import(client, _ics(WINDOWS_ZONE, utc))

    assert result == {"imported": 2, "duplicates": 0, "warnings": 0, "messages": []}
    found = _events(session)
    # 09:00 in Los Angeles is 01:00 the next day in Manila.
    standup = found["Stand-up"]
    assert (standup.start_date, standup.start_time, standup.end_time) == (
        date(2026, 12, 4),
        time(1, 0),
        time(1, 30),
    )
    assert (standup.location, standup.notes, standup.ical_uid) == ("Room 4", "Daily sync", "win-1")
    assert standup.life_area_id is None  # the Inbox
    call = found["Call"]
    assert (call.start_date, call.start_time, call.end_time) == (
        date(2026, 12, 4),
        time(7, 0),
        time(9, 0),
    )


def test_all_day_and_floating_events_keep_their_dates_and_times(
    client: TestClient, session: Session
) -> None:
    _use_timezone(client, "Asia/Manila")
    content = _ics(
        """
BEGIN:VEVENT
UID:trip
SUMMARY:Trip
DTSTART;VALUE=DATE:20261210
DTEND;VALUE=DATE:20261213
END:VEVENT
""",
        """
BEGIN:VEVENT
UID:holiday
SUMMARY:Holiday
DTSTART;VALUE=DATE:20261225
END:VEVENT
""",
        """
BEGIN:VEVENT
UID:float
SUMMARY:Lunch
DTSTART:20261205T120000
DTEND:20261205T130000
END:VEVENT
""",
    )
    _import(client, content)

    found = _events(session)
    assert (found["Trip"].start_date, found["Trip"].end_date) == (
        date(2026, 12, 10),
        date(2026, 12, 12),
    )
    assert found["Trip"].start_time is None
    assert (found["Holiday"].start_date, found["Holiday"].end_date) == (date(2026, 12, 25), None)
    assert (found["Lunch"].start_time, found["Lunch"].end_time) == (time(12, 0), time(13, 0))


def test_importing_the_same_file_again_skips_events_by_uid(
    client: TestClient, session: Session
) -> None:
    content = _ics(WINDOWS_ZONE)
    _import(client, content)
    again = _import(client, content)

    assert (again["imported"], again["duplicates"]) == (0, 1)
    assert len(_events(session)) == 1


def test_a_uid_in_the_trash_still_counts_as_imported(client: TestClient, session: Session) -> None:
    _import(client, _ics(WINDOWS_ZONE))
    event = _events(session)["Stand-up"]
    assert client.delete(f"/api/events/{event.id}").status_code == 204

    assert _import(client, _ics(WINDOWS_ZONE))["duplicates"] == 1


def test_uids_are_per_user(client: TestClient) -> None:
    _import(client, _ics(WINDOWS_ZONE))
    response = client.post("/api/import/ics", json={"content": _ics(WINDOWS_ZONE)}, headers=B)

    assert response.json()["imported"] == 1


def test_malformed_events_are_skipped_and_counted(client: TestClient, session: Session) -> None:
    content = _ics(
        WINDOWS_ZONE,
        """
BEGIN:VEVENT
UID:bad-date
SUMMARY:Broken
DTSTART:notadate
END:VEVENT
""",
        """
BEGIN:VEVENT
UID:no-start
SUMMARY:Startless
END:VEVENT
""",
        """
BEGIN:VEVENT
UID:hourly
SUMMARY:Hourly
DTSTART:20261203T090000Z
RRULE:FREQ=HOURLY
END:VEVENT
""",
    )
    result = _import(client, content)

    assert (result["imported"], result["warnings"]) == (1, 3)
    assert any("Startless" in message for message in result["messages"])
    assert set(_events(session)) == {"Stand-up"}


def test_a_file_that_isnt_a_calendar_is_refused(client: TestClient) -> None:
    response = client.post("/api/import/ics", json={"content": "title,due\nA,2026-01-01"})
    assert response.status_code == 422


def test_events_go_to_the_chosen_life_area(client: TestClient, session: Session) -> None:
    area = make_life_area(session)
    _import(client, _ics(WINDOWS_ZONE), life_area_id=str(area.id))

    assert _events(session)["Stand-up"].life_area_id == area.id


def test_another_users_life_area_reads_as_missing(client: TestClient, session: Session) -> None:
    area = make_life_area(session)
    theirs = client.post(
        "/api/import/ics",
        json={"content": _ics(WINDOWS_ZONE), "life_area_id": str(area.id)},
        headers=B,
    )
    assert theirs.status_code == 422
    assert "not found" in theirs.text


def test_repeating_events_keep_their_rule_end_exdates_and_overrides(
    client: TestClient, session: Session
) -> None:
    content = _ics(
        """
BEGIN:VEVENT
UID:weekly
SUMMARY:Yoga
DTSTART:20261203T090000
DTEND:20261203T100000
RRULE:FREQ=WEEKLY;BYDAY=TH;COUNT=4
EXDATE:20261210T090000
END:VEVENT
""",
        """
BEGIN:VEVENT
UID:weekly
RECURRENCE-ID:20261217T090000
SUMMARY:Yoga (outdoors)
DTSTART:20261217T110000
DTEND:20261217T120000
END:VEVENT
""",
        """
BEGIN:VEVENT
UID:until
SUMMARY:Review
DTSTART;VALUE=DATE:20261201
RRULE:FREQ=MONTHLY;UNTIL=20270301
END:VEVENT
""",
    )
    assert _import(client, content)["imported"] == 2

    found = _events(session)
    yoga = found["Yoga"]
    assert (yoga.rrule, yoga.repeat_ends_on) == ("FREQ=WEEKLY;BYDAY=TH", date(2026, 12, 24))
    exceptions = {exception.occurrence_date: exception for exception in yoga.exceptions}
    assert exceptions[date(2026, 12, 10)].is_cancelled
    moved = exceptions[date(2026, 12, 17)]
    assert (moved.title, moved.start_time, moved.end_time) == (
        "Yoga (outdoors)",
        time(11, 0),
        time(12, 0),
    )
    assert found["Review"].repeat_ends_on == date(2027, 3, 1)


# ---------- The .ics download


def test_the_download_round_trips_into_the_same_events(
    client: TestClient, session: Session
) -> None:
    _use_timezone(client, "Asia/Manila")
    client.post(
        "/api/events",
        json={
            "title": "Weekly 1:1",
            "start_date": "2026-11-19",
            "start_time": "15:00",
            "end_time": "15:30",
            "rrule": "FREQ=WEEKLY",
            "repeat_ends_on": "2026-12-31",
            "location": "Café",
        },
    )
    made = _events(session)["Weekly 1:1"]
    client.post(f"/api/events/{made.id}/occurrences/2026-11-26/cancel", json={"scope": "this"})

    response = client.get("/api/export/events.ics")

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/calendar")
    assert 'filename="evern-events-2026-11-18.ics"' in response.headers["content-disposition"]
    calendar = Calendar.from_ical(response.content)
    assert calendar.walk("VTIMEZONE")  # the zone travels with the times
    (vevent,) = calendar.events
    assert str(vevent["UID"]) == own_uid(made.id)
    start, _ = _times(vevent)
    assert start.tzinfo is not None and str(start.tzinfo) == "Asia/Manila"
    assert start.time() == time(15, 0)
    assert len(vevent.exdates) == 1

    # Our own export comes back in as the same events: nothing is duplicated.
    assert _import(client, response.text)["duplicates"] == 1
    # Into another user's workspace it is new, with the same rule and times.
    theirs = client.post("/api/import/ics", json={"content": response.text}, headers=B).json()
    assert theirs["imported"] == 1


def test_the_download_holds_only_the_users_own_events(client: TestClient) -> None:
    client.post("/api/events", json={"title": "Private plans", "start_date": "2026-11-19"})

    assert "Private plans" in client.get("/api/export/events.ics").text
    assert "Private plans" not in client.get("/api/export/events.ics", headers=B).text


# ---------- The subscribed feed


def _feed_url(client: TestClient, headers: dict[str, str] | None = None) -> str:
    response = client.post("/api/calendar/feed/regenerate", headers=headers)
    assert response.status_code == 200, response.text
    return response.json()["path"]


def test_the_feed_is_off_until_turned_on(client: TestClient) -> None:
    feed = client.get("/api/calendar/feed").json()
    assert feed["enabled"] is False
    assert feed["path"] is None
    assert client.patch("/api/calendar/feed", json={"include_blocks": True}).status_code == 404


def test_the_feed_link_serves_the_users_calendar_without_sign_in(client: TestClient) -> None:
    client.post("/api/events", json={"title": "Dentist", "start_date": "2026-11-20"})
    path = _feed_url(client)
    token = path.removeprefix("/api/calendar/feed/").removesuffix(".ics")
    assert len(token) == 43

    response = client.get(path, headers={"X-Dev-User-Id": "someone_else"})

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/calendar")
    assert "Dentist" in response.text
    assert response.headers["etag"]
    assert "max-age" in response.headers["cache-control"]


def test_the_feed_answers_not_modified_to_a_matching_etag(client: TestClient) -> None:
    path = _feed_url(client)
    etag = client.get(path).headers["etag"]

    assert client.get(path, headers={"If-None-Match": etag}).status_code == 304

    client.post("/api/events", json={"title": "New plans", "start_date": "2026-11-20"})
    changed = client.get(path, headers={"If-None-Match": etag})
    assert changed.status_code == 200
    assert changed.headers["etag"] != etag


def test_regenerating_the_link_stops_the_old_one(client: TestClient) -> None:
    old = _feed_url(client)
    new = _feed_url(client)

    assert new != old
    assert client.get(old).status_code == 404
    assert client.get(new).status_code == 200


def test_turning_the_feed_off_stops_the_link(client: TestClient) -> None:
    path = _feed_url(client)
    assert client.delete("/api/calendar/feed").status_code == 204

    assert client.get(path).status_code == 404
    assert client.get("/api/calendar/feed").json()["enabled"] is False


def test_unknown_and_junk_tokens_read_as_missing(client: TestClient) -> None:
    assert client.get(f"/api/calendar/feed/{'a' * 43}.ics").status_code == 404
    assert client.get("/api/calendar/feed/x.ics").status_code == 404


def test_each_feed_shows_only_its_owners_data(client: TestClient) -> None:
    client.post("/api/events", json={"title": "Mine only", "start_date": "2026-11-20"})
    theirs = _feed_url(client, B)

    assert "Mine only" not in client.get(theirs).text
    assert "Mine only" in client.get(_feed_url(client)).text


def test_the_feed_flags_pick_tasks_and_events(client: TestClient) -> None:
    client.post("/api/events", json={"title": "Concert", "start_date": "2026-11-21"})
    client.post(
        "/api/tasks",
        json={
            "title": "Write report",
            "scheduled_date": "2026-11-19",
            "scheduled_time": "10:00",
            "estimate_minutes": 90,
        },
    )
    client.post("/api/tasks", json={"title": "Pay rent", "due_date": "2026-11-30"})
    path = _feed_url(client)

    default = client.get(path).text
    assert "Concert" in default
    assert "Write report" in default  # timed tasks are on by default
    assert "Pay rent" not in default  # all-day tasks are off by default
    report = next(e for e in Calendar.from_ical(default).events if "report" in str(e["SUMMARY"]))
    start, end = _times(report)
    assert (end - start).total_seconds() == 90 * 60

    feed = client.patch(
        "/api/calendar/feed",
        json={"include_events": False, "include_timed_tasks": False, "include_all_day_tasks": True},
    ).json()
    assert feed["include_all_day_tasks"] is True
    picked = client.get(path).text
    assert "Concert" not in picked
    assert "Write report" not in picked
    assert "Pay rent" in picked


def test_blocks_join_the_feed_when_picked(client: TestClient) -> None:
    _learning(client, rrule="FREQ=DAILY")
    path = _feed_url(client)
    assert "Learning block" not in client.get(path).text

    client.patch("/api/calendar/feed", json={"include_blocks": True})

    blocks = [
        vevent
        for vevent in Calendar.from_ical(client.get(path).content).events
        if vevent["SUMMARY"] == "Learning block"
    ]
    start, end = next(_times(vevent) for vevent in blocks if _times(vevent)[0].date() == TODAY)
    assert (start.time(), end.time()) == (time(9, 0), time(9, 35))


def test_the_feed_survives_a_json_restore(client: TestClient) -> None:
    path = _feed_url(client)
    backup = client.get("/api/export/json").json()
    assert "calendar_feed_tokens" not in backup["tables"]

    client.post("/api/import/json?mode=replace", json=backup)

    assert client.get(path).status_code == 200


def test_feed_tokens_are_scrubbed_from_logs() -> None:
    line = 'GET /api/calendar/feed/AbC_123-xyzAbC_123-xyzAbC_123-xyzAbC_123.ics HTTP/1.1" 200'
    assert "AbC_123" not in scrub(line)
