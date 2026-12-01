import sqlite3
from collections.abc import Iterator
from datetime import date, datetime
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import Engine, select, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session

from app.auth import DEFAULT_USER_ID
from app.config import BACKEND_DIR
from app.db import create_db_engine
from app.legacy_import import import_sqlite
from app.models import AppSettings, LifeArea, Project, ProjectSection, Subtask, Task
from app.tenancy import bind_user

LEGACY_SCHEMA = """
CREATE TABLE life_areas (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL,
    color TEXT, sort_order INTEGER NOT NULL DEFAULT 0, archived_at DATETIME,
    created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL);
CREATE TABLE projects (id INTEGER PRIMARY KEY AUTOINCREMENT, life_area_id INTEGER NOT NULL,
    parent_project_id INTEGER, title TEXT NOT NULL, status TEXT NOT NULL,
    metrics_enabled BOOLEAN NOT NULL, due_date DATE, sort_order INTEGER NOT NULL,
    created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL);
CREATE TABLE project_sections (id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL, title TEXT NOT NULL, sort_order INTEGER NOT NULL,
    created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL);
CREATE TABLE tasks (id INTEGER PRIMARY KEY AUTOINCREMENT, life_area_id INTEGER,
    project_id INTEGER, section_id INTEGER, title TEXT NOT NULL, status TEXT NOT NULL,
    priority TEXT NOT NULL, scheduled_date DATE, scheduled_time TIME, completed_at DATETIME,
    sort_order INTEGER NOT NULL, rollover_count INTEGER NOT NULL,
    created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL);
CREATE TABLE subtasks (id INTEGER PRIMARY KEY AUTOINCREMENT, task_id INTEGER NOT NULL,
    title TEXT NOT NULL, status TEXT NOT NULL, sort_order INTEGER NOT NULL,
    created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL);
CREATE TABLE settings (id INTEGER PRIMARY KEY, open_on_start TEXT NOT NULL,
    time_format TEXT NOT NULL, day_ends_at INTEGER NOT NULL, auto_backup BOOLEAN NOT NULL,
    keep_backups INTEGER NOT NULL, backup_folder TEXT, theme TEXT NOT NULL,
    created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL);
CREATE TABLE status_changes (id INTEGER PRIMARY KEY AUTOINCREMENT, batch_id TEXT NOT NULL,
    entity_type TEXT NOT NULL, entity_id INTEGER NOT NULL, field TEXT NOT NULL,
    old_value TEXT, new_value TEXT, changed_at DATETIME NOT NULL);
"""
STAMP = "2026-11-01 09:30:00.123456"


@pytest.fixture
def legacy_file(tmp_path: Path) -> Path:
    """A small SQLite database in the old layout. Sub-project 4 comes before its parent 5."""
    path = tmp_path / "life_os.db"
    with sqlite3.connect(path) as db:
        db.executescript(LEGACY_SCHEMA)
        db.executemany(
            "INSERT INTO life_areas VALUES (?, ?, ?, ?, NULL, ?, ?)",
            [(2, "Health", "teal", 1, STAMP, STAMP), (7, "Career", "blue", 0, STAMP, STAMP)],
        )
        db.executemany(
            "INSERT INTO projects VALUES (?, ?, ?, ?, 'active', ?, ?, 0, ?, ?)",
            [
                (4, 7, 5, "Portfolio site", 0, None, STAMP, STAMP),
                (5, 7, None, "Job search", 1, "2026-12-24", STAMP, STAMP),
            ],
        )
        db.execute("INSERT INTO project_sections VALUES (3, 4, 'Design', 0, ?, ?)", (STAMP, STAMP))
        db.executemany(
            "INSERT INTO tasks VALUES (?, ?, ?, ?, ?, ?, 'high', ?, ?, ?, ?, 0, '', '')",
            [
                (10, 7, 4, 3, "Sketch the home page", "todo", "2026-12-02", "08:15:00", None, 1),
                (11, 2, None, None, "Run 5k", "done", None, None, STAMP, 0),
                (12, None, None, None, "Inbox thought", "todo", None, None, None, 2),
            ],
        )
        db.execute("UPDATE tasks SET created_at = ?, updated_at = ?", (STAMP, STAMP))
        db.execute(
            "INSERT INTO subtasks VALUES (1, 10, 'Wireframe', 'todo', 0, ?, ?)", (STAMP, STAMP)
        )
        db.execute(
            "INSERT INTO settings VALUES (1, 'tasks', '24h', 2, 1, 14, NULL, 'dark', ?, ?)",
            (STAMP, STAMP),
        )
        db.execute(
            "INSERT INTO status_changes VALUES (1, 'b', 'task', 10, 'status', 'todo', 'done', ?)",
            (STAMP,),
        )
    return path


