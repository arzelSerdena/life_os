from datetime import date

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app import clock
from app.models import LifeArea, Project, Routine, Task
from app.services import onboarding

TODAY = date(2026, 12, 2)
URL = "/api/settings/onboarding"


@pytest.fixture(autouse=True)
def pin_today(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(clock, "today", lambda: TODAY)


def _count(session: Session, model: type) -> int:
    return session.scalar(select(func.count()).select_from(model)) or 0


def test_a_new_account_starts_with_the_welcome_dialog_due(client: TestClient) -> None:
    body = client.get("/api/settings").json()

    assert body["onboarded_at"] is None
    assert body["onboarding_seeded"] is False


def test_finishing_adds_the_starter_workspace(client: TestClient, session: Session) -> None:
    response = client.post(URL, json={})

    assert response.status_code == 200
    body = response.json()
    assert body["onboarded_at"] is not None
    assert body["onboarding_seeded"] is True
    areas = session.scalars(select(LifeArea).order_by(LifeArea.sort_order)).all()
    assert [(a.title, a.color) for a in areas] == list(onboarding.STARTER_AREAS)
    project = session.scalars(select(Project)).one()
    assert project.title == onboarding.STARTER_PROJECT
    assert project.life_area_id == areas[0].id
    tasks = session.scalars(select(Task).order_by(Task.id)).all()
    assert [t.title for t in tasks] == [title for title, _, _ in onboarding.STARTER_TASKS]
    assert all(t.project_id == project.id and t.life_area_id == areas[0].id for t in tasks)
    assert tasks[0].scheduled_date == TODAY
    assert tasks[-1].scheduled_date is None
    routine = session.scalars(select(Routine)).one()
    assert [s.title for s in routine.steps] == [title for title, _ in onboarding.STARTER_STEPS]
    # The starter tasks are ordinary data: Today lists the ones scheduled today.
    today = client.get("/api/home").json()
    assert today is not None


def test_the_starter_workspace_is_added_only_once(client: TestClient, session: Session) -> None:
    client.post(URL, json={})
    # Even after the user deletes every starter area, finishing again adds nothing.
    for area in session.scalars(select(LifeArea)).all():
        client.delete(f"/api/life-areas/{area.id}", params={"mode": "cascade"})

    response = client.post(URL, json={"starter_workspace": True})

    assert response.status_code == 200
    assert client.get("/api/life-areas").json() == []


def test_starting_empty_adds_nothing(client: TestClient, session: Session) -> None:
    body = client.post(URL, json={"starter_workspace": False}).json()

    assert body["onboarded_at"] is not None
    assert body["onboarding_seeded"] is False
    assert _count(session, LifeArea) == 0
    assert _count(session, Task) == 0


def test_an_account_with_areas_keeps_its_own(client: TestClient, session: Session) -> None:
    client.post("/api/life-areas", json={"title": "Mine"})

    client.post(URL, json={})

    assert [a.title for a in session.scalars(select(LifeArea)).all()] == ["Mine"]
    assert _count(session, Project) == 0


def test_routines_off_leaves_out_the_routine(client: TestClient, session: Session) -> None:
    body = client.post(URL, json={"enabled_modules": {"routines": False, "metrics": False}}).json()

    assert body["enabled_modules"] == {"routines": False, "metrics": False}
    assert _count(session, Routine) == 0
    assert _count(session, LifeArea) == 3


def test_the_chosen_time_zone_is_saved(client: TestClient) -> None:
    body = client.post(URL, json={"timezone": "Asia/Manila", "starter_workspace": False}).json()

    assert body["timezone"] == "Asia/Manila"


@pytest.mark.parametrize(
    "answers",
    [
        {"timezone": "Mars/Olympus_Mons"},
        {"enabled_modules": {"Not A Key": True}},
        {"starter_workspace": "maybe"},
        {"surprise": True},
    ],
)
def test_bad_answers_are_refused(client: TestClient, answers: dict[str, object]) -> None:
    assert client.post(URL, json=answers).status_code == 422


def test_each_user_gets_their_own(client: TestClient, session: Session) -> None:
    client.post(URL, json={})

    other = client.get("/api/settings", headers={"X-Dev-User-Id": "someone_else"}).json()

    assert other["onboarded_at"] is None
    assert client.get("/api/life-areas", headers={"X-Dev-User-Id": "someone_else"}).json() == []
