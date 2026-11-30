"""Blocks (slice 3): tasks listed outside a day's view carry the block's day they're in,
and boards filtered to an area or project show the blocks holding their tasks."""

from datetime import date, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app import clock
from tests.factories import make_life_area, make_project

TODAY = date(2026, 11, 18)  # a Wednesday
JSON = dict[str, Any]


@pytest.fixture(autouse=True)
def pinned_today(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(clock, "today", lambda: TODAY)


def _ok(response: Any, code: int = 200) -> Any:
    assert response.status_code == code, response.text
    return response.json() if code != 204 else None


def _learning(client: TestClient, **schedule: Any) -> JSON:
    """A block with a 25m Focus slot and a 5m Recall step at 09:00; returns its schedule."""
    recall = {"title": "Recall", "default_minutes": 5}
    step = _ok(client.post("/api/blocks/steps", json=recall), 201)
    template = _ok(client.post("/api/blocks/templates", json={"title": "Learning"}), 201)
    for item in (
        {"kind": "task_slot", "slot_label": "Focus", "duration_minutes": 25},
        {"kind": "block_step", "block_step_id": step["id"]},
    ):
        _ok(client.post(f"/api/blocks/templates/{template['id']}/items", json=item), 201)
    body = {
        "block_template_id": template["id"],
        "starts_on": TODAY.isoformat(),
        "start_time": "09:00",
        **schedule,
    }
    return _ok(client.post("/api/blocks/schedules", json=body), 201)


def _task(client: TestClient, title: str = "Write", **fields: Any) -> JSON:
    return _ok(client.post("/api/tasks", json={"title": title, **fields}), 201)


def _attach(client: TestClient, schedule: JSON, task: JSON, day: date = TODAY) -> None:
    path = f"/api/blocks/days/{schedule['id']}/{day.isoformat()}/attach"
    _ok(client.post(path, json={"task_id": task["id"], "position": 0}))


def _listed(client: TestClient, **params: Any) -> dict[int, JSON]:
    return {task["id"]: task for task in _ok(client.get("/api/tasks", params=params))}


def test_a_task_in_a_block_lists_with_its_block(client: TestClient) -> None:
    schedule = _learning(client)
    inside = _task(client)
    outside = _task(client, "Read", scheduled_date=TODAY.isoformat())
    _attach(client, schedule, inside)

    listed = _listed(client)

    assert listed[inside["id"]]["block_ref"] == {
        "schedule_id": schedule["id"],
        "occurrence_date": TODAY.isoformat(),
        "block_title": "Learning",
        "start_time": "09:00:00",
        "end_time": "09:30:00",
        "item_count": 2,
    }
    assert listed[outside["id"]]["block_ref"] is None


def test_a_recurring_task_a_block_slots_in_lists_with_it_on_an_untouched_day(
    client: TestClient,
) -> None:
    recurring = _ok(
        client.post(
            "/api/task-templates",
            json={"title": "Flashcards", "rrule": "FREQ=DAILY", "starts_on": TODAY.isoformat()},
        ),
        201,
    )
    template = _ok(client.post("/api/blocks/templates", json={"title": "Study"}), 201)
    item = {"kind": "task_template", "task_template_id": recurring["id"], "duration_minutes": 20}
    _ok(client.post(f"/api/blocks/templates/{template['id']}/items", json=item), 201)
    body = {"block_template_id": template["id"], "starts_on": TODAY.isoformat()}
    schedule = _ok(client.post("/api/blocks/schedules", json=body), 201)  # one-off, untimed
    _ok(client.get("/api/week", params={"start": TODAY.isoformat()}))  # makes the occurrences

    by_day = {task["occurrence_date"]: task for task in _listed(client).values()}

    today_ref = by_day[TODAY.isoformat()]["block_ref"]
    assert (today_ref["schedule_id"], today_ref["start_time"]) == (schedule["id"], None)
    assert by_day[(TODAY + timedelta(days=1)).isoformat()]["block_ref"] is None


def test_a_cancelled_days_tasks_list_without_a_block(client: TestClient) -> None:
    schedule = _learning(client)
    task = _task(client)
    _attach(client, schedule, task)

    path = f"/api/blocks/days/{schedule['id']}/{TODAY.isoformat()}"
    _ok(client.patch(path, json={"is_cancelled": True}))

    assert _listed(client)[task["id"]]["block_ref"] is None


def test_a_changed_task_keeps_its_block_until_it_leaves_the_day(client: TestClient) -> None:
    schedule = _learning(client)
    task = _task(client)
    _attach(client, schedule, task)

    renamed = _ok(client.patch(f"/api/tasks/{task['id']}", json={"title": "Draft"}))
    moved = _ok(
        client.patch(
            f"/api/tasks/{task['id']}",
            json={"scheduled_date": (TODAY + timedelta(days=2)).isoformat()},
        )
    )

    assert renamed["task"]["block_ref"]["schedule_id"] == schedule["id"]
    assert moved["task"]["block_ref"] is None


def test_a_board_filtered_to_a_project_shows_the_blocks_holding_its_tasks(
    client: TestClient, session: Any
) -> None:
    area = make_life_area(session)
    project = make_project(session, area)
    other = make_project(session, area, "Garden")
    schedule = _learning(client, rrule="FREQ=DAILY")
    _attach(client, schedule, _task(client, project_id=project.id))
    params = {"start": TODAY.isoformat(), "count": 2}

    mine = _ok(client.get("/api/days", params={**params, "project_id": str(project.id)}))
    theirs = _ok(client.get("/api/days", params={**params, "project_id": str(other.id)}))
    by_area = _ok(client.get("/api/days", params={**params, "life_area_id": str(area.id)}))

    assert [len(day["blocks"]) for day in mine["days"]] == [1, 0]
    assert [len(day["blocks"]) for day in theirs["days"]] == [0, 0]
    assert [len(day["blocks"]) for day in by_area["days"]] == [1, 0]


def test_the_area_agenda_lists_tasks_with_their_block(client: TestClient, session: Any) -> None:
    area = make_life_area(session)
    schedule = _learning(client)
    task = _task(client, life_area_id=area.id)
    _attach(client, schedule, task)

    page = _ok(client.get(f"/api/life-areas/{area.id}/page", params={"period": "week"}))

    [listed] = page["agenda_tasks"]
    assert listed["block_ref"]["block_title"] == "Learning"
