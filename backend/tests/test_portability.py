import csv
import io
from datetime import date
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app import clock
from tests.factories import make_life_area, make_project
from tests.test_tenancy import world  # noqa: F401  (the fixture: one of everything)

B = {"X-Dev-User-Id": "user_b"}
TODAY = date(2026, 11, 18)


@pytest.fixture(autouse=True)
def _today(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(clock, "today", lambda: TODAY)


def _backup(client: TestClient, headers: dict[str, str] | None = None) -> dict[str, Any]:
    response = client.get("/api/export/json", headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


def _rows(backup: dict[str, Any]) -> dict[str, list[dict[str, Any]]]:
    return {name: rows for name, rows in backup["tables"].items() if rows}


# ---------- JSON backup


def test_the_json_backup_names_its_schema_version_and_holds_every_table(
    client: TestClient,
    world: dict[str, str],  # noqa: F811
) -> None:
    response = client.get("/api/export/json")

    assert response.headers["x-schema-version"] == "1"
    assert 'filename="evern-backup-2026-11-18.json"' in response.headers["content-disposition"]
    backup = response.json()
    assert backup["schema_version"] == 1
    tables = backup["tables"]
    assert "status_changes" not in tables  # undo history stays out
    for name in ("life_areas", "projects", "tasks", "subtasks", "task_tags", "events", "routines"):
        assert tables[name], name
    for name in ("routine_logs", "metrics", "metric_entries", "metric_targets", "attachments"):
        assert tables[name], name
    assert tables["settings"][0]["timezone"]
    assert all("user_id" not in row for rows in tables.values() for row in rows)
    assert all("search_vector" not in row for row in tables["tasks"])
    # The Trash is included.
    assert any(str(row["id"]) == world["trashed_task"] for row in tables["tasks"])


def test_replace_with_the_same_backup_restores_every_row_exactly(
    client: TestClient,
    world: dict[str, str],  # noqa: F811
) -> None:
    before = _backup(client)
    client.post("/api/tasks", json={"title": "Made after the backup"})

    response = client.post("/api/import/json", params={"mode": "replace"}, json=before)

    assert response.status_code == 200, response.text
    result = response.json()
    assert result["mode"] == "replace"
    assert result["skipped"] == 0
    assert result["imported"] == sum(len(rows) for rows in before["tables"].values())
    assert _rows(_backup(client)) == _rows(before)


def test_merge_adds_only_what_is_missing_so_a_second_import_changes_nothing(
    client: TestClient,
    world: dict[str, str],  # noqa: F811
) -> None:
    backup = _backup(client)
    first = client.post("/api/import/json", json=backup).json()

    assert first["mode"] == "merge"
    assert first["imported"] == 0
    assert _rows(_backup(client)) == _rows(backup)


def test_merge_brings_back_rows_deleted_since_the_backup(client: TestClient) -> None:
    task = client.post("/api/tasks", json={"title": "Call the bank"}).json()["id"]
    backup = _backup(client)
    client.delete(f"/api/tasks/{task}")
    client.delete(f"/api/trash/task/{task}")
    assert client.get("/api/tasks").json() == []

    result = client.post("/api/import/json", json=backup).json()

    assert result["imported"] == 1
    assert [row["title"] for row in client.get("/api/tasks").json()] == ["Call the bank"]


def test_a_backup_from_another_account_gets_new_ids_and_leaves_the_owner_alone(
    client: TestClient,
    world: dict[str, str],  # noqa: F811
) -> None:
    backup = _backup(client)

    result = client.post("/api/import/json", json=backup, headers=B).json()

    assert _rows(_backup(client)) == _rows(backup)  # A unchanged
    theirs = _backup(client, B)["tables"]
    assert {row["title"] for row in theirs["tasks"]} == {
        row["title"] for row in backup["tables"]["tasks"]
    }
    assert not {row["id"] for row in theirs["tasks"]} & {
        row["id"] for row in backup["tables"]["tasks"]
    }
    # The file's attachments point at A's files, so they stay out of B's account.
    assert theirs["attachments"] == []
    assert result["skipped"] >= 1


def test_rows_pointing_at_another_users_rows_are_skipped(
    client: TestClient,
    world: dict[str, str],  # noqa: F811
) -> None:
    before = _backup(client)
    sneaky = {
        "schema_version": 1,
        "tables": {
            "tasks": [
                {
                    "id": "0190a000-0000-7000-8000-000000000001",
                    "title": "Into A's area",
                    "life_area_id": world["life_area_id"],
                    "created_at": "2026-11-18T09:00:00",
                    "updated_at": "2026-11-18T09:00:00",
                },
                {
                    "id": "0190a000-0000-7000-8000-000000000002",
                    "title": "Mine",
                    "created_at": "2026-11-18T09:00:00",
                    "updated_at": "2026-11-18T09:00:00",
                },
            ],
            "task_tags": [
                {"task_id": "0190a000-0000-7000-8000-000000000002", "tag_id": world["tag_id"]}
            ],
        },
    }

    result = client.post("/api/import/json", json=sneaky, headers=B).json()

    assert (result["imported"], result["skipped"]) == (1, 2)
    assert [row["title"] for row in _backup(client, B)["tables"]["tasks"]] == ["Mine"]
    assert _rows(_backup(client)) == _rows(before)


@pytest.mark.parametrize(
    ("body", "message"),
    [
        ({"tables": {}}, "schema version"),
        ({"schema_version": 99, "tables": {}}, "schema version 99"),
        ({"schema_version": 1, "tables": {"users": []}}, "doesn't know"),
        ({"schema_version": 1, "tables": {"tasks": [{"title": 5}]}}, "unreadable"),
        ({"schema_version": 1, "tables": {"tasks": [{"colour": "x"}]}}, "no column"),
        ({"hello": "world"}, "isn't an Evern backup"),
    ],
)
def test_a_file_that_isnt_a_backup_is_refused(
    client: TestClient, body: dict[str, Any], message: str
) -> None:
    response = client.post("/api/import/json", json=body)

    assert response.status_code == 422
    assert message in response.json()["detail"]


def test_a_backup_that_breaks_a_rule_imports_nothing(client: TestClient) -> None:
    broken = {
        "schema_version": 1,
        "tables": {
            "life_areas": [
                {
                    "id": "0190a000-0000-7000-8000-0000000000a1",
                    "title": "Fine",
                    "color": "blue",
                    "created_at": "2026-11-18T09:00:00",
                    "updated_at": "2026-11-18T09:00:00",
                }
            ],
            "tasks": [
                {
                    "id": "0190a000-0000-7000-8000-0000000000a2",
                    "title": "Done without a date",
                    "status": "done",
                    "created_at": "2026-11-18T09:00:00",
                    "updated_at": "2026-11-18T09:00:00",
                }
            ],
        },
    }

    response = client.post("/api/import/json", params={"mode": "replace"}, json=broken)

    assert response.status_code == 422
    assert "nothing was imported" in response.json()["detail"]
    assert client.get("/api/life-areas").json() == []


# ---------- tasks CSV


def _csv_rows(text: str) -> list[dict[str, str]]:
    return list(csv.DictReader(io.StringIO(text.removeprefix("\ufeff"))))


def test_the_tasks_csv_lists_tasks_with_their_owners_and_tags(
    client: TestClient,
    world: dict[str, str],  # noqa: F811
) -> None:
    response = client.get("/api/export/tasks.csv")

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/csv")
    assert 'filename="evern-tasks-2026-11-18.csv"' in response.headers["content-disposition"]
    assert response.content.startswith(b"\xef\xbb\xbf")
    rows = {row["Title"]: row for row in _csv_rows(response.content.decode("utf-8"))}
    task = rows["Alphasecret task"]
    assert task["Project"] == "Alphasecret project"
    assert task["Area"] == "Alphasecret area"
    assert task["Section"] == "Alphasecret section"
    assert task["Tags"] == "Alphasecret-tag"
    assert task["Scheduled"] == "2026-11-18"
    assert rows["Alphasecret done"]["Status"] == "done"
    assert "Alphasecret trashed" not in rows


def _preview(client: TestClient, content: str, **body: Any) -> dict[str, Any]:
    response = client.post("/api/import/tasks.csv/preview", json={"content": content, **body})
    assert response.status_code == 200, response.text
    return response.json()


def test_the_preview_strips_the_bom_and_maps_a_generic_file(client: TestClient) -> None:
    content = (
        "\ufeffName,Due Date,Labels,Priority,Description,Done\n"
        + "".join(f"Task {n},2026-12-0{n},home; deep work,high,Notes {n},\n" for n in range(1, 8))
        + ",,,,,\n"
    )

    preview = _preview(client, content)

    assert preview["source"] == "generic"
    assert preview["headers"][0] == "Name"
    mapping = preview["mapping"]
    assert (mapping["title"], mapping["due_date"], mapping["tags"]) == (
        "Name",
        "Due Date",
        "Labels",
    )
    assert (mapping["notes"], mapping["status"], mapping["project"]) == (
        "Description",
        "Done",
        None,
    )
    assert preview["total"] == 7
    assert len(preview["rows"]) == 5
    first = preview["rows"][0]
    assert first["title"] == "Task 1"
    assert first["due_date"] == "2026-12-01"
    assert first["tags"] == ["home", "deep-work"]
    assert first["priority"] == "high"
    assert first["owner"] == "Inbox"
    assert preview["tag"] == "import-2026-11-18"


def test_todoist_files_skip_sections_and_read_their_priorities(client: TestClient) -> None:
    content = (
        "TYPE,CONTENT,DESCRIPTION,PRIORITY,INDENT,AUTHOR,RESPONSIBLE,DATE,DATE_LANG,TIMEZONE\n"
        "section,Errands,,1,1,,,,en,\n"
        "task,Call the bank,About the card,4,1,,,Nov 20,en,\n"
        "task,Water plants,,1,1,,,every day,en,\n"
    )

    preview = _preview(client, content)

    assert preview["source"] == "todoist"
    assert (preview["total"], preview["skipped"]) == (2, 1)
    bank, plants = preview["rows"]
    assert (bank["title"], bank["notes"], bank["priority"]) == (
        "Call the bank",
        "About the card",
        "high",
    )
    assert bank["due_date"] == "2026-11-20"
    assert plants["due_date"] is None
    assert plants["warnings"] == ["Couldn't read the due date 'every day'"]


def test_ticktick_files_skip_the_lines_above_the_header(
    client: TestClient, session: Session
) -> None:
    make_project(session, make_life_area(session, "Life"), "Groceries")
    content = (
        '"Date: 2026-11-18+0000"\n'
        '"Version: 7.1"\n'
        '"Status: \n0 Normal\n1 Completed\n2 Archived"\n'
        '"Folder Name","List Name","Title","Kind","Tags","Content","Start Date","Due Date",'
        '"Priority","Status","taskId"\n'
        '"","Groceries","Buy milk","TEXT","","2%","","2026-11-19T00:00:00+0000","5","0","1"\n'
        '"","Elsewhere","Old thing","TEXT","","","","","0","2","2"\n'
        '"","Groceries","A note","NOTE","","","","","0","0","3"\n'
    )

    preview = _preview(client, content)

    assert preview["source"] == "ticktick"
    assert preview["total"] == 2
    milk, old = preview["rows"]
    assert (milk["title"], milk["owner"], milk["priority"]) == ("Buy milk", "Groceries", "high")
    assert milk["notes"] == "2%"
    assert milk["due_date"] == "2026-11-19"
    assert old["status"] == "done"
    assert old["owner"] == "Inbox"
    assert "No open project or area named 'Elsewhere'" in old["warnings"][0]


def test_notion_date_ranges_read_their_start(client: TestClient) -> None:
    content = "Name,Date,Status\nPlan trip,November 18 2026 → November 20 2026,Not started\n"

    row = _preview(client, content)["rows"][0]

    assert (row["due_date"], row["status"]) == ("2026-11-18", "todo")


def test_import_adds_every_task_with_its_tags_in_one_go(
    client: TestClient, session: Session
) -> None:
    area = make_life_area(session, "Home")
    client.post("/api/tags", json={"name": "chores"})
    content = (
        "Title,Status,Priority,Due,Area,Tags,Estimate (min)\n"
        "Fix the tap,todo,medium,2026-11-20,home,Chores,30\n"
        "Paint the door,done,low,,,,\n"
        ",todo,,,,,\n"
    )

    response = client.post("/api/import/tasks.csv", json={"content": content, "tag_imported": True})

    assert response.status_code == 200, response.text
    assert response.json() == {"created": 2, "skipped": 1, "tag": "import-2026-11-18"}
    tasks = {task["title"]: task for task in client.get("/api/tasks").json()}
    tap = tasks["Fix the tap"]
    assert tap["life_area_id"] == area.id
    assert (tap["priority"], tap["due_date"], tap["estimate_minutes"]) == (
        "medium",
        "2026-11-20",
        30,
    )
    assert sorted(tag["name"] for tag in tap["tags"]) == ["chores", "import-2026-11-18"]
    assert tasks["Paint the door"]["status"] == "done"
    tags = [tag["name"] for tag in client.get("/api/tags").json()]
    assert tags.count("chores") == 1


def test_a_chosen_mapping_wins_and_a_missing_column_imports_nothing(client: TestClient) -> None:
    content = "What,When\nRead a book,2026-11-25\n"

    bad = client.post(
        "/api/import/tasks.csv", json={"content": content, "mapping": {"title": "Nope"}}
    )
    assert bad.status_code == 422
    assert client.get("/api/tasks").json() == []

    good = client.post(
        "/api/import/tasks.csv",
        json={"content": content, "mapping": {"title": "What", "scheduled_date": "When"}},
    )
    assert good.json()["created"] == 1
    (task,) = client.get("/api/tasks").json()
    assert (task["title"], task["scheduled_date"]) == ("Read a book", "2026-11-25")


def test_a_file_without_a_title_column_asks_for_one(client: TestClient) -> None:
    content = "a,b\n1,2\n"
    preview = _preview(client, content)

    assert preview["headers"] == ["a", "b"]
    assert (preview["mapping"]["title"], preview["total"], preview["rows"]) == (None, 0, [])
    response = client.post("/api/import/tasks.csv", json={"content": content})
    assert response.status_code == 422
    assert "Choose the column" in response.json()["detail"]


def test_the_tasks_csv_imports_back_into_the_same_places(
    client: TestClient,
    world: dict[str, str],  # noqa: F811
) -> None:
    exported = client.get("/api/export/tasks.csv").content.decode("utf-8")

    preview = _preview(client, exported)
    assert preview["source"] == "evern"
    client.post("/api/import/tasks.csv", json={"content": exported})

    copies = [
        task
        for task in client.get("/api/tasks", params={"include_cancelled": True}).json()
        if task["title"] == "Alphasecret task"
    ]
    assert len(copies) == 2
    assert {str(task["project_id"]) for task in copies} == {world["project_id"]}
