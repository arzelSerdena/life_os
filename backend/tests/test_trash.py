"""The 30-day Trash: two-option delete of life areas and projects, restore (with the parent
or into the Inbox), purge and Empty trash, and undo of a delete."""

from datetime import timedelta
from typing import Any
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Metric, Project, Task
from app.models.soft_delete import INCLUDE_DELETED
from app.services import trash
from tests.factories import make_life_area


def _ok(response: Any, status_code: int = 200) -> Any:
    assert response.status_code == status_code, response.text
    return None if status_code == 204 else response.json()


def _project(client: TestClient, **body: Any) -> dict[str, Any]:
    return _ok(client.post("/api/projects", json={"title": "Marathon", **body}), 201)


def _task(client: TestClient, title: str = "Run", **body: Any) -> dict[str, Any]:
    return _ok(client.post("/api/tasks", json={"title": title, **body}), 201)


def _entries(client: TestClient, **params: Any) -> list[dict[str, Any]]:
    return _ok(client.get("/api/trash", params=params))["entries"]


def _get_task(client: TestClient, task_id: UUID) -> dict[str, Any]:
    return _ok(client.get(f"/api/tasks/{task_id}"))


@pytest.fixture
def area(session: Session) -> UUID:
    return make_life_area(session, "Health").id


@pytest.fixture
def filled(client: TestClient, session: Session, area: UUID) -> dict[str, Any]:
    """An area with a project (one section, one sub-project), tasks at each level, an event
    and a metric of its own."""
    project = _project(client, life_area_id=area)
    section = _ok(
        client.post(f"/api/projects/{project['id']}/sections", json={"title": "Base"}), 201
    )
    sub = _project(client, title="Long runs", parent_project_id=project["id"])
    return {
        "project": project,
        "sub": sub,
        "section": section,
        "project_task": _task(
            client, "Intervals", project_id=project["id"], section_id=section["id"]
        ),
        "sub_task": _task(client, "20 km", project_id=sub["id"]),
        "area_task": _task(client, "Stretch", life_area_id=area),
        "event": _ok(
            client.post(
                "/api/events",
                json={"title": "Race", "start_date": "2027-04-04", "life_area_id": area},
            ),
            201,
        ),
        "metric": _ok(
            client.post(
                "/api/metrics",
                json={"title": "Distance", "life_area_id": area, "aggregation": "sum"},
            ),
            201,
        ),
    }


# ---------- Deleting a life area ----------


def test_the_delete_preview_counts_an_areas_contents(
    client: TestClient, area: UUID, filled: dict[str, Any]
) -> None:
    counts = _ok(client.get(f"/api/life-areas/{area}/delete-preview"))

    assert counts == {
        "projects": 2,
        "tasks": 3,
        "events": 1,
        "templates": 0,
        "routine_steps": 0,
        "metrics": 1,
        "metrics_trashed_on_unlink": 1,
        "total": 7,
    }


def test_cascade_sends_everything_to_the_trash_as_one_entry(
    client: TestClient, area: UUID, filled: dict[str, Any]
) -> None:
    change = _ok(client.delete(f"/api/life-areas/{area}", params={"mode": "cascade"}))

    assert change["batch_id"]
    assert client.get(f"/api/projects/{filled['project']['id']}").status_code == 404
    assert client.get(f"/api/tasks/{filled['sub_task']['id']}").status_code == 404
    assert client.get("/api/tasks").json() == []
    [entry] = _entries(client)
    assert (entry["kind"], entry["id"], entry["title"]) == ("life_area", area, "Health")
    assert (entry["with_items"], entry["expires_in_days"], entry["parent"]) == (7, 30, None)

    _ok(client.post(f"/api/trash/life_area/{area}/restore"))

    assert _entries(client) == []
    assert _get_task(client, filled["project_task"]["id"])["section_id"] == filled["section"]["id"]
    assert len(client.get("/api/projects").json()) == 2


def test_undo_brings_back_a_cascade_delete(
    client: TestClient, area: UUID, filled: dict[str, Any]
) -> None:
    change = _ok(client.delete(f"/api/life-areas/{area}", params={"mode": "cascade"}))

    _ok(client.post(f"/api/undo/{change['batch_id']}"))

    assert _entries(client) == []
    assert _ok(client.get(f"/api/life-areas/{area}"))["title"] == "Health"
    assert _get_task(client, filled["sub_task"]["id"])["project_id"] == filled["sub"]["id"]


