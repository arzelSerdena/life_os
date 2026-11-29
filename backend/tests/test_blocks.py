"""Blocks (slice 1): named durations, reusable steps, templates with one level of child
blocks, and the schedules that put templates on days."""

from datetime import date, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app import clock
from app.models import BlockPause, BlockSchedule, BlockTemplate, BlockTemplateItem
from tests.factories import make_life_area

TODAY = date(2026, 11, 18)  # a Wednesday
JSON = dict[str, Any]


@pytest.fixture(autouse=True)
def pinned_today(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(clock, "today", lambda: TODAY)


def _ok(response: Any, code: int = 200) -> Any:
    assert response.status_code == code, response.text
    return response.json() if code != 204 else None


def _preset(client: TestClient, name: str = "Deep focus", minutes: int = 50) -> JSON:
    return _ok(client.post("/api/blocks/durations", json={"name": name, "minutes": minutes}), 201)


def _step(client: TestClient, title: str = "Recall", **fields: Any) -> JSON:
    return _ok(client.post("/api/blocks/steps", json={"title": title, **fields}), 201)


def _template(client: TestClient, title: str = "Learning block") -> JSON:
    return _ok(client.post("/api/blocks/templates", json={"title": title}), 201)


def _add(client: TestClient, template: JSON, **item: Any) -> Any:
    return client.post(f"/api/blocks/templates/{template['id']}/items", json=item)


def _added(client: TestClient, template: JSON, **item: Any) -> JSON:
    return _ok(_add(client, template, **item), 201)


def _schedule(client: TestClient, template: JSON, **fields: Any) -> JSON:
    body = {"block_template_id": template["id"], **fields}
    return _ok(client.post("/api/blocks/schedules", json=body), 201)


def _undo(client: TestClient, batch_id: str) -> None:
    _ok(client.post(f"/api/undo/{batch_id}"))


# ---------- Named durations ----------


def test_named_durations_are_listed_in_order_and_reordered(client: TestClient) -> None:
    deep = _preset(client, "Deep focus", 50)
    learning = _preset(client, "Learning focus mode", 25)

    reordered = _ok(client.post("/api/blocks/durations/reorder", json={"ids": [learning["id"]]}))

    assert [p["name"] for p in reordered] == ["Learning focus mode", "Deep focus"]
    assert deep["minutes"] == 50


@pytest.mark.parametrize("minutes", [0, 1441])
def test_a_named_duration_lasts_a_minute_to_a_day(client: TestClient, minutes: int) -> None:
    response = client.post("/api/blocks/durations", json={"name": "Odd", "minutes": minutes})
    assert response.status_code == 422


def test_archiving_a_named_duration_hides_it_and_can_be_undone(client: TestClient) -> None:
    preset = _preset(client)

    change = _ok(client.post(f"/api/blocks/durations/{preset['id']}/archive"))
    assert change["duration_preset"]["archived_at"] is not None
    assert _ok(client.get("/api/blocks/durations")) == []
    assert len(_ok(client.get("/api/blocks/durations?include_archived=true"))) == 1

    _undo(client, change["batch_id"])
    assert [p["id"] for p in _ok(client.get("/api/blocks/durations"))] == [preset["id"]]


def test_deleting_a_named_duration_clears_it_from_steps(client: TestClient) -> None:
    preset = _preset(client)
    step = _step(client, duration_preset_id=preset["id"])

    _ok(client.delete(f"/api/blocks/durations/{preset['id']}"), 204)

    (read,) = _ok(client.get("/api/blocks/steps"))
    assert read["id"] == step["id"]
    assert read["duration_preset_id"] is None
    assert read["minutes"] is None


# ---------- Block steps ----------


def test_a_step_takes_its_length_from_minutes_or_a_named_duration(client: TestClient) -> None:
    preset = _preset(client, "Learning focus mode", 25)

    by_minutes = _step(client, "Recall", default_minutes=5)
    by_preset = _step(client, "Learn", duration_preset_id=preset["id"])
    untimed = _step(client, "Tidy desk")

    assert (by_minutes["minutes"], by_minutes["duration_label"]) == (5, None)
    assert (by_preset["minutes"], by_preset["duration_label"]) == (25, "Learning focus mode")
    assert untimed["minutes"] is None


def test_a_step_takes_one_kind_of_length(client: TestClient) -> None:
    preset = _preset(client)
    response = client.post(
        "/api/blocks/steps",
        json={"title": "Recall", "default_minutes": 5, "duration_preset_id": preset["id"]},
    )
    assert response.status_code == 422


def test_setting_a_named_duration_on_a_step_clears_its_minutes(client: TestClient) -> None:
    preset = _preset(client, "Short", 10)
    step = _step(client, default_minutes=5)

    updated = _ok(
        client.patch(f"/api/blocks/steps/{step['id']}", json={"duration_preset_id": preset["id"]})
    )
    assert (updated["default_minutes"], updated["minutes"]) == (None, 10)

    updated = _ok(client.patch(f"/api/blocks/steps/{step['id']}", json={"default_minutes": 7}))
    assert (updated["duration_preset_id"], updated["minutes"]) == (None, 7)


def test_an_archived_named_duration_cant_be_given_to_a_step(client: TestClient) -> None:
    preset = _preset(client)
    client.post(f"/api/blocks/durations/{preset['id']}/archive")

    response = client.post(
        "/api/blocks/steps", json={"title": "Recall", "duration_preset_id": preset["id"]}
    )
    assert response.status_code == 409


def test_a_step_in_use_cant_be_deleted_but_can_be_archived(client: TestClient) -> None:
    step = _step(client)
    template = _template(client, "Learning block")
    _added(client, template, kind="block_step", block_step_id=step["id"])

    response = client.delete(f"/api/blocks/steps/{step['id']}")
    assert response.status_code == 409
    assert '"Learning block"' in response.json()["detail"]
    assert _ok(client.get("/api/blocks/steps"))[0]["template_count"] == 1

    change = _ok(client.post(f"/api/blocks/steps/{step['id']}/archive"))
    item = _ok(client.get(f"/api/blocks/templates/{template['id']}"))["items"][0]
    assert item["target_archived"] is True

    _undo(client, change["batch_id"])
    assert _ok(client.get("/api/blocks/steps"))[0]["archived_at"] is None


def test_an_unused_step_can_be_deleted(client: TestClient) -> None:
    step = _step(client)
    _ok(client.delete(f"/api/blocks/steps/{step['id']}"), 204)
    assert _ok(client.get("/api/blocks/steps?include_archived=true")) == []


# ---------- Templates and lengths ----------


def test_an_item_length_resolves_from_the_item_then_the_step(client: TestClient) -> None:
    """Its own minutes, its named duration, the step's minutes, the step's named duration."""
    focus = _preset(client, "Learning focus mode", 25)
    deep = _preset(client, "Deep focus", 50)
    timed_step = _step(client, "Recall", default_minutes=5)
    preset_step = _step(client, "Learn", duration_preset_id=focus["id"])
    template = _template(client)

    _added(client, template, kind="block_step", block_step_id=timed_step["id"])
    _added(client, template, kind="block_step", block_step_id=preset_step["id"])
    _added(
        client,
        template,
        kind="block_step",
        block_step_id=timed_step["id"],
        duration_preset_id=deep["id"],
    )
    read = _added(
        client, template, kind="block_step", block_step_id=preset_step["id"], duration_minutes=15
    )

    lengths = [(item["minutes"], item["duration_label"]) for item in read["items"]]
    assert lengths == [(5, None), (25, "Learning focus mode"), (50, "Deep focus"), (15, None)]
    assert read["total_minutes"] == 95


def test_lengths_follow_named_duration_and_step_edits(client: TestClient) -> None:
    focus = _preset(client, "Learning focus mode", 25)
    step = _step(client, "Learn", duration_preset_id=focus["id"])
    template = _template(client)
    _added(client, template, kind="block_step", block_step_id=step["id"])

    client.patch(f"/api/blocks/durations/{focus['id']}", json={"minutes": 30})
    client.patch(f"/api/blocks/steps/{step['id']}", json={"title": "Learn Python"})

    read = _ok(client.get(f"/api/blocks/templates/{template['id']}"))
    assert (read["items"][0]["title"], read["items"][0]["minutes"]) == ("Learn Python", 30)
    assert read["total_minutes"] == 30


def test_slots_take_a_label_and_a_length(client: TestClient) -> None:
    focus = _preset(client, "Learning focus mode", 25)
    template = _template(client)

    _added(client, template, kind="task_slot", duration_preset_id=focus["id"])
    read = _added(client, template, kind="event_slot", slot_label="Standup", duration_minutes=15)

    assert [(i["title"], i["minutes"]) for i in read["items"]] == [
        ("Task slot", 25),
        ("Standup", 15),
    ]


@pytest.mark.parametrize(
    "item",
    [
        {"kind": "block_step"},
        {"kind": "task_slot", "block_step_id": 1},
        {"kind": "block_step", "block_step_id": 1, "slot_label": "Nope"},
        {"kind": "child_block", "child_block_template_id": 1, "duration_minutes": 5},
        {"kind": "task_slot", "duration_minutes": 5, "duration_preset_id": 1},
        {"kind": "task_slot", "duration_minutes": 0},
    ],
)
def test_an_item_must_match_its_kind(client: TestClient, item: JSON) -> None:
    _step(client)
    template = _template(client)
    assert _add(client, template, **item).status_code == 422


def test_an_item_on_a_missing_step_is_refused(client: TestClient) -> None:
    template = _template(client)
    assert _add(client, template, kind="block_step", block_step_id=99).status_code == 422


def test_items_are_reordered_removed_and_updated(client: TestClient) -> None:
    template = _template(client)
    first = _added(client, template, kind="task_slot", slot_label="First")["items"][0]
    second = _added(client, template, kind="task_slot", slot_label="Second")["items"][1]

    read = _ok(
        client.post(
            f"/api/blocks/templates/{template['id']}/items/reorder",
            json={"item_ids": [second["id"]]},
        )
    )
    assert [i["title"] for i in read["items"]] == ["Second", "First"]

    read = _ok(
        client.patch(f"/api/blocks/templates/items/{first['id']}", json={"slot_label": "Renamed"})
    )
    assert [i["title"] for i in read["items"]] == ["Second", "Renamed"]

    read = _ok(client.delete(f"/api/blocks/templates/items/{second['id']}"))
    assert [i["title"] for i in read["items"]] == ["Renamed"]


def test_a_reorder_only_takes_the_templates_own_items(client: TestClient) -> None:
    template = _template(client)
    other = _template(client, "Other")
    item = _added(client, other, kind="task_slot")["items"][0]

    response = client.post(
        f"/api/blocks/templates/{template['id']}/items/reorder", json={"item_ids": [item["id"]]}
    )
    assert response.status_code == 422


def test_templates_are_reordered_and_updated(client: TestClient) -> None:
    morning = _template(client, "Morning")
    evening = _template(client, "Evening")

    reordered = _ok(client.post("/api/blocks/templates/reorder", json={"ids": [evening["id"]]}))
    assert [t["title"] for t in reordered] == ["Evening", "Morning"]

    updated = _ok(
        client.patch(
            f"/api/blocks/templates/{morning['id']}",
            json={"title": "Morning deep work"},
        )
    )
    assert updated["title"] == "Morning deep work"
    assert "notes" not in updated
    assert (
        client.patch(f"/api/blocks/templates/{morning['id']}", json={"notes": "x"}).status_code
        == 422
    )
    assert (
        client.patch(f"/api/blocks/templates/{morning['id']}", json={"title": None}).status_code
        == 422
    )


# ---------- Nesting ----------


def _learning_block(client: TestClient) -> JSON:
    focus = _preset(client, "Learning focus mode", 25)
    recall = _step(client, "Recall", default_minutes=5)
    diffuse = _step(client, "Diffuse mode", default_minutes=5)
    template = _template(client, "Learning block")
    _added(client, template, kind="task_slot", duration_preset_id=focus["id"])
    _added(client, template, kind="block_step", block_step_id=recall["id"])
    return _added(client, template, kind="block_step", block_step_id=diffuse["id"])


def test_a_parent_holds_several_child_blocks_even_the_same_one_twice(client: TestClient) -> None:
    learning = _learning_block(client)
    review = _template(client, "Review")
    _added(client, review, kind="task_slot", duration_minutes=10)
    parent = _template(client, "Morning deep work")

    _added(client, parent, kind="child_block", child_block_template_id=learning["id"])
    _added(client, parent, kind="child_block", child_block_template_id=learning["id"])
    read = _added(client, parent, kind="child_block", child_block_template_id=review["id"])

    assert read["is_parent"] is True
    assert [i["title"] for i in read["items"]] == ["Learning block", "Learning block", "Review"]
    assert [i["minutes"] for i in read["items"]] == [35, 35, 10]
    assert read["total_minutes"] == 80
    children = read["items"][0]["children"]
    assert [(c["title"], c["minutes"]) for c in children] == [
        ("Task slot", 25),
        ("Recall", 5),
        ("Diffuse mode", 5),
    ]
    assert all(child["children"] == [] for child in children)

    learning_read = _ok(client.get(f"/api/blocks/templates/{learning['id']}"))
    assert learning_read["used_in"] == [{"id": parent["id"], "title": "Morning deep work"}]
    assert learning_read["is_parent"] is False


def test_a_child_edit_shows_in_its_parent(client: TestClient) -> None:
    learning = _template(client, "Learning block")
    parent = _template(client, "Morning")
    _added(client, parent, kind="child_block", child_block_template_id=learning["id"])

    _added(client, learning, kind="task_slot", duration_minutes=20)

    read = _ok(client.get(f"/api/blocks/templates/{parent['id']}"))
    assert read["total_minutes"] == 20
    assert len(read["items"][0]["children"]) == 1


def test_a_block_cant_contain_itself(client: TestClient) -> None:
    template = _template(client)
    response = _add(client, template, kind="child_block", child_block_template_id=template["id"])
    assert response.status_code == 422


def test_the_database_refuses_a_block_inside_itself(session: Session) -> None:
    template = BlockTemplate(title="Loop")
    session.add(template)
    session.commit()
    session.add(
        BlockTemplateItem(
            block_template_id=template.id, kind="child_block", child_block_template_id=template.id
        )
    )
    with pytest.raises(IntegrityError, match="no_self_child"):
        session.commit()


def test_a_parent_cant_become_a_child(client: TestClient) -> None:
    """No grandchildren: a block that contains child blocks can't be added as a child."""
    child = _template(client, "Child")
    parent = _template(client, "Parent")
    _added(client, parent, kind="child_block", child_block_template_id=child["id"])
    grandparent = _template(client, "Grandparent")

    response = _add(client, grandparent, kind="child_block", child_block_template_id=parent["id"])

    assert response.status_code == 422
    assert "one level" in response.json()["detail"]


def test_a_child_cant_take_children(client: TestClient) -> None:
    """No grandchildren: a block used as a child can't add a child block of its own."""
    child = _template(client, "Child")
    parent = _template(client, "Parent")
    _added(client, parent, kind="child_block", child_block_template_id=child["id"])
    other = _template(client, "Other")

    response = _add(client, child, kind="child_block", child_block_template_id=other["id"])

    assert response.status_code == 422
    assert '"Parent"' in response.json()["detail"]


def test_an_archived_block_cant_be_added_as_a_child(client: TestClient) -> None:
    child = _template(client, "Child")
    parent = _template(client, "Parent")
    client.post(f"/api/blocks/templates/{child['id']}/archive")

    response = _add(client, parent, kind="child_block", child_block_template_id=child["id"])
    assert response.status_code == 409


def test_a_block_used_as_a_child_cant_be_deleted(client: TestClient) -> None:
    child = _template(client, "Child")
    parent = _template(client, "Parent")
    _added(client, parent, kind="child_block", child_block_template_id=child["id"])

    response = client.delete(f"/api/blocks/templates/{child['id']}")
    assert response.status_code == 409
    assert '"Parent"' in response.json()["detail"]

    _ok(client.delete(f"/api/blocks/templates/{parent['id']}"), 204)
    _ok(client.delete(f"/api/blocks/templates/{child['id']}"), 204)


# ---------- Recurring tasks and repeating events ----------


def test_a_recurring_task_can_be_bound_but_a_plain_template_cant(
    client: TestClient, session: Session
) -> None:
    area = make_life_area(session).id
    recurring = _ok(
        client.post(
            "/api/task-templates",
            json={
                "title": "Anki review",
                "rrule": "FREQ=DAILY",
                "starts_on": TODAY.isoformat(),
                "life_area_id": area,
            },
        ),
        201,
    )
    plain = _ok(client.post("/api/task-templates", json={"title": "Pack bag"}), 201)
    template = _template(client)

    read = _added(
        client,
        template,
        kind="task_template",
        task_template_id=recurring["id"],
        duration_minutes=10,
    )
    assert (read["items"][0]["title"], read["items"][0]["minutes"]) == ("Anki review", 10)

    response = _add(client, template, kind="task_template", task_template_id=plain["id"])
    assert response.status_code == 422


def test_a_repeating_event_keeps_its_own_times(client: TestClient, session: Session) -> None:
    area = make_life_area(session).id
    standup = _ok(
        client.post(
            "/api/events",
            json={
                "title": "Standup",
                "start_date": TODAY.isoformat(),
                "start_time": "09:30",
                "end_time": "09:45",
                "rrule": "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR",
                "life_area_id": area,
            },
        ),
        201,
    )
    template = _template(client)

    read = _added(client, template, kind="event_series", event_id=standup["id"])

    item = read["items"][0]
    assert (item["title"], item["minutes"]) == ("Standup", 15)
    assert (item["fixed_start_time"], item["fixed_end_time"]) == ("09:30:00", "09:45:00")

    _ok(client.delete(f"/api/events/{standup['id']}"), 204)
    assert _ok(client.get(f"/api/blocks/templates/{template['id']}"))["items"] == []


def test_a_one_off_event_cant_be_bound(client: TestClient, session: Session) -> None:
    area = make_life_area(session).id
    dentist = _ok(
        client.post(
            "/api/events",
            json={"title": "Dentist", "start_date": TODAY.isoformat(), "life_area_id": area},
        ),
        201,
    )
    template = _template(client)
    assert _add(client, template, kind="event_series", event_id=dentist["id"]).status_code == 422


# ---------- Archiving templates ----------


def test_an_archived_block_takes_no_new_items_or_schedules(client: TestClient) -> None:
    template = _template(client)
    change = _ok(client.post(f"/api/blocks/templates/{template['id']}/archive"))

    assert _add(client, template, kind="task_slot").status_code == 409
    response = client.post("/api/blocks/schedules", json={"block_template_id": template["id"]})
    assert response.status_code == 409
    assert _ok(client.get("/api/blocks/templates")) == []

    _undo(client, change["batch_id"])
    assert [t["id"] for t in _ok(client.get("/api/blocks/templates"))] == [template["id"]]


def test_deleting_a_block_deletes_its_schedules(client: TestClient, session: Session) -> None:
    template = _template(client)
    _schedule(client, template)

    _ok(client.delete(f"/api/blocks/templates/{template['id']}"), 204)

    assert session.query(BlockSchedule).count() == 0


# ---------- Schedules ----------


def test_a_one_off_schedule_defaults_to_today(client: TestClient) -> None:
    template = _learning_block(client)

    schedule = _schedule(client, template, start_time="09:00")

    assert schedule["starts_on"] == TODAY.isoformat()
    assert schedule["rrule"] is None
    assert (schedule["start_time"], schedule["end_time"]) == ("09:00:00", "09:35:00")
    assert schedule["next_on"] == TODAY.isoformat()
    assert schedule["block_template_title"] == "Learning block"


def test_a_schedule_end_time_follows_the_template(client: TestClient) -> None:
    template = _template(client)
    schedule = _schedule(client, template, start_time="09:00")
    assert schedule["end_time"] == "09:00:00"

    _added(client, template, kind="task_slot", duration_minutes=50)

    read = _ok(client.get(f"/api/blocks/templates/{template['id']}"))
    assert read["schedules"][0]["end_time"] == "09:50:00"


def test_a_block_running_past_midnight_has_no_end_time(client: TestClient) -> None:
    template = _template(client)
    _added(client, template, kind="task_slot", duration_minutes=90)
    assert _schedule(client, template, start_time="23:00")["end_time"] is None


def test_a_repeating_schedule_normalizes_its_rule(client: TestClient) -> None:
    template = _template(client)

    schedule = _schedule(
        client,
        template,
        rrule="rrule:freq=weekly;byday=fr",
        starts_on="2026-11-01",
        ends_on="2026-12-31",
    )

    assert schedule["rrule"] == "FREQ=WEEKLY;BYDAY=FR"
    assert schedule["next_on"] == "2026-11-20"


def test_a_schedule_starting_today_cant_end_before_it(client: TestClient) -> None:
    template = _template(client)
    response = client.post(
        "/api/blocks/schedules",
        json={"block_template_id": template["id"], "rrule": "FREQ=DAILY", "ends_on": "2026-11-01"},
    )
    assert response.status_code == 422


@pytest.mark.parametrize(
    "fields",
    [
        {"rrule": "FREQ=HOURLY"},
        {"rrule": "FREQ=DAILY;COUNT=3"},
        {"ends_on": "2026-12-01"},
        {"rrule": "FREQ=DAILY", "starts_on": "2026-12-01", "ends_on": "2026-11-01"},
        {"alarm_enabled": True},
    ],
)
def test_a_schedule_must_be_consistent(client: TestClient, fields: JSON) -> None:
    template = _template(client)
    response = client.post(
        "/api/blocks/schedules", json={"block_template_id": template["id"], **fields}
    )
    assert response.status_code == 422


def test_the_database_refuses_an_alarm_without_a_time(session: Session) -> None:
    template = BlockTemplate(title="Focus")
    session.add(template)
    session.commit()
    session.add(BlockSchedule(block_template_id=template.id, starts_on=TODAY, alarm_enabled=True))
    with pytest.raises(IntegrityError, match="alarm_needs_time"):
        session.commit()


def test_updating_a_schedule(client: TestClient) -> None:
    template = _template(client)
    schedule = _schedule(
        client,
        template,
        rrule="FREQ=DAILY",
        ends_on="2026-12-31",
        start_time="07:00",
        alarm_enabled=True,
    )
    url = f"/api/blocks/schedules/{schedule['id']}"

    updated = _ok(client.patch(url, json={"start_time": None}))
    assert (updated["start_time"], updated["alarm_enabled"]) == (None, False)

    updated = _ok(client.patch(url, json={"rrule": None}))
    assert (updated["rrule"], updated["ends_on"]) == (None, None)

    assert client.patch(url, json={"alarm_enabled": True}).status_code == 422
    assert client.patch(url, json={"ends_on": "2026-12-31"}).status_code == 422


def test_pausing_a_repeating_schedule_skips_its_days(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    template = _template(client)
    schedule = _schedule(client, template, rrule="FREQ=DAILY", starts_on="2026-11-01")
    url = f"/api/blocks/schedules/{schedule['id']}"

    paused = _ok(client.post(f"{url}/pause"))
    assert (paused["is_paused"], paused["paused_since"]) == (True, TODAY.isoformat())
    assert paused["next_on"] is None
    assert _ok(client.post(f"{url}/pause"))["is_paused"] is True  # twice changes nothing

    later = TODAY + timedelta(days=3)
    monkeypatch.setattr(clock, "today", lambda: later)
    resumed = _ok(client.post(f"{url}/resume"))
    assert (resumed["is_paused"], resumed["next_on"]) == (False, later.isoformat())


def test_a_one_off_schedule_cant_be_paused(client: TestClient) -> None:
    schedule = _schedule(client, _template(client))
    assert client.post(f"/api/blocks/schedules/{schedule['id']}/pause").status_code == 422


def test_the_database_allows_one_open_pause_per_schedule(session: Session) -> None:
    template = BlockTemplate(title="Focus")
    session.add(template)
    session.commit()
    schedule = BlockSchedule(block_template_id=template.id, starts_on=TODAY, rrule="FREQ=DAILY")
    session.add(schedule)
    session.commit()
    session.add_all(
        [
            BlockPause(block_schedule_id=schedule.id, starts_on=TODAY),
            BlockPause(block_schedule_id=schedule.id, starts_on=TODAY + timedelta(days=1)),
        ]
    )
    with pytest.raises(IntegrityError):
        session.commit()


def test_schedules_are_listed_per_block_and_hidden_when_archived(client: TestClient) -> None:
    morning = _template(client, "Morning")
    evening = _template(client, "Evening")
    later = _schedule(client, morning, starts_on="2026-11-25")
    _schedule(client, evening)
    soon = _schedule(client, morning)

    assert [
        s["id"] for s in _ok(client.get(f"/api/blocks/schedules?block_template_id={morning['id']}"))
    ] == [
        soon["id"],
        later["id"],
    ]

    change = _ok(client.post(f"/api/blocks/schedules/{soon['id']}/archive"))
    client.post(f"/api/blocks/templates/{evening['id']}/archive")
    assert [s["id"] for s in _ok(client.get("/api/blocks/schedules"))] == [later["id"]]
    assert len(_ok(client.get("/api/blocks/schedules?include_archived=true"))) == 3

    _undo(client, change["batch_id"])
    assert [s["id"] for s in _ok(client.get("/api/blocks/schedules"))] == [soon["id"], later["id"]]


def test_a_schedule_cant_be_restored_while_its_block_is_archived(client: TestClient) -> None:
    template = _template(client)
    schedule = _schedule(client, template)
    client.post(f"/api/blocks/schedules/{schedule['id']}/archive")
    client.post(f"/api/blocks/templates/{template['id']}/archive")

    response = client.post(f"/api/blocks/schedules/{schedule['id']}/unarchive")
    assert response.status_code == 409


def test_deleting_a_schedule(client: TestClient) -> None:
    template = _template(client)
    schedule = _schedule(client, template)
    _ok(client.delete(f"/api/blocks/schedules/{schedule['id']}"), 204)
    assert _ok(client.get(f"/api/blocks/templates/{template['id']}"))["schedules"] == []


def test_a_schedule_stores_no_end_time() -> None:
    """A schedule stores a start time only; its end comes from the template."""
    columns = {column.key for column in BlockSchedule.__table__.columns}
    assert "start_time" in columns
    assert "end_time" not in columns
