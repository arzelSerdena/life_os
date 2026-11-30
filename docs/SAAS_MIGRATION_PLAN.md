# Life OS — SaaS Migration Plan (Browser-Only, $0 Launch)

This is the step-by-step execution plan to convert Life OS from a single-user local SQLite app into a multi-tenant, browser-only SaaS running on **PostgreSQL + FastAPI + React + Clerk + Cloudflare Pages + Fly.io + Lemon Squeezy** at **$0/month upfront cost**.

> **Scope Guardrails (Strict)**
> - **In scope:** Merge `feat/blocks-timer`, PostgreSQL migration, `user_id` multi-tenancy, per-request `ContextVar` timezone/clock isolation, Clerk JWT auth, CORS, remove local disk backups (keep user JSON/CSV export), first-run onboarding seed, desktop-recommended banner (`< 1024px`), Sentry, `/privacy` + `/terms`, cloud deployment, Lemon Squeezy checkout.
> - **Out of scope (post-launch):** Mobile responsiveness, UI redesigns, 2-way Google/Outlook Calendar sync (use 1-way `.ics` feeds post-launch), Phase 8 Plugins, Phase 9 AI.

---

## Pre-Requisite: Clean Baseline

- [ ] Test the Blocks timer (`just app`) and merge `feat/blocks-timer` into `main` via PR.
- [ ] Cut a fresh branch from `main`: `feat/saas-postgres-auth`.

---

## Slice 1 — Database Engine: SQLite → PostgreSQL

**Goal:** Run the existing backend and full `pytest` suite against PostgreSQL (Neon or Supabase free tier) while keeping local dev fast.

1. **Dependencies (`backend/pyproject.toml`):**
   - Add `psycopg[binary]` (SQLAlchemy 2.0 `postgresql+psycopg://` driver).
2. **Engine (`backend/app/db.py`):**
   - Branch `create_db_engine(url)` on dialect (`make_url(url).get_backend_name()`):
     - If `sqlite`: keep existing pragmas (`WAL`, `foreign_keys=ON`, `StaticPool` for `:memory:`) so fast in-memory unit tests can still run if desired.
     - If `postgresql`: skip SQLite pragmas and `check_same_thread`; configure `pool_pre_ping=True`, `pool_size=5`, `max_overflow=10`.
3. **Models & Alembic (`backend/app/models/`, `backend/migrations/`):**
   - Audit `AUTOINCREMENT` (`sqlite_autoincrement=True` in `app/models/base.py`) — SQLAlchemy ignores it on Postgres (which uses `SERIAL`/`IDENTITY`), verify clean DDL generation.
   - Generate a clean baseline Postgres migration (or verify existing Alembic chain runs cleanly against a fresh Postgres DB with `alembic upgrade head`).
   - Update `migrations/env.py` to skip `PRAGMA foreign_key_check` when dialect is `postgresql`.
4. **Verification:**
   - Run `alembic upgrade head` against a free Neon/Supabase Postgres database.
   - Run `just test` against Postgres and verify all tests pass.

---

## Slice 2 — Multi-Tenancy (`user_id`) & Request-Scoped Clock

**Goal:** Physically scope all data to `user_id` and eliminate single-user global state.

1. **Schema (`user_id: Mapped[str]` indexed, `NOT NULL`):**
   - Add `user_id` to all top-level tenant roots:
     - `app_settings` (change from single-row singleton to 1 row per `user_id` with unique constraint + add `timezone: Mapped[str]` default `"UTC"`)
     - `life_areas`
     - `projects`
     - `tasks` & `task_templates`
     - `events`
     - `routines`
     - `metrics`
     - `duration_presets`, `block_steps`, `block_templates`, `block_schedules`, `block_instances`
     - `status_changes`
   - *Why put `user_id` on all primary tables:* Makes every service query (`WHERE user_id = :uid`) simple, fast (indexed), and immune to accidental cross-tenant joins.
2. **Request-Scoped Clock (`backend/app/clock.py`):**
   - Replace the module-level global `_day_ends_at = 0` with `contextvars.ContextVar`:
     - `_day_ends_at: ContextVar[int] = ContextVar("day_ends_at", default=0)`
     - `_user_tz: ContextVar[str] = ContextVar("user_tz", default="UTC")`
   - Update `now()` and `local_date()` to use `datetime.now(ZoneInfo(_user_tz.get())).replace(tzinfo=None)` instead of the server's UTC OS clock.
   - Update `_apply_settings` in `backend/app/main.py` to load `day_ends_at` and `timezone` for the authenticated `user_id`.
3. **Service Layer Scoping (`backend/app/services/*.py`):**
   - Pass `user_id: str` (via a `UserIdDep` FastAPI dependency) into every router → service function.
   - Scope every `SELECT`, `UPDATE`, `DELETE`, `search`, `home`, `week`, `archive`, `undo`, and `export` query by `user_id`.
4. **Cloud-Safe Settings & Backups:**
   - Disable `run_backup_scheduler` in `backend/app/main.py` when running in cloud mode (`backup_scheduler=False`).
   - Remove/hide local-disk SQLite backup & restore endpoints/UI in cloud mode (Neon/Supabase provides automated Postgres PITR backups).
   - Keep **Export (JSON/CSV)** in `services/export.py`, strictly filtered by `user_id`.
