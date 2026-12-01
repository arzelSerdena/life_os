"""HTTP middleware: security headers on every response, GZip, and CORS when configured.

The Content-Security-Policy fits the built app: its own scripts only, inline styles (React
and FullCalendar set them), Clerk's sign-in (its Frontend API, taken from `clerk_jwks_url`,
plus Cloudflare's bot check), and R2 for attachments when it is the storage. Nothing may
frame the app. HSTS is only sent in production, which always runs on HTTPS.
"""

from urllib.parse import urlsplit

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.config import Settings
from app.storage import r2_endpoint

CLERK_IMAGES = "https://img.clerk.com"
CLERK_TELEMETRY = "https://clerk-telemetry.com"
CLOUDFLARE_CHALLENGES = "https://challenges.cloudflare.com"
HSTS = "max-age=63072000; includeSubDomains"
# FastAPI's /docs and /redoc pages load Swagger and ReDoc from a CDN.
_NO_CSP_PATHS = ("/docs", "/redoc")


def _origin(url: str | None) -> str | None:
    if not url:
        return None
    parts = urlsplit(url)
    if not parts.scheme or not parts.hostname:
        return None
    # Never the user info: a Sentry DSN carries its key there.
    port = f":{parts.port}" if parts.port else ""
    return f"{parts.scheme}://{parts.hostname}{port}"


def content_security_policy(settings: Settings) -> str:
    clerk = _origin(settings.clerk_jwks_url)
    storage = r2_endpoint(settings.r2_account_id) if settings.r2_account_id else None
    sentry = _origin(settings.sentry_browser_dsn)

    def sources(*extra: str | None) -> str:
        return " ".join(["'self'", *(source for source in extra if source)])

    directives = {
        "default-src": "'self'",
        "script-src": sources(clerk, clerk and CLOUDFLARE_CHALLENGES),
        "style-src": "'self' 'unsafe-inline'",
        "img-src": sources("data:", "blob:", clerk and CLERK_IMAGES, storage),
        "font-src": "'self' data:",
        "connect-src": sources(clerk, clerk and CLERK_TELEMETRY, storage, sentry),
        "media-src": "'self' data: blob:",
        "worker-src": "'self' blob:",
        "frame-src": sources(clerk and CLOUDFLARE_CHALLENGES),
        "object-src": "'none'",
        "base-uri": "'self'",
        "form-action": "'self'",
        "frame-ancestors": "'none'",
    }
    return "; ".join(f"{name} {value}" for name, value in directives.items())


def security_headers(settings: Settings) -> list[tuple[bytes, bytes]]:
    headers = {
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "Referrer-Policy": "strict-origin-when-cross-origin",
        "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    }
    if settings.app_env == "production":
        headers["Strict-Transport-Security"] = HSTS
    return [(name.lower().encode(), value.encode()) for name, value in headers.items()]


class SecurityHeadersMiddleware:
    def __init__(self, app: ASGIApp, settings: Settings) -> None:
        self.app = app
        self.headers = security_headers(settings)
        self.csp = (b"content-security-policy", content_security_policy(settings).encode())

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        path: str = scope.get("path", "")
        add = self.headers if path.startswith(_NO_CSP_PATHS) else [*self.headers, self.csp]

        async def send_with_headers(message: Message) -> None:
            if message["type"] == "http.response.start":
                present = {name.lower() for name, _ in message.get("headers", [])}
                message["headers"] = [
                    *message.get("headers", []),
                    *(header for header in add if header[0] not in present),
                ]
            await send(message)

        await self.app(scope, receive, send_with_headers)


def add_http_middleware(app: FastAPI, settings: Settings) -> None:
    """Added inside out: CORS ends up outermost, so a preflight is answered first. Without
    `cors_origins` there is no CORS at all: the app and its API share one origin."""
    app.add_middleware(GZipMiddleware, minimum_size=1024)
    app.add_middleware(SecurityHeadersMiddleware, settings=settings)
    if settings.cors_origins:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=settings.cors_origins,
            allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
            allow_headers=["Authorization", "Content-Type", "X-Timezone"],
            max_age=600,
        )
