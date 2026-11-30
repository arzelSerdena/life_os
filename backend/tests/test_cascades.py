from datetime import date, datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app import clock
from app.models import (
    Event,
    LifeArea,
    Metric,
    Project,
    Routine,
    RoutineSchedule,
    RoutineStep,
    Subtask,
    Task,
    TaskTemplate,
)
from tests.factories import make_life_area, make_project, preview_rows

TODAY = date(2026, 11, 14)
STAMP = datetime(2026, 11, 1, 12)


@pytest.fixture(autouse=True)
def pinned_today(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(clock, "today", lambda: TODAY)


def add(session: Session, *rows: Any) -> None:
    session.add_all(rows)
    session.commit()


def fresh(session: Session, row: Any) -> Any:
    session.expire_all()
    return session.get(type(row), row.id)


def fill(session: Session, area: LifeArea, project: Project | None = None) -> dict[str, Any]:
    """One of each item, owned by the project when given, otherwise by the area."""
    owner = {"life_area_id": area.id, "project_id": project.id if project else None}
    routine = Routine(title="Morning")
    add(session, routine)
    items: dict[str, Any] = {
        "open_task": Task(title="Write", **owner),
        "done_task": Task(title="Shipped", status="done", completed_at=STAMP, **owner),
        "template": TaskTemplate(title="Weekly review", **owner),
        "upcoming_event": Event(title="Demo", start_date=TODAY + timedelta(days=3), **owner),
        "past_event": Event(title="Kickoff", start_date=TODAY - timedelta(days=10), **owner),
        "running_series": Event(
            title="Standup", start_date=TODAY - timedelta(days=30), rrule="FREQ=WEEKLY", **owner
        ),
        "future_series": Event(
            title="Retro", start_date=TODAY + timedelta(days=7), rrule="FREQ=WEEKLY", **owner
        ),
        "step": RoutineStep(routine_id=routine.id, title="Stretch", starts_on=TODAY, **owner),
    }
    if project is None:
        items["metric"] = Metric(title="Hours", aggregation="sum", life_area_id=area.id)
    add(session, RoutineSchedule(routine_id=routine.id, starts_on=TODAY), *items.values())
    items["subtask"] = Subtask(task_id=items["open_task"].id, title="Outline")
    add(session, items["subtask"])
    return items


# ---------- Life areas ----------


def test_archive_preview_lists_everything_the_area_owns(
    client: TestClient, session: Session
) -> None:
    area = make_life_area(session, "Career")
    project = make_project(session, area, "Resume")
    fill(session, area)

    response = client.get(f"/api/life-areas/{area.id}/archive/preview")

    assert response.status_code == 200
    assert preview_rows(response.json()) == {
        "archived": [
            ("project", project.title),
            ("task", "Write"),
            ("task", "Shipped"),
            ("event", "Demo"),
            ("event", "Kickoff"),
            ("event", "Standup"),
            ("event", "Retro"),
            ("task_template", "Weekly review"),
            ("routine_step", "Stretch"),
            ("metric", "Hours"),
        ]
    }


def test_an_area_archive_lists_each_project_once_with_its_contents(
    client: TestClient, session: Session
) -> None:
    area = make_life_area(session, "Career", color="teal")
    project = make_project(session, area, "Resume")
    fill(session, area, project)

    preview = client.get(f"/api/life-areas/{area.id}/archive/preview").json()

    [group] = preview["groups"]
    [row] = group["rows"]
    assert (row["kind"], row["title"], row["color"]) == ("project", "Resume", "teal")
    assert [(count["of"], count["count"]) for count in row["counts"]] == [
        ("tasks", 2),
        ("events", 4),
        ("templates", 1),
        ("routine_steps", 1),
    ]


def test_archiving_an_area_archives_its_items_and_undo_restores_them(
    client: TestClient, session: Session
) -> None:
    area = make_life_area(session, "Career")
    project = make_project(session, area)
    items = fill(session, area)

    archivable = ["template", "upcoming_event", "past_event", "running_series"]
    archivable += ["future_series", "step", "metric"]

    body = client.post(f"/api/life-areas/{area.id}/archive").json()

    assert body["life_area"]["archived_at"] is not None
    for key in archivable:
        assert fresh(session, items[key]).archived_at is not None
    # Projects and tasks are only hidden while the area is archived.
    assert project.id not in {row["id"] for row in client.get("/api/projects").json()}
    assert client.get("/api/tasks", params={"life_area_id": str(area.id)}).json() == []
    assert fresh(session, items["subtask"]).status == "todo"

    assert client.post(f"/api/undo/{body['batch_id']}").status_code == 200

    assert fresh(session, area).archived_at is None
    for key in archivable:
        assert fresh(session, items[key]).archived_at is None
    assert project.id in {row["id"] for row in client.get("/api/projects").json()}


def test_restoring_an_area_brings_back_only_what_its_archive_took(
    client: TestClient, session: Session
) -> None:
    area = make_life_area(session, "Career")
    earlier = TaskTemplate(title="Archived before", life_area_id=area.id, archived_at=STAMP)
    template = TaskTemplate(title="Write", life_area_id=area.id)
    add(session, earlier, template)
    client.post(f"/api/life-areas/{area.id}/archive")

    body = client.post(f"/api/life-areas/{area.id}/unarchive").json()

    assert body["life_area"]["archived_at"] is None
    assert body["batch_id"]
    assert fresh(session, template).archived_at is None
    assert fresh(session, earlier).archived_at == STAMP


# ---------- Projects ----------


def test_completing_a_project_previews_and_applies_its_cascade(
    client: TestClient, session: Session
) -> None:
    area = make_life_area(session)
    project = make_project(session, area)
    items = fill(session, area, project)

    preview = client.get(f"/api/projects/{project.id}/preview", params={"action": "complete"})
    assert preview_rows(preview.json()) == {
        "cancelled": [("task", "Write"), ("event", "Demo"), ("event", "Retro")],
        "ends_from_today": [("event", "Standup")],
        "archived": [
            ("task_template", "Weekly review"),
            ("routine_step", "Stretch"),
        ],
    }
    rows = {row["title"]: row for group in preview.json()["groups"] for row in group["rows"]}
    assert rows["Standup"]["rrule"] == "FREQ=WEEKLY"
    assert rows["Standup"]["last_date"] == "2026-11-12"
    assert rows["Demo"]["date"] == "2026-11-17"
    assert rows["Retro"]["from_date"] == "2026-11-21"
    assert rows["Stretch"]["context"] == "Morning"

    body = client.post(f"/api/projects/{project.id}/complete").json()

    assert body["project"]["status"] == "done"
    assert body["project"]["completed_at"] is not None
    task = fresh(session, items["open_task"])
    assert (task.status, task.cancelled_at is not None) == ("cancelled", True)
    # A checklist is to do or done: finishing the task leaves it as it is.
    assert fresh(session, items["subtask"]).status == "todo"
    assert fresh(session, items["done_task"]).status == "done"
    assert fresh(session, items["upcoming_event"]).cancelled_at is not None
    assert fresh(session, items["past_event"]).cancelled_at is None
    assert fresh(session, items["running_series"]).repeat_ends_on == TODAY - timedelta(days=1)
    assert fresh(session, items["future_series"]).cancelled_at is not None
    for key in ("template", "step"):
        assert fresh(session, items[key]).archived_at is not None

    assert client.post(f"/api/undo/{body['batch_id']}").status_code == 200

    restored = fresh(session, project)
    assert (restored.status, restored.completed_at) == ("active", None)
    assert fresh(session, items["open_task"]).status == "todo"
    assert fresh(session, items["running_series"]).repeat_ends_on is None
    assert fresh(session, items["template"]).archived_at is None


def test_cancelling_a_project_sets_its_cancelled_time(client: TestClient, session: Session) -> None:
    project = make_project(session, make_life_area(session))

    body = client.post(f"/api/projects/{project.id}/cancel").json()

    assert body["project"]["status"] == "cancelled"
    assert body["project"]["cancelled_at"] is not None
    assert body["project"]["completed_at"] is None


def test_reopening_a_project_makes_it_active_again(client: TestClient, session: Session) -> None:
    project = make_project(session, make_life_area(session))
    client.post(f"/api/projects/{project.id}/complete")

    body = client.post(f"/api/projects/{project.id}/reopen").json()

    assert body["project"]["status"] == "active"
    assert body["project"]["completed_at"] is None


def test_holding_a_project_pauses_it_and_leaves_its_items(
    client: TestClient, session: Session
) -> None:
    area = make_life_area(session)
    project = make_project(session, area)
    items = fill(session, area, project)

    body = client.post(f"/api/projects/{project.id}/hold").json()

    assert body["project"]["status"] == "on_hold"
    assert fresh(session, items["open_task"]).status == "todo"
    assert fresh(session, items["template"]).archived_at is None
    # Still open for new items.
    response = client.post("/api/tasks", json={"title": "Later", "project_id": project.id})
    assert response.status_code == 201

    assert client.post(f"/api/undo/{body['batch_id']}").status_code == 200
    assert fresh(session, project).status == "active"
    client.post(f"/api/projects/{project.id}/hold")
    reopened = client.post(f"/api/projects/{project.id}/reopen").json()
    assert reopened["project"]["status"] == "active"


def test_a_finished_project_cant_be_put_on_hold(client: TestClient, session: Session) -> None:
    project = make_project(session, make_life_area(session), status="done", completed_at=STAMP)

    assert client.post(f"/api/projects/{project.id}/hold").status_code == 409


def test_a_project_in_an_archived_area_stays_put(client: TestClient, session: Session) -> None:
    area = make_life_area(session)
    project = make_project(session, area, status="done", completed_at=STAMP)
    add(session, area)
    area.archived_at = STAMP
    session.commit()

    response = client.post(f"/api/projects/{project.id}/reopen")

    assert response.status_code == 409
    assert response.json() == {"detail": f"Life area {area.id} is archived. Restore it first."}


def test_a_project_on_hold_can_be_completed(client: TestClient, session: Session) -> None:
    project = make_project(session, make_life_area(session), status="on_hold")

    response = client.post(f"/api/projects/{project.id}/complete")

    assert response.json()["project"]["status"] == "done"
