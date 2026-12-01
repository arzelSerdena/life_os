"""HTTP guardrails: security headers, CORS, GZip, rate limits, cron endpoints, log scrubbing."""

import logging
from datetime import timedelta

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app import log_scrub
from app.config import Settings, get_settings
from app.models import Task
from app.models.base import utc_now
from app.models.soft_delete import INCLUDE_DELETED
from app.security import add_http_middleware, content_security_policy

SECRET = "s3cret-for-cron"
CRON = {"Authorization": f"Bearer {SECRET}"}
B = {"X-Dev-User-Id": "user_b"}
JWT = "eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ1c2VyXzEyMyJ9.c2lnbmF0dXJlLXBhcnQ"


# ---------- headers


def test_every_response_carries_the_security_headers(client: TestClient) -> None:
    for response in (client.get("/api/life-areas"), client.get("/api/nope")):
        headers = response.headers
        assert headers["x-content-type-options"] == "nosniff"
        assert headers["x-frame-options"] == "DENY"
        assert headers["referrer-policy"] == "strict-origin-when-cross-origin"
        assert "frame-ancestors 'none'" in headers["content-security-policy"]
        assert "object-src 'none'" in headers["content-security-policy"]
        # Only production, always on HTTPS, gets HSTS.
        assert "strict-transport-security" not in headers


def test_production_adds_hsts() -> None:
    probe = FastAPI()
    probe.get("/ping")(lambda: {"ok": True})
    add_http_middleware(probe, Settings(app_env="production", dev_auth_bypass=False))

    response = TestClient(probe).get("/ping")

    assert response.headers["strict-transport-security"].startswith("max-age=63072000")


def test_the_csp_allows_clerk_and_r2_only_when_they_are_configured() -> None:
    bare = content_security_policy(Settings())
    assert "clerk" not in bare
    assert "script-src 'self';" in bare
    assert "'unsafe-inline'" not in bare.split("style-src")[0]

    full = content_security_policy(
        Settings(
            clerk_jwks_url="https://example.clerk.accounts.dev/.well-known/jwks.json",
            r2_account_id="acc123",
        )
    )
    assert "script-src 'self' https://example.clerk.accounts.dev" in full
    assert "https://acc123.r2.cloudflarestorage.com" in full.split("connect-src")[1]


# ---------- CORS and GZip


def _probe(settings: Settings) -> TestClient:
    probe = FastAPI()
    probe.get("/api/big")(lambda: {"items": ["x" * 40] * 200})
    add_http_middleware(probe, settings)
    return TestClient(probe)


def test_cors_allows_only_the_configured_origins() -> None:
    client = _probe(Settings(cors_origins=["https://app.evern.example"]))
    preflight = {"Access-Control-Request-Method": "POST"}

    allowed = client.options(
        "/api/big", headers={"Origin": "https://app.evern.example", **preflight}
    )
    refused = client.options("/api/big", headers={"Origin": "https://evil.example", **preflight})

    assert allowed.headers["access-control-allow-origin"] == "https://app.evern.example"
    assert "access-control-allow-origin" not in refused.headers


def test_without_cors_origins_no_other_site_is_allowed() -> None:
    response = _probe(Settings()).get("/api/big", headers={"Origin": "https://evil.example"})

    assert "access-control-allow-origin" not in response.headers


def test_large_responses_are_gzipped() -> None:
    response = _probe(Settings()).get("/api/big", headers={"Accept-Encoding": "gzip"})

    assert response.headers["content-encoding"] == "gzip"
    assert response.json()["items"][0] == "x" * 40


# ---------- rate limits


def test_search_is_rate_limited_per_user(client: TestClient) -> None:
    for _ in range(120):
        assert client.get("/api/search", params={"q": "a"}).status_code == 200

    limited = client.get("/api/search", params={"q": "a"})
    other_user = client.get("/api/search", params={"q": "a"}, headers=B)

    assert limited.status_code == 429
    assert int(limited.headers["retry-after"]) >= 1
    assert other_user.status_code == 200


def test_the_export_is_rate_limited(client: TestClient) -> None:
    statuses = [client.get("/api/export").status_code for _ in range(7)]

    assert statuses == [200] * 6 + [429]


def test_rate_limits_can_be_turned_off(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "rate_limits_enabled", False)

    assert all(client.get("/api/export").status_code == 200 for _ in range(8))


# ---------- cron


@pytest.fixture
def cron_secret(monkeypatch: pytest.MonkeyPatch) -> str:
    monkeypatch.setattr(get_settings(), "cron_secret", SECRET)
    return SECRET


