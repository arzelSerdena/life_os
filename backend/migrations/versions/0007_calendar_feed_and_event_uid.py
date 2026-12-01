"""Calendar sync: the outbound feed's token and flags, and imported events' UIDs.

`calendar_feed_tokens` holds one row per user who has turned the `.ics` feed on.
`events.ical_uid` keeps the UID of an event imported from an `.ics` file, unique per user,
so importing the same file again skips what is already there.

Revision ID: 0007
Revises: 0006
Create Date: 2026-12-01
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0007"
down_revision: str | Sequence[str] | None = "0006"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "calendar_feed_tokens",
        sa.Column("user_id", sa.Text(), nullable=False),
        sa.Column("token", sa.Text(), nullable=False),
        sa.Column("include_events", sa.Boolean(), server_default=sa.true(), nullable=False),
        sa.Column("include_timed_tasks", sa.Boolean(), server_default=sa.true(), nullable=False),
        sa.Column("include_all_day_tasks", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.Column("include_blocks", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.Column("created_at", sa.DateTime(), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint(
            "length(token) BETWEEN 32 AND 128", name=op.f("ck_calendar_feed_tokens_token_length")
        ),
        sa.PrimaryKeyConstraint("user_id", name=op.f("pk_calendar_feed_tokens")),
    )
    op.create_index("uq_calendar_feed_tokens_token", "calendar_feed_tokens", ["token"], unique=True)

    op.add_column("events", sa.Column("ical_uid", sa.Text(), nullable=True))
    op.create_check_constraint(
        op.f("ck_events_ical_uid_length"),
        "events",
        "ical_uid IS NULL OR length(ical_uid) BETWEEN 1 AND 500",
    )
    op.create_index(
        "uq_events_user_ical_uid",
        "events",
        ["user_id", "ical_uid"],
        unique=True,
        postgresql_where=sa.text("ical_uid IS NOT NULL"),
    )


def downgrade() -> None:
    op.drop_index("uq_events_user_ical_uid", table_name="events")
    op.drop_constraint(op.f("ck_events_ical_uid_length"), "events", type_="check")
    op.drop_column("events", "ical_uid")
    op.drop_table("calendar_feed_tokens")
