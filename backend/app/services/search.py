"""Search for the Ctrl K palette: life areas, projects, routines and tasks whose title
contains the query, case-insensitively. Archived items are left out (they are found in
Finished & archived), and so are cancelled tasks, which are hidden by default."""

import unicodedata
from dataclasses import dataclass
from typing import Literal
from uuid import UUID

from sqlalchemy import ColumnElement, Text, case, func, select
from sqlalchemy.orm import InstrumentedAttribute, Session, aliased

from app.models import LifeArea, Project, Routine, Task
from app.services.visibility import in_live_area

SearchKind = Literal["life_area", "project", "routine", "task"]


@dataclass(frozen=True)
class SearchHit:
    kind: SearchKind
    id: UUID
    title: str
    status: str | None
    life_area_id: UUID | None
    life_area_title: str | None
    life_area_color: str | None
    project_id: UUID | None
    project_title: str | None


def _fold(query: str) -> str:
    """The query without accents, as Postgres's `unaccent` reads titles."""
    decomposed = unicodedata.normalize("NFKD", query)
    return "".join(char for char in decomposed if not unicodedata.combining(char))


def _plain(title: InstrumentedAttribute[str]) -> ColumnElement[str]:
    return func.unaccent(title, type_=Text)


def _matches(title: InstrumentedAttribute[str], query: str) -> ColumnElement[bool]:
    """Case- and accent-insensitive: "cafe" finds "Café"."""
    return _plain(title).icontains(_fold(query), autoescape=True)


def _rank(title: InstrumentedAttribute[str], query: str) -> ColumnElement[int]:
    """0 when the title starts with the query, 1 when a word in it does, 2 otherwise."""
    folded = _fold(query)
    return case(
        (_plain(title).istartswith(folded, autoescape=True), 0),
        (_plain(title).icontains(" " + folded, autoescape=True), 1),
        else_=2,
    )


def search(session: Session, query: str, limit: int) -> list[SearchHit]:
    """Up to `limit` hits of each kind, areas first, then projects, routines and tasks. Within
    a kind, titles that start with the query come first, then those with a word that does;
    open tasks come before done ones, and the rest follow the app's own order."""
    query = query.strip()
    if not query:
        return []
    hits: list[SearchHit] = []

    area_cond = _matches(LifeArea.title, query)
    areas = session.scalars(
        select(LifeArea)
        .where(LifeArea.archived_at.is_(None), area_cond)
        .order_by(_rank(LifeArea.title, query), LifeArea.sort_order, LifeArea.id)
        .limit(limit)
    )
    hits += [
        SearchHit("life_area", a.id, a.title, None, a.id, a.title, a.color, None, None)
        for a in areas
    ]

    project_cond = _matches(Project.title, query)
    projects = session.execute(
        select(Project, LifeArea)
        .join(LifeArea, LifeArea.id == Project.life_area_id)
        .where(in_live_area(Project.life_area_id), project_cond)
        .order_by(
            _rank(Project.title, query),
            (Project.status != "active"),
            Project.sort_order,
            Project.id,
        )
        .limit(limit)
    )
    hits += [
        SearchHit("project", p.id, p.title, p.status, a.id, a.title, a.color, None, None)
        for p, a in projects
    ]

    routine_cond = _matches(Routine.title, query)
    routines = session.scalars(
        select(Routine)
        .where(Routine.archived_at.is_(None), routine_cond)
        .order_by(_rank(Routine.title, query), Routine.sort_order, Routine.id)
        .limit(limit)
    )
    hits += [
        SearchHit("routine", r.id, r.title, None, None, None, None, None, None) for r in routines
    ]

    owner = aliased(Project)
    task_cond = _matches(Task.title, query)
    tasks = session.execute(
        select(Task, LifeArea, owner)
        .outerjoin(LifeArea, LifeArea.id == Task.life_area_id)
        .outerjoin(owner, owner.id == Task.project_id)
        .where(
            in_live_area(Task.life_area_id),
            Task.status != "cancelled",
            task_cond,
        )
        .order_by(
            _rank(Task.title, query),
            (Task.status != "todo"),
            Task.updated_at.desc(),
            Task.id.desc(),
        )
        .limit(limit)
    )
    hits += [
        SearchHit(
            "task",
            t.id,
            t.title,
            t.status,
            t.life_area_id,
            a.title if a else None,
            a.color if a else None,
            t.project_id,
            p.title if p else None,
        )
        for t, a, p in tasks
    ]
    return hits
