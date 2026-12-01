"""Signing in: Clerk session tokens, and the local development bypass."""

import time
from typing import Any

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi import HTTPException
from fastapi.testclient import TestClient
from jwt.algorithms import RSAAlgorithm
from starlette.requests import Request

from app import auth
from app.auth import DEFAULT_USER_ID, get_user_id
from app.config import Settings

JWKS_URL = "https://clerk.example.test/.well-known/jwks.json"
SITE = "https://app.example.test"


def _key() -> rsa.RSAPrivateKey:
    return rsa.generate_private_key(public_exponent=65537, key_size=2048)


SIGNING_KEY = _key()
OTHER_KEY = _key()


class _FakeJwks:
    """Stands in for Clerk's key endpoint: knows one public key, id "k1"."""

    def get_signing_key_from_jwt(self, token: str) -> jwt.PyJWK:
        if jwt.get_unverified_header(token).get("kid") != "k1":
            raise jwt.PyJWKClientError("Unable to find a signing key that matches")
        public = RSAAlgorithm.to_jwk(SIGNING_KEY.public_key(), as_dict=True)
        return jwt.PyJWK({**public, "kid": "k1", "alg": "RS256", "use": "sig"})


def _token(
    key: rsa.RSAPrivateKey = SIGNING_KEY, kid: str = "k1", algorithm: str = "RS256", **claims: Any
) -> str:
    now = int(time.time())
    payload = {"sub": "user_clerk_1", "iat": now, "nbf": now, "exp": now + 60, "azp": SITE}
    payload.update(claims)
    payload = {name: value for name, value in payload.items() if value is not None}
    return jwt.encode(payload, key, algorithm=algorithm, headers={"kid": kid})


def _request(headers: dict[str, str] | None = None) -> Request:
    raw = [(name.lower().encode(), value.encode()) for name, value in (headers or {}).items()]
    return Request({"type": "http", "headers": raw})


@pytest.fixture
def use(monkeypatch: pytest.MonkeyPatch):
    """Run `get_user_id` with these settings and the fake key endpoint."""
    monkeypatch.setattr(auth, "_jwks_client", lambda _url: _FakeJwks())

    def apply(**values: Any) -> None:
        settings = Settings.model_construct(**{**Settings().model_dump(), **values})
        monkeypatch.setattr(auth, "get_settings", lambda: settings)

    return apply


CLERK = {"clerk_jwks_url": JWKS_URL, "dev_auth_bypass": False, "app_env": "production"}


def _status(headers: dict[str, str]) -> int:
    try:
        get_user_id(_request(headers))
    except HTTPException as error:
        return error.status_code
    return 200


def test_a_valid_clerk_token_is_its_user(use: Any) -> None:
    use(**CLERK)
    assert get_user_id(_request({"Authorization": f"Bearer {_token()}"})) == "user_clerk_1"


@pytest.mark.parametrize(
    "token",
    [
        pytest.param(lambda: _token(exp=int(time.time()) - 60), id="expired"),
        pytest.param(lambda: _token(key=OTHER_KEY), id="signed by someone else"),
        pytest.param(lambda: _token(kid="unknown"), id="unknown key id"),
        pytest.param(lambda: _token(algorithm="HS256", key="s" * 32), id="not RS256"),  # type: ignore[arg-type]
        pytest.param(lambda: _token(sub=None), id="no user"),
        pytest.param(lambda: _token(exp=None), id="never expires"),
        pytest.param(lambda: "not.a.jwt", id="garbage"),
    ],
)
def test_bad_tokens_are_refused(use: Any, token: Any) -> None:
    use(**CLERK)
    assert _status({"Authorization": f"Bearer {token()}"}) == 401


def test_a_token_for_another_site_is_refused(use: Any) -> None:
    use(**CLERK, clerk_authorized_parties=[SITE])
    assert _status({"Authorization": f"Bearer {_token()}"}) == 200
    assert _status({"Authorization": f"Bearer {_token(azp='https://evil.test')}"}) == 401


def test_production_needs_a_token_and_ignores_the_dev_header(use: Any) -> None:
    use(**CLERK)
    assert _status({}) == 401
    assert _status({"X-Dev-User-Id": "someone"}) == 401
    assert _status({"Authorization": "Basic abc"}) == 401


def test_without_clerk_or_bypass_nobody_gets_in(use: Any) -> None:
    use(clerk_jwks_url=None, dev_auth_bypass=False, app_env="development")
    assert _status({}) == 401
    assert _status({"Authorization": f"Bearer {_token()}"}) == 401


def test_the_bypass_picks_the_user_from_the_dev_header(use: Any) -> None:
    use(clerk_jwks_url=None, dev_auth_bypass=True, app_env="development")
    assert get_user_id(_request()) == DEFAULT_USER_ID
    assert get_user_id(_request({"X-Dev-User-Id": "user_b"})) == "user_b"
    assert _status({"X-Dev-User-Id": "x" * 201}) == 401


def test_with_the_bypass_a_sent_token_is_still_verified(use: Any) -> None:
    use(clerk_jwks_url=JWKS_URL, dev_auth_bypass=True, app_env="development")
    assert get_user_id(_request({"Authorization": f"Bearer {_token()}"})) == "user_clerk_1"
    assert _status({"Authorization": f"Bearer {_token(key=OTHER_KEY)}"}) == 401


def test_the_bypass_never_works_in_production(use: Any) -> None:
    use(clerk_jwks_url=JWKS_URL, dev_auth_bypass=True, app_env="production")
    assert _status({"X-Dev-User-Id": "user_b"}) == 401
    with pytest.raises(ValueError, match="dev_auth_bypass"):
        Settings(app_env="production", dev_auth_bypass=True)


def test_the_api_answers_401_with_a_bearer_challenge(client: TestClient, use: Any) -> None:
    use(**CLERK)
    response = client.get("/api/settings")
    assert response.status_code == 401
    assert response.headers["www-authenticate"] == "Bearer"
    signed_in = client.get("/api/settings", headers={"Authorization": f"Bearer {_token()}"})
    assert signed_in.status_code == 200
