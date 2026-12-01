"""Blocks (slice 2): a block's days. Schedules expand onto days, a day is stored once
touched, tasks and events go in (same day only, one block at a time), the block shifts
within its day and its tasks follow, and blocks never roll over."""

from datetime import date, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app import clock
from tests.factories import make_life_area

TODAY = date(2026, 11, 18)  # a Wednesday
JSON = dict[str, Any]


@pytest.fixture(autouse=True)
def pinned_today(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(clock, "today", lambda: TODAY)


def _ok(response: Any, code: int = 200) -> Any:
    assert response.status_code == code, response.text
    return response.json() if code != 204 else None


def _step(client: TestClient, title: str, minutes: int) -> JSON:
    body = {"title": title, "default_minutes": minutes}
    return _ok(client.post("/api/blocks/steps", json=body), 201)


def _template(client: TestClient, title: str, *items: JSON) -> JSON:
    template = _ok(client.post("/api/blocks/templates", json={"title": title}), 201)
    for item in items:
        template = _ok(client.post(f"/api/blocks/templates/{template['id']}/items", json=item), 201)
    return template


def _schedule(client: TestClient, template: JSON, **fields: Any) -> JSON:
    body = {"block_template_id": template["id"], "starts_on": TODAY.isoformat(), **fields}
    return _ok(client.post("/api/blocks/schedules", json=body), 201)


def _task(client: TestClient, title: str = "Write", **fields: Any) -> JSON:
    return _ok(client.post("/api/tasks", json={"title": title, **fields}), 201)


def _day(client: TestClient, schedule: JSON, day: date = TODAY) -> JSON:
    return _ok(client.get(f"/api/blocks/days/{schedule['id']}/{day.isoformat()}"))


def _attach(client: TestClient, schedule: JSON, day: date = TODAY, **body: Any) -> Any:
    return client.post(f"/api/blocks/days/{schedule['id']}/{day.isoformat()}/attach", json=body)


def _learning(client: TestClient, **schedule: Any) -> tuple[JSON, JSON]:
    """Focus slot 25m, Recall 5m, Diffuse 5m, starting at 09:00 by default."""
    recall = _step(client, "Recall", 5)
    diffuse = _step(client, "Diffuse mode", 5)
    template = _template(
        client,
        "Learning block",
        {"kind": "task_slot", "slot_label": "Focus", "duration_minutes": 25},
        {"kind": "block_step", "block_step_id": recall["id"]},
        {"kind": "block_step", "block_step_id": diffuse["id"]},
    )
    fields = {"start_time": "09:00", **schedule}
    return template, _schedule(client, template, **fields)


def _times(day: JSON) -> list[tuple[str | None, str | None]]:
    return [(item["start_time"], item["end_time"]) for item in day["items"]]


# ---------- Reading ----------


def test_a_scheduled_block_is_on_its_day_with_items_laid_out_from_its_start(
    client: TestClient,
) -> None:
    _, schedule = _learning(client)

    day = _day(client, schedule)

    assert day["instance_id"] is None
    assert [item["title"] for item in day["items"]] == ["Focus", "Recall", "Diffuse mode"]
    assert _times(day) == [
        ("09:00:00", "09:25:00"),
        ("09:25:00", "09:30:00"),
        ("09:30:00", "09:35:00"),
    ]
    assert (day["start_time"], day["end_time"], day["total_minutes"]) == (
        "09:00:00",
        "09:35:00",
        35,
    )
    assert (day["done"], day["total"]) == (0, 2)


def test_child_blocks_are_flattened_under_their_title(client: TestClient) -> None:
    learning, _ = _learning(client)
    parent = _template(
        client,
        "Morning deep work",
        {"kind": "child_block", "child_block_template_id": learning["id"]},
        {"kind": "child_block", "child_block_template_id": learning["id"]},
    )
    schedule = _schedule(client, parent, start_time="08:00")

    day = _day(client, schedule)

    assert len(day["items"]) == 6
    assert {item["group"] for item in day["items"]} == {"Learning block"}
    assert day["end_time"] == "09:10:00"


def test_the_week_board_and_home_show_the_days_blocks(client: TestClient) -> None:
    _, schedule = _learning(client, rrule="FREQ=DAILY")

    week = _ok(client.get("/api/week", params={"start": TODAY.isoformat()}))
    home = _ok(client.get("/api/home"))

    by_day = {day["day"]: day["blocks"] for day in week["days"]}
    assert by_day["2026-11-16"] == []  # before the schedule starts
    assert [b["schedule_id"] for b in by_day[TODAY.isoformat()]] == [schedule["id"]]
    assert len(by_day["2026-11-22"]) == 1
    assert [b["schedule_id"] for b in home["blocks"]] == [schedule["id"]]


def test_a_board_filtered_to_an_area_with_nothing_in_blocks_or_without_blocks_has_none(
    client: TestClient, session: Any
) -> None:
    _learning(client)
    area = make_life_area(session)

    filtered = _ok(client.get("/api/week", params={"life_area_id": str(area.id)}))
    no_blocks = _ok(client.get("/api/days", params={"include_blocks": "false"}))

    assert all(day["blocks"] == [] for day in filtered["days"])
    assert all(day["blocks"] == [] for day in no_blocks["days"])


def test_paused_days_and_archived_blocks_have_no_block(client: TestClient) -> None:
    template, schedule = _learning(client, rrule="FREQ=DAILY")
    _ok(client.post(f"/api/blocks/schedules/{schedule['id']}/pause"))
    assert _ok(client.get("/api/blocks/days")) == []

    _ok(client.post(f"/api/blocks/schedules/{schedule['id']}/resume"))
    assert len(_ok(client.get("/api/blocks/days"))) == 1

    _ok(client.post(f"/api/blocks/templates/{template['id']}/archive"))
    assert _ok(client.get("/api/blocks/days")) == []


def test_a_day_off_the_schedule_is_not_found(client: TestClient) -> None:
    _, schedule = _learning(client)
    response = client.get(f"/api/blocks/days/{schedule['id']}/{TODAY + timedelta(days=1)}")
    assert response.status_code == 404


def test_blocks_are_ordered_by_start_time_untimed_first(client: TestClient) -> None:
    later = _template(client, "Later")
    earlier = _template(client, "Earlier")
    untimed = _template(client, "Any time")
    _schedule(client, later, start_time="14:00")
    _schedule(client, earlier, start_time="08:00")
    _schedule(client, untimed)

    titles = [b["title"] for b in _ok(client.get("/api/blocks/days"))]

    assert titles == ["Any time", "Earlier", "Later"]


# ---------- Filling slots ----------


def test_filling_a_slot_stores_the_day_and_schedules_the_task_in_it(client: TestClient) -> None:
    _, schedule = _learning(client)
    task = _task(client)  # in the Inbox: unscheduled

    day = _ok(_attach(client, schedule, task_id=task["id"], position=0))

    assert day["instance_id"] is not None
    slot = day["items"][0]
    assert (slot["kind"], slot["task"]["id"], slot["title"]) == ("task_slot", task["id"], "Write")
    stored = _ok(client.get(f"/api/tasks/{task['id']}"))
    assert stored["scheduled_date"] == TODAY.isoformat()
    assert (stored["scheduled_time"], stored["scheduled_end_time"]) == ("09:00:00", "09:25:00")


def test_a_stored_day_keeps_its_items_when_the_template_changes(client: TestClient) -> None:
    template, schedule = _learning(client)
    _ok(_attach(client, schedule, task_id=_task(client)["id"], position=0))

    extra = _step(client, "Review", 10)
    _ok(
        client.post(
            f"/api/blocks/templates/{template['id']}/items",
            json={"kind": "block_step", "block_step_id": extra["id"]},
        ),
        201,
    )

    assert len(_day(client, schedule)["items"]) == 3


def test_a_task_from_another_day_cant_go_in(client: TestClient) -> None:
    _, schedule = _learning(client)
    tomorrow = _task(client, scheduled_date=(TODAY + timedelta(days=1)).isoformat())
    done = _task(client, "Done already")
    _ok(client.post(f"/api/tasks/{done['id']}/complete"))

    assert _attach(client, schedule, task_id=tomorrow["id"]).status_code == 422
    assert _attach(client, schedule, task_id=done["id"]).status_code == 422


def test_only_a_task_slot_takes_a_task(client: TestClient) -> None:
    _, schedule = _learning(client)
    response = _attach(client, schedule, task_id=_task(client)["id"], position=1)
    assert response.status_code == 422


def test_a_task_is_in_one_block_at_a_time_unless_moved(client: TestClient) -> None:
    _, first = _learning(client)
    other = _template(client, "Admin", {"kind": "task_slot"})
    second = _schedule(client, other, start_time="13:00")
    task = _task(client)
    _ok(_attach(client, first, task_id=task["id"], position=0))

    refused = _attach(client, second, task_id=task["id"], position=0)
    assert refused.status_code == 409
    assert "Learning block" in refused.json()["detail"]

    moved = _ok(_attach(client, second, task_id=task["id"], position=0, move=True))
    assert moved["items"][0]["task"]["id"] == task["id"]
    assert _day(client, first)["items"][0]["task"] is None
    assert _ok(client.get(f"/api/tasks/{task['id']}"))["scheduled_time"] == "13:00:00"


def test_a_task_added_without_a_slot_goes_at_the_end(client: TestClient) -> None:
    _, schedule = _learning(client)
    task = _task(client, scheduled_date=TODAY.isoformat())

    day = _ok(_attach(client, schedule, task_id=task["id"]))

    assert day["items"][-1]["kind"] == "task"
    assert day["items"][-1]["start_time"] == "09:35:00"


def test_detaching_empties_the_slot_and_drops_the_blocks_times(client: TestClient) -> None:
    _, schedule = _learning(client)
    task = _task(client)
    _ok(_attach(client, schedule, task_id=task["id"], position=0))

    day = _ok(client.post(f"/api/blocks/days/{schedule['id']}/{TODAY}/items/0/detach"))

    assert day["items"][0]["kind"] == "task_slot"
    assert day["items"][0]["task"] is None
    stored = _ok(client.get(f"/api/tasks/{task['id']}"))
    assert (stored["scheduled_date"], stored["scheduled_time"]) == (TODAY.isoformat(), None)


def test_eligible_lists_open_tasks_unscheduled_or_on_the_day(client: TestClient) -> None:
    _, schedule = _learning(client)
    today = _task(client, "Today", scheduled_date=TODAY.isoformat())
    inbox = _task(client, "Inbox")
    _task(client, "Tomorrow", scheduled_date=(TODAY + timedelta(days=1)).isoformat())
    _ok(_attach(client, schedule, task_id=today["id"], position=0))

    found = _ok(client.get("/api/blocks/eligible", params={"day": TODAY.isoformat()}))

    titles = [(row["task"]["title"], row["current_block"]) for row in found["tasks"]]
    assert titles[0][0] == "Today"
    assert titles[0][1]["schedule_id"] == schedule["id"]
    assert ("Inbox", None) in titles
    assert all(title != "Tomorrow" for title, _ in titles)
    assert inbox["id"] in [row["task"]["id"] for row in found["tasks"]]


# ---------- Time ----------


def test_shifting_the_block_moves_its_tasks_within_the_day(client: TestClient) -> None:
    _, schedule = _learning(client)
    task = _task(client)
    _ok(_attach(client, schedule, task_id=task["id"], position=0))

    day = _ok(
        client.patch(f"/api/blocks/days/{schedule['id']}/{TODAY}", json={"start_time": "10:30"})
    )

    assert (day["start_time"], day["schedule_start_time"]) == ("10:30:00", "09:00:00")
    stored = _ok(client.get(f"/api/tasks/{task['id']}"))
    assert (stored["scheduled_time"], stored["scheduled_end_time"]) == ("10:30:00", "10:55:00")
    # Another day of the schedule keeps its own time.

    back = _ok(
        client.patch(f"/api/blocks/days/{schedule['id']}/{TODAY}", json={"start_time": None})
    )
    assert back["start_time"] == "09:00:00"


def test_shifting_moves_only_that_occurrence_of_a_recurring_task(client: TestClient) -> None:
    recurring = _ok(
        client.post(
            "/api/task-templates",
            json={"title": "Flashcards", "rrule": "FREQ=DAILY", "starts_on": TODAY.isoformat()},
        ),
        201,
    )
    template = _template(
        client,
        "Study",
        {"kind": "task_template", "task_template_id": recurring["id"], "duration_minutes": 20},
    )
    schedule = _schedule(client, template, start_time="07:00", rrule="FREQ=DAILY")
    week = _ok(client.get("/api/week", params={"start": TODAY.isoformat()}))
    tomorrow = TODAY + timedelta(days=1)
    by_day = {day["day"]: day["blocks"][0] for day in week["days"] if day["blocks"]}
    assert by_day[TODAY.isoformat()]["items"][0]["task"]["title"] == "Flashcards"

    _ok(client.patch(f"/api/blocks/days/{schedule['id']}/{TODAY}", json={"start_time": "08:00"}))

    today_task = _day(client, schedule)["items"][0]["task"]
    tomorrow_task = _day(client, schedule, tomorrow)["items"][0]["task"]
    assert today_task["scheduled_time"] == "08:00:00"
    assert tomorrow_task["scheduled_time"] is None
    assert today_task["id"] != tomorrow_task["id"]


def test_a_fixed_time_event_keeps_its_time_and_the_block_spans_it(
    client: TestClient, session: Any
) -> None:
    area = make_life_area(session)
    standup = _ok(
        client.post(
            "/api/events",
            json={
                "title": "Standup",
                "start_date": TODAY.isoformat(),
                "start_time": "09:30",
                "end_time": "09:45",
                "rrule": "FREQ=DAILY",
                "life_area_id": area.id,
            },
        ),
        201,
    )
    step = _step(client, "Plan", 15)
    template = _template(
        client,
        "Morning",
        {"kind": "block_step", "block_step_id": step["id"]},
        {"kind": "event_series", "event_id": standup["id"]},
        {"kind": "block_step", "block_step_id": step["id"]},
    )
    schedule = _schedule(client, template, start_time="09:00")

    day = _day(client, schedule)

    assert _times(day) == [
        ("09:00:00", "09:15:00"),
        ("09:30:00", "09:45:00"),
        ("09:45:00", "10:00:00"),
    ]
    assert day["items"][1]["fixed_time"] is True
    assert (day["start_time"], day["end_time"]) == ("09:00:00", "10:00:00")


def test_cancelling_a_day_hides_it_unless_cancelled_are_shown(client: TestClient) -> None:
    _, schedule = _learning(client)

    day = _ok(
        client.patch(f"/api/blocks/days/{schedule['id']}/{TODAY}", json={"is_cancelled": True})
    )

    assert day["is_cancelled"] is True
    assert _ok(client.get("/api/blocks/days")) == []
    assert len(_ok(client.get("/api/blocks/days", params={"include_cancelled": "true"}))) == 1


# ---------- Checking off ----------


def test_checking_a_step_off_stores_it(client: TestClient) -> None:
    _, schedule = _learning(client)

    change = _ok(
        client.patch(f"/api/blocks/days/{schedule['id']}/{TODAY}/items/1", json={"status": "done"})
    )

    assert change["block_day"]["items"][1]["status"] == "done"
    assert (change["block_day"]["done"], change["block_day"]["total"]) == (1, 2)


def test_checking_a_task_off_completes_it_and_can_be_undone(client: TestClient) -> None:
    _, schedule = _learning(client)
    task = _task(client)
    _ok(_attach(client, schedule, task_id=task["id"], position=0))

    change = _ok(
        client.patch(f"/api/blocks/days/{schedule['id']}/{TODAY}/items/0", json={"status": "done"})
    )

    assert change["block_day"]["items"][0]["status"] == "done"
    assert _ok(client.get(f"/api/tasks/{task['id']}"))["status"] == "done"
    _ok(client.post(f"/api/undo/{change['batch_id']}"))
    assert _ok(client.get(f"/api/tasks/{task['id']}"))["status"] == "todo"


def test_a_slot_cant_be_checked_off(client: TestClient) -> None:
    _, schedule = _learning(client)
    response = client.patch(
        f"/api/blocks/days/{schedule['id']}/{TODAY}/items/0", json={"status": "done"}
    )
    assert response.status_code == 422


# ---------- Time spent ----------


def _item(schedule: JSON, position: int) -> str:
    return f"/api/blocks/days/{schedule['id']}/{TODAY}/items/{position}"


def test_time_spent_adds_up_and_stores_the_day(client: TestClient) -> None:
    _, schedule = _learning(client)
    assert _day(client, schedule)["items"][1]["actual_seconds"] == 0

    _ok(client.patch(_item(schedule, 1), json={"add_seconds": 90}))
    change = _ok(client.patch(_item(schedule, 1), json={"add_seconds": 30}))

    day = change["block_day"]
    assert day["instance_id"] is not None
    assert day["items"][1]["actual_seconds"] == 120
    assert day["items"][1]["status"] == "todo"
    assert change["batch_id"] is None


def test_time_and_status_go_together_with_the_time_recorded_first(client: TestClient) -> None:
    _, schedule = _learning(client)
    task = _task(client)
    _ok(_attach(client, schedule, task_id=task["id"], position=0))

    change = _ok(client.patch(_item(schedule, 0), json={"add_seconds": 1500, "status": "done"}))

    item = change["block_day"]["items"][0]
    assert (item["actual_seconds"], item["status"]) == (1500, "done")
    assert change["batch_id"] is not None
    _ok(client.post(f"/api/undo/{change['batch_id']}"))
    # Undo reopens the task; the time spent stays.
    undone = _day(client, schedule)["items"][0]
    assert (undone["actual_seconds"], undone["status"]) == (1500, "todo")


def test_an_empty_slot_takes_no_time(client: TestClient) -> None:
    _, schedule = _learning(client)
    response = client.patch(_item(schedule, 0), json={"add_seconds": 60})
    assert response.status_code == 422
    assert _day(client, schedule)["instance_id"] is None


@pytest.mark.parametrize("body", [{}, {"add_seconds": 0}, {"add_seconds": None}, {"status": None}])
def test_an_item_update_needs_a_status_or_positive_seconds(client: TestClient, body: JSON) -> None:
    _, schedule = _learning(client)
    assert client.patch(_item(schedule, 1), json=body).status_code == 422


# ---------- Leaving the day ----------


def test_moving_a_task_to_another_day_takes_it_out_of_the_block(client: TestClient) -> None:
    _, schedule = _learning(client)
    task = _task(client)
    _ok(_attach(client, schedule, task_id=task["id"], position=0))

    tomorrow = (TODAY + timedelta(days=1)).isoformat()
    _ok(client.patch(f"/api/tasks/{task['id']}", json={"scheduled_date": tomorrow}))

    assert _day(client, schedule)["items"][0]["task"] is None
    assert _ok(client.get(f"/api/tasks/{task['id']}"))["scheduled_time"] is None


def test_blocks_never_roll_over_and_leave_a_ghost(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    _, schedule = _learning(client)
    task = _task(client)
    _ok(_attach(client, schedule, task_id=task["id"], position=0))

    tomorrow = TODAY + timedelta(days=1)
    monkeypatch.setattr(clock, "today", lambda: tomorrow)
    _ok(client.get("/api/home"))

    ghost = _day(client, schedule, TODAY)["items"][0]
    assert (ghost["task"], ghost["rolled_out"], ghost["title"]) == (None, True, "Write")
    stored = _ok(client.get(f"/api/tasks/{task['id']}"))
    assert (stored["scheduled_date"], stored["scheduled_time"]) == (tomorrow.isoformat(), None)


# ---------- Moving unfinished tasks to today ----------


def test_move_unfinished_takes_open_tasks_out_of_an_ended_block(client: TestClient) -> None:
    _, schedule = _learning(client)
    task = _task(client, "Essay", scheduled_date=TODAY.isoformat())
    _ok(_attach(client, schedule, task_id=task["id"]))
    assert _ok(client.get(f"/api/tasks/{task['id']}"))["scheduled_time"] is not None

    result = _ok(
        client.post(f"/api/blocks/days/{schedule['id']}/{TODAY.isoformat()}/move-unfinished")
    )

    assert result["moved"] == 1
    ghosts = [item["title"] for item in result["block_day"]["items"] if item["rolled_out"]]
    assert ghosts == ["Essay"]
    moved = _ok(client.get(f"/api/tasks/{task['id']}"))
    assert (moved["scheduled_date"], moved["scheduled_time"]) == (TODAY.isoformat(), None)

    again = _ok(
        client.post(f"/api/blocks/days/{schedule['id']}/{TODAY.isoformat()}/move-unfinished")
    )
    assert again["moved"] == 0


def test_move_unfinished_brings_a_past_days_tasks_to_today(client: TestClient) -> None:
    yesterday = TODAY - timedelta(days=1)
    _, schedule = _learning(client, starts_on=yesterday.isoformat())
    task = _task(client, "Read", scheduled_date=yesterday.isoformat())
    _ok(_attach(client, schedule, yesterday, task_id=task["id"]))

    result = _ok(
        client.post(f"/api/blocks/days/{schedule['id']}/{yesterday.isoformat()}/move-unfinished")
    )

    assert result["moved"] == 1
    assert _ok(client.get(f"/api/tasks/{task['id']}"))["scheduled_date"] == TODAY.isoformat()


def test_move_unfinished_refuses_a_day_still_to_come(client: TestClient) -> None:
    _, schedule = _learning(client)
    tomorrow = (TODAY + timedelta(days=1)).isoformat()

    response = client.post(f"/api/blocks/days/{schedule['id']}/{tomorrow}/move-unfinished")

    assert response.status_code == 422
