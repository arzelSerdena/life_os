"""Who is making the request.

Signed-in requests carry a Clerk session token (`Authorization: Bearer <jwt>`), verified
with RS256 against Clerk's published keys (`clerk_jwks_url`); the user is the token's `sub`.

Local development and the tests run without Clerk when `dev_auth_bypass` is on (never in
production, which `Settings` refuses at start-up): a request without a token is the local
developer's (`DEFAULT_USER_ID`, who also owns the data from before multi-tenancy), and an
`X-Dev-User-Id` header picks another user, which the tenancy tests use. A token is still
verified when one is sent and Clerk is configured, so sign-in can be tried locally.
"""

from functools import lru_cache
from typing import Annotated, Any

import jwt
from fastapi import Depends, HTTPException, Request, status

from app.config import Settings, get_settings

DEFAULT_USER_ID = "dev_user_1"
DEV_USER_HEADER = "x-dev-user-id"
MAX_USER_ID_LENGTH = 200
# Clock drift allowed between Clerk and this server. Clerk's tokens live 60 seconds.
LEEWAY_SECONDS = 10


def _unauthorized(message: str) -> HTTPException:
    return HTTPException(
        status.HTTP_401_UNAUTHORIZED, message, headers={"WWW-Authenticate": "Bearer"}
    )


def dev_bypass_active(settings: Settings) -> bool:
    return settings.dev_auth_bypass and settings.app_env != "production"


@lru_cache
def _jwks_client(url: str) -> jwt.PyJWKClient:
    """Clerk's public keys, fetched once and kept (a new key id fetches them again)."""
    return jwt.PyJWKClient(url, cache_keys=True, lifespan=3600, timeout=5)


def verify_clerk_token(token: str, settings: Settings) -> str:
    """The user id (`sub`) of a valid Clerk session token, or 401."""
    if not settings.clerk_jwks_url:
        raise _unauthorized("Sign-in isn't set up")
    try:
        key = _jwks_client(settings.clerk_jwks_url).get_signing_key_from_jwt(token)
    except jwt.PyJWKClientConnectionError as error:
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE, "Sign-in is unavailable right now"
        ) from error
    except jwt.PyJWTError as error:
        raise _unauthorized("That sign-in isn't valid") from error
    try:
        claims: dict[str, Any] = jwt.decode(
            token,
            key=key,
            algorithms=["RS256"],
            leeway=LEEWAY_SECONDS,
            options={"require": ["exp", "iat", "sub"], "verify_aud": False},
        )
    except jwt.ExpiredSignatureError as error:
        raise _unauthorized("Your sign-in has expired") from error
    except jwt.PyJWTError as error:
        raise _unauthorized("That sign-in isn't valid") from error
    # Clerk names the origin a token was made for; only our own sites may use one.
    parties = settings.clerk_authorized_parties
    if parties and claims.get("azp") not in parties:
        raise _unauthorized("That sign-in is for another site")
    user_id = claims["sub"]
    if not isinstance(user_id, str) or not user_id or len(user_id) > MAX_USER_ID_LENGTH:
        raise _unauthorized("That sign-in isn't valid")
    return user_id


def _bearer_token(request: Request) -> str | None:
    header = request.headers.get("authorization", "")
    scheme, _, token = header.partition(" ")
    if scheme.lower() != "bearer" or not token.strip():
        return None
    return token.strip()


def get_user_id(request: Request) -> str:
    settings = get_settings()
    token = _bearer_token(request)
    if token is not None and (settings.clerk_jwks_url or not dev_bypass_active(settings)):
        return verify_clerk_token(token, settings)
    if dev_bypass_active(settings):
        user_id = request.headers.get(DEV_USER_HEADER, "").strip()
        if not user_id:
            return DEFAULT_USER_ID
        if len(user_id) > MAX_USER_ID_LENGTH:
            raise _unauthorized("That user id is too long")
        return user_id
    raise _unauthorized("Sign in to continue")


UserIdDep = Annotated[str, Depends(get_user_id)]
