"""Search for the Ctrl K palette: life areas, projects, routines and tasks.

Titles match anywhere, ignoring case and accents ("cafe" finds "Café"). Projects and tasks
also match on full-text search (Postgres `tsvector`, see `app.models.search`): every word
of the query, as the start of a word, in the title or notes, and for tasks in a subtask or
a tag name. A query starting with `#` looks for tasks by tag name alone.

Archived items are left out (they are found in Finished & archived), and so are cancelled
tasks, which are hidden by default.
"""

import re
import unicodedata
from dataclasses import dataclass
from typing import Any, Literal
from uuid import UUID

from sqlalchemy import ColumnElement, Text, case, exists, func, literal_column, or_, select
from sqlalchemy.orm import InstrumentedAttribute, Session, aliased

from app.models import LifeArea, Project, Routine, Subtask, Tag, Task, TaskTag
from app.models.search import SEARCH_CONFIG
from app.services.visibility import in_live_area

SearchKind = Literal["life_area", "project", "routine", "task"]
MatchedIn = Literal["title", "notes", "subtask", "tag"]

_SNIPPET_CHARS = 80
_CONFIG = literal_column(f"'{SEARCH_CONFIG}'::regconfig")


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
    matched_in: MatchedIn = "title"
    snippet: str | None = None


def _fold(query: str) -> str:
    """The query without accents, as Postgres's `unaccent` reads titles."""
    decomposed = unicodedata.normalize("NFKD", query)
    return "".join(char for char in decomposed if not unicodedata.combining(char))


def _words(query: str) -> list[str]:
    """The query's words, folded and lower-cased: letters and digits only, so the
    tsquery built from them needs no escaping."""
    return re.findall(r"[^\W_]+", _fold(query).lower())


def _tsquery(words: list[str]) -> ColumnElement[Any]:
    """Every word, each as the start of a word: `run sho` finds "running shoes"."""
    return func.to_tsquery(_CONFIG, " & ".join(f"{word}:*" for word in words))


def _vector(*columns: Any) -> ColumnElement[Any]:
    """The same text as a generated `search_vector`, for telling which part matched."""
    text = func.concat_ws(" ", *columns)
    return func.to_tsvector(_CONFIG, func.evern_unaccent(text, type_=Text))


def _plain(title: InstrumentedAttribute[str]) -> ColumnElement[str]:
    return func.unaccent(title, type_=Text)


def _matches(title: InstrumentedAttribute[str], query: str) -> ColumnElement[bool]:
    """Case- and accent-insensitive: "cafe" finds "Café"."""
    return _plain(title).icontains(_fold(query), autoescape=True)


def _rank(title: InstrumentedAttribute[str], query: str) -> ColumnElement[int]:
    """0 when the title starts with the query, 1 when a word in it does, 2 when it contains
    it, 3 otherwise (a full-text match elsewhere)."""
    folded = _fold(query)
    return case(
        (_plain(title).istartswith(folded, autoescape=True), 0),
        (_plain(title).icontains(" " + folded, autoescape=True), 1),
        (_plain(title).icontains(folded, autoescape=True), 2),
        else_=3,
    )


