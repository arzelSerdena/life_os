"""Subscribed calendars: the `.ics` addresses a user follows, and their cached events.

`external_calendar_feeds` holds each subscription (name, colour, address, whether it shows,
and how the last refresh went). `external_calendar_events` caches each one's occurrences
from 3 months back to 12 ahead, in the user's local time; refreshing replaces them.

Revision ID: 0008
Revises: 0007
Create Date: 2026-12-01
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0008"
down_revision: str | Sequence[str] | None = "0007"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "external_calendar_feeds",
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("url", sa.Text(), nullable=False),
        sa.Column("color", sa.Text(), server_default="blue", nullable=False),
        sa.Column("visible", sa.Boolean(), server_default=sa.true(), nullable=False),
        sa.Column("last_error", sa.Text(), nullable=True),
        sa.Column("last_fetched_at", sa.DateTime(), nullable=True),
        sa.Column("last_attempted_at", sa.DateTime(), nullable=True),
        sa.Column("etag", sa.Text(), nullable=True),
        sa.Column("user_id", sa.Text(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint(
            "length(name) BETWEEN 1 AND 100", name=op.f("ck_external_calendar_feeds_name_length")
        ),
        sa.CheckConstraint(
            "length(url) BETWEEN 1 AND 2000", name=op.f("ck_external_calendar_feeds_url_length")
        ),
        sa.CheckConstraint(
            "length(color) BETWEEN 1 AND 50", name=op.f("ck_external_calendar_feeds_color_length")
        ),
        sa.CheckConstraint(
            "last_error IS NULL OR length(last_error) <= 500",
            name=op.f("ck_external_calendar_feeds_error_length"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_external_calendar_feeds")),
    )
    op.create_index(
        op.f("ix_external_calendar_feeds_user_id"), "external_calendar_feeds", ["user_id"]
    )

    op.create_table(
        "external_calendar_events",
        sa.Column("feed_id", sa.Uuid(), nullable=False),
        sa.Column("uid", sa.Text(), nullable=False),
        sa.Column("title", sa.Text(), nullable=False),
        sa.Column("location", sa.Text(), nullable=True),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("start_date", sa.Date(), nullable=False),
        sa.Column("end_date", sa.Date(), nullable=False),
        sa.Column("start_time", sa.Time(), nullable=True),
        sa.Column("end_time", sa.Time(), nullable=True),
        sa.Column("user_id", sa.Text(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint(
            "length(uid) BETWEEN 1 AND 500", name=op.f("ck_external_calendar_events_uid_length")
        ),
        sa.CheckConstraint(
            "length(title) BETWEEN 1 AND 200",
            name=op.f("ck_external_calendar_events_title_length"),
        ),
        sa.CheckConstraint(
            "location IS NULL OR length(location) <= 300",
            name=op.f("ck_external_calendar_events_location_length"),
        ),
        sa.CheckConstraint(
            "notes IS NULL OR length(notes) <= 5000",
            name=op.f("ck_external_calendar_events_notes_length"),
        ),
        sa.CheckConstraint(
            "end_date >= start_date", name=op.f("ck_external_calendar_events_end_after_start")
        ),
        sa.CheckConstraint(
            "end_time IS NULL OR start_time IS NOT NULL",
            name=op.f("ck_external_calendar_events_end_time_needs_start"),
        ),
        sa.ForeignKeyConstraint(
            ["feed_id"],
            ["external_calendar_feeds.id"],
            name=op.f("fk_external_calendar_events_feed_id_external_calendar_feeds"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_external_calendar_events")),
    )
    op.create_index(
        op.f("ix_external_calendar_events_user_id"), "external_calendar_events", ["user_id"]
    )
    op.create_index(
        "ix_external_calendar_events_feed_dates",
        "external_calendar_events",
        ["feed_id", "start_date", "end_date"],
    )


def downgrade() -> None:
    op.drop_table("external_calendar_events")
    op.drop_table("external_calendar_feeds")
