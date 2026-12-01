"""One-off import of a Life OS SQLite database (integer ids) into the PostgreSQL schema
(UUIDv7 ids), keeping every relationship.

    uv run python -m app.legacy_import data/life_os.db

The SQLite file is opened read-only and never changed. The target is the configured
database, which must be migrated to head and empty. Every row gets a new UUIDv7, made
in the order of the old ids, so anything sorted by id keeps its order; every foreign key
is rewritten to the new ids. `status_changes` (the undo history behind the Undo toasts)
is left out: it is only offered right after a change.
"""

import argparse
import sqlite3
import sys
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from datetime import date, datetime, time
from pathlib import Path
from typing import Any
from uuid import UUID

from sqlalchemy import Boolean, Column, Date, DateTime, Engine, Table, Time, Uuid, func, select
from sqlalchemy.engine import Connection

from app.auth import DEFAULT_USER_ID
from app.db import get_engine
from app.models import Base
from app.models.base import new_id

SKIPPED_TABLES = frozenset({"status_changes"})


@dataclass
class ImportReport:
    rows: dict[str, int] = field(default_factory=dict)
    # Columns the SQLite file has that the new schema dropped, by table.
    dropped_columns: dict[str, list[str]] = field(default_factory=dict)
    skipped_tables: dict[str, int] = field(default_factory=dict)


def _open_read_only(path: Path) -> sqlite3.Connection:
    if not path.is_file():
        raise FileNotFoundError(path)
    connection = sqlite3.connect(f"{path.resolve().as_uri()}?mode=ro", uri=True)
    connection.row_factory = sqlite3.Row
    return connection


def _referenced_table(column: Column[Any]) -> str | None:
    """The table whose `id` this column points at, if any (composite keys included)."""
    for foreign_key in column.foreign_keys:
        if foreign_key.column.name == "id":
            return foreign_key.column.table.name
    return None


def _converter(column: Column[Any], ids: dict[str, dict[int, UUID]]) -> Callable[[Any], Any]:
    kind = column.type
    if isinstance(kind, Uuid):
        target = column.table.name if column.primary_key else _referenced_table(column)
        if target is None:
            raise ValueError(f"Don't know which ids {column.table.name}.{column.name} holds")

        def to_uuid(value: Any) -> UUID | None:
            if value is None:
                return None
            try:
                return ids[target][int(value)]
            except KeyError:
                raise ValueError(
                    f"{column.table.name}.{column.name} points at {target} {value}, "
                    "which doesn't exist"
                ) from None

        return to_uuid
    if isinstance(kind, Boolean):
        return lambda value: None if value is None else bool(value)
    if isinstance(kind, DateTime):
        return lambda value: None if value is None else datetime.fromisoformat(value)
    if isinstance(kind, Date):
        return lambda value: None if value is None else date.fromisoformat(value)
    if isinstance(kind, Time):
        return lambda value: None if value is None else time.fromisoformat(value)
    return lambda value: value


def _parents_first(table: Table, rows: list[sqlite3.Row]) -> list[sqlite3.Row]:
    """Rows of a table that refers to itself (sub-projects), each after its parent."""
    self_columns = [c.name for c in table.columns if _referenced_table(c) == table.name]
    self_columns = [name for name in self_columns if not table.c[name].primary_key]
    if not self_columns:
        return rows
    by_id = {row["id"]: row for row in rows}
    ordered: list[sqlite3.Row] = []
    placed: set[int] = set()

    def place(row: sqlite3.Row, path: frozenset[int]) -> None:
        if row["id"] in placed:
            return
        if row["id"] in path:
            raise ValueError(f"{table.name} {row['id']} is its own ancestor")
        for name in self_columns:
            parent = row[name]
            if parent is not None and parent in by_id:
                place(by_id[parent], path | {row["id"]})
        placed.add(row["id"])
        ordered.append(row)

    for row in rows:
        place(row, frozenset())
    return ordered


def _target_is_empty(connection: Connection, tables: Iterable[Table]) -> bool:
    return all(
        connection.execute(select(func.count()).select_from(table)).scalar_one() == 0
        for table in tables
    )


def import_sqlite(source: Path, engine: Engine, user_id: str = DEFAULT_USER_ID) -> ImportReport:
    """Copy every row of `source` into the (empty) database behind `engine`, as `user_id`'s
    data (the SQLite app had one user)."""
    report = ImportReport()
    with _open_read_only(source) as legacy:
        legacy_tables = {
            name
            for (name,) in legacy.execute(
                "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
            )
        }
        tables = [t for t in Base.metadata.sorted_tables if t.name in legacy_tables]
        for name in sorted(SKIPPED_TABLES & legacy_tables):
            report.skipped_tables[name] = legacy.execute(
                f'SELECT count(*) FROM "{name}"'
            ).fetchone()[0]
        tables = [t for t in tables if t.name not in SKIPPED_TABLES]

        rows: dict[str, list[sqlite3.Row]] = {
            table.name: legacy.execute(f'SELECT * FROM "{table.name}" ORDER BY id').fetchall()
            for table in tables
        }

    # New ids for every row first, in old-id order, so any foreign key can be rewritten.
    ids: dict[str, dict[int, UUID]] = {}
    for table in tables:
        if "id" in table.c and isinstance(table.c.id.type, Uuid):
            ids[table.name] = {row["id"]: new_id() for row in rows[table.name]}

    with engine.begin() as connection:
        if not _target_is_empty(connection, Base.metadata.sorted_tables):
            raise RuntimeError("The target database already has data; import into an empty one.")
        for table in tables:
            table_rows = rows[table.name]
            legacy_columns = set(table_rows[0].keys()) if table_rows else set()
            columns = [c for c in table.columns if c.name in legacy_columns]
            dropped = sorted(legacy_columns - {c.name for c in table.columns})
            if dropped:
                report.dropped_columns[table.name] = dropped
            convert = {c.name: _converter(c, ids) for c in columns}
            values = [
                {name: convert[name](row[name]) for name in convert} | {"user_id": user_id}
                for row in _parents_first(table, table_rows)
            ]
            if values:
                connection.execute(table.insert(), values)
            report.rows[table.name] = len(values)
    return report


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Import a Life OS SQLite file.")
    parser.add_argument("source", type=Path, help="the SQLite file, e.g. data/life_os.db")
    args = parser.parse_args(argv)
    report = import_sqlite(args.source, get_engine())
    for name, count in report.rows.items():
        print(f"{name:28} {count:6} rows")
    for name, count in report.skipped_tables.items():
        print(f"{name:28} {count:6} rows left out (undo history)")
    for name, columns in report.dropped_columns.items():
        print(f"{name}: dropped columns {', '.join(columns)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
