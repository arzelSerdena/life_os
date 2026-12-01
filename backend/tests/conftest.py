import os

# Tests sign in as `X-Dev-User-Id` (or the default user), never through Clerk.
os.environ.setdefault("LIFE_OS_DEV_AUTH_BYPASS", "true")

import re
from collections.abc import Iterator
from typing import Any
from uuid import UUID

import pytest
from fastapi.encoders import jsonable_encoder
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text
from sqlalchemy.orm import Session

from app import clock
from app.auth import DEFAULT_USER_ID, UserIdDep
from app.config import get_settings
from app.db import create_db_engine, get_session, get_system_session
from app.main import app
from app.models import Base
from app.rate_limit import limiter
from app.services import ics_inbound
from app.storage import get_storage
from app.tenancy import bind_user


@pytest.fixture(autouse=True)
def reset_clock() -> Iterator[None]:
    """Tests set the clock's ContextVars directly, so keep one test's values out of the
    next."""
    yield
    clock.use_settings(timezone=clock.DEFAULT_TIMEZONE, day_ends_at=0, week_starts_on=0)


@pytest.fixture(autouse=True)
def no_calendar_network(monkeypatch: pytest.MonkeyPatch) -> None:
    """Subscribed calendars never reach the internet in tests: every host fails to
    resolve unless a test stubs `ics_inbound.download` or passes its own resolver."""

    def offline(host: str, port: int) -> list[str]:
        raise ics_inbound.FeedError("Couldn't find that calendar's server.")

    monkeypatch.setattr(ics_inbound, "resolve", offline)


@pytest.fixture(autouse=True)
def isolated_storage_and_limits(tmp_path: Any, monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    """Files go to a fresh folder, never the dev uploads, and rate limits start at zero."""
    monkeypatch.setattr(get_settings(), "local_storage_dir", tmp_path / "uploads")
    get_storage.cache_clear()
    limiter.reset()
    yield
    get_storage.cache_clear()
    limiter.reset()


@pytest.fixture(scope="session")
def database_url() -> str:
    return get_settings().test_database_url


@pytest.fixture(scope="session")
def engine(database_url: str) -> Iterator[Engine]:
    """The test database, rebuilt from the models once per run."""
    engine = create_db_engine(database_url)
    with engine.begin() as connection:
        connection.execute(text("DROP SCHEMA public CASCADE"))
        connection.execute(text("CREATE SCHEMA public"))
        connection.execute(text("CREATE EXTENSION IF NOT EXISTS unaccent"))
    Base.metadata.create_all(engine)
    yield engine
    engine.dispose()


@pytest.fixture
def session(engine: Engine) -> Iterator[Session]:
    """A session inside a transaction that is rolled back after the test. The code under
    test may commit: each commit only releases a savepoint."""
    with engine.connect() as connection:
        transaction = connection.begin()
        with Session(
            bind=connection,
            expire_on_commit=False,
            join_transaction_mode="create_savepoint",
        ) as session:
            bind_user(session, DEFAULT_USER_ID)
            yield session
        transaction.rollback()


_UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")


def _read_ids(value: Any) -> Any:
    if isinstance(value, str) and _UUID.fullmatch(value):
        return UUID(value)
    if isinstance(value, list):
        return [_read_ids(item) for item in value]
    if isinstance(value, dict):
        return {key: _read_ids(item) for key, item in value.items()}
    return value


class JsonClient(TestClient):
    """Speaks in model ids: sends UUIDs, dates and the like in `json=` bodies as the API
    expects, and reads ids in JSON responses back as UUIDs, so tests compare them with
    `model.id` directly."""

    def request(self, *args: Any, **kwargs: Any) -> Any:  # type: ignore[override]
        if kwargs.get("json") is not None:
            kwargs["json"] = jsonable_encoder(kwargs["json"])
        response = super().request(*args, **kwargs)
        parse = response.json
        response.json = lambda **options: _read_ids(parse(**options))  # type: ignore[method-assign]
        return response


def _use_user(session: Session, user_id: str) -> None:
    """Point the shared test session at another user. Rows loaded for the last user leave
    the identity map, or `session.get` would hand them out without asking the database."""
    if session.info.get("user_id") != user_id:
        session.expunge_all()
        bind_user(session, user_id)


@pytest.fixture
def client(session: Session) -> Iterator[TestClient]:
    """Requests share the test's session. `X-Dev-User-Id` makes one request another user's;
    the session goes back to the default user afterwards, for the test's own checks."""

    def shared_session(user_id: UserIdDep) -> Iterator[Session]:
        _use_user(session, user_id)
        try:
            yield session
        except Exception:
            session.rollback()
            raise
        finally:
            _use_user(session, DEFAULT_USER_ID)

    def system_session() -> Iterator[Session]:
        """The cron jobs' session: the same one, seeing every user."""
        session.expunge_all()
        session.info["all_tenants"] = True
        try:
            yield session
        finally:
            session.info.pop("all_tenants", None)
            _use_user(session, DEFAULT_USER_ID)
            session.expunge_all()

    app.dependency_overrides[get_session] = shared_session
    app.dependency_overrides[get_system_session] = system_session
    with JsonClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()