def _snippet(notes: str | None, words: list[str]) -> str | None:
    """The stretch of the notes around the first word that matched, on one line."""
    if not notes:
        return None
    flat = " ".join(notes.split())
    folded = _fold(flat).lower()
    starts = [match.start() for word in words if (match := re.search(rf"\b{word}", folded))]
    at = min(starts, default=0)
    begin = max(0, at - _SNIPPET_CHARS // 3)
    text = flat[begin : begin + _SNIPPET_CHARS]
    return ("…" if begin else "") + text + ("…" if begin + _SNIPPET_CHARS < len(flat) else "")


def _tag_named(words: list[str], tags: list[Tag]) -> str | None:
    for tag in tags:
        name = _fold(tag.name).lower()
        if any(name.startswith(word) or f"-{word}" in name for word in words):
            return tag.name
    return tags[0].name if tags else None


def search(session: Session, query: str, limit: int) -> list[SearchHit]:
    """Up to `limit` hits of each kind, areas first, then projects, routines and tasks. Within
    a kind, titles that start with the query come first, then those with a word that does,
    then other title matches, then matches in notes, subtasks or tags; open tasks come before
    done ones, and the rest follow the app's own order."""
    query = query.strip()
    if not query:
        return []
    if query.startswith("#"):
        return _tasks_by_tag(session, query.lstrip("#"), limit)
    words = _words(query)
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

    project_title = _matches(Project.title, query)
    project_cond = project_title
    if words:
        project_cond = or_(project_title, Project.search_vector.op("@@")(_tsquery(words)))
    projects = session.execute(
        select(Project, LifeArea, project_title)
        .outerjoin(LifeArea, LifeArea.id == Project.life_area_id)
        .where(in_live_area(Project.life_area_id), project_cond)
        .order_by(
            _rank(Project.title, query),
            (Project.status != "active"),
            Project.sort_order,
            Project.id,
        )
        .limit(limit)
    )
    for p, a, in_title in projects:
        hits.append(
            SearchHit(
                "project",
                p.id,
                p.title,
                p.status,
                a.id if a else None,
                a.title if a else None,
                a.color if a else None,
                None,
                None,
                "title" if in_title else "notes",
                None if in_title else _snippet(p.notes, words),
            )
        )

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

    hits += _tasks(session, query, words, limit)
    return hits


def _tasks(session: Session, query: str, words: list[str], limit: int) -> list[SearchHit]:
    title_match = _matches(Task.title, query)
    if not words:
        matched: Any = literal_column("'title'")
        cond: ColumnElement[bool] = title_match
        subtask_title: Any = literal_column("NULL")
        relevance: Any = Task.updated_at  # no words to rank by
    else:
        tsquery = _tsquery(words)
        subtask_hit = (
            select(Subtask.title)
            .where(Subtask.task_id == Task.id, Subtask.search_vector.op("@@")(tsquery))
            .order_by(Subtask.sort_order, Subtask.id)
            .limit(1)
            .correlate(Task)
            .scalar_subquery()
        )
        tag_hit = exists(
            select(TaskTag.task_id)
            .join(Tag, Tag.id == TaskTag.tag_id)
            .where(TaskTag.task_id == Task.id, Tag.search_vector.op("@@")(tsquery))
            .correlate(Task)
        )
        in_text = Task.search_vector.op("@@")(tsquery)
        cond = or_(title_match, in_text, subtask_hit.is_not(None), tag_hit)
        matched = case(
            (title_match, "title"),
            (_vector(Task.title).op("@@")(tsquery), "title"),
            (subtask_hit.is_not(None), "subtask"),
            (tag_hit, "tag"),
            else_="notes",
        )
        subtask_title = subtask_hit
        relevance = func.ts_rank(Task.search_vector, tsquery)

    owner = aliased(Project)
    rows = session.execute(
        select(Task, LifeArea, owner, matched, subtask_title)
        .outerjoin(LifeArea, LifeArea.id == Task.life_area_id)
        .outerjoin(owner, owner.id == Task.project_id)
        .where(in_live_area(Task.life_area_id), Task.status != "cancelled", cond)
        .order_by(
            _rank(Task.title, query),
            (Task.status != "todo"),
            relevance.desc(),
            Task.updated_at.desc(),
            Task.id.desc(),
        )
        .limit(limit)
    )
    hits: list[SearchHit] = []
    for t, a, p, where, subtask in rows:
        snippet = None
        if where == "notes":
            snippet = _snippet(t.notes, words)
        elif where == "subtask":
            snippet = subtask
        elif where == "tag":
            snippet = _tag_named(words, t.tags)
        hits.append(_task_hit(t, a, p, where, snippet))
    return hits


def _tasks_by_tag(session: Session, name: str, limit: int) -> list[SearchHit]:
    """Tasks with a tag whose name starts with `name` (every tagged task for a bare `#`)."""
    folded = _fold(name.strip())
    tagged = (
        select(TaskTag.task_id)
        .join(Tag, Tag.id == TaskTag.tag_id)
        .where(_plain(Tag.name).istartswith(folded, autoescape=True))
    )
    owner = aliased(Project)
    rows = session.execute(
        select(Task, LifeArea, owner)
        .outerjoin(LifeArea, LifeArea.id == Task.life_area_id)
        .outerjoin(owner, owner.id == Task.project_id)
        .where(
            in_live_area(Task.life_area_id),
            Task.status != "cancelled",
            Task.id.in_(tagged),
        )
        .order_by((Task.status != "todo"), Task.updated_at.desc(), Task.id.desc())
        .limit(limit)
    )
    words = [folded.lower()] if folded else []
    return [_task_hit(t, a, p, "tag", _tag_named(words, t.tags)) for t, a, p in rows]


def _task_hit(
    t: Task, a: LifeArea | None, p: Project | None, matched_in: Any, snippet: str | None
) -> SearchHit:
    return SearchHit(
        "task",
        t.id,
        t.title,
        t.status,
        t.life_area_id,
        a.title if a else None,
        a.color if a else None,
        t.project_id,
        p.title if p else None,
        matched_in,
        snippet,
    )
