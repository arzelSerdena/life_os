"""Settings: `onboarded_at`, when the user finished the welcome dialog.

NULL means the app shows the welcome dialog on the next load. Everyone who already has a
settings row has been using the app, so their rows are marked onboarded now.

Revision ID: 0009
Revises: 0008
Create Date: 2026-12-02
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0009"
down_revision: str | Sequence[str] | None = "0008"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("settings", sa.Column("onboarded_at", sa.DateTime(), nullable=True))
    op.execute("UPDATE settings SET onboarded_at = now()")


def downgrade() -> None:
    op.drop_column("settings", "onboarded_at")
