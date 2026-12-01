from collections.abc import Iterator
from functools import lru_cache
from typing import Annotated, Any

from fastapi import Depends
from sqlalchemy import Engine, create_engine
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session, sessionmaker

from app.auth import UserIdDep
from app.config import get_settings
from app.tenancy import ALL_TENANTS, bind_user


def create_db_engine(url: str, **kwargs: Any) -> Engine:
    """Create a PostgreSQL engine whose connections all run in UTC.

    `_at` columns hold naive UTC times, and `now()` must agree with Python's UTC clock.
    """
    if make_url(url).get_backend_name() != "postgresql":
        raise ValueError(f"Only PostgreSQL is supported, not {url.split(':', 1)[0]}")
    connect_args = {"options": "-c timezone=UTC", **kwargs.pop("connect_args", {})}
    kwargs.setdefault("pool_pre_ping", True)
    kwargs.setdefault("pool_recycle", 300)
    kwargs.setdefault("pool_size", 5)
    kwargs.setdefault("max_overflow", 10)
    return create_engine(url, connect_args=connect_args, **kwargs)


@lru_cache
def get_engine() -> Engine:
    settings = get_settings()
    # In production, SQL errors and logs never carry the values (titles, notes) sent.
    return create_db_engine(settings.database_url, hide_parameters=settings.app_env == "production")


@lru_cache
def get_session_factory() -> sessionmaker[Session]:
    return sessionmaker(bind=get_engine(), expire_on_commit=False)


def get_session(user_id: UserIdDep) -> Iterator[Session]:
    """A session that only sees and writes the signed-in user's rows (`app.tenancy`)."""
    with get_session_factory()() as session:
        bind_user(session, user_id)
        yield session


SessionDep = Annotated[Session, Depends(get_session)]


def get_system_session() -> Iterator[Session]:
    """A session for jobs that work across every user (the cron endpoints). It skips the
    tenancy filter, so only code that must see all users may use it."""
    with get_session_factory()() as session:
        session.info.update(ALL_TENANTS)
        yield session


SystemSessionDep = Annotated[Session, Depends(get_system_session)]
