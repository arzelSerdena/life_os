"""Promote to project, Skip next and Pause until on recurring tasks."""

from datetime import date
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app import clock
from tests.factories import make_life_area, make_project

TODAY = date(2026, 11, 16)  # a Monday


@pytest.fixture(autouse=True)
def pinned_today(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(clock, "today", lambda: TODAY)


def _post(client: TestClient, url: str, body: Any = None, status: int = 200) -> Any:
    response = client.post(url, json=body)
    assert response.status_code == status, response.text
    return response.json()


def _task(client: TestClient, **fields: Any) -> dict[str, Any]:
    return _post(client, "/api/tasks", {"title": "Plan the move", **fields}, 201)


# ---------- Promote to project


def test_a_task_becomes_a_project_with_its_subtasks_as_tasks(
    client: TestClient, session: Session
) -> None:
    area = make_life_area(session)
    task = _task(
        client,
        life_area_id=str(area.id),
        notes="Boxes **first**",
        scheduled_date="2026-11-20",
        due_date="2026-12-01",
        subtasks=["Book a van", "Pack books"],
    )
    client.patch(f"/api/subtasks/{task['subtasks'][0]['id']}", json={"status": "done"})

    promoted = _post(client, f"/api/tasks/{task['id']}/promote-to-project")

    assert promoted["project_title"] == "Plan the move"
    assert promoted["tasks_created"] == 2
    project = client.get(f"/api/projects/{promoted['project_id']}").json()
    assert (project["life_area_id"], project["parent_project_id"]) == (area.id, None)
    assert (project["notes"], project["start_date"], project["due_date"]) == (
        "Boxes **first**",
        "2026-11-20",
        "2026-12-01",
    )
    tasks = client.get("/api/tasks", params={"project_id": str(promoted["project_id"])}).json()
    assert sorted((item["title"], item["status"]) for item in tasks) == [
        ("Book a van", "done"),
        ("Pack books", "todo"),
    ]
    assert all(item["life_area_id"] == area.id for item in tasks)
    # The task itself is in the Trash, so it can still be restored.
    assert client.get(f"/api/tasks/{task['id']}").status_code == 404
    assert [entry["title"] for entry in client.get("/api/trash").json()["entries"]] == [
        "Plan the move"
    ]


def test_an_inbox_task_becomes_a_standalone_project(client: TestClient) -> None:
    task = _task(client)

    promoted = _post(client, f"/api/tasks/{task['id']}/promote-to-project")

    project = client.get(f"/api/projects/{promoted['project_id']}").json()
    assert project["life_area_id"] is None
    assert project["parent_project_id"] is None
    assert promoted["tasks_created"] == 0


def test_a_project_task_becomes_a_sub_project_and_a_sub_projects_task_a_sibling(
    client: TestClient, session: Session
) -> None:
    area = make_life_area(session)
    parent = make_project(session, area)
    sub = _post(
        client,
        "/api/projects",
        {"title": "Sub", "parent_project_id": str(parent.id)},
        201,
    )
    in_parent = _task(client, project_id=str(parent.id))
    in_sub = _task(client, project_id=str(sub["id"]))

    first = _post(client, f"/api/tasks/{in_parent['id']}/promote-to-project")
    second = _post(client, f"/api/tasks/{in_sub['id']}/promote-to-project")

    for promoted in (first, second):
        project = client.get(f"/api/projects/{promoted['project_id']}").json()
        assert project["parent_project_id"] == parent.id
        assert project["life_area_id"] == area.id


def test_a_scheduled_date_after_the_due_date_is_dropped(client: TestClient) -> None:
    task = _task(client, scheduled_date="2026-12-05", due_date="2026-12-01")

    promoted = _post(client, f"/api/tasks/{task['id']}/promote-to-project")

    project = client.get(f"/api/projects/{promoted['project_id']}").json()
    assert (project["start_date"], project["due_date"]) == (None, "2026-12-01")


def test_only_open_one_off_tasks_can_be_promoted(client: TestClient) -> None:
    done = _task(client)
    _post(client, f"/api/tasks/{done['id']}/complete")
    _post(
        client,
        "/api/task-templates",
        {"title": "Daily", "rrule": "FREQ=DAILY", "starts_on": "2026-11-16"},
        201,
    )
    client.get("/api/week", params={"start": "2026-11-16"})
    occurrence = next(
        task for task in client.get("/api/tasks").json() if task["occurrence_date"] is not None
    )

    assert client.post(f"/api/tasks/{done['id']}/promote-to-project").status_code == 409
    assert client.post(f"/api/tasks/{occurrence['id']}/promote-to-project").status_code == 409


def test_nothing_can_be_promoted_out_of_a_finished_project(
    client: TestClient, session: Session
) -> None:
    project = make_project(session, make_life_area(session))
    task = _task(client, project_id=str(project.id))
    _post(client, f"/api/projects/{project.id}/complete")

    assert client.post(f"/api/tasks/{task['id']}/promote-to-project").status_code in {404, 409}


# ---------- Skip next


def _recurring(client: TestClient, **fields: Any) -> dict[str, Any]:
    return _post(
        client,
        "/api/task-templates",
        {"title": "Water plants", "rrule": "FREQ=WEEKLY;BYDAY=WE", "starts_on": "2026-11-11"}
        | fields,
        201,
    )


def _occurrences(client: TestClient, template_id: str) -> list[tuple[str, str]]:
    return sorted(
        (task["occurrence_date"], task["status"])
        for task in client.get("/api/tasks", params={"include_cancelled": True}).json()
        if task["template_id"] == template_id
    )


def test_skip_next_cancels_the_next_occurrence_even_before_its_week_is_shown(
    client: TestClient,
) -> None:
    template = _recurring(client)

    skipped = _post(client, f"/api/task-templates/{template['id']}/skip-next")

    assert skipped["task"]["occurrence_date"] == "2026-11-18"
    assert skipped["task"]["status"] == "cancelled"
    # Skipping again skips the one after.
    again = _post(client, f"/api/task-templates/{template['id']}/skip-next")
    assert again["task"]["occurrence_date"] == "2026-11-25"
    # Showing the weeks doesn't bring them back.
    client.get("/api/week", params={"start": "2026-11-16"})
    client.get("/api/week", params={"start": "2026-11-23"})
    statuses = dict(_occurrences(client, template["id"]))
    assert statuses["2026-11-18"] == statuses["2026-11-25"] == "cancelled"


def test_skip_next_uses_an_occurrence_already_made_and_undo_reopens_it(
    client: TestClient,
) -> None:
    template = _recurring(client, rrule="FREQ=DAILY", starts_on="2026-11-16")
    client.get("/api/week", params={"start": "2026-11-16"})

    skipped = _post(client, f"/api/task-templates/{template['id']}/skip-next")

    assert skipped["task"]["occurrence_date"] == "2026-11-16"  # today's comes first
    _post(client, f"/api/undo/{skipped['batch_id']}")
    assert dict(_occurrences(client, template["id"]))["2026-11-16"] == "todo"


def test_skip_next_on_a_task_that_repeats_from_completion_makes_the_one_after(
    client: TestClient,
) -> None:
    template = _recurring(
        client, rrule="FREQ=DAILY;INTERVAL=3", starts_on="2026-11-16", repeat_from="completion"
    )

    skipped = _post(client, f"/api/task-templates/{template['id']}/skip-next")

    assert skipped["task"]["occurrence_date"] == "2026-11-16"
    assert _occurrences(client, template["id"]) == [
        ("2026-11-16", "cancelled"),
        ("2026-11-19", "todo"),
    ]


def test_skip_next_needs_a_running_series(client: TestClient) -> None:
    plain = _post(client, "/api/task-templates", {"title": "Checklist"}, 201)
    paused = _recurring(client)
    _post(client, f"/api/task-templates/{paused['id']}/pause")
    ended = _recurring(client, rrule="FREQ=DAILY", starts_on="2026-11-01", ends_on="2026-11-10")

    assert client.post(f"/api/task-templates/{plain['id']}/skip-next").status_code == 422
    assert client.post(f"/api/task-templates/{paused['id']}/skip-next").status_code == 409
    assert client.post(f"/api/task-templates/{ended['id']}/skip-next").status_code == 409


# ---------- Pause until


def test_pause_until_resumes_the_series_on_that_day(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    template = _recurring(client, rrule="FREQ=DAILY", starts_on="2026-11-16")

    paused = _post(client, f"/api/task-templates/{template['id']}/pause", {"until": "2026-11-19"})

    assert paused["paused_until"] == "2026-11-19"
    client.get("/api/week", params={"start": "2026-11-16"})
    assert _occurrences(client, template["id"]) == []
    monkeypatch.setattr(clock, "today", lambda: date(2026, 11, 19))
    client.get("/api/week", params={"start": "2026-11-16"})
    assert _occurrences(client, template["id"])[0][0] == "2026-11-19"
    assert client.get(f"/api/task-templates/{template['id']}").json()["paused_until"] is None


def test_skip_next_takes_this_weeks_occurrence_even_when_a_later_week_was_shown_first(
    client: TestClient,
) -> None:
    template = _recurring(client)
    client.get("/api/week", params={"start": "2026-11-30"})  # only Dec 2 is made

    skipped = _post(client, f"/api/task-templates/{template['id']}/skip-next")

    assert skipped["task"]["occurrence_date"] == "2026-11-18"
    statuses = dict(_occurrences(client, template["id"]))
    assert statuses["2026-12-02"] == "todo"
