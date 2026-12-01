"""Tags and full-text search.

- `tags` (soft-deleted, names unique per user whatever their case among live tags),
  `task_tags` and `event_tags`.
- `evern_unaccent`, an IMMUTABLE wrapper around `unaccent`, and a generated
  `search_vector` with a GIN index on tasks, subtasks, projects and tags.

Revision ID: 0004
Revises: 0003
Create Date: 2026-12-01
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

from app.models.search import (
    CREATE_UNACCENT_FUNCTION,
    DROP_UNACCENT_FUNCTION,
    search_expression,
)

revision: str = "0004"
down_revision: str | Sequence[str] | None = "0003"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SEARCHED = {
    "tasks": ("title", "notes"),
    "subtasks": ("title",),
    "projects": ("title", "notes"),
}


def _add_search(table: str, columns: Sequence[str]) -> None:
    op.add_column(
        table,
        sa.Column(
            "search_vector",
            postgresql.TSVECTOR(),
            sa.Computed(search_expression(*columns), persisted=True),
        ),
    )
    op.create_index(f"idx_{table}_search", table, ["search_vector"], postgresql_using="gin")


def _link_table(name: str, item_table: str, item_column: str) -> None:
    op.create_table(
        name,
        sa.Column(item_column, sa.Uuid(), nullable=False),
        sa.Column("tag_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Text(), nullable=False),
        sa.ForeignKeyConstraint(
            [item_column],
            [f"{item_table}.id"],
            name=op.f(f"fk_{name}_{item_column}_{item_table}"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["tag_id"], ["tags.id"], name=op.f(f"fk_{name}_tag_id_tags"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint(item_column, "tag_id", name=op.f(f"pk_{name}")),
    )
    op.create_index(f"idx_{name}_tag", name, ["tag_id"])
    op.create_index(op.f(f"ix_{name}_user_id"), name, ["user_id"])


def upgrade() -> None:
    op.execute(CREATE_UNACCENT_FUNCTION)
    for table, columns in SEARCHED.items():
        _add_search(table, columns)

    op.create_table(
        "tags",
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("color", sa.Text(), nullable=True),
        sa.Column(
            "search_vector",
            postgresql.TSVECTOR(),
            sa.Computed(search_expression("name"), persisted=True),
        ),
        sa.Column("deleted_at", sa.DateTime(), nullable=True),
        sa.Column("user_id", sa.Text(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint("length(name) BETWEEN 1 AND 40", name=op.f("ck_tags_name_length")),
        sa.CheckConstraint("name !~ '[[:space:]#,]'", name=op.f("ck_tags_name_characters")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_tags")),
    )
    op.create_index(op.f("ix_tags_user_id"), "tags", ["user_id"])
    op.create_index("idx_tags_search", "tags", ["search_vector"], postgresql_using="gin")
    op.create_index(
        "uq_tags_user_name",
        "tags",
        ["user_id", sa.text("lower(name)")],
        unique=True,
        postgresql_where=sa.text("deleted_at IS NULL"),
    )
    _link_table("task_tags", "tasks", "task_id")
    _link_table("event_tags", "events", "event_id")


def downgrade() -> None:
    op.drop_table("event_tags")
    op.drop_table("task_tags")
    op.drop_table("tags")
    for table in SEARCHED:
        op.drop_index(f"idx_{table}_search", table_name=table)
        op.drop_column(table, "search_vector")
    op.execute(DROP_UNACCENT_FUNCTION)
