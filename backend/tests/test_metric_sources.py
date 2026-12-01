"""Derived metric sources, the count aggregation, switching sources, converting units, and
the target upgrades: quarter and year periods, ranges, empty periods, baselines, pauses.

Today is Wednesday 18 November 2026.
"""

from datetime import date, datetime
from typing import Any
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app import clock
from app.models import (
    BlockInstance,
    BlockInstanceItem,
    BlockSchedule,
    BlockTemplate,
    LifeArea,
    Task,
)
from tests.factories import make_life_area, make_project

TODAY = date(2026, 11, 18)


@pytest.fixture(autouse=True)
def pinned_today(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(clock, "today", lambda: TODAY)


@pytest.fixture
def life_area(session: Session) -> LifeArea:
    return make_life_area(session)


@pytest.fixture
def area(life_area: LifeArea) -> UUID:
    return life_area.id


def _metric(client: TestClient, area: UUID, **fields: Any) -> dict[str, Any]:
    body = {"title": "Measure", "aggregation": "sum", "life_area_id": area, **fields}
    response = client.post("/api/metrics", json=body)
    assert response.status_code == 201, response.text
    return response.json()


def _entries(client: TestClient, metric: dict[str, Any]) -> list[tuple[str, float]]:
    response = client.get(f"/api/metrics/{metric['id']}/entries")
    assert response.status_code == 200, response.text
    return [(entry["date"], entry["value"]) for entry in response.json()]


def _log(client: TestClient, metric: dict[str, Any], day: str, value: float) -> None:
    response = client.post(
        f"/api/metrics/{metric['id']}/entries", json={"date": day, "value": value}
    )
    assert response.status_code == 201, response.text


def _target(client: TestClient, metric: dict[str, Any], **fields: Any) -> dict[str, Any]:
    response = client.post(f"/api/metrics/{metric['id']}/targets", json=fields)
    assert response.status_code == 201, response.text
    return response.json()


def _done_task(session: Session, area: UUID, completed: datetime, **fields: Any) -> Task:
    task = Task(title="Done", life_area_id=area, status="done", completed_at=completed, **fields)
    session.add(task)
    session.commit()
    return task


def _block_time(session: Session, title: str, day: date, seconds: int) -> BlockTemplate:
    block = BlockTemplate(title=title)
    session.add(block)
    session.flush()
    schedule = BlockSchedule(block_template_id=block.id, starts_on=day)
    session.add(schedule)
    session.flush()
    instance = BlockInstance(block_schedule_id=schedule.id, occurrence_date=day)
    instance.items.append(
        BlockInstanceItem(kind="block_step", title="Focus", actual_seconds_spent=seconds)
    )
    session.add(instance)
    session.commit()
    return block


# ---------- Derived sources ----------


def test_task_count_counts_tasks_completed_in_the_owner(
    client: TestClient, session: Session, life_area: LifeArea
) -> None:
    project = make_project(session, life_area, metrics_enabled=True)
    other = make_life_area(session, "Work")
    _done_task(session, life_area.id, datetime(2026, 11, 16, 9))
    _done_task(session, life_area.id, datetime(2026, 11, 16, 15), project_id=project.id)
    _done_task(session, life_area.id, datetime(2026, 11, 17, 9))
    _done_task(session, other.id, datetime(2026, 11, 17, 9))
    session.add(Task(title="Open", life_area_id=life_area.id))
    session.commit()

    metric = _metric(client, life_area.id, source="task_count")

    assert (metric["format"], metric["unit"]) == ("number", "tasks")
    assert _entries(client, metric) == [("2026-11-16", 2.0), ("2026-11-17", 1.0)]

    project_metric = client.post(
        "/api/metrics",
        json={
            "title": "Project tasks",
            "aggregation": "sum",
            "source": "task_count",
            "project_id": str(project.id),
        },
    )
    assert project_metric.status_code == 201, project_metric.text
    assert _entries(client, project_metric.json()) == [("2026-11-16", 1.0)]


def test_block_time_counts_minutes_in_one_block_or_every_block(
    client: TestClient, session: Session, area: UUID
) -> None:
    deep = _block_time(session, "Deep work", date(2026, 11, 16), 1800)
    _block_time(session, "Admin", date(2026, 11, 16), 600)
    _block_time(session, "Admin later", date(2026, 11, 17), 900)

    one = _metric(client, area, source="block_time", block_template_id=str(deep.id))
    every = _metric(client, area, source="block_time")

    assert (one["format"], one["unit"], one["block_template_id"]) == (
        "duration",
        None,
        deep.id,
    )
    assert _entries(client, one) == [("2026-11-16", 30.0)]
    assert _entries(client, every) == [("2026-11-16", 40.0), ("2026-11-17", 15.0)]


def test_a_block_feeding_a_metric_cant_be_deleted(
    client: TestClient, session: Session, area: UUID
) -> None:
    block = _block_time(session, "Deep work", date(2026, 11, 16), 60)
    _metric(client, area, title="Focus time", source="block_time", block_template_id=str(block.id))

    response = client.delete(f"/api/blocks/templates/{block.id}")

    assert response.status_code == 409
    assert "Focus time" in response.json()["detail"]


def test_event_time_counts_timed_events_in_the_owner_up_to_today(
    client: TestClient, area: UUID
) -> None:
    def event(**fields: Any) -> None:
        body = {"title": "Meeting", "life_area_id": str(area), **fields}
        response = client.post("/api/events", json=body)
        assert response.status_code == 201, response.text

    event(start_date="2026-11-16", start_time="09:00", end_time="10:30")
    event(start_date="2026-11-17", start_time="09:00", end_time="09:30", rrule="FREQ=DAILY")
    event(start_date="2026-11-17")  # all day: no time
    event(start_date="2026-11-20", start_time="09:00", end_time="10:00")  # not yet

    metric = _metric(client, area, source="event_time")

    assert metric["format"] == "duration"
    assert _entries(client, metric) == [
        ("2026-11-16", 90.0),
        ("2026-11-17", 30.0),
        ("2026-11-18", 30.0),
    ]


def test_a_routine_metric_is_the_share_of_due_steps_done(client: TestClient, area: UUID) -> None:
    routine = client.post(
        "/api/routines", json={"title": "Morning", "starts_on": "2026-11-16"}
    ).json()
    steps = [
        client.post(
            f"/api/routines/{routine['id']}/steps",
            json={"title": title, "life_area_id": str(area), "starts_on": "2026-11-16"},
        ).json()
        for title in ("Stretch", "Journal")
    ]

    def check(step: dict[str, Any], day: str, status: str = "done") -> None:
        response = client.put(
            f"/api/routine-steps/{step['id']}/days/{day}", json={"status": status}
        )
        assert response.status_code == 200, response.text

    check(steps[0], "2026-11-16")
    check(steps[1], "2026-11-16")
    check(steps[0], "2026-11-17")
    check(steps[0], "2026-11-18")  # today, half done: left out

    rate = _metric(client, area, source="routine", routine_id=routine["id"], aggregation="average")
    days = _metric(client, area, source="routine", routine_id=routine["id"])
    counted = _metric(client, area, source="routine", routine_id=routine["id"], aggregation="count")

    assert (rate["format"], days["unit"], counted["unit"]) == ("percent", "days", "days")
    assert _entries(client, rate) == [("2026-11-16", 100.0), ("2026-11-17", 50.0)]
    assert _entries(client, days) == [("2026-11-16", 1.0), ("2026-11-17", 0.0)]
    target = _target(
        client, counted, kind="per_period", period="week", target_value=1, start_date="2026-11-16"
    )
    assert target["current_period"]["value"] == 1

    deleting = client.delete(f"/api/routines/{routine['id']}")
    assert deleting.status_code == 409


@pytest.mark.parametrize(
    ("fields", "status_code"),
    [
        ({"source": "routine"}, 422),  # no routine
        ({"source": "task_count", "routine_id": "00000000-0000-7000-8000-000000000000"}, 422),
        ({"source": "task_count", "current_value": 3}, 422),
        ({"source": "task_count", "format": "duration"}, 422),
        ({"source": "routine_step", "routine_step_id": None}, 422),
        (
            {"source": "block_time", "block_template_id": "00000000-0000-7000-8000-000000000000"},
            422,
        ),
    ],
)
def test_a_derived_source_takes_only_its_own_fields(
    client: TestClient, area: UUID, fields: dict[str, Any], status_code: int
) -> None:
    body = {"title": "Measure", "aggregation": "sum", "life_area_id": str(area), **fields}
    assert client.post("/api/metrics", json=body).status_code == status_code


def test_a_derived_metric_takes_no_typed_entries(client: TestClient, area: UUID) -> None:
    metric = _metric(client, area, source="task_count")

    response = client.post(f"/api/metrics/{metric['id']}/entries", json={"value": 1})

    assert response.status_code == 409


# ---------- Count ----------


def test_count_is_how_many_entries_have_a_value(client: TestClient, area: UUID) -> None:
    metric = _metric(client, area, title="Workouts", aggregation="count")
    assert (metric["format"], metric["unit"]) == ("number", "times")
    _log(client, metric, "2026-11-16", 45)
    _log(client, metric, "2026-11-16", 20)
    _log(client, metric, "2026-11-17", 0)

    target = _target(
        client, metric, kind="per_period", period="week", target_value=3, start_date="2026-11-16"
    )

    assert target["current_period"]["value"] == 2


def test_a_manual_count_is_a_number(client: TestClient, area: UUID) -> None:
    body = {
        "title": "Spend",
        "aggregation": "count",
        "format": "currency",
        "life_area_id": str(area),
    }
    assert client.post("/api/metrics", json=body).status_code == 422


# ---------- Switching source ----------


def test_the_source_can_change_and_typed_entries_come_back(
    client: TestClient, session: Session, area: UUID
) -> None:
    metric = _metric(client, area, title="Tasks done", unit="tasks")
    _log(client, metric, "2026-11-16", 4)
    _done_task(session, area, datetime(2026, 11, 17, 9))

    derived = client.patch(f"/api/metrics/{metric['id']}", json={"source": "task_count"})
    assert derived.status_code == 200, derived.text
    assert (derived.json()["source"], derived.json()["unit"]) == ("task_count", "tasks")
    assert _entries(client, metric) == [("2026-11-17", 1.0)]

    back = client.patch(f"/api/metrics/{metric['id']}", json={"source": "manual"})
    assert back.status_code == 200, back.text
    assert (back.json()["format"], back.json()["unit"]) == ("number", None)
    assert _entries(client, metric) == [("2026-11-16", 4.0)]


def test_switching_to_a_routine_needs_the_routine(client: TestClient, area: UUID) -> None:
    metric = _metric(client, area)

    response = client.patch(f"/api/metrics/{metric['id']}", json={"source": "routine"})

    assert response.status_code == 422


# ---------- Converting units ----------


def test_changing_a_unit_can_convert_entries_and_targets(client: TestClient, area: UUID) -> None:
    metric = _metric(client, area, title="Distance", unit="km")
    _log(client, metric, "2026-11-16", 10)
    _target(client, metric, kind="reach_by", target_value=100, start_value=5, end_date="2026-12-31")

    response = client.patch(
        f"/api/metrics/{metric['id']}", json={"unit": "mi", "convert_values": True}
    )

    assert response.status_code == 200, response.text
    target = response.json()["targets"][0]
    assert round(target["target_value"], 2) == 62.14
    assert round(target["start_value"], 2) == 3.11
    assert [round(value, 2) for _, value in _entries(client, metric)] == [6.21]


def test_without_convert_the_values_stay(client: TestClient, area: UUID) -> None:
    metric = _metric(client, area, unit="kg")
    _log(client, metric, "2026-11-16", 70)

    client.patch(f"/api/metrics/{metric['id']}", json={"unit": "lb"})

    assert _entries(client, metric) == [("2026-11-16", 70.0)]


def test_units_that_dont_convert_are_refused(client: TestClient, area: UUID) -> None:
    metric = _metric(client, area, unit="pages")

    response = client.patch(
        f"/api/metrics/{metric['id']}", json={"unit": "km", "convert_values": True}
    )

    assert response.status_code == 422


# ---------- Targets ----------


def test_quarter_and_year_periods(client: TestClient, area: UUID) -> None:
    metric = _metric(client, area)
    _log(client, metric, "2026-10-05", 30)
    _log(client, metric, "2026-02-01", 5)

    quarter = _target(
        client,
        metric,
        kind="per_period",
        period="quarter",
        target_value=20,
        start_date="2026-01-01",
    )

    assert quarter["current_period"] == {
        "start": "2026-10-01",
        "end": "2026-12-31",
        "value": 30.0,
        "status": "met",
    }
    assert [(p["start"], p["status"]) for p in quarter["recent_periods"]] == [
        ("2026-07-01", "missed"),
        ("2026-04-01", "missed"),
        ("2026-01-01", "missed"),
    ]


def test_a_range_target_is_met_between_its_bounds(client: TestClient, area: UUID) -> None:
    metric = _metric(client, area, title="Sleep", aggregation="average", format="duration")
    _log(client, metric, "2026-11-16", 480)
    _log(client, metric, "2026-11-17", 600)

    target = _target(
        client,
        metric,
        kind="per_period",
        period="day",
        target_value=420,
        target_max=540,
        start_date="2026-11-16",
    )

    assert target["target_max"] == 540
    assert [(p["start"], p["status"]) for p in target["recent_periods"]] == [
        ("2026-11-17", "missed"),
        ("2026-11-16", "met"),
    ]


def test_a_range_needs_its_top_above_its_bottom(client: TestClient, area: UUID) -> None:
    metric = _metric(client, area)
    body = {"kind": "per_period", "period": "week", "target_value": 10, "target_max": 5}

    assert client.post(f"/api/metrics/{metric['id']}/targets", json=body).status_code == 422


def test_an_empty_period_meets_a_lower_is_better_limit(client: TestClient, area: UUID) -> None:
    metric = _metric(client, area, title="Cigarettes", direction="lower")
    _log(client, metric, "2026-11-10", 3)

    target = _target(
        client, metric, kind="per_period", period="day", target_value=2, start_date="2026-11-10"
    )

    statuses = {p["start"]: (p["value"], p["status"]) for p in target["recent_periods"]}
    assert statuses["2026-11-10"] == (3.0, "missed")
    assert statuses["2026-11-11"] == (0.0, "met")
    assert target["missed_periods"] == 1


def test_only_a_reach_by_target_has_a_start_value(client: TestClient, area: UUID) -> None:
    metric = _metric(client, area)
    body = {"kind": "per_period", "period": "week", "target_value": 10, "start_value": 2}

    assert client.post(f"/api/metrics/{metric['id']}/targets", json=body).status_code == 422


def test_a_paused_target_judges_no_periods_until_resumed(
    client: TestClient, area: UUID, monkeypatch: pytest.MonkeyPatch
) -> None:
    metric = _metric(client, area)
    target = _target(
        client, metric, kind="per_period", period="day", target_value=5, start_date="2026-11-10"
    )

    paused = client.post(f"/api/metric-targets/{target['id']}/pause")
    assert paused.status_code == 200, paused.text
    assert (paused.json()["state"], paused.json()["paused_on"]) == ("paused", "2026-11-18")
    assert paused.json()["current_period"] is None
    assert paused.json()["missed_periods"] == 8  # the 10th to the 17th

    later = date(2026, 11, 25)
    monkeypatch.setattr(clock, "today", lambda: later)
    resumed = client.post(f"/api/metric-targets/{target['id']}/resume")
    assert resumed.status_code == 200, resumed.text
    assert resumed.json()["id"] != target["id"]
    assert (resumed.json()["start_date"], resumed.json()["state"]) == ("2026-11-25", "in_progress")

    old = next(
        t
        for t in client.get(f"/api/metrics/{metric['id']}").json()["targets"]
        if t["id"] == target["id"]
    )
    assert (old["end_date"], old["paused_on"], old["missed_periods"]) == ("2026-11-17", None, 8)


def test_a_paused_reach_by_target_isnt_missed(
    client: TestClient, area: UUID, monkeypatch: pytest.MonkeyPatch
) -> None:
    metric = _metric(client, area)
    target = _target(client, metric, kind="reach_by", target_value=50, end_date="2026-11-20")
    client.post(f"/api/metric-targets/{target['id']}/pause")

    monkeypatch.setattr(clock, "today", lambda: date(2026, 11, 19))
    state = client.get(f"/api/metrics/{metric['id']}").json()["targets"][0]
    assert state["state"] == "paused"

    resumed = client.post(f"/api/metric-targets/{target['id']}/resume").json()
    assert (resumed["id"], resumed["state"], resumed["paused_on"]) == (
        target["id"],
        "in_progress",
        None,
    )


# ---------- Home's Log today ----------


def test_log_today_lists_metrics_shown_there_by_choice(client: TestClient, area: UUID) -> None:
    _metric(client, area, title="Mood", aggregation="average", show_in_log_today=True)
    _metric(client, area, title="Hidden")
    weighed = _metric(client, area, title="Weight", aggregation="latest", show_in_log_today=True)
    _log(client, weighed, "2026-11-18", 70)

    rows = client.get("/api/home").json()["log"]

    assert [(row["title"], row["target_kind"], row["recent"][-1]) for row in rows] == [
        ("Mood", None, None)
    ]
    assert len(rows[0]["recent"]) == 14


def test_log_today_leaves_out_a_paused_target(client: TestClient, area: UUID) -> None:
    metric = _metric(client, area, title="Water")
    target = _target(client, metric, kind="per_period", period="day", target_value=8)
    assert [row["title"] for row in client.get("/api/home").json()["log"]] == ["Water"]

    client.post(f"/api/metric-targets/{target['id']}/pause")

    assert client.get("/api/home").json()["log"] == []


def test_show_in_log_today_can_be_changed(client: TestClient, area: UUID) -> None:
    metric = _metric(client, area)

    response = client.patch(f"/api/metrics/{metric['id']}", json={"show_in_log_today": True})

    assert response.json()["show_in_log_today"] is True
