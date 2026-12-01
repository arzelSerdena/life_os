"""Restore a JSON workspace backup (`export.export_json`) into the signed-in user's account.

Merge (the default) adds the rows whose ids aren't there yet and leaves everything else
alone, so importing the same file twice changes nothing. Replace deletes all of the user's
data first. Either way it is one transaction: a file that doesn't fit leaves nothing behind.

Rows are written with Core statements, which the tenancy filter doesn't cover, so every
statement names the user itself, and every reference in the file is checked against the
user's own rows: a row pointing at someone else's (or at nothing) is skipped, never linked.
"""

import logging
from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, time
from typing import Any, Literal
from uuid import UUID

from sqlalchemy import Boolean, Date, DateTime, Float, Integer, Table, Time, Uuid, delete, select
from sqlalchemy.dialects.postgresql import JSONB, insert
from sqlalchemy.exc import DBAPIError, IntegrityError
from sqlalchemy.orm import Session

from app.errors import UnprocessableError
from app.models import Base
from app.models.base import new_id
from app.services import attachments
from app.services.export import SCHEMA_VERSION, backup_tables, exported_columns
from app.storage import user_prefix
from app.tenancy import current_user_id

logger = logging.getLogger(__name__)

ImportMode = Literal["merge", "replace"]
MAX_ROWS = 200_000
_CHUNK = 1000


@dataclass
class ImportResult:
    mode: ImportMode
    imported: int = 0
    skipped: int = 0
    tables: dict[str, int] = field(default_factory=dict)


def import_json(session: Session, backup: object, mode: ImportMode = "merge") -> ImportResult:
    tables = _read_backup(backup)
    user_id = current_user_id(session)
    connection = session.connection()
    result = ImportResult(mode=mode)
    removed_keys: list[str] = []
    try:
        _remap_foreign_ids(connection, tables, user_id)
        if mode == "replace":
            removed_keys = _wipe(connection, user_id, keep_settings="settings" not in tables)
        for table in backup_tables():
            rows = tables.get(table.name, [])
            if not rows:
                continue
            inserted, skipped = _insert(connection, table, rows, user_id)
            result.tables[table.name] = inserted
            result.imported += inserted
            result.skipped += skipped
        kept_keys = set(_attachment_keys(connection, user_id))
        session.commit()
    except (IntegrityError, DBAPIError) as error:
        session.rollback()
        logger.info("A backup didn't fit the database: %s", type(error.orig).__name__)
        raise UnprocessableError(
            "This backup doesn't fit your current data, so nothing was imported. "
            "Try Replace, or check that the file wasn't edited."
        ) from error
    finally:
        session.expunge_all()
    # Files of attachments the replace removed and the backup didn't bring back.
    attachments.delete_objects([key for key in removed_keys if key not in kept_keys])
    return result


# ---------- reading the file


def _read_backup(backup: object) -> dict[str, list[dict[str, Any]]]:
    """The file's rows by table, with each value turned back into its column's type."""
    if not isinstance(backup, dict) or "tables" not in backup:
        raise UnprocessableError("This isn't an Evern backup file.")
    version = backup.get("schema_version")
    if version != SCHEMA_VERSION:
        raise UnprocessableError(
            f"This backup has schema version {version!r}; this version of Evern reads "
            f"version {SCHEMA_VERSION}."
        )
    raw_tables = backup["tables"]
    if not isinstance(raw_tables, dict):
        raise UnprocessableError("This backup's tables are unreadable.")
    known = {table.name: table for table in backup_tables()}
    unknown = sorted(set(raw_tables) - set(known))
    if unknown:
        raise UnprocessableError(f"This backup has a table Evern doesn't know: {unknown[0]}.")
    total = sum(len(rows) for rows in raw_tables.values() if isinstance(rows, list))
    if total > MAX_ROWS:
        raise UnprocessableError(f"This backup has more than {MAX_ROWS:,} rows.")
    return {name: _read_rows(known[name], rows) for name, rows in raw_tables.items()}


def _read_rows(table: Table, rows: object) -> list[dict[str, Any]]:
    if not isinstance(rows, list):
        raise UnprocessableError(f"{table.name} in this backup isn't a list.")
    columns = {
        column.name: column for column in exported_columns(table) if column.name != "user_id"
    }
    read: list[dict[str, Any]] = []
    for index, row in enumerate(rows):
        if not isinstance(row, dict):
            raise UnprocessableError(f"{table.name}[{index}] in this backup isn't a row.")
        values: dict[str, Any] = {}
        for name, value in row.items():
            column = columns.get(name)
            if column is None:
                raise UnprocessableError(f"{table.name} has no column {name}.")
            try:
                values[name] = _typed(column.type, value)
            except (TypeError, ValueError) as error:
                raise UnprocessableError(
                    f"{table.name}[{index}].{name} has an unreadable value."
                ) from error
        read.append(values)
    return read


