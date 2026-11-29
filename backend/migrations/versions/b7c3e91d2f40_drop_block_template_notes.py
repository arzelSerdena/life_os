"""drop block template notes

Revision ID: b7c3e91d2f40
Revises: 50abed063778
Create Date: 2026-11-29 10:00:00.000000

Blocks no longer carry notes. SQLite drops a column by rebuilding the table, and
reflection doesn't see AUTOINCREMENT, so the rebuild passes it back explicitly.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "b7c3e91d2f40"
down_revision: str | Sequence[str] | None = "50abed063778"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table(
        "block_templates", recreate="always", table_kwargs={"sqlite_autoincrement": True}
    ) as batch_op:
        batch_op.drop_constraint(op.f("ck_block_templates_notes_length"), type_="check")
        batch_op.drop_column("notes")


def downgrade() -> None:
    with op.batch_alter_table(
        "block_templates", recreate="always", table_kwargs={"sqlite_autoincrement": True}
    ) as batch_op:
        batch_op.add_column(sa.Column("notes", sa.Text(), nullable=True))
        batch_op.create_check_constraint(
            op.f("ck_block_templates_notes_length"), "notes IS NULL OR length(notes) <= 50000"
        )
