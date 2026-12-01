"""Strict multi-tenancy: every row belongs to one user, and a session only ever sees and
changes its own user's rows.

A request's session carries its user (`bind_user`, done by `app.db.get_session`). Then:

- Every ORM SELECT, UPDATE and DELETE gets `user_id = <that user>` for every tenant table
  in it (`TenantMixin`), so another user's row reads as missing and the API answers 404,
  never 403. `session.get` goes through the same filter.
- New rows get the session's `user_id` on flush. A row with another user's id is refused.
- A new or changed foreign key must not point at another user's row; one that does
  raises `NotFoundError`, which the API also answers with 404 (a key to nothing is still the
  database's to refuse). This backs up the services, which look parents up through the
  filter anyway.

Fails closed: a session with no user can't read or write tenant rows. Jobs that work across
users (the Trash purge) opt out with `ALL_TENANTS` on a statement or `session.info`.
"""

from collections import defaultdict
from collections.abc import Iterable
from functools import cache
from typing import Any

from sqlalchemy import Column, Table, event, select
from sqlalchemy.orm import Mapper, ORMExecuteState, Session, with_loader_criteria
from sqlalchemy.orm.attributes import instance_state

from app.errors import NotFoundError
from app.models.base import TenantMixin

ALL_TENANTS = {"all_tenants": True}
_USER_KEY = "user_id"
# How a 404 names what a foreign key pointed at.
_TABLE_NAMES = {
    "life_areas": "Life area",
    "projects": "Project",
    "project_sections": "Section",
    "tasks": "Task",
    "task_templates": "Task template",
    "events": "Event",
    "routines": "Routine",
    "routine_steps": "Routine step",
    "metrics": "Metric",
    "block_templates": "Block",
    "block_steps": "Block step",
    "block_schedules": "Block schedule",
    "block_instances": "Block day",
    "duration_presets": "Duration",
    "tags": "Tag",
}


class NoTenantError(RuntimeError):
    """A tenant table was touched by a session that belongs to no user."""


def bind_user(session: Session, user_id: str) -> None:
    session.info[_USER_KEY] = user_id


def current_user_id(session: Session) -> str:
    user_id = session.info.get(_USER_KEY)
    if not user_id:
        raise NoTenantError("This session belongs to no user; call app.tenancy.bind_user")
    return user_id


def _all_tenants(session: Session, options: Any = None) -> bool:
    return bool(session.info.get("all_tenants")) or bool(
        options is not None and options.get("all_tenants", False)
    )


@event.listens_for(Session, "do_orm_execute")
def _scope_to_user(state: ORMExecuteState) -> None:
    if not (state.is_select or state.is_update or state.is_delete):
        return
    # Lazy loads and refreshes follow a row that was already scoped.
    if state.is_column_load or state.is_relationship_load:
        return
    if _all_tenants(state.session, state.execution_options):
        return
    if not state.all_mappers:
        return  # Core statements on plain tables: `app.services.export` filters its own.
    user_id = current_user_id(state.session)
    state.statement = state.statement.options(
        with_loader_criteria(
            TenantMixin,
            lambda cls: cls.user_id == user_id,
            include_aliases=True,
        )
    )


@cache
def _tenant_references(mapper: Mapper[Any]) -> tuple[tuple[str, Table], ...]:
    """(attribute, referenced table) for each column that points at a tenant table's id."""
    found: dict[str, Table] = {}
    table = mapper.local_table
    for column in table.columns:
        for foreign_key in column.foreign_keys:
            target: Column[Any] = foreign_key.column
            if target.name == "id" and "user_id" in target.table.columns:
                prop = mapper.get_property_by_column(column)
                found[prop.key] = target.table  # type: ignore[assignment]
    return tuple(found.items())


def _changed_value(obj: Any, key: str, is_new: bool) -> Any:
    state = instance_state(obj)
    if is_new:
        return state.dict.get(key)
    history = state.attrs[key].history
    return history.added[0] if history.added else None


def _check_references(session: Session, user_id: str, objects: Iterable[tuple[Any, bool]]) -> None:
    wanted: dict[Table, set[Any]] = defaultdict(set)
    for obj, is_new in objects:
        for key, table in _tenant_references(instance_state(obj).mapper):
            value = _changed_value(obj, key, is_new)
            if value is not None:
                wanted[table].add(value)
    if not wanted:
        return
    connection = session.connection()
    for table, ids in wanted.items():
        # Only another user's rows: a key to nothing is still the database's to refuse.
        foreign = connection.scalars(
            select(table.c.id).where(table.c.id.in_(ids), table.c.user_id != user_id).limit(1)
        ).first()
        if foreign is not None:
            raise NotFoundError(f"{_TABLE_NAMES.get(table.name, 'Item')} not found")


@event.listens_for(Session, "before_flush")
def _stamp_and_check(session: Session, _context: Any, _instances: Any) -> None:
    new = [obj for obj in session.new if isinstance(obj, TenantMixin)]
    dirty = [
        obj
        for obj in session.dirty
        if isinstance(obj, TenantMixin) and session.is_modified(obj, include_collections=False)
    ]
    if not new and not dirty:
        return
    if _all_tenants(session):
        if any(getattr(obj, "user_id", None) is None for obj in new):
            raise NoTenantError("A new row needs a user_id when the session spans all users")
        return
    user_id = current_user_id(session)
    for obj in new:
        if obj.user_id is None:
            obj.user_id = user_id
        elif obj.user_id != user_id:
            raise NoTenantError("A row can't be created for another user")
    for obj in dirty:
        if instance_state(obj).attrs["user_id"].history.added:
            raise NoTenantError("A row can't move to another user")
    _check_references(session, user_id, [(o, True) for o in new] + [(o, False) for o in dirty])