def _typed(kind: object, value: object) -> object:
    """A JSON value as its column's Python type. Wrong types raise TypeError/ValueError."""
    if value is None or isinstance(kind, JSONB):
        return value
    if isinstance(kind, Uuid):
        return UUID(_text(value))
    if isinstance(kind, DateTime):
        moment = datetime.fromisoformat(_text(value))
        return moment.replace(tzinfo=None) if moment.tzinfo is None else _naive_utc(moment)
    if isinstance(kind, Date):
        return date.fromisoformat(_text(value))
    if isinstance(kind, Time):
        return time.fromisoformat(_text(value))
    if isinstance(kind, Boolean):
        if not isinstance(value, bool):
            raise TypeError
        return value
    if isinstance(kind, Integer):
        if isinstance(value, bool) or not isinstance(value, int):
            raise TypeError
        return value
    if isinstance(kind, Float):
        if isinstance(value, bool) or not isinstance(value, int | float):
            raise TypeError
        return float(value)
    return _text(value)


def _text(value: object) -> str:
    if not isinstance(value, str):
        raise TypeError
    return value


def _naive_utc(moment: datetime) -> datetime:
    return moment.astimezone(UTC).replace(tzinfo=None)


# ---------- writing it


def _uuid_columns(table: Table) -> list[str]:
    return [column.name for column in table.columns if isinstance(column.type, Uuid)]


def _remap_foreign_ids(
    connection: Any, tables: dict[str, list[dict[str, Any]]], user_id: str
) -> None:
    """Give new ids to the file's rows whose ids another user's rows already have (a backup
    from one account imported into another), and point every reference at the new ids."""
    remap: dict[UUID, UUID] = {}
    for table in backup_tables():
        rows = tables.get(table.name)
        if not rows or "id" not in table.c:
            continue
        ids = [row["id"] for row in rows if isinstance(row.get("id"), UUID)]
        for chunk in _chunks(ids):
            taken = connection.execute(
                select(table.c.id).where(table.c.id.in_(chunk), table.c.user_id != user_id)
            ).scalars()
            remap.update({old: new_id() for old in taken})
    if not remap:
        return
    for table in backup_tables():
        names = _uuid_columns(table)
        for row in tables.get(table.name, []):
            for name in names:
                value = row.get(name)
                if isinstance(value, UUID) and value in remap:
                    row[name] = remap[value]


def _wipe(connection: Any, user_id: str, *, keep_settings: bool) -> list[str]:
    """Delete all of the user's rows, children first; returns their attachments' keys."""
    keys = _attachment_keys(connection, user_id)
    for table in reversed(Base.metadata.sorted_tables):
        if table.name == "settings" and keep_settings:
            continue
        if table.name == "calendar_feed_tokens":
            continue  # calendar apps keep their subscription through a restore
        connection.execute(delete(table).where(table.c.user_id == user_id))
    return keys


def _attachment_keys(connection: Any, user_id: str) -> list[str]:
    table = Base.metadata.tables["attachments"]
    return list(
        connection.execute(select(table.c.storage_key).where(table.c.user_id == user_id)).scalars()
    )


def _insert(
    connection: Any, table: Table, rows: list[dict[str, Any]], user_id: str
) -> tuple[int, int]:
    """Insert the rows that only point at the user's own rows; skip existing ones.
    Returns (inserted, skipped)."""
    allowed = _owned_rows(connection, table, rows, user_id)
    if table.name == "attachments":
        # A file is only reachable under its owner's prefix in storage.
        prefix = user_prefix(user_id)
        allowed = [row for row in allowed if str(row.get("storage_key", "")).startswith(prefix)]
    inserted = 0
    by_shape: dict[tuple[str, ...], list[dict[str, Any]]] = defaultdict(list)
    for row in allowed:
        by_shape[tuple(sorted(row))].append({**row, "user_id": user_id})
    keys = list(table.primary_key.columns)
    for shaped in by_shape.values():
        for chunk in _chunks(shaped):
            statement = insert(table).on_conflict_do_nothing().returning(*keys)
            inserted += len(connection.execute(statement, chunk).all())
    return inserted, len(rows) - inserted


def _owned_rows(
    connection: Any, table: Table, rows: list[dict[str, Any]], user_id: str
) -> list[dict[str, Any]]:
    """The rows whose every reference names a row the user owns (or one in this batch)."""
    batch_ids = {row.get("id") for row in rows} if "id" in table.c else set()
    keep = list(rows)
    for constraint in table.foreign_key_constraints:
        pairs = [
            (element.parent.name, element.column)
            for element in constraint.elements
            if element.column.name == "id"
        ]
        if not pairs:
            continue
        name, target = pairs[0]
        referred = target.table
        wanted = {row[name] for row in keep if row.get(name) is not None}
        if referred is table:
            wanted -= batch_ids
        owned: set[Any] = set()
        for chunk in _chunks(list(wanted)):
            owned.update(
                connection.execute(
                    select(referred.c.id).where(
                        referred.c.id.in_(chunk), referred.c.user_id == user_id
                    )
                ).scalars()
            )
        if referred is table:
            owned |= batch_ids
        keep = [row for row in keep if row.get(name) is None or row[name] in owned]
    return keep


def _chunks[T](items: list[T]) -> Iterable[list[T]]:
    for start in range(0, len(items), _CHUNK):
        yield items[start : start + _CHUNK]
