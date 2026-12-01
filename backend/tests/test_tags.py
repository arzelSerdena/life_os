"""Tags: case-insensitive names, tagging tasks and events, rename, merge, delete, purge."""

from datetime import timedelta
from typing import Any

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Tag
from app.models.base import utc_now
from app.models.soft_delete import INCLUDE_DELETED
from app.services import trash


def _ok(response: Any) -> Any:
    assert response.status_code < 300, response.text
    return response.json() if response.content else None


def make_tag(client: TestClient, name: str, **fields: Any) -> dict[str, Any]:
    return _ok(client.post("/api/tags", json={"name": name, **fields}))


def make_task(client: TestClient, title: str = "Write report", **fields: Any) -> dict[str, Any]:
    return _ok(client.post("/api/tasks", json={"title": title, **fields}))


def tag_names(task: dict[str, Any]) -> list[str]:
    return [tag["name"] for tag in task["tags"]]


def test_names_are_unique_whatever_their_case(client: TestClient) -> None:
    make_tag(client, "Work")

    response = client.post("/api/tags", json={"name": "work"})

    assert response.status_code == 409
    assert "#work" in response.json()["detail"]


def test_a_leading_hash_is_dropped_and_spaces_are_refused(client: TestClient) -> None:
    assert make_tag(client, "#deep-work")["name"] == "deep-work"
    assert client.post("/api/tags", json={"name": "two words"}).status_code == 422
    assert client.post("/api/tags", json={"name": "#"}).status_code == 422
    assert client.post("/api/tags", json={"name": "x" * 41}).status_code == 422


def test_tasks_take_tags_when_made_and_later(client: TestClient) -> None:
    work = make_tag(client, "work", color="blue")
    home = make_tag(client, "home")

    task = make_task(client, tag_ids=[work["id"]])
    assert task["tags"] == [{"id": work["id"], "name": "work", "color": "blue"}]

    task = _ok(client.put(f"/api/tasks/{task['id']}/tags", json={"tag_ids": [home["id"]]}))
    assert tag_names(task) == ["home"]
    assert tag_names(_ok(client.get(f"/api/tasks/{task['id']}"))) == ["home"]
    assert tag_names(_ok(client.get("/api/tasks"))[0]) == ["home"]

    task = _ok(client.put(f"/api/tasks/{task['id']}/tags", json={"tag_ids": []}))
    assert task["tags"] == []


def test_an_unknown_tag_is_refused(client: TestClient) -> None:
    task = make_task(client)
    missing = "0192f0c0-0000-7000-8000-000000000000"

    response = client.put(f"/api/tasks/{task['id']}/tags", json={"tag_ids": [missing]})

    assert response.status_code == 422
    assert client.post("/api/tasks", json={"title": "x", "tag_ids": [missing]}).status_code == 422


def test_events_take_tags(client: TestClient) -> None:
    trip = make_tag(client, "trip")
    event = _ok(client.post("/api/events", json={"title": "Flight", "start_date": "2026-12-05"}))

    event = _ok(client.put(f"/api/events/{event['id']}/tags", json={"tag_ids": [trip["id"]]}))

    assert tag_names(event) == ["trip"]
    assert [e["title"] for e in _ok(client.get("/api/events", params={"inbox": True}))] == [
        "Flight"
    ]


def test_the_list_counts_tasks_and_events(client: TestClient) -> None:
    work = make_tag(client, "work")
    make_tag(client, "Admin")
    make_task(client, tag_ids=[work["id"]])
    make_task(client, "Second", tag_ids=[work["id"]])

    listed = _ok(client.get("/api/tags"))

    assert [(t["name"], t["task_count"], t["event_count"]) for t in listed] == [
        ("Admin", 0, 0),
        ("work", 2, 0),
    ]


def test_rename_and_recolor_keep_names_unique(client: TestClient) -> None:
    work = make_tag(client, "work")
    make_tag(client, "home")

    renamed = _ok(client.patch(f"/api/tags/{work['id']}", json={"name": "Work", "color": "teal"}))
    assert (renamed["name"], renamed["color"]) == ("Work", "teal")
    assert client.patch(f"/api/tags/{work['id']}", json={"name": "HOME"}).status_code == 409
    assert _ok(client.patch(f"/api/tags/{work['id']}", json={"color": None}))["color"] is None


def test_merge_moves_items_and_deletes_the_source(client: TestClient) -> None:
    work = make_tag(client, "work")
    job = make_tag(client, "Job")
    both = make_task(client, "Both", tag_ids=[work["id"], job["id"]])
    only_job = make_task(client, "Only job", tag_ids=[job["id"]])

    merged = _ok(client.post(f"/api/tags/{job['id']}/merge", json={"into_tag_id": work["id"]}))

    assert merged["id"] == work["id"]
    assert tag_names(_ok(client.get(f"/api/tasks/{both['id']}"))) == ["work"]
    assert tag_names(_ok(client.get(f"/api/tasks/{only_job['id']}"))) == ["work"]
    assert [t["name"] for t in _ok(client.get("/api/tags"))] == ["work"]
    # The merged tag's name is free again, whatever its case.
    make_tag(client, "job")


def test_a_tag_cant_be_merged_into_itself(client: TestClient) -> None:
    work = make_tag(client, "work")

    response = client.post(f"/api/tags/{work['id']}/merge", json={"into_tag_id": work["id"]})

    assert response.status_code == 422


def test_delete_takes_the_tag_off_items_and_frees_its_name(client: TestClient) -> None:
    work = make_tag(client, "work")
    task = make_task(client, tag_ids=[work["id"]])

    _ok(client.delete(f"/api/tags/{work['id']}"))

    assert _ok(client.get(f"/api/tasks/{task['id']}"))["tags"] == []
    assert client.patch(f"/api/tags/{work['id']}", json={"color": "blue"}).status_code == 404
    make_tag(client, "WORK")


def test_the_trash_purge_removes_tags_deleted_30_days_ago(
    client: TestClient, session: Session
) -> None:
    old = make_tag(client, "old")
    recent = make_tag(client, "recent")
    _ok(client.delete(f"/api/tags/{old['id']}"))
    _ok(client.delete(f"/api/tags/{recent['id']}"))
    stored = session.get(Tag, old["id"], execution_options=INCLUDE_DELETED)
    assert stored is not None
    stored.deleted_at = utc_now() - timedelta(days=31)
    session.commit()

    trash.purge_older_than(session, utc_now() - timedelta(days=30))

    left = session.scalars(select(Tag.name).execution_options(**INCLUDE_DELETED)).all()
    assert left == ["recent"]
