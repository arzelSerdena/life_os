"""Export the user's data: a zip with one CSV per table, a JSON workspace backup that
`json_import` reads back, and a readable CSV of tasks."""

import csv
import io
import zipfile
from datetime import date, datetime, time
from typing import Any
from uuid import UUID

from sqlalchemy import Table, select
from sqlalchemy.orm import Session, selectinload

from app import clock
from app.models import Base, LifeArea, Project, ProjectSection, Task
from app.models.base import utc_now
from app.tenancy import current_user_id

# The JSON backup's format. Bump it when a change to the tables would make an older file
# import wrongly, and teach `json_import` to read the older version.
SCHEMA_VERSION = 1

# Undo history is left out of the JSON backup: its batches describe the data as it was
# then, and undoing one after a restore would rewrite rows from a different past. The
# calendar feed's secret link stays with the account it was made for.
# The cache of subscribed calendars' events is refetched, never restored.
SKIPPED_TABLES = frozenset({"status_changes", "calendar_feed_tokens", "external_calendar_events"})


def export_zip(session: Session) -> tuple[str, bytes]:
    """The file name (life-os-2026-11-18.zip) and the zip. Empty cells are NULLs.

    Reads plain tables, which the tenancy filter doesn't cover, so it filters on `user_id`
    itself (every table has it). Rows in the Trash are included.
    """
    user_id = current_user_id(session)
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for table in Base.metadata.sorted_tables:
            columns = exported_columns(table)
            query = (
                select(*columns)
                .where(table.c.user_id == user_id)
                .order_by(*table.primary_key.columns)
            )
            rows = session.connection().execute(query).all()
            text = io.StringIO(newline="")
            writer = csv.writer(text)
            writer.writerow(column.name for column in columns)
            writer.writerows(rows)
            archive.writestr(f"{table.name}.csv", text.getvalue())
    return f"life-os-{clock.today().isoformat()}.zip", buffer.getvalue()


def exported_columns(table: Table) -> list[Any]:
    """Every column but the generated ones (the search vectors), which are derived."""
    return [column for column in table.columns if column.computed is None]


def backup_tables() -> list[Table]:
    """The tables in the JSON backup, parents before children."""
    return [table for table in Base.metadata.sorted_tables if table.name not in SKIPPED_TABLES]


def _json_value(value: object) -> object:
    if isinstance(value, UUID):
        return str(value)
    if isinstance(value, date | datetime | time):
        return value.isoformat()
    return value


def export_json(session: Session) -> tuple[str, dict[str, Any]]:
    """The file name (evern-backup-2026-11-18.json) and the backup: every row the user owns,
    Trash included, by table, without `user_id` (an import stamps the importing user's).
    Attachments are listed but their files are not included."""
    user_id = current_user_id(session)
    tables: dict[str, list[dict[str, object]]] = {}
    for table in backup_tables():
        columns = [column for column in exported_columns(table) if column.name != "user_id"]
        rows = (
            session.connection()
            .execute(
                select(*columns)
                .where(table.c.user_id == user_id)
                .order_by(*table.primary_key.columns)
            )
            .mappings()
        )
        tables[table.name] = [
            {name: _json_value(value) for name, value in row.items()} for row in rows
        ]
    backup = {
        "schema_version": SCHEMA_VERSION,
        "app": "evern",
        "exported_at": utc_now().isoformat() + "Z",
        "tables": tables,
    }
    return f"evern-backup-{clock.today().isoformat()}.json", backup


# The tasks CSV's columns; `csv_import` maps each of them back to its field.
TASK_CSV_HEADERS = [
    "Title",
    "Status",
    "Priority",
    "Scheduled",
    "Due",
    "Area",
    "Project",
    "Section",
    "Tags",
    "Estimate (min)",
    "Notes",
    "Created",
    "Completed",
]


def export_tasks_csv(session: Session) -> tuple[str, str]:
    """The file name (evern-tasks-2026-11-18.csv) and a CSV of every task not in the Trash,
    one row each, with its area, project, section and tags by name. Starts with a BOM so
    spreadsheet apps read it as UTF-8."""
    areas = dict(session.execute(select(LifeArea.id, LifeArea.title)).all())
    projects = dict(session.execute(select(Project.id, Project.title)).all())
    sections = dict(session.execute(select(ProjectSection.id, ProjectSection.title)).all())
    tasks = session.scalars(
        select(Task)
        .options(selectinload(Task.tags))
        .order_by(Task.placement_date.nulls_last(), Task.sort_order, Task.id)
    ).all()
    text = io.StringIO(newline="")
    writer = csv.writer(text)
    writer.writerow(TASK_CSV_HEADERS)
    for task in tasks:
        writer.writerow(
            [
                task.title,
                task.status,
                task.priority,
                _iso(task.scheduled_date),
                _iso(task.due_date),
                areas.get(task.life_area_id, "") if task.life_area_id else "",
                projects.get(task.project_id, "") if task.project_id else "",
                sections.get(task.section_id, "") if task.section_id else "",
                ", ".join(sorted(tag.name for tag in task.tags)),
                task.estimate_minutes or "",
                task.notes or "",
                _iso(clock.local_date(task.created_at)),
                _iso(clock.local_date(task.completed_at)) if task.completed_at else "",
            ]
        )
    return f"evern-tasks-{clock.today().isoformat()}.csv", "\ufeff" + text.getvalue()


def _iso(value: date | None) -> str:
    return value.isoformat() if value else ""