def test_unlink_keeps_the_contents_without_the_area(
    client: TestClient, session: Session, area: UUID, filled: dict[str, Any]
) -> None:
    change = _ok(client.delete(f"/api/life-areas/{area}", params={"mode": "unlink"}))

    project = _ok(client.get(f"/api/projects/{filled['project']['id']}"))
    sub = _ok(client.get(f"/api/projects/{filled['sub']['id']}"))
    assert (project["life_area_id"], sub["life_area_id"]) == (None, None)
    assert sub["parent_project_id"] == project["id"]
    in_project = _get_task(client, filled["project_task"]["id"])
    assert (in_project["life_area_id"], in_project["project_id"]) == (None, project["id"])
    assert _get_task(client, filled["area_task"]["id"])["life_area_id"] is None
    assert _ok(client.get(f"/api/events/{filled['event']['id']}"))["life_area_id"] is None
    # The area's own metric has no other owner, so it went with the area.
    assert client.get(f"/api/metrics/{filled['metric']['id']}").status_code == 404
    [entry] = _entries(client)
    assert (entry["kind"], entry["with_items"]) == ("life_area", 1)

    # Undo puts everything back in the area, projects before their items.
    _ok(client.post(f"/api/undo/{change['batch_id']}"))
    session.expire_all()
    assert _get_task(client, filled["sub_task"]["id"])["life_area_id"] == area
    assert _ok(client.get(f"/api/projects/{filled['sub']['id']}"))["life_area_id"] == area
    assert _ok(client.get(f"/api/metrics/{filled['metric']['id']}"))["life_area_id"] == area


def test_a_non_empty_area_needs_a_mode(
    client: TestClient, area: UUID, filled: dict[str, Any]
) -> None:
    assert client.delete(f"/api/life-areas/{area}").status_code == 409


# ---------- Deleting a project ----------


def test_unlinking_a_project_moves_its_contents_up(
    client: TestClient, area: UUID, filled: dict[str, Any]
) -> None:
    project = filled["project"]

    _ok(client.delete(f"/api/projects/{project['id']}", params={"mode": "unlink"}))

    task = _get_task(client, filled["project_task"]["id"])
    assert (task["life_area_id"], task["project_id"], task["section_id"]) == (area, None, None)
    sub = _ok(client.get(f"/api/projects/{filled['sub']['id']}"))
    assert (sub["parent_project_id"], sub["life_area_id"]) == (None, area)
    assert _get_task(client, filled["sub_task"]["id"])["project_id"] == filled["sub"]["id"]
    [entry] = _entries(client)
    assert (entry["kind"], entry["with_items"]) == ("project", 0)
    assert entry["parent"] == {
        "kind": "life_area",
        "id": area,
        "title": "Health",
        "in_trash": False,
    }


def test_cascading_a_project_takes_its_sub_projects(
    client: TestClient, filled: dict[str, Any]
) -> None:
    counts = _ok(client.get(f"/api/projects/{filled['project']['id']}/delete-preview"))
    assert (counts["projects"], counts["tasks"], counts["total"]) == (1, 2, 3)

    _ok(client.delete(f"/api/projects/{filled['project']['id']}", params={"mode": "cascade"}))

    assert client.get(f"/api/projects/{filled['sub']['id']}").status_code == 404
    [entry] = _entries(client)
    assert (entry["kind"], entry["id"], entry["with_items"]) == (
        "project",
        filled["project"]["id"],
        3,
    )


# ---------- Restoring ----------


def test_restoring_an_item_whose_parent_is_in_the_trash(
    client: TestClient, area: UUID, filled: dict[str, Any]
) -> None:
    task = filled["project_task"]
    _ok(client.delete(f"/api/tasks/{task['id']}"), 204)
    _ok(client.delete(f"/api/projects/{filled['project']['id']}", params={"mode": "cascade"}))

    [project_entry, task_entry] = _entries(client)
    assert project_entry["kind"] == "project"
    assert task_entry["parent"]["in_trash"] is True

    # Into the Inbox: on its own, with no owner.
    _ok(client.post(f"/api/trash/task/{task['id']}/restore", params={"mode": "restore_to_inbox"}))
    restored = _get_task(client, task["id"])
    assert (restored["life_area_id"], restored["project_id"], restored["section_id"]) == (
        None,
        None,
        None,
    )
    assert [entry["kind"] for entry in _entries(client)] == ["project"]


def test_restoring_with_the_parent_brings_the_parent_back_too(
    client: TestClient, filled: dict[str, Any]
) -> None:
    task = filled["sub_task"]
    _ok(client.delete(f"/api/tasks/{task['id']}"), 204)
    _ok(client.delete(f"/api/projects/{filled['project']['id']}", params={"mode": "cascade"}))

    _ok(client.post(f"/api/trash/task/{task['id']}/restore"))

    assert _get_task(client, task["id"])["project_id"] == filled["sub"]["id"]
    assert _ok(client.get(f"/api/projects/{filled['project']['id']}"))["title"] == "Marathon"
    assert _entries(client) == []


