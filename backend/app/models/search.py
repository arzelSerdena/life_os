"""Full-text search columns for the Ctrl K palette.

Tasks, subtasks, projects and tags carry a generated `search_vector` (Postgres keeps it up to
date on every write) with a GIN index. The text is folded with `evern_unaccent`, an
IMMUTABLE wrapper around `unaccent` (which is only STABLE, so it can't be used in a
generated column or an index by itself), and parsed with the `simple` configuration: no
stemming and no stop words, so names and words in any language match as typed.
"""

from typing import Any

from sqlalchemy import DDL, Computed, Index, event
from sqlalchemy.dialects.postgresql import TSVECTOR
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base

SEARCH_CONFIG = "simple"

CREATE_UNACCENT_FUNCTION = """
CREATE OR REPLACE FUNCTION evern_unaccent(text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
AS $$ SELECT public.unaccent('public.unaccent'::regdictionary, $1) $$
"""
DROP_UNACCENT_FUNCTION = "DROP FUNCTION IF EXISTS evern_unaccent(text)"

# The tests build their schema with `create_all`, which needs the function first.
event.listen(Base.metadata, "before_create", DDL(CREATE_UNACCENT_FUNCTION))


def search_expression(*columns: str) -> str:
    """The SQL for a generated tsvector over `columns` (the first is NOT NULL)."""
    first, *rest = columns
    text = " || ' ' || ".join([first, *(f"coalesce({column}, '')" for column in rest)])
    return f"to_tsvector('{SEARCH_CONFIG}'::regconfig, evern_unaccent({text}))"


def search_column(*columns: str) -> Mapped[Any]:
    """A deferred generated column: never loaded unless a query names it."""
    return mapped_column(
        TSVECTOR, Computed(search_expression(*columns), persisted=True), deferred=True
    )


def search_index(table: str) -> Index:
    return Index(f"idx_{table}_search", "search_vector", postgresql_using="gin")
