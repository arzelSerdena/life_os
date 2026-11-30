"""Throwaway databases on the configured PostgreSQL server, for the browser tests and the
demo. Never used on the real data.

    uv run python -m app.dev_db reset evern_e2e   # drop, create, migrate; prints its URL
    uv run python -m app.dev_db url evern_demo    # just print the URL
"""

import argparse
import sys

from alembic import command
from alembic.config import Config
from sqlalchemy import text
from sqlalchemy.engine import make_url

from app.config import BACKEND_DIR, get_settings
from app.db import create_db_engine

# Databases this tool may drop. The real one (`database_url`) is never among them.
SCRATCH_PREFIX = "evern_"
PROTECTED = frozenset({"evern_dev", "evern"})


def database_url(name: str) -> str:
    """The configured server's URL, pointed at the database `name`."""
    url = make_url(get_settings().database_url).set(database=name)
    return url.render_as_string(hide_password=False)


def reset_database(name: str) -> str:
    """Drop and recreate the scratch database `name`, migrate it to head, return its URL."""
    if not name.startswith(SCRATCH_PREFIX) or name in PROTECTED:
        raise ValueError(f"{name} isn't a scratch database")
    if name == make_url(get_settings().database_url).database:
        raise ValueError(f"{name} is the configured database")
    maintenance = create_db_engine(database_url("postgres"))
    with maintenance.connect().execution_options(isolation_level="AUTOCOMMIT") as connection:
        connection.execute(text(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)'))
        connection.execute(text(f'CREATE DATABASE "{name}"'))
    maintenance.dispose()
    url = database_url(name)
    config = Config(BACKEND_DIR / "alembic.ini")
    config.attributes["database_url"] = url
    command.upgrade(config, "head")
    return url


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Manage throwaway databases.")
    parser.add_argument("action", choices=["reset", "url"])
    parser.add_argument("name", help="e.g. evern_e2e or evern_demo")
    args = parser.parse_args(argv)
    url = reset_database(args.name) if args.action == "reset" else database_url(args.name)
    print(url)
    return 0


if __name__ == "__main__":
    sys.exit(main())