@pytest.fixture
def target(engine: Engine, database_url: str) -> Iterator[Engine]:
    """An empty database at head, apart from the shared test one."""
    url = make_url(database_url)
    name = f"{url.database}_import"
    with engine.connect().execution_options(isolation_level="AUTOCOMMIT") as connection:
        connection.execute(text(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)'))
        connection.execute(text(f'CREATE DATABASE "{name}"'))
    target_url = url.set(database=name).render_as_string(hide_password=False)
    config = Config(BACKEND_DIR / "alembic.ini")
    config.attributes["database_url"] = target_url
    command.upgrade(config, "head")
    target = create_db_engine(target_url)
    yield target
    target.dispose()
    with engine.connect().execution_options(isolation_level="AUTOCOMMIT") as connection:
        connection.execute(text(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)'))


def test_import_keeps_every_row_and_relationship(legacy_file: Path, target: Engine) -> None:
    before = legacy_file.read_bytes()

    report = import_sqlite(legacy_file, target)

    assert legacy_file.read_bytes() == before  # opened read-only
    assert report.rows == {
        "life_areas": 2,
        "projects": 2,
        "project_sections": 1,
        "settings": 1,
        "tasks": 3,
        "subtasks": 1,
    }
    assert report.skipped_tables == {"status_changes": 1}
    # settings lost its integer key: it is one row per user now.
    assert report.dropped_columns == {
        "settings": ["auto_backup", "backup_folder", "id", "keep_backups"]
    }

    with Session(target) as session:
        bind_user(session, DEFAULT_USER_ID)
        health, career = session.scalars(select(LifeArea).order_by(LifeArea.id)).all()
        assert (health.title, career.title) == ("Health", "Career")  # old id order kept
        assert health.id.version == 7
        assert health.created_at == datetime(2026, 11, 1, 9, 30, 0, 123456)

        portfolio, search = session.scalars(select(Project).order_by(Project.id)).all()
        assert portfolio.parent_project_id == search.id
        assert {portfolio.life_area_id, search.life_area_id} == {career.id}
        assert search.metrics_enabled is True
        assert search.due_date == date(2026, 12, 24)

        section = session.scalars(select(ProjectSection)).one()
        sketch, run, thought = session.scalars(select(Task).order_by(Task.id)).all()
        assert (sketch.project_id, sketch.section_id, sketch.life_area_id) == (
            portfolio.id,
            section.id,
            career.id,
        )
        assert sketch.scheduled_time is not None
        assert sketch.scheduled_time.isoformat() == "08:15:00"
        assert (run.life_area_id, run.status, run.completed_at) == (
            health.id,
            "done",
            datetime(2026, 11, 1, 9, 30, 0, 123456),
        )
        assert (thought.life_area_id, thought.project_id) == (None, None)
        assert session.scalars(select(Subtask)).one().task_id == sketch.id

        settings = session.get(AppSettings, DEFAULT_USER_ID)
        assert settings is not None
        assert (settings.open_on_start, settings.time_format, settings.theme) == (
            "tasks",
            "24h",
            "dark",
        )

    # Everything belongs to the local developer, and nobody else sees it.
    with Session(target) as other:
        bind_user(other, "someone_else")
        assert other.scalars(select(Task)).all() == []
        assert other.get(AppSettings, DEFAULT_USER_ID) is None


def test_import_refuses_a_database_with_data(legacy_file: Path, target: Engine) -> None:
    import_sqlite(legacy_file, target)

    with pytest.raises(RuntimeError, match="already has data"):
        import_sqlite(legacy_file, target)