@pytest.mark.usefixtures("cron_secret")
@pytest.mark.parametrize("path", ["purge-trash", "refresh-ics"])
@pytest.mark.parametrize(
    "headers",
    [{}, {"Authorization": "Bearer wrong"}, {"Authorization": SECRET}, {"X-Cron-Secret": SECRET}],
)
def test_cron_endpoints_refuse_a_missing_or_wrong_secret(
    client: TestClient, path: str, headers: dict[str, str]
) -> None:
    response = client.post(f"/api/internal/cron/{path}", headers=headers)

    assert response.status_code == 401


def test_cron_endpoints_are_off_without_a_secret(client: TestClient) -> None:
    assert get_settings().cron_secret is None

    response = client.post("/api/internal/cron/purge-trash", headers=CRON)

    assert response.status_code == 503


def test_cron_endpoints_are_not_in_the_api_schema(client: TestClient) -> None:
    paths = client.get("/openapi.json").json()["paths"]

    assert not [path for path in paths if "/internal/" in path or "/storage/local" in path]


def _trash(client: TestClient, title: str, headers: dict[str, str] | None = None) -> str:
    task = client.post("/api/tasks", json={"title": title}, headers=headers).json()["id"]
    assert client.delete(f"/api/tasks/{task}", headers=headers).status_code < 300
    return str(task)


@pytest.mark.usefixtures("cron_secret")
def test_purge_trash_clears_old_trash_of_every_user(client: TestClient, session: Session) -> None:
    mine_old = _trash(client, "Mine old")
    theirs_old = _trash(client, "Theirs old", headers=B)
    _trash(client, "Mine recent")
    session.execute(
        update(Task)
        .where(Task.title.in_(["Mine old", "Theirs old"]))
        .values(deleted_at=utc_now() - timedelta(days=31))
        .execution_options(all_tenants=True, **INCLUDE_DELETED)
    )
    session.commit()

    response = client.post("/api/internal/cron/purge-trash", headers=CRON)

    assert response.status_code == 200
    assert response.json() == {"purged": 2, "uploads": 0}
    left = session.scalars(
        select(Task.title).execution_options(all_tenants=True, **INCLUDE_DELETED)
    ).all()
    assert "Mine recent" in left
    assert not {"Mine old", "Theirs old"} & set(left)
    assert client.get(f"/api/tasks/{mine_old}").status_code == 404
    assert client.get(f"/api/tasks/{theirs_old}", headers=B).status_code == 404
    # The user's own session is scoped again afterwards.
    assert [entry["title"] for entry in client.get("/api/trash").json()["entries"]] == [
        "Mine recent"
    ]


@pytest.mark.usefixtures("cron_secret")
def test_refresh_ics_is_a_placeholder(client: TestClient) -> None:
    response = client.post("/api/internal/cron/refresh-ics", headers=CRON)

    assert response.json() == {"refreshed": 0}


# ---------- log scrubbing


@pytest.mark.parametrize(
    ("raw", "kept", "gone"),
    [
        (f"token {JWT} rejected", "token [redacted] rejected", JWT),
        ("Authorization: Bearer abc.def-123", "Bearer [redacted]", "abc.def-123"),
        (
            '"GET /api/calendar/feed/Zx9_tokenvalue.ics HTTP/1.1" 200',
            "/api/calendar/feed/[redacted].ics",
            "Zx9_tokenvalue",
        ),
        (
            "PUT /api/storage/local/users/u/a/f.png?size=3&expires=9&sig=deadbeef 200",
            "sig=[redacted]",
            "deadbeef",
        ),
        (
            "https://r2/x?X-Amz-Signature=abc123&X-Amz-Date=1",
            "X-Amz-Signature=[redacted]",
            "abc123",
        ),
        ('{"title": "Plan", "notes": "my \\"private\\" diary"}', '"notes": "[redacted]"', "diary"),
        (
            "IntegrityError\n[SQL: INSERT ...]\n[parameters: {'notes': 'secret'}]\n(Background on",
            "[parameters: [redacted]]",
            "secret",
        ),
    ],
)
def test_scrub_redacts_secrets_and_notes(raw: str, kept: str, gone: str) -> None:
    scrubbed = log_scrub.scrub(raw)

    assert kept in scrubbed
    assert gone not in scrubbed


def test_log_records_are_scrubbed_whatever_the_handler(caplog: pytest.LogCaptureFixture) -> None:
    log_scrub.install()
    logger = logging.getLogger("uvicorn.access")

    with caplog.at_level(logging.INFO, logger="uvicorn.access"):
        logger.info('%s - "%s %s HTTP/%s" %d', "1.2.3.4", "GET", "/feed/tok123.ics", "1.1", 200)
        try:
            raise ValueError(f"bad token {JWT}")
        except ValueError:
            logger.exception("failed")

    assert "tok123" not in caplog.text
    assert JWT not in caplog.text
    assert "/feed/[redacted].ics" in caplog.text
