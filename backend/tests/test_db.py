from datetime import datetime
from uuid import uuid7

import pytest
from sqlalchemy import Engine, String, select, text, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column

from app.db import create_db_engine
from app.models import Task
from app.models.base import BaseMixin
from tests.factories import make_life_area


class _TestBase(DeclarativeBase):
    """Separate from the app's Base so this test table never reaches migrations."""


class _Item(BaseMixin, _TestBase):
    __tablename__ = "items"

    title: Mapped[str] = mapped_column(String(200))


def test_every_connection_runs_in_utc(engine: Engine) -> None:
    engine.dispose()  # the next connection is brand new, not reused from the pool
    with engine.connect() as connection:
        assert connection.execute(text("SHOW timezone")).scalar_one() == "UTC"


def test_only_postgres_is_supported() -> None:
    with pytest.raises(ValueError, match="Only PostgreSQL"):
        create_db_engine("sqlite://")


def test_new_rows_get_time_ordered_uuid7_ids(session: Session) -> None:
    first = make_life_area(session, "First")
    second = make_life_area(session, "Second")

    assert first.id.version == 7
    assert first.id < second.id


def test_foreign_key_violation_is_rejected(session: Session) -> None:
    session.add(Task(title="Orphan", life_area_id=uuid7()))
    with pytest.raises(IntegrityError):
        session.flush()


def test_mixin_sets_timestamps_on_insert(session: Session) -> None:
    _TestBase.metadata.create_all(session.connection())

    item = _Item(title="First")
    session.add(item)
    session.commit()

    assert isinstance(item.created_at, datetime)
    assert isinstance(item.updated_at, datetime)


def test_mixin_refreshes_updated_at_on_update(session: Session) -> None:
    _TestBase.metadata.create_all(session.connection())
    old_time = datetime(2020, 1, 1)
    item = _Item(title="First", created_at=old_time, updated_at=old_time)
    session.add(item)
    session.commit()

    session.execute(update(_Item).where(_Item.id == item.id).values(title="Second"))
    session.commit()

    created_at, updated_at = session.execute(
        select(_Item.created_at, _Item.updated_at).where(_Item.id == item.id)
    ).one()
    assert created_at == old_time
    assert updated_at > old_time