5. **Verification:**
   - Add multi-tenant isolation tests in `backend/tests/test_tenancy.py`: create data as User A, verify User B gets `404` / empty lists across all routers (areas, projects, tasks, events, routines, metrics, blocks, search, home, export).

---

## Slice 3 — Authentication (Clerk) & First-Run Onboarding

**Goal:** Seamless 1-click Google/Email login with zero password management overhead.

1. **Backend JWT Verification (`backend/app/auth.py`):**
   - Add `PyJWT[crypto]` to `backend/pyproject.toml`.
   - Implement `get_current_user` FastAPI dependency:
     - Extracts `Authorization: Bearer <jwt>`.
     - Verifies RS256 signature against Clerk's JWKS endpoint (cached).
     - Returns `payload["sub"]` as `user_id`.
   - Provide a `DEV_AUTH_BYPASS` env flag for local E2E/unit tests only (strictly disabled in production).
2. **First-Run Onboarding Seed (`backend/app/services/onboarding.py`):**
   - On a user's first authenticated request (when `app_settings` row doesn't exist for `user_id`):
     - Create their `AppSettings` row (storing browser timezone passed via header `X-Timezone` on first call).
     - Seed 3 starter Life Areas (*Personal*, *Work*, *Health*), 1 sample Project with 2–3 starter tasks, and 1 sample Routine so new users never hit a blank screen.
3. **Frontend Clerk Integration (`frontend/`):**
   - Install `@clerk/clerk-react`.
   - Wrap app root with `<ClerkProvider publishableKey={import.meta.env.VITE_CLERK_PUBLISHABLE_KEY}>`.
   - Gate the app behind `<SignedIn>` / `<SignedOut>` (rendering a clean sign-in screen when signed out).
   - Add `<UserButton />` to the bottom of the left icon rail.
   - Configure the Hey API client interceptor to attach `Authorization: Bearer <token>` and `X-Timezone` on every request.
4. **CORS (`backend/app/main.py`):**
   - Add `CORSMiddleware` reading allowed origins from `CORS_ORIGINS` env var (e.g. `https://app.yourdomain.com`).
5. **Desktop Viewport Banner:**
   - Add a dismissible `< 1024px` banner in `AppLayout.tsx`: *"Life OS is designed for desktop browsers — open on a laptop or desktop for the full workspace."*

---

## Slice 4 — Cloud Deployment & Monitoring ($0/Month)

**Goal:** Live production URL with automated deploys and crash visibility.

1. **Database:** Create production Postgres database on **Neon** or **Supabase** (Free tier).
2. **Backend (`backend/Dockerfile` + `fly.toml`):**
   - Create a slim multi-stage Python 3.14 + `uv` Dockerfile running `uvicorn app.main:app --host 0.0.0.0 --port 8080`.
   - Add `alembic upgrade head` as the Fly.io `release_command` so migrations run automatically on every deploy.
   - Deploy to **Fly.io** (Free tier) with secrets: `DATABASE_URL`, `CLERK_JWKS_URL`, `CORS_ORIGINS`, `SENTRY_DSN`.
3. **Frontend (Cloudflare Pages):**
   - Connect GitHub repo to **Cloudflare Pages** (`frontend/` root, build command `pnpm build`, output `dist`).
   - Set `VITE_API_BASE_URL` (Fly.io URL) and `VITE_CLERK_PUBLISHABLE_KEY`.
4. **Observability & Legal:**
   - Add **Sentry** (Free tier) to FastAPI and React.
   - Add static `/privacy` and `/terms` routes (required for Google OAuth & payment approval).

---

## Slice 5 — Monetization (Lemon Squeezy)

**Goal:** Accept payments globally with $0 monthly overhead and full VAT/sales tax compliance.

1. **Storefront:** Create Life OS Pro product on **Lemon Squeezy** (e.g. `$5/mo` or `$48/yr`, or `$29` Early-Bird Lifetime).
2. **Subscription State (`app_settings.plan`):**
   - Add `plan: Mapped[str]` (`"free"` | `"pro"`) and `lemon_customer_id` to `app_settings`.
   - Add `POST /api/webhooks/lemonsqueezy` verifying the `X-Signature` HMAC header to flip `plan` to `"pro"` on `subscription_created` / `order_created` and back to `"free"` on `subscription_expired`.
3. **Upgrade UI:**
   - Add an Upgrade button in Settings opening the Lemon Squeezy overlay checkout with `checkout[custom][user_id]=<clerk_user_id>`.
4. **Launch:** Ship to Show HN, `r/productivity`, `r/SideProject`, and Product Hunt.

---

## Post-Launch Backlog (Only After Live Users)

- **1-Way `.ics` Calendar Sync ($0):** Inbound external `.ics` feed URLs (read-only meetings on Week grid) + outbound private `.ics` feed URL for phone calendars.
- **UI Revisions / Mobile Polish:** Based on real user feedback.
- **Phase 8 Plugins & Phase 9 AI (BYOK Gemini):** Gated as Pro features.
- **2-Way Google/Outlook Sync:** Only once MRR justifies Google's annual CASA Tier 2 security audit.
