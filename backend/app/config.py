import tomllib
from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent
DEFAULT_FRONTEND_DIST = BACKEND_DIR.parent / "frontend" / "dist"
# Matches docker-compose.yml, so a fresh checkout runs with `docker compose up -d`.
LOCAL_DATABASE_URL = "postgresql+psycopg://evern:evern@127.0.0.1:5432/evern_dev"
LOCAL_TEST_DATABASE_URL = "postgresql+psycopg://evern:evern@127.0.0.1:5432/evern_test"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="LIFE_OS_",
        env_file=BACKEND_DIR / ".env",
        extra="ignore",
    )

    app_env: Literal["development", "test", "production"] = "development"
    database_url: str = LOCAL_DATABASE_URL
    # pytest's database; each test runs inside a transaction that is rolled back.
    test_database_url: str = LOCAL_TEST_DATABASE_URL
    # Migrations run against this when set (a direct, unpooled connection, as Neon needs).
    direct_database_url: str | None = None
    # Other sites allowed to call the API from a browser (the app itself is same-origin).
    cors_origins: list[str] = []
    # Limits search, export, uploads and the cron endpoints (`app.rate_limit`).
    rate_limits_enabled: bool = True
    # Clerk sign-in: the instance's public keys (https://<instance>/.well-known/jwks.json),
    # the origins its tokens may come from (the `azp` claim; empty skips the check), and the
    # secret key that lets account deletion remove the Clerk user too.
    clerk_jwks_url: str | None = None
    clerk_authorized_parties: list[str] = []
    clerk_secret_key: str | None = None
    clerk_api_url: str = "https://api.clerk.com/v1"
    # Skips sign-in for local development and tests. Never allowed in production.
    dev_auth_bypass: bool = False
    storage_backend: Literal["local", "r2"] = "local"
    local_storage_dir: Path = BACKEND_DIR / "data" / "uploads"
    r2_account_id: str | None = None
    r2_access_key_id: str | None = None
    r2_secret_access_key: str | None = None
    r2_bucket: str | None = None
    # How much a user's attachments may take up in all (pending uploads count).
    storage_quota_bytes: int = 1024 * 1024 * 1024
    # Shared with the outside scheduler that calls /api/internal/cron/*.
    cron_secret: str | None = None
    # Crash reports (app/monitoring.py). Off unless set. The browser DSN is the one the frontend
    # is built with (VITE_SENTRY_DSN); it's only read here to let the CSP reach its ingest host.
    sentry_dsn: str | None = None
    sentry_browser_dsn: str | None = None
    # The built frontend the API serves outside /api (`pnpm build` writes it).
    frontend_dist: Path = DEFAULT_FRONTEND_DIST

    @model_validator(mode="after")
    def _no_bypass_in_production(self) -> Settings:
        if self.app_env == "production" and self.dev_auth_bypass:
            raise ValueError("dev_auth_bypass can't be on in production")
        return self

    @property
    def migration_database_url(self) -> str:
        return self.direct_database_url or self.database_url


@lru_cache
def get_settings() -> Settings:
    return Settings()


@lru_cache
def app_version() -> str:
    with (BACKEND_DIR / "pyproject.toml").open("rb") as file:
        return tomllib.load(file)["project"]["version"]
