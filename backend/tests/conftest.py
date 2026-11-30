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
from app.config import get_settings
from app.db import create_db_engine, get_session
from app.main import app
from app.models import Base


@pytest.fixture(autouse=True)
def reset_day_ends_at() -> Iterator[None]:
    """The setting lives in the clock module, so keep one test's value out of the next."""
    yield
    clock.set_day_ends_at(0)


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


@pytest.fixture
def client(session: Session) -> Iterator[TestClient]:
    app.dependency_overrides[get_session] = lambda: session
    with JsonClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()
