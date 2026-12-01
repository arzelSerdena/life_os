"""Who is making the request.

Until sign-in arrives (slice 4.4, Clerk), every request is the local developer's
(`DEFAULT_USER_ID`, which also owns the data migrated from before multi-tenancy). Outside
production an `X-Dev-User-Id` header picks another user, which the tenancy tests use. In
production nobody is signed in yet, so every request is refused.
"""

from typing import Annotated

from fastapi import Depends, HTTPException, Request, status

from app.config import get_settings

DEFAULT_USER_ID = "dev_user_1"
DEV_USER_HEADER = "x-dev-user-id"


def get_user_id(request: Request) -> str:
    if get_settings().app_env == "production":
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Sign-in isn't set up yet")
    user_id = request.headers.get(DEV_USER_HEADER, "").strip()
    if not user_id:
        return DEFAULT_USER_ID
    if len(user_id) > 200:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "That user id is too long")
    return user_id


UserIdDep = Annotated[str, Depends(get_user_id)]
