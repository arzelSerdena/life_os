from collections.abc import Iterator

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import CheckConstraint, Engine, inspect, text
from sqlalchemy.engine import make_url

from app.config import BACKEND_DIR
from app.db import create_db_engine
from app.models import Base


@pytest.fixture
def migrations_url(engine: Engine, database_url: str) -> Iterator[str]:
    """A scratch database next to the test one, so migrations start from nothing."""
    url = make_url(database_url)
    name = f"{url.database}_migrations"
    with engine.connect().execution_options(isolation_level="AUTOCOMMIT") as connection:
        connection.execute(text(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)'))
        connection.execute(text(f'CREATE DATABASE "{name}"'))
    yield url.set(database=name).render_as_string(hide_password=False)
    with engine.connect().execution_options(isolation_level="AUTOCOMMIT") as connection:
        connection.execute(text(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)'))


def _config(database_url: str) -> Config:
    config = Config(BACKEND_DIR / "alembic.ini")
    config.attributes["database_url"] = database_url
    return config


def _upgrade_to_head(database_url: str) -> Config:
    config = _config(database_url)
    command.upgrade(config, "head")
    return config


def test_migrations_apply_and_match_the_models(migrations_url: str) -> None:
    config = _upgrade_to_head(migrations_url)

    # Fails if a model changed without a matching migration.
    command.check(config)


def test_migrations_keep_every_check_constraint(migrations_url: str) -> None:
    """Alembic's check doesn't compare CHECK constraints, so compare them here."""
    _upgrade_to_head(migrations_url)
    engine = create_db_engine(migrations_url)
    inspector = inspect(engine)

    for table in Base.metadata.sorted_tables:
        expected = {
            constraint.name
            for constraint in table.constraints
            if isinstance(constraint, CheckConstraint)
        }
        actual = {constraint["name"] for constraint in inspector.get_check_constraints(table.name)}
        assert actual == expected, table.name

    engine.dispose()


def test_migrations_keep_every_partial_index(migrations_url: str) -> None:
    _upgrade_to_head(migrations_url)
    engine = create_db_engine(migrations_url)
    inspector = inspect(engine)

    for table in Base.metadata.sorted_tables:
        expected = {
            index.name
            for index in table.indexes
            if index.dialect_options["postgresql"].get("where") is not None
        }
        actual = {
            index["name"]
            for index in inspector.get_indexes(table.name)
            if index.get("dialect_options", {}).get("postgresql_where") is not None
        }
        assert actual == expected, table.name

    engine.dispose()


def test_migrations_downgrade_and_upgrade_again(migrations_url: str) -> None:
    config = _upgrade_to_head(migrations_url)

    command.downgrade(config, "base")
    command.upgrade(config, "head")
    command.check(config)
