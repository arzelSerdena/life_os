from datetime import UTC, datetime
from uuid import UUID, uuid7

from sqlalchemy import DateTime, MetaData, Text, func
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

# Migrations can only alter constraints that have predictable names.
NAMING_CONVENTION = {
    "ix": "ix_%(column_0_label)s",
    "uq": "uq_%(table_name)s_%(column_0_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
    "pk": "pk_%(table_name)s",
}


def new_id() -> UUID:
    """A UUIDv7: unique everywhere, and sorts by creation time like the old integer ids."""
    return uuid7()


def utc_now() -> datetime:
    """The current UTC time, naive to match how `_at` columns are stored."""
    return datetime.now(UTC).replace(tzinfo=None)


class Base(DeclarativeBase):
    metadata = MetaData(naming_convention=NAMING_CONVENTION)


class TenantMixin:
    """Rows that belong to one user: every table has it.

    Nothing sets or filters `user_id` by hand. `app.tenancy` stamps it on new rows and adds
    `user_id = <the request's user>` to every ORM SELECT, UPDATE and DELETE.
    """

    user_id: Mapped[str] = mapped_column(Text, index=True)


class BaseMixin(TenantMixin):
    """Standard columns. Timestamps are naive UTC; every connection runs in UTC."""

    id: Mapped[UUID] = mapped_column(primary_key=True, default=new_id)
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, server_default=func.now(), onupdate=func.now()
    )


class SoftDeleteMixin:
    """Rows that go to the 30-day Trash instead of being deleted at once.

    `deleted_at` set means the row is in the Trash. Every ORM SELECT leaves such rows out
    (see `app.models.soft_delete`); the Trash itself asks for them with
    `execution_options(include_deleted=True)`. Rows deleted together share one `deleted_at`,
    which is how the Trash knows what went with what.
    """

    deleted_at: Mapped[datetime | None] = mapped_column(DateTime)
