"""Domain v2 and the Trash: simpler statuses, optional owners, deleted_at.

- Tasks and projects lose archived_at: an archived open task becomes cancelled, an archived
  active project becomes cancelled. Projects gain on_hold.
- Subtasks are to do or done: cancelled ones go back to to do.
- Projects, events and routine steps may have no life area (standalone or unowned). Items
  get a plain key on project_id because the composite key isn't checked while life_area_id
  is NULL, and tasks and templates drop the "project needs a life area" CHECK.
- deleted_at (the 30-day Trash) on life areas, projects, tasks, task templates, events,
  routines, routine steps and metrics, with partial indexes for listing the Trash.
- tasks.estimate_minutes; task_templates.paused_until and rollover_if_missed.

Revision ID: 0002
Revises: 0001
Create Date: 2026-12-01
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0002"
down_revision: str | Sequence[str] | None = "0001"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TRASH_TABLES = (
    "life_areas",
    "projects",
    "tasks",
    "task_templates",
    "events",
    "routines",
    "routine_steps",
    "metrics",
)
# Tables that get a partial index for listing what's in the Trash.
TRASH_INDEXES = ("projects", "tasks", "task_templates", "events")
PROJECT_KEYS = ("tasks", "task_templates", "events", "routine_steps", "metrics")


def upgrade() -> None:
    # ---------- data first, while the old columns and CHECKs are still there
    op.execute(
        "UPDATE tasks SET status = 'cancelled', cancelled_at = archived_at "
        "WHERE archived_at IS NOT NULL AND status = 'todo'"
    )
    op.execute(
        "UPDATE projects SET status = 'cancelled', cancelled_at = archived_at "
        "WHERE archived_at IS NOT NULL AND status = 'active'"
    )
    op.execute(
        "UPDATE subtasks SET status = 'todo', cancelled_at = NULL WHERE status = 'cancelled'"
    )
    # Undo history that would write columns or values that no longer exist.
    op.execute(
        "DELETE FROM status_changes WHERE entity_type = 'subtask' "
        "OR (entity_type IN ('task', 'project') AND field = 'archived_at')"
    )

    # ---------- statuses
    op.drop_constraint(op.f("ck_projects_status_values"), "projects", type_="check")
    op.create_check_constraint(
        op.f("ck_projects_status_values"),
        "projects",
        "status IN ('active', 'on_hold', 'done', 'cancelled')",
    )
    op.drop_column("projects", "archived_at")
    op.drop_column("tasks", "archived_at")

    # 0001 named the subtask CHECKs after tasks (they shared constraint objects); give them
    # their own names while replacing them.
    for name in ("status_values", "cancelled_timestamp", "done_timestamp"):
        op.drop_constraint(op.f(f"ck_tasks_{name}"), "subtasks", type_="check")
    op.drop_column("subtasks", "cancelled_at")
    op.create_check_constraint(
        op.f("ck_subtasks_status_values"), "subtasks", "status IN ('todo', 'done')"
    )
    op.create_check_constraint(
        op.f("ck_subtasks_done_timestamp"),
        "subtasks",
        "(status = 'done') = (completed_at IS NOT NULL)",
    )

    # ---------- optional owners
    for table in ("projects", "events", "routine_steps"):
        op.alter_column(table, "life_area_id", existing_type=sa.UUID(), nullable=True)
    op.drop_constraint(op.f("ck_tasks_project_needs_area"), "tasks", type_="check")
    op.drop_constraint(
        op.f("ck_task_templates_project_needs_area"), "task_templates", type_="check"
    )
    for table in PROJECT_KEYS:
        op.create_foreign_key(
            op.f(f"fk_{table}_project_exists"), table, "projects", ["project_id"], ["id"]
        )
    op.create_foreign_key(
        op.f("fk_projects_parent_exists"), "projects", "projects", ["parent_project_id"], ["id"]
    )

    # ---------- Trash
    for table in TRASH_TABLES:
        op.add_column(table, sa.Column("deleted_at", sa.DateTime(), nullable=True))
    for table in TRASH_INDEXES:
        op.create_index(
            f"idx_{table}_deleted",
            table,
            ["deleted_at"],
            postgresql_where="deleted_at IS NOT NULL",
        )

    # ---------- new task and recurring-task fields
    op.add_column("tasks", sa.Column("estimate_minutes", sa.Integer(), nullable=True))
    op.create_check_constraint(
        op.f("ck_tasks_estimate_minutes"),
        "tasks",
        "estimate_minutes IS NULL OR estimate_minutes BETWEEN 1 AND 1440",
    )
    op.add_column("task_templates", sa.Column("paused_until", sa.Date(), nullable=True))
    op.add_column(
        "task_templates",
        sa.Column(
            "rollover_if_missed", sa.Boolean(), server_default=sa.text("false"), nullable=False
        ),
    )
    op.create_check_constraint(
        op.f("ck_task_templates_paused_until_needs_pause"),
        "task_templates",
        "paused_until IS NULL OR paused_at IS NOT NULL",
    )
    op.create_check_constraint(
        op.f("ck_task_templates_rollover_needs_rule"),
        "task_templates",
        "rrule IS NOT NULL OR NOT rollover_if_missed",
    )


def downgrade() -> None:
    """Back to 0001. Fails while a standalone project or an unowned event or step
    exists. Rows in the Trash come back as live rows."""
    op.drop_constraint(
        op.f("ck_task_templates_rollover_needs_rule"), "task_templates", type_="check"
    )
    op.drop_constraint(
        op.f("ck_task_templates_paused_until_needs_pause"), "task_templates", type_="check"
    )
    op.drop_column("task_templates", "rollover_if_missed")
    op.drop_column("task_templates", "paused_until")
    op.drop_constraint(op.f("ck_tasks_estimate_minutes"), "tasks", type_="check")
    op.drop_column("tasks", "estimate_minutes")

    for table in TRASH_INDEXES:
        op.drop_index(f"idx_{table}_deleted", table_name=table)
    for table in TRASH_TABLES:
        op.drop_column(table, "deleted_at")

    op.drop_constraint(op.f("fk_projects_parent_exists"), "projects", type_="foreignkey")
    for table in PROJECT_KEYS:
        op.drop_constraint(op.f(f"fk_{table}_project_exists"), table, type_="foreignkey")
    op.create_check_constraint(
        op.f("ck_task_templates_project_needs_area"),
        "task_templates",
        "project_id IS NULL OR life_area_id IS NOT NULL",
    )
    op.create_check_constraint(
        op.f("ck_tasks_project_needs_area"),
        "tasks",
        "project_id IS NULL OR life_area_id IS NOT NULL",
    )
    for table in ("projects", "events", "routine_steps"):
        op.alter_column(table, "life_area_id", existing_type=sa.UUID(), nullable=False)

    op.add_column("subtasks", sa.Column("cancelled_at", sa.DateTime(), nullable=True))
    op.drop_constraint(op.f("ck_subtasks_status_values"), "subtasks", type_="check")
    op.drop_constraint(op.f("ck_subtasks_done_timestamp"), "subtasks", type_="check")
    op.create_check_constraint(
        op.f("ck_tasks_status_values"), "subtasks", "status IN ('todo', 'done', 'cancelled')"
    )
    op.create_check_constraint(
        op.f("ck_tasks_done_timestamp"),
        "subtasks",
        "(status = 'done') = (completed_at IS NOT NULL)",
    )
    op.create_check_constraint(
        op.f("ck_tasks_cancelled_timestamp"),
        "subtasks",
        "(status = 'cancelled') = (cancelled_at IS NOT NULL)",
    )

    op.add_column("tasks", sa.Column("archived_at", sa.DateTime(), nullable=True))
    op.add_column("projects", sa.Column("archived_at", sa.DateTime(), nullable=True))
    op.execute("UPDATE projects SET status = 'active' WHERE status = 'on_hold'")
    op.drop_constraint(op.f("ck_projects_status_values"), "projects", type_="check")
    op.create_check_constraint(
        op.f("ck_projects_status_values"), "projects", "status IN ('active', 'done', 'cancelled')"
    )
