"""Strict multi-tenancy: user B can never see, change or point at user A's data.

The suite walks every operation in the OpenAPI schema, so a new endpoint is covered the day
it is added:

- With a path id, A's id must read exactly like an id that doesn't exist (same status, same
  body): no 403, no 409 that gives the row away.
- Lists, pages and the export, as B, show none of A's data, even when given A's ids as
  filters.
- After everything B tried, A's rows are unchanged, column for column.
"""

import io
import re
import zipfile
from datetime import date, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app import clock
from app.auth import DEFAULT_USER_ID
from app.config import get_settings
from app.errors import NotFoundError
from app.main import app
from app.models import Base, LifeArea, Project, Task
from app.tenancy import ALL_TENANTS, NoTenantError, bind_user
from tests.factories import MISSING

TODAY = date(2026, 11, 18)
B = {"X-Dev-User-Id": "user_b"}
# Every title A makes starts with this, so a leak shows up in any response text.
SECRET = "Alphasecret"
JSON = dict[str, Any]


def _ok(response: Any) -> Any:
    assert response.status_code < 300, f"{response.request.url}: {response.text}"
    return response.json() if response.content else None


@pytest.fixture
def world(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> dict[str, str]:
    """One of everything, made through the API as user A (the default user)."""
    monkeypatch.setattr(clock, "today", lambda: TODAY)
    day = TODAY.isoformat()
    post = lambda path, body=None: _ok(client.post(path, json=body or {}))  # noqa: E731

    area = post("/api/life-areas", {"title": f"{SECRET} area"})["id"]
    project = post("/api/projects", {"title": f"{SECRET} project", "life_area_id": area})["id"]
    section = post(f"/api/projects/{project}/sections", {"title": f"{SECRET} section"})["id"]
    task = post(
        "/api/tasks",
        {
            "title": f"{SECRET} task",
            "project_id": project,
            "section_id": section,
            "scheduled_date": day,
        },
    )["id"]
    subtask = post(f"/api/tasks/{task}/subtasks", {"title": f"{SECRET} subtask"})["id"]
    tag = post("/api/tags", {"name": f"{SECRET}-tag"})["id"]
    _ok(client.put(f"/api/tasks/{task}/tags", json={"tag_ids": [tag]}))
    done = post("/api/tasks", {"title": f"{SECRET} done", "life_area_id": area})["id"]
    batch = post(f"/api/tasks/{done}/complete")["batch_id"]
    trashed = post("/api/tasks", {"title": f"{SECRET} trashed"})["id"]
    _ok(client.delete(f"/api/tasks/{trashed}"))
    template = post(
        "/api/task-templates",
        {
            "title": f"{SECRET} template",
            "life_area_id": area,
            "rrule": "FREQ=DAILY",
            "starts_on": day,
        },
    )["id"]
    event = post(
        "/api/events",
        {
            "title": f"{SECRET} event",
            "start_date": day,
            "rrule": "FREQ=DAILY",
            "life_area_id": area,
        },
    )["id"]
    routine = post("/api/routines", {"title": f"{SECRET} routine", "starts_on": day})["id"]
    step = post(f"/api/routines/{routine}/steps", {"title": f"{SECRET} step"})["id"]
    _ok(client.put(f"/api/routine-steps/{step}/days/{day}", json={"status": "done"}))
    metric = post(
        "/api/metrics",
        {"title": f"{SECRET} metric", "aggregation": "sum", "life_area_id": area},
    )["id"]
    entry = post(f"/api/metrics/{metric}/entries", {"value": 5, "date": day})["entry"]["id"]
    target = post(
        f"/api/metrics/{metric}/targets",
        {"kind": "per_period", "period": "week", "target_value": 20, "start_date": day},
    )["id"]
    preset = post("/api/blocks/durations", {"name": f"{SECRET} preset", "minutes": 25})["id"]
    block_step = post("/api/blocks/steps", {"title": f"{SECRET} block step"})["id"]
    block = post("/api/blocks/templates", {"title": f"{SECRET} block"})["id"]
    item = post(
        f"/api/blocks/templates/{block}/items", {"kind": "block_step", "block_step_id": block_step}
    )
    item_id = item["items"][0]["id"] if "items" in item else item["id"]
    schedule = post("/api/blocks/schedules", {"block_template_id": block, "starts_on": day})["id"]
    _ok(client.patch(f"/api/blocks/days/{schedule}/{day}", json={"start_time": "08:00"}))

    started = post(
        "/api/attachments/presign",
        {"task_id": task, "filename": f"{SECRET}.txt", "content_type": "text/plain", "size": 2},
    )
    upload = started["upload"]
    _ok(client.put(upload["url"], content=b"hi", headers=upload["headers"]))
    attachment = post(f"/api/attachments/{started['attachment']['id']}/confirm")["id"]

    # Subscribed with the network off in tests, so it holds an error and no events.
    subscription = post(
        "/api/calendar/subscriptions",
        {"name": f"{SECRET} calendar", "url": "https://calendar.example.com/a.ics"},
    )["id"]

    ids = {
        "subscription_id": subscription,
        "attachment_id": attachment,
        "life_area_id": area,
        "project_id": project,
        "section_id": section,
        "task_id": task,
        "subtask_id": subtask,
        "tag_id": tag,
        "batch_id": batch,
        "trashed_task": trashed,
        "task_template": template,
        "event_id": event,
        "routine_id": routine,
        "routine_step": step,
        "metric_id": metric,
        "entry_id": entry,
        "target_id": target,
        "preset_id": preset,
        "block_step": block_step,
        "block_template": block,
        "item_id": item_id,
        "schedule_id": schedule,
    }
    return {key: str(value) for key, value in ids.items()} | {"day": day}


# ---------- helpers that walk the schema

_PARAM = re.compile(r"{(\w+)}")
_ANY_ID = re.compile(r"[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}")


def _reads_as_missing(theirs: Any, missing: Any) -> bool:
    """Same status and same body, apart from the id a message may echo back."""
    return (theirs.status_code, _ANY_ID.sub("<id>", theirs.text)) == (
        missing.status_code,
        _ANY_ID.sub("<id>", missing.text),
    )


def _operations() -> list[tuple[str, str, JSON]]:
    return [
        (method.upper(), path, op)
        for path, ops in app.openapi()["paths"].items()
        for method, op in ops.items()
    ]


def _path_value(path: str, name: str, world: dict[str, str]) -> str:
    """A's value for a path parameter. Names reused by several routers depend on the path."""
    if name == "template_id":
        return world["block_template" if path.startswith("/api/blocks/") else "task_template"]
    if name == "step_id":
        return world["block_step" if path.startswith("/api/blocks/") else "routine_step"]
    if name == "item_id":
        return world["trashed_task" if path.startswith("/api/trash/") else "item_id"]
    if name == "kind":
        return "task"
    if name == "position":
        return "0"
    return world[name]


def _fill(path: str, world: dict[str, str], ids: str | None = None) -> str:
    """The path with A's values, or with every id swapped for `ids` (a missing one)."""

    def value(match: re.Match[str]) -> str:
        name = match.group(1)
        if ids is not None and name not in {"day", "kind", "position"}:
            return ids
        return _path_value(path, name, world)

    return _PARAM.sub(value, path)


# Valid bodies, so these reach the lookup instead of stopping at validation. "{name}"
# strings are A's values from `world`.
_BODIES: dict[tuple[str, str], JSON] = {
    ("POST", "/api/blocks/templates/{template_id}/items"): {"kind": "task_slot"},
    ("POST", "/api/blocks/templates/{template_id}/items/reorder"): {"item_ids": ["{item_id}"]},
    ("POST", "/api/blocks/days/{schedule_id}/{day}/attach"): {"task_id": "{task_id}"},
    ("PATCH", "/api/blocks/days/{schedule_id}/{day}/items/{position}"): {"status": "done"},
    ("POST", "/api/projects/{project_id}/reschedule"): {"due_date": "{day}"},
    ("POST", "/api/projects/{project_id}/move"): {"life_area_id": None},
    ("POST", "/api/projects/{project_id}/sections"): {"title": "Mine"},
    ("POST", "/api/projects/{project_id}/sections/reorder"): {"section_ids": ["{section_id}"]},
    ("POST", "/api/metrics/{metric_id}/entries"): {"value": 1},
    ("POST", "/api/metrics/{metric_id}/targets"): {"kind": "reach_by", "target_value": 9},
    ("POST", "/api/tasks/{task_id}/subtasks"): {"title": "Mine"},
    ("POST", "/api/attachments/presign"): {"task_id": "{task_id}", "filename": "a.txt", "size": 1},
    ("PUT", "/api/tasks/{task_id}/tags"): {"tag_ids": ["{tag_id}"]},
    ("PUT", "/api/events/{event_id}/tags"): {"tag_ids": ["{tag_id}"]},
    ("POST", "/api/tags"): {"name": "mine"},
    ("POST", "/api/tags/{tag_id}/merge"): {"into_tag_id": "{tag_id}"},
    ("POST", "/api/tasks/{task_id}/series-edit"): {"scope": "all"},
    ("POST", "/api/tasks/{task_id}/series-cancel"): {"scope": "all"},
    ("POST", "/api/events/{event_id}/reschedule"): {"start_date": "{day}"},
    ("POST", "/api/events/{event_id}/occurrences/{day}/edit"): {"scope": "this"},
    ("POST", "/api/events/{event_id}/occurrences/{day}/cancel"): {"scope": "this"},
    ("POST", "/api/events/{event_id}/occurrences/{day}/delete"): {"scope": "this"},
    ("POST", "/api/routines/{routine_id}/schedule"): {"scope": "all", "rrule": "FREQ=DAILY"},
    ("POST", "/api/routines/{routine_id}/steps"): {"title": "Mine"},
    ("PUT", "/api/routine-steps/{step_id}/days/{day}"): {"status": "done"},
}


def _body(method: str, path: str, op: JSON, world: dict[str, str]) -> JSON | None:
    if "requestBody" not in op:
        return None

    def fill(value: Any) -> Any:
        if isinstance(value, str) and value.startswith("{"):
            return world[value[1:-1]]
        if isinstance(value, list):
            return [fill(item) for item in value]
        return value

    return {key: fill(value) for key, value in _BODIES.get((method, path), {}).items()}


def _query(op: JSON, world: dict[str, str]) -> dict[str, str]:
    """Required query params, plus A's ids for every id filter the operation takes."""
    params: dict[str, str] = {}
    for param in op.get("parameters", []):
        if param["in"] != "query":
            continue
        name = param["name"]
        if name in {"life_area_id", "project_id"}:
            params[name] = world[name]
        elif name == "block_template_id":
            params[name] = world["block_template"]
        elif name in {"day", "first", "start", "date"}:
            params[name] = world["day"]
        elif name == "last":
            params[name] = (TODAY + timedelta(days=6)).isoformat()
        elif name == "q":
            params[name] = SECRET
        elif name == "action":
            params[name] = "complete"
        elif name in {"include_archived", "include_cancelled"}:
            params[name] = "true"
    return params


def _snapshot(session: Session, user_id: str) -> dict[str, list[tuple[Any, ...]]]:
    """Every row a user owns, read past both the tenancy and the Trash filters."""
    session.flush()
    connection = session.connection()
    return {
        table.name: [
            tuple(row)
            for row in connection.execute(
                table.select()
                .where(table.c.user_id == user_id)
                .order_by(*table.primary_key.columns)
            )
        ]
        for table in Base.metadata.sorted_tables
    }


# ---------- the suite


def test_every_operation_treats_another_users_id_as_missing(
    client: TestClient, session: Session, world: dict[str, str]
) -> None:
    before = _snapshot(session, DEFAULT_USER_ID)
    leaks: list[str] = []
    shape_only: list[str] = []
    checked = 0
    for method, path, op in _operations():
        if not _PARAM.search(path):
            continue
        body = _body(method, path, op, world)
        params = _query(op, world)
        theirs = client.request(method, _fill(path, world), json=body, params=params, headers=B)
        missing = client.request(
            method, _fill(path, world, ids=MISSING), json=body, params=params, headers=B
        )
        checked += 1
        if theirs.status_code == 422 and isinstance(theirs.json().get("detail"), list):
            shape_only.append(f"{method} {path}")
        elif theirs.status_code < 400:
            leaks.append(f"{method} {path}: {theirs.status_code} {theirs.text[:200]}")
        elif not _reads_as_missing(theirs, missing):
            leaks.append(
                f"{method} {path}: {theirs.status_code} {theirs.text[:200]} "
                f"but a missing id gives {missing.status_code} {missing.text[:200]}"
            )
    assert checked > 100
    assert not shape_only, f"These stop at validation and never look the id up: {shape_only}"
    assert leaks == []
    assert _snapshot(session, DEFAULT_USER_ID) == before


def test_lists_pages_and_search_show_nothing_of_another_user(
    client: TestClient, session: Session, world: dict[str, str]
) -> None:
    before = _snapshot(session, DEFAULT_USER_ID)
    leaks: list[str] = []
    for method, path, op in _operations():
        if method != "GET" or _PARAM.search(path) or path == "/api/export":
            continue
        response = client.get(path, params=_query(op, world), headers=B)
        ids = [value for key, value in world.items() if key != "day" and value in response.text]
        if response.status_code < 300 and (SECRET in response.text or ids):
            leaks.append(f"GET {path}: {response.text[:300]}")
        elif response.status_code >= 500:
            leaks.append(f"GET {path}: {response.status_code}")
    assert leaks == []
    assert _snapshot(session, DEFAULT_USER_ID) == before


def test_the_lists_do_show_the_owner_their_data(client: TestClient, world: dict[str, str]) -> None:
    """The other tests only mean something if A's data is there to leak."""
    for path, params in [
        ("/api/tasks", {}),
        ("/api/life-areas", {}),
        ("/api/projects", {}),
        ("/api/events", {}),
        ("/api/routines", {}),
        ("/api/metrics", {}),
        ("/api/blocks/templates", {}),
        ("/api/trash", {}),
        ("/api/search", {"q": SECRET}),
        ("/api/week", {"start": world["day"]}),
    ]:
        assert SECRET in client.get(path, params=params).text, path


def test_the_export_holds_only_the_users_own_rows(
    client: TestClient, world: dict[str, str]
) -> None:
    def export(headers: dict[str, str] | None = None) -> str:
        response = client.get("/api/export", headers=headers)
        assert response.status_code == 200
        with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
            return "".join(archive.read(name).decode() for name in archive.namelist())

    assert SECRET in export()
    theirs = export(B)
    assert SECRET not in theirs
    assert not [key for key, value in world.items() if key != "day" and value in theirs]


@pytest.mark.parametrize(
    ("path", "body"),
    [
        ("/api/projects", {"title": "Mine", "life_area_id": "{life_area_id}"}),
        ("/api/tasks", {"title": "Mine", "life_area_id": "{life_area_id}"}),
        ("/api/tasks", {"title": "Mine", "project_id": "{project_id}"}),
        (
            "/api/tasks",
            {"title": "Mine", "project_id": "{project_id}", "section_id": "{section_id}"},
        ),
        ("/api/task-templates", {"title": "Mine", "project_id": "{project_id}"}),
        (
            "/api/events",
            {"title": "Mine", "start_date": "2026-11-18", "project_id": "{project_id}"},
        ),
        (
            "/api/metrics",
            {"title": "Mine", "aggregation": "sum", "life_area_id": "{life_area_id}"},
        ),
        ("/api/blocks/schedules", {"block_template_id": "{block_template}"}),
    ],
)
def test_a_new_item_cant_point_at_another_users_parent(
    client: TestClient, world: dict[str, str], path: str, body: JSON
) -> None:
    def with_ids(ids: str | None) -> JSON:
        return {
            key: (ids or world[value[1:-1]])
            if isinstance(value, str) and value.startswith("{")
            else value
            for key, value in body.items()
        }

    theirs = client.post(path, json=with_ids(None), headers=B)
    missing = client.post(path, json=with_ids(MISSING), headers=B)

    assert theirs.status_code in {404, 422}, theirs.text
    assert _reads_as_missing(theirs, missing), (theirs.text, missing.text)


def test_items_cant_be_moved_or_linked_into_another_users_containers(
    client: TestClient, session: Session, world: dict[str, str]
) -> None:
    mine = _ok(client.post("/api/tasks", json={"title": "Mine"}, headers=B))["id"]
    my_project = _ok(client.post("/api/projects", json={"title": "Mine"}, headers=B))["id"]
    before = _snapshot(session, DEFAULT_USER_ID)

    refused: list[str] = []
    for method, path, body in [
        ("PATCH", f"/api/tasks/{mine}", {"life_area_id": world["life_area_id"]}),
        ("POST", f"/api/tasks/{mine}/move", {"project_id": world["project_id"]}),
        ("POST", f"/api/projects/{my_project}/move", {"life_area_id": world["life_area_id"]}),
        ("PATCH", f"/api/projects/{my_project}", {"parent_project_id": world["project_id"]}),
        ("POST", "/api/tasks/reorder", {"day": world["day"], "task_ids": [world["task_id"]]}),
        (
            "POST",
            "/api/attachments/presign",
            {"task_id": world["task_id"], "filename": "a.txt", "size": 1},
        ),
        ("POST", "/api/life-areas/reorder", {"ids": [world["life_area_id"]]}),
        ("POST", "/api/blocks/templates/reorder", {"ids": [world["block_template"]]}),
        ("POST", "/api/routines/reorder", {"routine_ids": [world["routine_id"]]}),
    ]:
        response = client.request(method, path, json=body, headers=B)
        if response.status_code < 400 or response.status_code in {403, 409}:
            refused.append(f"{method} {path}: {response.status_code} {response.text[:200]}")

    assert refused == []
    assert _snapshot(session, DEFAULT_USER_ID) == before
    task = _ok(client.get(f"/api/tasks/{mine}", headers=B))
    assert task["life_area_id"] is None
    assert task["project_id"] is None


def test_each_user_sees_only_their_own_items(client: TestClient, world: dict[str, str]) -> None:
    _ok(client.post("/api/tasks", json={"title": "Bravo task"}, headers=B))

    theirs = [task["title"] for task in client.get("/api/tasks", headers=B).json()]
    mine = [task["title"] for task in client.get("/api/tasks").json()]

    assert theirs == ["Bravo task"]
    assert "Bravo task" not in mine
    assert f"{SECRET} task" in mine


# ---------- the session-level guarantees behind it


@pytest.fixture
def other_area(session: Session) -> LifeArea:
    area = LifeArea(title="A's area")
    session.add(area)
    session.commit()
    return area


def test_a_session_only_reads_its_own_users_rows(session: Session, other_area: LifeArea) -> None:
    area_id = other_area.id
    session.expunge_all()
    bind_user(session, "user_b")

    assert session.get(LifeArea, area_id) is None
    assert session.scalars(select(LifeArea)).all() == []
    everyone = session.scalars(select(LifeArea).execution_options(**ALL_TENANTS)).all()
    assert [area.id for area in everyone] == [area_id]


def test_bulk_updates_only_touch_the_users_rows(session: Session, other_area: LifeArea) -> None:
    area_id = other_area.id
    session.expunge_all()
    bind_user(session, "user_b")

    result = session.execute(update(LifeArea).values(title="Taken"))

    assert result.rowcount == 0  # type: ignore[attr-defined]
    bind_user(session, DEFAULT_USER_ID)
    session.expunge_all()
    area = session.get(LifeArea, area_id)
    assert area is not None
    assert area.title == "A's area"


def test_new_rows_get_the_sessions_user(session: Session) -> None:
    bind_user(session, "user_b")
    task = Task(title="Mine")
    session.add(task)
    session.flush()

    assert task.user_id == "user_b"


def test_a_row_cant_be_made_for_another_user(session: Session) -> None:
    session.add(Task(title="Planted", user_id="user_b"))

    with pytest.raises(NoTenantError):
        session.flush()


def test_a_row_cant_point_at_another_users_row(session: Session, other_area: LifeArea) -> None:
    area_id = other_area.id
    session.expunge_all()
    bind_user(session, "user_b")
    session.add(Task(title="Sneaky", life_area_id=area_id))

    with pytest.raises(NotFoundError, match="Life area not found"):
        session.flush()


def test_a_changed_key_cant_point_at_another_users_row(
    session: Session, other_area: LifeArea
) -> None:
    area_id = other_area.id
    session.expunge_all()
    bind_user(session, "user_b")
    project = Project(title="Mine")
    session.add(project)
    session.flush()

    project.life_area_id = area_id
    with pytest.raises(NotFoundError):
        session.flush()


def test_a_session_with_no_user_is_refused(session: Session) -> None:
    session.info.pop("user_id")

    with pytest.raises(NoTenantError):
        session.scalars(select(Task)).all()
    session.add(Task(title="Orphan"))
    with pytest.raises(NoTenantError):
        session.flush()


# ---------- deleting an account


def test_deleting_an_account_removes_every_row_of_that_user_only(
    client: TestClient, session: Session, world: dict[str, str]
) -> None:
    _ok(client.post("/api/life-areas", json={"title": "B's area"}, headers=B))
    trashed = _ok(client.post("/api/tasks", json={"title": "B's trashed"}, headers=B))["id"]
    _ok(client.delete(f"/api/tasks/{trashed}", headers=B))
    a_before = _snapshot(session, DEFAULT_USER_ID)

    assert client.delete("/api/account", headers=B).status_code == 204

    assert all(rows == [] for rows in _snapshot(session, "user_b").values())
    assert _snapshot(session, DEFAULT_USER_ID) == a_before

    assert client.delete("/api/account").status_code == 204
    assert all(rows == [] for rows in _snapshot(session, DEFAULT_USER_ID).values())


def test_deleting_an_account_removes_the_clerk_user_too(
    client: TestClient, session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    import urllib.error

    from app.services import account

    settings = get_settings().model_copy(
        update={"clerk_secret_key": "sk_test", "clerk_api_url": "https://clerk.test/v1"}
    )
    monkeypatch.setattr(account, "get_settings", lambda: settings)
    calls: list[tuple[str, str, str | None]] = []
    answer: dict[str, int] = {"code": 200}

    class _Response(io.BytesIO):
        def __enter__(self) -> _Response:
            return self

        def __exit__(self, *_: object) -> None:
            return None

    def urlopen(request: Any, timeout: float) -> _Response:
        calls.append((request.get_method(), request.full_url, request.get_header("Authorization")))
        if answer["code"] != 200:
            raise urllib.error.HTTPError(request.full_url, answer["code"], "no", {}, None)  # type: ignore[arg-type]
        return _Response(b"{}")

    monkeypatch.setattr(account.urllib.request, "urlopen", urlopen)
    _ok(client.post("/api/life-areas", json={"title": "Mine"}))

    assert client.delete("/api/account").status_code == 204
    assert calls == [("DELETE", "https://clerk.test/v1/users/dev_user_1", "Bearer sk_test")]

    answer["code"] = 404  # already gone from Clerk: a retry still succeeds
    assert client.delete("/api/account").status_code == 204

    answer["code"] = 500
    _ok(client.post("/api/life-areas", json={"title": "Again"}))
    response = client.delete("/api/account")
    assert response.status_code == 502
    assert "data is deleted" in response.json()["detail"]
    assert session.scalars(select(LifeArea)).all() == []
