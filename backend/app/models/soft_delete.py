"""Hide rows in the Trash from every ORM SELECT unless a query asks for them.

`session.execute(select(...).execution_options(include_deleted=True))` (or the same option
on `session.get`) sees deleted rows too. Updates and deletes are never filtered.
"""

from sqlalchemy import event
from sqlalchemy.orm import ORMExecuteState, Session, with_loader_criteria

from app.models.base import SoftDeleteMixin

INCLUDE_DELETED = {"include_deleted": True}


@event.listens_for(Session, "do_orm_execute")
def _hide_deleted(state: ORMExecuteState) -> None:
    if (
        state.is_select
        and not state.is_column_load
        and not state.is_relationship_load
        and not state.execution_options.get("include_deleted", False)
    ):
        state.statement = state.statement.options(
            with_loader_criteria(
                SoftDeleteMixin,
                lambda cls: cls.deleted_at.is_(None),
                include_aliases=True,
            )
        )