def test_an_item_whose_parent_was_purged_comes_back_into_the_inbox(
    client: TestClient, filled: dict[str, Any]
) -> None:
    task = filled["project_task"]
    _ok(client.delete(f"/api/tasks/{task['id']}"), 204)
    _ok(client.delete(f"/api/projects/{filled['project']['id']}", params={"mode": "cascade"}))
    _ok(client.delete(f"/api/trash/project/{filled['project']['id']}"), 204)

    [entry] = _entries(client)
    assert entry["parent"]["kind"] == "life_area"  # the project is gone; the area is live

    _ok(client.post(f"/api/trash/task/{task['id']}/restore"))

    restored = _get_task(client, task["id"])
    assert (restored["project_id"], restored["section_id"]) == (None, None)
    assert restored["life_area_id"] == filled["project"]["life_area_id"]


def test_restoring_a_routine_step_brings_its_routine(client: TestClient) -> None:
    routine = _ok(
        client.post(
            "/api/routines",
            json={"title": "Morning", "starts_on": "2026-11-16", "steps": [{"title": "Water"}]},
        ),
        201,
    )
    step = routine["steps"][0]
    _ok(client.delete(f"/api/routine-steps/{step['id']}"), 204)
    _ok(client.delete(f"/api/routines/{routine['id']}"), 204)

    _ok(
        client.post(
            f"/api/trash/routine_step/{step['id']}/restore",
            params={"mode": "restore_to_inbox"},
        )
    )

    assert _ok(client.get(f"/api/routines/{routine['id']}"))["title"] == "Morning"


# ---------- Listing, purging, emptying ----------


def test_the_list_is_searchable_and_counts_down(
    client: TestClient, session: Session, area: UUID
) -> None:
    run = _task(client, "Run", life_area_id=area)
    swim = _task(client, "Swim", life_area_id=area)
    _ok(client.delete(f"/api/tasks/{run['id']}"), 204)
    _ok(client.delete(f"/api/tasks/{swim['id']}"), 204)
    old = session.get(Task, swim["id"], execution_options=INCLUDE_DELETED)
    assert old is not None and old.deleted_at is not None
    old.deleted_at -= timedelta(days=12)
    session.commit()

    assert [entry["title"] for entry in _entries(client)] == ["Run", "Swim"]
    assert [entry["title"] for entry in _entries(client, q="sw")] == ["Swim"]
    assert _entries(client, q="sw")[0]["expires_in_days"] == 18


def test_the_clean_up_purges_only_what_is_over_30_days_old(
    client: TestClient, session: Session, area: UUID
) -> None:
    keep, purge = _task(client, "Keep", life_area_id=area), _task(client, "Old", life_area_id=area)
    _ok(client.delete(f"/api/tasks/{keep['id']}"), 204)
    _ok(client.delete(f"/api/tasks/{purge['id']}"), 204)
    old = session.get(Task, purge["id"], execution_options=INCLUDE_DELETED)
    assert old is not None and old.deleted_at is not None
    cutoff = old.deleted_at
    old.deleted_at -= timedelta(days=31)
    session.commit()

    assert trash.purge_older_than(session, cutoff - timedelta(days=30)) == 1

    assert [entry["title"] for entry in _entries(client)] == ["Keep"]


def test_empty_trash_deletes_everything_for_good(
    client: TestClient, session: Session, area: UUID, filled: dict[str, Any]
) -> None:
    _ok(client.delete(f"/api/life-areas/{area}", params={"mode": "cascade"}))

    assert _ok(client.delete("/api/trash")) == {"deleted_items": 8}

    assert _entries(client) == []
    every = select(Project).execution_options(**INCLUDE_DELETED)
    assert session.scalars(every).all() == []
    assert session.scalars(select(Metric).execution_options(**INCLUDE_DELETED)).all() == []
    assert client.post(f"/api/trash/life_area/{area}/restore").status_code == 404


# ---------- Standalone projects ----------


def test_a_standalone_project_and_its_tasks_have_no_area(client: TestClient, area: UUID) -> None:
    project = _project(client)
    task = _task(client, project_id=project["id"], scheduled_date="2026-11-20", priority="high")

    assert (project["life_area_id"], task["life_area_id"]) == (None, None)
    # In a project, so not in the Inbox.
    assert client.get("/api/tasks", params={"inbox": True}).json() == []

    moved = _ok(client.post(f"/api/projects/{project['id']}/move", json={"life_area_id": area}))
    assert moved["project"]["life_area_id"] == area
    assert _get_task(client, task["id"])["life_area_id"] == area

    out = _ok(client.post(f"/api/projects/{project['id']}/move", json={"life_area_id": None}))
    assert out["project"]["life_area_id"] is None
    assert _get_task(client, task["id"])["life_area_id"] is None

    _ok(client.post(f"/api/undo/{out['batch_id']}"))
    assert _get_task(client, task["id"])["life_area_id"] == area


def test_a_standalone_projects_page_has_no_area(client: TestClient) -> None:
    project = _project(client)

    page = _ok(client.get(f"/api/projects/{project['id']}/page"))

    assert page["life_area"] is None
    assert page["project"]["id"] == project["id"]
