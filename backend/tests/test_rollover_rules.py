"""Rollover of timed tasks, "Roll over if missed" on recurring tasks, and "Pause until".
Today is Wednesday 18 November 2026."""

from datetime import date, time

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app import clock
from app.models import Task, TaskTemplate
from app.services import rollover, templates

TODAY = date(2026, 11, 18)


@pytest.fixture(autouse=True)
def pinned_today(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(clock, "today", lambda: TODAY)


def test_a_timed_task_rolls_over_as_an_all_day_task(session: Session) -> None:
    task = Task(
        title="Call the bank",
        scheduled_date=date(2026, 11, 16),
        scheduled_time=time(9, 0),
        scheduled_end_time=time(9, 30),
    )
    session.add(task)
    session.commit()

    assert rollover.roll_over(session) == 1

    assert (task.scheduled_date, task.scheduled_time, task.scheduled_end_time) == (
        TODAY,
        None,
        None,
    )


def _series(session: Session, *, rolls_over: bool) -> tuple[TaskTemplate, Task]:
    template = TaskTemplate(
        title="Review",
        rrule="FREQ=WEEKLY",
        starts_on=date(2026, 11, 16),
        rollover_if_missed=rolls_over,
    )
    session.add(template)
    session.commit()
    missed = Task(
        title="Review",
        template_id=template.id,
        occurrence_date=date(2026, 11, 16),
        scheduled_date=date(2026, 11, 16),
    )
    session.add(missed)
    session.commit()
    return template, missed


@pytest.mark.parametrize("rolls_over", [True, False])
def test_a_missed_occurrence_rolls_over_only_when_its_series_says_so(
    session: Session, rolls_over: bool
) -> None:
    _, missed = _series(session, rolls_over=rolls_over)

    rollover.roll_over(session)

    assert missed.scheduled_date == (TODAY if rolls_over else date(2026, 11, 16))
    assert missed.occurrence_date == date(2026, 11, 16)  # still the same occurrence


def test_only_a_recurring_task_can_roll_over_when_missed(client: TestClient) -> None:
    plain = client.post("/api/task-templates", json={"title": "Pack", "rollover_if_missed": True})
    assert plain.status_code == 422

    recurring = client.post(
        "/api/task-templates",
        json={
            "title": "Review",
            "rrule": "FREQ=WEEKLY",
            "starts_on": "2026-11-16",
            "rollover_if_missed": True,
        },
    ).json()
    assert recurring["rollover_if_missed"] is True
    switched = client.patch(
        f"/api/task-templates/{recurring['id']}", json={"rollover_if_missed": False}
    ).json()
    assert switched["rollover_if_missed"] is False


def test_pause_until_resumes_the_series_on_that_day(
    client: TestClient, session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    template = client.post(
        "/api/task-templates",
        json={"title": "Stretch", "rrule": "FREQ=DAILY", "starts_on": "2026-11-18"},
    ).json()

    assert (
        client.post(
            f"/api/task-templates/{template['id']}/pause", json={"until": "2026-11-18"}
        ).status_code
        == 422
    )
    paused = client.post(
        f"/api/task-templates/{template['id']}/pause", json={"until": "2026-11-20"}
    ).json()
    assert paused["paused_at"] is not None and paused["paused_until"] == "2026-11-20"
    assert templates.generate_occurrences(session, TODAY, date(2026, 11, 19)) == 0

    monkeypatch.setattr(clock, "today", lambda: date(2026, 11, 20))
    assert templates.generate_occurrences(session, date(2026, 11, 20), date(2026, 11, 21)) == 2

    resumed = client.get(f"/api/task-templates/{template['id']}").json()
    assert (resumed["paused_at"], resumed["paused_until"]) == (None, None)


def test_pause_without_a_day_still_works(client: TestClient) -> None:
    template = client.post(
        "/api/task-templates",
        json={"title": "Stretch", "rrule": "FREQ=DAILY", "starts_on": "2026-11-18"},
    ).json()

    paused = client.post(f"/api/task-templates/{template['id']}/pause").json()

    assert paused["paused_at"] is not None and paused["paused_until"] is None
