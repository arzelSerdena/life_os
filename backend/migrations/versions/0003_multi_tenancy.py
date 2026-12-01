"""Multi-tenancy: user_id on every table, settings per user with a time zone.

- Every table gets an indexed `user_id TEXT NOT NULL`. Existing rows belong to
  `dev_user_1`, the local developer (`app.auth.DEFAULT_USER_ID`).
- `settings` goes from one row (id = 1) to one row per user, keyed by `user_id`, and gains
  timezone (default UTC: the first request adopts the browser's zone), week_starts_on,
  enabled_modules and onboarding_seeded.
- Tasks get the per-user composite indexes deferred from 0002.

Revision ID: 0003
Revises: 0002
Create Date: 2026-12-01
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0003"
down_revision: str | Sequence[str] | None = "0002"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

EXISTING_USER = "dev_user_1"

TENANT_TABLES = (
    "block_templates",
    "duration_presets",
    "life_areas",
    "routines",
    "status_changes",
    "block_schedules",
    "block_steps",
    "projects",
    "routine_schedules",
    "block_instances",
    "block_pauses",
    "events",
    "project_sections",
    "routine_steps",
    "event_exceptions",
    "metrics",
    "routine_logs",
    "routine_pauses",
    "task_templates",
    "block_template_items",
    "metric_entries",
    "metric_targets",
    "task_template_subtasks",
    "tasks",
    "block_instance_items",
    "subtasks",
)

TASK_INDEXES = {
    "idx_tasks_user_scheduled": ["user_id", "deleted_at", "scheduled_date"],
    "idx_tasks_user_status": ["user_id", "deleted_at", "status"],
    "idx_tasks_user_project": ["user_id", "project_id", "deleted_at"],
}


def _add_user_id(table: str) -> None:
    op.add_column(table, sa.Column("user_id", sa.Text(), nullable=True))
    op.execute(sa.text(f"UPDATE {table} SET user_id = :user").bindparams(user=EXISTING_USER))
    op.alter_column(table, "user_id", nullable=False)


def upgrade() -> None:
    for table in TENANT_TABLES:
        _add_user_id(table)
        op.create_index(op.f(f"ix_{table}_user_id"), table, ["user_id"])
    for name, columns in TASK_INDEXES.items():
        op.create_index(name, "tasks", columns)

    # ---------- settings: one row per user
    _add_user_id("settings")
    op.drop_constraint(op.f("ck_settings_single_row"), "settings", type_="check")
    op.drop_constraint(op.f("pk_settings"), "settings", type_="primary")
    op.drop_column("settings", "id")
    op.create_primary_key(op.f("pk_settings"), "settings", ["user_id"])
    op.add_column(
        "settings", sa.Column("timezone", sa.Text(), server_default="UTC", nullable=False)
    )
    op.add_column(
        "settings", sa.Column("week_starts_on", sa.Integer(), server_default="0", nullable=False)
    )
    op.add_column(
        "settings",
        sa.Column(
            "enabled_modules",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'{}'::jsonb"),
            nullable=False,
        ),
    )
    op.add_column(
        "settings",
        sa.Column("onboarding_seeded", sa.Boolean(), server_default=sa.false(), nullable=False),
    )
    op.create_check_constraint(
        op.f("ck_settings_week_starts_on"), "settings", "week_starts_on BETWEEN 0 AND 6"
    )
    op.create_check_constraint(
        op.f("ck_settings_timezone_length"), "settings", "length(timezone) BETWEEN 1 AND 64"
    )


def downgrade() -> None:
    # One settings row survives: the existing user's if there is one.
    op.execute(
        sa.text(
            "DELETE FROM settings WHERE user_id <> COALESCE("
            "(SELECT user_id FROM settings WHERE user_id = :user), "
            "(SELECT min(user_id) FROM settings))"
        ).bindparams(user=EXISTING_USER)
    )
    op.drop_constraint(op.f("ck_settings_timezone_length"), "settings", type_="check")
    op.drop_constraint(op.f("ck_settings_week_starts_on"), "settings", type_="check")
    for column in ("onboarding_seeded", "enabled_modules", "week_starts_on", "timezone"):
        op.drop_column("settings", column)
    op.drop_constraint(op.f("pk_settings"), "settings", type_="primary")
    op.add_column("settings", sa.Column("id", sa.Integer(), server_default="1", nullable=False))
    op.alter_column("settings", "id", server_default=None)
    op.create_primary_key(op.f("pk_settings"), "settings", ["id"])
    op.create_check_constraint(op.f("ck_settings_single_row"), "settings", "id = 1")
    op.drop_column("settings", "user_id")

    for name in TASK_INDEXES:
        op.drop_index(name, table_name="tasks")
    for table in reversed(TENANT_TABLES):
        op.drop_index(op.f(f"ix_{table}_user_id"), table_name=table)
        op.drop_column(table, "user_id")
