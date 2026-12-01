"""The hot endpoints run a fixed number of queries, however much data there is (no N+1).

Each endpoint is read with a little data and with four times as much; the number of SQL
statements must not grow with it.
"""

from collections.abc import Iterator
from contextlib import contextmanager
from datetime import date, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event
from sqlalchemy.orm import Session

from app import clock

TODAY = date(2026, 11, 18)


@contextmanager
def _counting(session: Session) -> Iterator[list[str]]:
    statements: list[str] = []
    connection = session.connection()

    def count(_conn: Any, _cursor: Any, statement: str, *_args: Any) -> None:
        statements.append(statement)

    event.listen(connection, "before_cursor_execute", count)
    try:
        yield statements
    finally:
        event.remove(connection, "before_cursor_execute", count)


def _add(client: TestClient, count: int, tag: str) -> dict[str, str]:
    """`count` of everything a hot page lists: areas, projects, tasks with subtasks, events."""
    day = TODAY.isoformat()
    ids: dict[str, str] = {}
    for n in range(count):
        area = client.post("/api/life-areas", json={"title": f"{tag} area {n}"}).json()["id"]
        project = client.post(
            "/api/projects", json={"title": f"{tag} project {n}", "life_area_id": area}
        ).json()["id"]
        tag_id = client.post("/api/tags", json={"name": f"{tag}-{n}"}).json()["id"]
        section = client.post(
            f"/api/projects/{project}/sections", json={"title": f"{tag} s{n}"}
        ).json()["id"]
        for owner in ({"project_id": project, "section_id": section}, {"life_area_id": area}):
            task = client.post(
                "/api/tasks",
                json={"title": f"{tag} task {n}", "scheduled_date": day, "due_date": day, **owner},
            ).json()["id"]
            client.post(f"/api/tasks/{task}/subtasks", json={"title": "sub"})
            client.put(f"/api/tasks/{task}/tags", json={"tag_ids": [tag_id]})
            for _ in range(n + 1):
                _attach(client, task)
        client.post(
            "/api/events",
            json={"title": f"{tag} event {n}", "start_date": day, "life_area_id": area},
        )
        client.post(
            "/api/metrics",
            json={"title": f"{tag} metric {n}", "aggregation": "sum", "life_area_id": area},
        )
        ids = {"project": str(project), "area": str(area), "task": str(task)}
    return ids


def _attach(client: TestClient, task: str) -> None:
    started = client.post(
        "/api/attachments/presign",
        json={"task_id": task, "filename": "f.txt", "content_type": "text/plain", "size": 2},
    ).json()
    upload = started["upload"]
    client.put(upload["url"], content=b"hi", headers=upload["headers"])
    client.post(f"/api/attachments/{started['attachment']['id']}/confirm")


def _queries(client: TestClient, session: Session, path: str) -> int:
    session.expunge_all()
    with _counting(session) as statements:
        response = client.get(path)
    assert response.status_code == 200, response.text
    return len(statements)


HOT = [
    "/api/home",
    "/api/tags",
    "/api/search?q=task",
    f"/api/week?start={TODAY.isoformat()}",
    "/api/tasks",
    "/api/projects",
    "/api/projects/overview",
    "/api/life-areas",
    "/api/events/occurrences?first={start}&last={end}",
    "/api/life-areas/overview",
    "/api/projects/{project}/page",
    "/api/life-areas/{area}/page",
    "/api/tasks/{task}/attachments",
]


@pytest.fixture
def pinned(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(clock, "today", lambda: TODAY)


@pytest.mark.usefixtures("pinned")
@pytest.mark.parametrize("path", HOT)
def test_hot_endpoints_dont_query_per_row(client: TestClient, session: Session, path: str) -> None:
    fill = {
        "start": TODAY.isoformat(),
        "end": (TODAY + timedelta(days=6)).isoformat(),
    }
    ids = _add(client, 2, "few")
    few = _queries(client, session, path.format(**fill, **ids))
    ids = _add(client, 6, "many")
    many = _queries(client, session, path.format(**fill, **ids))

    assert many == few, f"{path}: {few} queries with a little data, {many} with more"
