# Evern (Life OS) — Stages 2–4 Execution Build Plan

> **Executor:** Claude Code (`claude/code`)  
> **Scope:** Stages **2A → 4 → 2B → 3** from [`docs/V1_CHECKLIST.md`](./V1_CHECKLIST.md) and [`docs/GLOSSARY.md`](./GLOSSARY.md).  
> **Out of Scope (Stop Gate):** Do **not** execute Stage 5 (favicons/OpenGraph/tagline), Stage 6 (onboarding seed/legal/Lemon Squeezy), or Stage 7 (Fly.io/Cloudflare/Neon/Sentry production deploy). Stop once Stage 3 is merged and verified so the user can review and discuss Stages 5–7.

---

## 0. Operating Instructions for Claude Code

Read [`CLAUDE.md`](../CLAUDE.md), [`docs/V1_CHECKLIST.md`](./V1_CHECKLIST.md), and [`docs/GLOSSARY.md`](./GLOSSARY.md) before starting. Follow these rules strictly on every slice:

1. **One slice = one branch = one PR.** Never commit directly to `main`. Branch names are specified per slice below.
2. **Vertical slice order:** For any slice touching the backend, always follow: `models + Alembic migration` → `schemas + services + routers` → `pytest` → `just api` (regenerate Hey API client in `frontend/src/client/`) → `frontend UI + vitest` → `e2e` → `just check`.
3. **Design tokens:** Never hand-edit `frontend/src/styles/tokens.css`. Edit `design/tokens/*.json` and run `pnpm tokens` from `frontend/`. HeroUI v3 overrides go in `frontend/src/styles/heroui-theme.css`.
4. **Windows Python 3.14+ safeguard:** Always run `just test`, `just e2e`, and `pytest` outside sandbox network isolation so Starlette's `TestClient` / `asyncio` Proactor loopback socketpairs do not hang.
5. **Playwright strictness:** Always pass `{ exact: true }` for short button labels (e.g. `getByRole("button", { name: "Add", exact: true })`).
6. **Local Dev Mock Mode (locked decision):** Cloud services (Clerk Auth, Neon Postgres, Cloudflare R2) must support a zero-config local dev/test mode (`DEV_AUTH_BYPASS=true` in non-production, local Postgres via Docker Compose or SQLite fallback where applicable, and local disk mock storage adapter for attachments) so `just dev`, `just test`, and `just e2e` run offline without external credentials.
7. **Smart Typing (locked decision):** Hybrid token-based parser (`#tag`, `@date` with natural presets like `@today`/`@tomorrow`/`@mon`, `!p1`/`!high`, `+project`) with live token highlighting and a 1-click **Keep as text** / `Backspace` escape hatch.
8. **Handoff & Tracking:** At the end of **every** slice, check off completed items in `docs/V1_CHECKLIST.md` and append a `Done / Next` entry to `docs/LOG.md`.

### Starting State (Current Working Tree)
- Active branch: `feat/unified-sidebar-shell` (dirty working tree with initial Stage 2A work):
  - Created: `frontend/src/components/UnifiedSidebar.tsx`
  - Modified: `frontend/src/components/AppLayout.tsx`, `frontend/src/features/life-areas/AreasLayout.tsx`, `frontend/src/features/tasks/TasksLayout.tsx`, `frontend/src/App.test.tsx`, `frontend/src/features/life-areas/LifeAreas.test.tsx`, `frontend/src/features/settings/SettingsPage.test.tsx`, `docs/GLOSSARY.md`, `docs/LOG.md`, `docs/V1_CHECKLIST.md`
  - All `352/352` frontend Vitest tests currently pass.
- **First action:** Continue directly on `feat/unified-sidebar-shell` to complete Slice `2A.1`, then open PR #1 and squash-merge to `main` before cutting `2A.2`.

---

## Architecture & Build Sequence

```mermaid
flowchart LR
  S2A["Phase 1: Stage 2A<br/>UI Shell, /projects/:id,<br/>Detail Panel, Menus, Responsive"]
  S4["Phase 2: Stage 4<br/>Postgres + UUIDv7, Multi-Tenancy,<br/>ContextVar TZ, 30d Trash, Clerk, R2"]
  S2B["Phase 3: Stage 2B<br/>Table, Timeline, Smart Typing,<br/>Tags, Attachments, Metrics, FTS"]
  S3["Phase 4: Stage 3<br/>JSON/CSV/.ics Import & Export,<br/>Outbound & Inbound .ics Feeds"]
  STOP["STOP GATE<br/>User Review → Stages 5–7"]

  S2A --> S4 --> S2B --> S3 --> STOP
```

**Why this order:**
1. **Stage 2A first** finishes the UI shell already in progress on `feat/unified-sidebar-shell` and establishes the canonical routes, responsive layout, Detail Panel, and menu primitives.
2. **Stage 4 second** migrates to PostgreSQL + UUIDv7 + `user_id` multi-tenancy + `deleted_at` soft-delete + simplified statuses **before** building brand-new data-heavy features (Tags, R2 Attachments, Table/Timeline, Trash UI, FTS, Metrics upgrades), avoiding building them twice on SQLite integer IDs.
3. **Stage 2B third** builds all v1 power views and UI surfaces natively on the final cloud schema.
4. **Stage 3 fourth** adds zero-lock-in JSON/CSV/`.ics` import/export and 1-way calendar feeds on top of the complete multi-tenant schema.

---

## Phase 1 — Stage 2A: UI Shell, Canonical Routes, Detail Panel, Menus & Responsive Layout

### Slice 2A.1 — Unified Sidebar Completion, Canonical `/projects/:id`, Progressive Disclosure & Floating Focus Pill
- **Branch:** `feat/unified-sidebar-shell` (existing dirty branch — finish and PR)
- **Files to Modify / Create:**
  - `[MODIFY]` `frontend/src/App.tsx` — Add canonical `/projects/:projectId` route (view switcher: `Overview | List | Board | Table | Timeline`, with `Table`/`Timeline` placeholders until 2B.1). Redirect legacy `/areas/projects/:projectId` and `/tasks/projects/:projectId` to `/projects/:projectId`.
  - `[MODIFY]` `frontend/src/features/projects/paths.ts`, `ProjectPage.tsx`, `TasksProjectPage.tsx` — Consolidate project navigation onto `/projects/:projectId` with compact header (`Area / Project / Sub-project` clickable breadcrumbs + Status pill + View Switcher).
  - `[MODIFY]` `frontend/src/components/UnifiedSidebar.tsx` — Organize into: `Home`, `Inbox`, `Today`, `Calendar`, `Tasks`, `Areas & Projects`, optional `Modules` (hidden when disabled in settings/store), footer `Trash` (links to archive/trash) & `Settings`. Single `+ New` capture trigger.
  - `[NEW]` `frontend/src/stores/modulesStore.ts` (client-persisted until backed by `app_settings` in Stage 4) — Opt-in toggles for `routines`, `blocks`, `metrics`; when off, hide from sidebar, Home cards, and `Ctrl K` commands.
  - `[MODIFY]` `frontend/src/features/blocks/BlockRunnerBar.tsx` — Replace heavy bottom bar with a compact **Floating Focus Pill** (Pause/Resume, `+5m`/`+15m`, Stop, PiP trigger) + dynamic `document.title` (`14:32 · Focus · Evern`) while running.
  - `[NEW]` `frontend/src/components/RouteErrorBoundary.tsx` & `frontend/src/components/OfflineBanner.tsx` — Calm route-level error fallback card + non-blocking `Offline` / `Reconnecting…` pill.
- **Verification:** `just check` (fmt, typecheck, pytest, vitest, Playwright e2e updated for canonical `/projects/:id`).

---

### Slice 2A.2 — 3-Tier Responsive Layout & 15-Token Design System Polish
- **Branch:** `feat/responsive-design-system`
- **Files to Modify / Create:**
  - `[MODIFY]` `frontend/src/components/AppLayout.tsx` — Remove hardcoded `min-h-[720px] min-w-[1280px]`. Implement 3-tier responsive shell:
    - **Wide Desktop (`≥ 1280px`):** 240px Sidebar + Main Canvas + optional 420px Detail Panel.
    - **Laptop / Split-Screen (`768px – 1279px`):** Sidebar collapses to overlay drawer (and auto-collapses when Detail Panel opens); Detail Panel overlays cleanly; Home reflows 3 → 2 columns; Calendar right panel defaults collapsed.
    - **Mobile Web (`< 768px`):** Compact top bar + slide-over Sidebar drawer + bottom nav bar (`Home`, `Inbox`, `Today`, `Calendar`, `+` capture); full-screen Detail Panel sheet; 1-column Home; Tasks defaults to List (horizontal snap on Board); Calendar defaults to Day/Agenda; `40–44px` tap targets.
  - `[MODIFY]` `design/tokens/*.json` + run `pnpm tokens` — Expand Life Area palette from 6 to **15 curated muted tokens** calibrated for Light/Dark WCAG AA; tame dark-mode Area tints (`10–14%` bg, `25–30%` border); lock 4px spacing scale, 3 border radii (`6/10/12px`), `tabular-nums` utility on dates/times/counts/timers.
  - `[MODIFY]` `frontend/src/styles/heroui-theme.css` & `frontend/src/index.css` — 90/10 neutral canvas rules, `100–120ms` hover tints without 1px border jitter, `active:scale-[0.98]` press feel, `prefers-reduced-motion` guards, `app-focus-ring` A11y baseline.
  - `[NEW/MODIFY]` Shared UI primitives in `frontend/src/components/` (`EmptyState.tsx`, `Skeleton.tsx`, `PropertyRow.tsx`, `Badge.tsx`) using Lucide icons (`14px` meta, `16px` nav/buttons, `18–20px` headers; `Area` = 8px dot only).
- **Verification:** `pnpm tokens`, `just check`, plus Playwright viewport tests at `1440px`, `1024px`, and `390px`.

---

### Slice 2A.3 — Standardized Slide-Over Detail Panel, Modals & Consistent 3-Group Menus
- **Branch:** `feat/detail-panel-and-menus`
- **Files to Modify / Create:**
  - `[MODIFY]` `frontend/src/features/detail-panel/DetailPanel.tsx`, `PanelParts.tsx`, `entities.tsx` — Resizable slide-over (`420px` default, `360–600px` persisted in `detailPanelStore.ts`), sticky `52px` header (`Breadcrumb`, `Copy link`, `⋯`, `×`), editable title, **2-column property grid** (hide empty optional fields behind `+ Add property` / hover; progressive disclosure for Task dates: primary `Date`/`scheduled_date` by default, `Due date` tucked behind `+ Add property` with distinct calendar vs. flag icons).
  - `[MODIFY]` `frontend/src/features/detail-panel/NotesEditor.tsx` — Borderless auto-growing Markdown Notes with `entityId`-keyed flush-on-switch, quiet `Saved` / `Unsaved — Retry` indicator, and DOMPurify / safe Markdown rendering (no raw HTML / `javascript:` links).
  - `[MODIFY]` `frontend/src/features/item-menu/entityActions.tsx`, `PointMenu.tsx`, `ItemMenuHost.tsx` — Enforce identical 3-group order everywhere (**Primary edits → State changes → Divider → Destructive in `--danger-text`**) with right-aligned shortcut hints, quick-triage submenus (`Priority ▸`, `Schedule ▸`, `Move to… ▸`), viewport-edge flipping, and native right-click preserved inside text inputs/Notes.
  - `[MODIFY]` `frontend/src/features/tasks/NewTaskModal.tsx`, `NewEventModal.tsx`, `NewProjectModal.tsx` — Standardize `52px` header/footer, auto-focused Title + compact chip row below, `Esc`/`Ctrl+Enter`, focus trapping, unsaved-changes guard, and DatePicker quick presets (`Today`, `Tomorrow`, `Next Mon`, `No date`).
- **Verification:** `just check` + unit tests for `NotesEditor` flush-on-switch and `ItemMenuHost` 3-group ordering.

---

### Slice 2A.4 — Screen-by-Screen Declutter (Home, Tasks List/Board, Calendar, Areas/Projects, Settings)
- **Branch:** `feat/screen-declutter`
- **Files to Modify:**
  - **Home (`frontend/src/features/home/HomePage.tsx`):** Daily Briefing layout (Today's Agenda with Overdue banner + Scratchpad + Mini Calendar + enabled module cards only); quiet 1px hairline dividers.
  - **Tasks (`TasksPage.tsx`, `TaskBoard.tsx`, `TaskCard.tsx`, `FilterMenu.tsx`):** Unified `List | Board | Table` switcher; compact `36–40px` single-line List rows with hover quick-actions & inline editing (click date/priority pills in-place, double-click title, inline `+ Add task` at bottom of lists/columns); separate View options from Data filters (including `No Area`); inline active filter pills (`Priority: High ×`, `Clear all`); cap cards to 1 quiet footer metadata row; brief ~180ms check-off settle; keyboard list nav (`↑`/`↓` or `J`/`K`, `Space` complete, `Enter` open panel, `P`/`D`/`M` triage) with centralized shortcut guard (`frontend/src/keyboard.ts`); `250ms` touch DnD delay on mobile.
  - **Calendar (`features/calendar/`):** Soft tinted left-border bars (`3px` Area border + `8–10%` tint); single-click preview popover + title/double-click for Detail Panel; anchored quick-create popover on slot drag (`Title` + `Event | Task` + `Enter`); live time-range readout while dragging/resizing; auto-scroll Timed view to ~7 AM / 1h before now; scrollable Week all-day header after ~3 rows; styled `+N more` Month overflow popover; `T` / `←` / `→` / `D` / `W` / `M` / `Y` shortcuts; Calendar/Today drag always updates `scheduled_date`.
  - **Settings (`features/settings/SettingsPage.tsx`):** Single centered column, quiet dividers, Modules toggle section, Theme, Timezone/Day-end/Week-start.
- **Verification:** `just check` (all unit + e2e tests green).

---

## Phase 2 — Stage 4: Cloud SaaS Backend (Postgres + UUIDv7, Multi-Tenancy, Timezones, Trash, Auth & R2)

> **Important:** Complete all of Phase 2 before starting Phase 3 (Stage 2B) so every new v1 table (`tags`, `task_tags`, `attachments`, `calendar_feeds`, etc.) is created natively with Postgres `UUID` PKs, `user_id`, and `deleted_at`.

### Slice 4.1 — PostgreSQL Engine, UUIDv7 Primary Keys & Clean Baseline Migration
- **Branch:** `feat/postgres-uuidv7`
- **Files to Modify / Create:**
  - `[MODIFY]` `backend/pyproject.toml` — Add `psycopg[binary]`, `uuid6` (or Python 3.14 stdlib `uuid.uuid7` — verify availability in Python 3.14; fallback `uuid6` if needed).
  - `[NEW]` `docker-compose.yml` — Local PostgreSQL 16 service (`evern_dev` + `evern_test` DBs) for fast offline development & CI parity.
  - `[MODIFY]` `backend/app/config.py` — Add `app_env` (`development`/`test`/`production`), `database_url`, `direct_database_url` (for Alembic migrations against Neon), `cors_origins`, `clerk_jwks_url`, `dev_auth_bypass` (assert `False` when `app_env == "production"`), `r2_*` / `storage_backend` (`local` | `r2`), `cron_secret`.
  - `[MODIFY]` `backend/app/db.py` — Dialect-aware `create_db_engine(url)`:
    - `postgresql`: `pool_pre_ping=True`, `pool_recycle=300`, `pool_size=5`, `max_overflow=10` (no SQLite pragmas or `check_same_thread`).
    - `sqlite`: retain existing pragma hooks only if needed for legacy reference, or standardize test suite on Postgres (recommended: run pytest against `evern_test` Postgres DB with per-test transaction rollback for speed and 100% parity with Postgres partial indexes & GIN `tsvector`).
  - `[MODIFY]` `backend/app/models/base.py` & all `backend/app/models/*.py` — Replace `id: Mapped[int]` + `AUTOINCREMENT` with native `UUID` primary/foreign keys (`Mapped[UUID]`, default Python UUIDv7 generator). Update all Pydantic schemas (`backend/app/schemas/*.py`) from `int` IDs to `UUID`.
  - `[MODIFY]` `backend/migrations/env.py` & `backend/migrations/versions/` — Skip SQLite `PRAGMA` hooks on Postgres; squash legacy SQLite `AUTOINCREMENT` migrations into one clean Postgres-native initial Alembic migration (`0001_initial_postgres_uuidv7.py`).
- **Verification:** `alembic upgrade head` on fresh Postgres DB, `just api` (regenerate TS client with string UUIDs), update frontend types/tests for UUID strings, `just check`.

---

### Slice 4.2 — Simplified Domain Statuses, Optional Owners & 30-Day Soft-Delete Trash
- **Branch:** `feat/domain-v2-and-trash`
- **Files to Modify / Create:**
  - `[MODIFY]` `backend/app/models/` (`project.py`, `task.py`, `event.py`, `routine.py`, `metric.py`, `block.py`, `life_area.py`, `task_template.py`, `ownership.py`) + Alembic migration:
    - Drop `archived_at` on `tasks` and `projects`; add `on_hold` status to `projects`; restrict `subtasks.status` to binary (`todo`, `done`).
    - Make `life_area_id` / `project_id` optional on `projects` (standalone allowed), `events`, and `routine_steps`.
    - Add `rollover_if_missed: Mapped[bool]` (default `False`) on `task_templates` (recurring tasks), `estimate_minutes: Mapped[int | None]` on `tasks`, and `paused_until: Mapped[date | None]` on `task_templates`.
    - Add nullable `deleted_at: Mapped[datetime | None]` (`TIMESTAMPTZ`) to all soft-deletable tables + Postgres **partial unique indexes** (`WHERE deleted_at IS NULL`).
    - Add composite indexes: `(user_id, deleted_at, scheduled_date)`, `(user_id, deleted_at, status)`, `(user_id, project_id, deleted_at)`.
  - `[MODIFY]` `backend/app/services/rollover.py` — When a timed one-off task rolls over to a new day, clear `scheduled_time` and `scheduled_end_time`; honor per-recurring-task `rollover_if_missed`.
  - `[NEW]` `backend/app/services/trash.py` & `backend/app/routers/trash.py` —
    - Two-option delete (`mode=cascade | unlink`) on containers (Areas, Projects).
    - `GET /api/trash` (searchable list with `expires_in_days`), `POST /api/trash/{entity}/{id}/restore` (`mode=restore_to_inbox | restore_with_parent`; if parent was purged, restore cleanly to Inbox, never `409`), `DELETE /api/trash/{entity}/{id}`, `DELETE /api/trash` (Empty trash).
    - Update `status_changes` (Undo) to respect `deleted_at` so undoing a cascade-delete restores the exact batch.
  - `[NEW]` `frontend/src/features/trash/TrashPage.tsx` + Two-option Delete modal in `frontend/src/features/deleting/`.
- **Verification:** `just api`, unit tests for cascade/unlink/restore/timed-rollover, `just check`.

---

### Slice 4.3 — Strict Multi-Tenancy (`user_id`) & Request-Scoped Personal Timezones (`ContextVar`)
- **Branch:** `feat/multi-tenancy-timezones`
- **Files to Modify / Create:**
  - `[MODIFY]` All models in `backend/app/models/*.py` + Alembic migration — Add indexed `user_id: Mapped[str]` (`TEXT NOT NULL`) to every tenant-owned table (`app_settings`, `life_areas`, `projects`, `project_sections`, `tasks`, `subtasks`, `task_templates`, `events`, `event_exceptions`, `routines`, `routine_steps`, `routine_logs`, `metrics`, `metric_entries`, `metric_targets`, `duration_presets`, `block_steps`, `block_templates`, `block_schedules`, `block_instances`, `status_changes`, plus upcoming `tags`, `attachments`, `calendar_feeds`). Convert `app_settings` from singleton to 1 row per `user_id` (unique constraint) with `timezone: Mapped[str]` (default `"UTC"`), `week_starts_on: Mapped[int]`, `enabled_modules: Mapped[dict]` (JSONB), and `onboarding_seeded: Mapped[bool]`.
  - `[MODIFY]` `backend/app/clock.py` — Replace process-global `_day_ends_at` with `contextvars.ContextVar`:
    - `_user_tz: ContextVar[str] = ContextVar("user_tz", default="UTC")`
    - `_day_ends_at: ContextVar[int] = ContextVar("day_ends_at", default=0)`
    - `_week_starts_on: ContextVar[int] = ContextVar("week_starts_on", default=0)`
    - Update `now()`, `today()`, and `local_date()` to use `ZoneInfo(_user_tz.get())`.
  - `[MODIFY]` `backend/app/services/*.py` & `backend/app/routers/*.py` — Inject `UserIdDep` into every router and pass `user_id` to every service. Scope every query by `user_id` and `deleted_at IS NULL`. Verify every parent FK (`life_area_id`, `project_id`, `section_id`, etc.) belongs to `user_id` — return **`404`** (never `403`) on cross-tenant access.
  - `[MODIFY]` `backend/app/services/app_settings.py` — Idempotent first-request provisioning (`INSERT ... ON CONFLICT (user_id) DO NOTHING`) reading `X-Timezone` header.
  - `[DELETE/RETIRE]` `backend/app/backup_scheduler.py`, `backend/app/routers/backups.py`, `backend/app/services/backups.py` and local backup UI in `frontend/src/features/settings/DataSection.tsx` (keep JSON/CSV export).
  - `[NEW]` `backend/tests/test_tenancy.py` — Exhaustive User A vs. User B isolation suite across every endpoint (verifies `404` on ID access and empty lists on collection endpoints).
- **Verification:** `uv run pytest tests/test_tenancy.py`, `just api`, `just check`.

---

### Slice 4.4 — Clerk Authentication, Local Dev Bypass & Account Deletion
- **Branch:** `feat/clerk-auth-account`
- **Files to Modify / Create:**
  - `[MODIFY]` `backend/pyproject.toml` — Add `PyJWT[crypto]`, `httpx`.
  - `[NEW]` `backend/app/auth.py` — `get_current_user` FastAPI dependency:
    - Production / Clerk mode: extracts `Authorization: Bearer <jwt>`, verifies RS256 against cached Clerk JWKS (`CLERK_JWKS_URL`), returns `payload["sub"]`.
    - Local dev / test mode (`DEV_AUTH_BYPASS=true` AND `APP_ENV != "production"`): accepts `X-Dev-User-Id` header (default `"dev_user_1"`), allowing offline dev & multi-tenant tests without Clerk keys.
  - `[NEW]` `backend/app/routers/account.py` & `backend/app/services/account.py` — `DELETE /api/account`: deletes all user rows in a single DB transaction, purges storage objects, revokes `.ics` tokens, and deletes the Clerk user (when Clerk API key is configured).
  - `[MODIFY]` `frontend/package.json` — Add `@clerk/clerk-react`.
  - `[NEW]` `frontend/src/auth/AuthProvider.tsx` & `frontend/src/features/auth/SignInPage.tsx` — Calm 90/10 Sign-in/Sign-up surface when signed out; automatic bypass wrapper when `VITE_DEV_AUTH_BYPASS=true`.
  - `[MODIFY]` `frontend/src/main.tsx` & Hey API client setup — Attach fresh `getToken()` per request (avoiding 60s JWT expiry race, with single silent retry on `401`) + `X-Timezone: Intl.DateTimeFormat().resolvedOptions().timeZone` header.
  - `[MODIFY]` `frontend/src/components/UnifiedSidebar.tsx` — Add footer Profile popover (`Free`/`Pro` badge, Settings, Sign out) + Settings "Delete my account" confirmation flow.
  - `[NEW]` Timezone mismatch non-intrusive prompt in `AppLayout.tsx` when browser timezone differs from saved `settings.timezone`.
- **Verification:** `just check` (with `DEV_AUTH_BYPASS=true` in CI/local) + unit tests for JWT verification and `DELETE /api/account`.

---

### Slice 4.5 — Cloudflare R2 Storage Adapter, Internal Cron Endpoints & Security/Perf Guardrails
- **Branch:** `feat/storage-cron-security`
- **Files to Modify / Create:**
  - `[MODIFY]` `backend/pyproject.toml` — Add `boto3` (for R2 S3-compatible presigned URLs) and `slowapi` (or lightweight rate limiter).
  - `[NEW]` `backend/app/storage.py` — Storage interface with two backends:
    - `R2Storage` (production): presigned direct-to-R2 PUT/GET URLs scoped to `users/{user_id}/{attachment_id}/{filename}`, `Content-Disposition: attachment`, 10 MB max file size.
    - `LocalMockStorage` (dev/test): serves/writes under `backend/data/uploads/` via signed local dev endpoints so attachment tests work offline.
  - `[NEW]` `backend/app/routers/internal_cron.py` — `CRON_SECRET`-protected endpoints:
    - `POST /api/internal/cron/purge-trash`: hard-deletes rows where `deleted_at < now() - 30 days`, purges `pending` uploads `> 24h`, and removes associated storage objects.
    - `POST /api/internal/cron/refresh-ics`: placeholder wired for Stage 3 inbound feed refresh.
  - `[MODIFY]` `backend/app/main.py` —
    - Add `CORSMiddleware` locked to `CORS_ORIGINS`.
    - Add security headers middleware (`Content-Security-Policy`, `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`).
    - Add `GZipMiddleware`.
    - Add rate limiting on heavy/public endpoints (`.ics`, uploads, search, import/export).
    - Add log scrubbing filter to redact JWTs, `.ics` tokens, and note bodies.
  - **N+1 audit:** Add `selectinload`/`joinedload` on hot endpoints (`home`, `week`, `projects`, `tasks`).
- **Verification:** Security header assertions in `backend/tests/test_security.py`, cron secret rejection tests, `just check`.

---

## Phase 3 — Stage 2B: Power Views & Core v1 Feature Surfaces

### Slice 2B.1 — Table View, Interactive Timeline View & List Virtualization
- **Branch:** `feat/table-timeline-views`
- **Files to Modify / Create:**
  - `[MODIFY]` `frontend/package.json` — Add `@tanstack/react-virtual` (for 100+ row virtualization on List & Table views; keep Board standard DOM).
  - `[NEW]` `frontend/src/features/tasks/TaskTableView.tsx` — Sticky header + sticky Title column, sortable headers, `36px` row density, inline cell editing (status, title, priority, date, estimate, tags, area/project), virtualized rows.
  - `[NEW]` `frontend/src/features/projects/ProjectTimelineView.tsx` — Interactive Gantt-style Timeline with `Week | Month | Quarter` zoom, draggable/resizable date bars updating `scheduled_date`/`due_date`, and vertical Today hairline.
  - `[MODIFY]` `frontend/src/features/tasks/TasksPage.tsx` & `frontend/src/features/projects/ProjectPage.tsx` — Wire `Table` and `Timeline` into the unified view switcher + parent Project progress rollup with `Include sub-projects` toggle.
  - `[MODIFY]` `frontend/src/features/tasks/TaskListView.tsx` — Virtualize `100+` rows + TanStack Query optimistic updates (`cancelQueries` + rollback + `onSettled` badge sync).
- **Verification:** Unit tests for Table sorting/inline edits & Timeline date math, Playwright E2E for Table & Timeline, `just check`.

---

### Slice 2B.2 — Tags, Full-Text Search (Postgres `tsvector`) & Inbox `Needs details`
- **Branch:** `feat/tags-fts-inbox`
- **Files to Modify / Create:**
  - `[NEW]` `backend/app/models/tag.py` (`tags`, `task_tags`, `event_tags`) + Alembic migration:
    - Case-insensitive unique index on `(user_id, lower(name)) WHERE deleted_at IS NULL`.
    - Add GIN `tsvector` indexes across titles, notes, subtasks, and tags for instant `Ctrl K` Full-Text Search.
  - `[NEW]` `backend/app/routers/tags.py`, `backend/app/services/tags.py` — CRUD + `POST /api/tags/{id}/merge` (repoints references and soft-deletes source tag).
  - `[MODIFY]` `backend/app/services/search.py` — Upgrade `GET /api/search` to use Postgres FTS across titles, notes, subtasks, and tags.
  - `[NEW]` `frontend/src/features/tags/` — Muted tinted pills (max 2 on cards + `+N`), `#tag` autocomplete, and **Manage Tags** section in Settings (rename, recolor, merge into…, delete).
  - `[MODIFY]` `frontend/src/features/tasks/InboxPage.tsx` — Two tabs: `Unfiled` (Tasks & Events with no Area/Project) and `Needs details` (drag-and-drop triage columns for missing dates or priority).
  - `[MODIFY]` `frontend/src/features/commands/CommandPalette.tsx` — Combine instant FTS (with recent items) and `>` quick commands.
- **Verification:** `just api`, backend FTS + case-insensitive tag merge tests, Playwright E2E, `just check`.

---

### Slice 2B.3 — Smart Typing, R2 Attachments & Task Power Actions
- **Branch:** `feat/smart-typing-attachments`
- **Files to Modify / Create:**
  - `[NEW]` `backend/app/models/attachment.py` (`attachments` with `status`: `pending` | `confirmed`, `size_bytes`, `mime_type`, `storage_key`) + Alembic migration.
  - `[NEW]` `backend/app/routers/attachments.py`, `backend/app/services/attachments.py` — `POST /api/attachments/presign` (validates `≤ 10 MB` and per-user storage cap, creates `pending` row), `POST /api/attachments/{id}/confirm`, `GET /api/attachments/{id}/download`, `DELETE /api/attachments/{id}`.
  - `[MODIFY]` `backend/app/routers/tasks.py`, `backend/app/services/tasks.py` — Add:
    - `POST /api/tasks/{id}/promote-to-project` (converts task → project, subtasks → tasks in one transaction).
    - `POST /api/task-templates/{id}/skip-next` & `pause_until` support on recurring tasks.
  - `[NEW]` `frontend/src/features/smart-typing/` — Live token highlighter for `#tag`, `@date` (`@today`, `@tomorrow`, `@mon`, `@YYYY-MM-DD`), `!priority`, `+project` on quick-capture inputs with 1-click **Keep as text** / `Backspace` escape hatch.
  - `[NEW]` `frontend/src/features/attachments/` — Drag-and-drop + `Ctrl V` paste in Detail Panel, image thumbnails + lightbox preview, compact file rows, inline upload progress, clear `> 10 MB` error, and separate muted Note vs. Attachment icons on cards.
  - `[MODIFY]` `frontend/src/features/tasks/` — Lightweight `estimate_minutes` chip (`15m`, `30m`, `1h`) summed in Today's header and used as default Calendar drag length; "Promote to Project" on Task `⋯` menu; "Skip next" & "Pause until" on recurring tasks.
- **Verification:** `just api`, attachment presign/size-limit tests, Smart Typing unit tests, `just check`.

---

### Slice 2B.4 — Metrics & Goals Upgrades + Routines & Blocks Polish
- **Branch:** `feat/modules-v1-polish`
- **Files to Modify / Create:**
  - **Metrics & Goals (`backend/app/models/metric.py`, `services/metrics.py`, `frontend/src/features/metrics/`):**
    - Add derived internal sources (`block_time`, `task_count`, `routine`, `event_time`), allow switching source later, add `count` aggregation.
    - Fix duration input ambiguity (explicit unit parser so bare `30` never silently logs 30 hours), offer value conversion when changing units, expand presets (`steps`, `kcal`, `ml/L`, `/10`), full ISO currency selector.
    - Targets: add `quarter`/`year` periods, range (`between X and Y`) targets, treat empty `lower` periods as `0` (met, not missed), add `start_value` baseline on `reach_by`, support pausing targets.
    - UI: `Ctrl K` quick-log, opt-in "Show in Log today" on Home, inline-editable log history feed alongside charts, hero `tabular-nums` + trend delta + hover-only sparklines.
  - **Routines & Blocks (`frontend/src/features/routines/`, `frontend/src/features/blocks/`):**
    - Subtle `Yesterday` backfill toggle on Home/Today Routine cards.
    - Ad-hoc **"Start Focus (25m)"** from any Task `⋯` menu / `Ctrl K` into the Floating Focus Pill.
    - **`Move N unfinished to Today`** action on ended Blocks.
    - Multi-tab timer sync via `BroadcastChannel` + timestamp reconciliation in `stores/blockTimerStore.ts`.
- **Verification:** `just api`, backend metric target/derived-source tests, timer multi-tab sync tests, `just check`.

---

### Slice 2B.5 — Browser Reminders, Expanded Shortcuts Cheat-Sheet & Final Frontend Perf
- **Branch:** `feat/reminders-shortcuts-perf`
- **Files to Modify / Create:**
  - `[NEW]` `frontend/src/features/reminders/useBrowserReminders.ts` — Reuse `blockAlarms.ts` notification utility for upcoming Events and timed Tasks; prompt for notification permission **only** when enabling reminders in Settings or setting a first timed reminder (never on initial page load); in-app toast with **Snooze 10m** / **Open**.
  - `[MODIFY]` `frontend/src/features/commands/ShortcutsDialog.tsx` — Complete `?` cheat-sheet modal covering navigation, list triage (`J`/`K`/`Space`/`Enter`/`P`/`D`/`M`), Calendar (`T`/`←`/`→`/`D`/`W`/`M`/`Y`), and capture (`N`, `Ctrl K`, `Ctrl B`).
  - **Perf audit:** Verify route-based lazy loading (`Calendar`, `Timeline`, `Settings`, `Metrics`, `Trash`), `Cache-Control: immutable` headers on Vite hashed assets, and bundle size check (`pnpm build`).
- **Verification:** `just check` (full backend + frontend + Playwright E2E suite).

---

## Phase 4 — Stage 3: Import, Export & 1-Way Calendar Sync (\$0 Cost)

### Slice 3.1 — Full JSON Workspace Backup/Restore & CSV Task Import/Export
- **Branch:** `feat/json-csv-portability`
- **Files to Modify / Create:**
  - `[MODIFY]` `backend/app/services/export.py` & `[NEW]` `backend/app/routers/portability.py`:
    - `GET /api/export/json`: Full tenant-scoped workspace export with `schema_version` header (Areas, Projects, Sections, Tasks, Subtasks, Recurring Tasks, Events + Exceptions, Tags, Routines + Logs, Blocks, Metrics + Entries/Targets, Settings, attachment metadata).
    - `POST /api/import/json`: Validates `schema_version`, executes inside a single atomic transaction; defaults to **Merge (skip existing IDs)**; requires explicit `mode=replace` confirmation to wipe and replace tenant workspace.
    - `GET /api/export/tasks.csv`: Human-readable CSV export.
    - `POST /api/import/tasks.csv/preview` & `POST /api/import/tasks.csv`: Strips UTF-8 BOM, auto-maps common headers (Todoist/TickTick/Notion/generic), returns 5-row parsed-date preview, runs atomically, optionally auto-tags imported tasks (`import-YYYY-MM-DD`).
  - `[NEW]` `frontend/src/features/settings/ImportExportSection.tsx` — Clean Settings UI with JSON backup/restore dialog and CSV column-mapping + 5-row preview modal.
- **Verification:** `just api`, round-trip JSON export→import parity test, BOM/CSV mapping tests, `just check`.

---

### Slice 3.2 — One-Time `.ics` File Import & Outbound Tokenized `.ics` Feed
- **Branch:** `feat/ics-import-and-outbound`
- **Files to Modify / Create:**
  - `[MODIFY]` `backend/pyproject.toml` — Add `icalendar`, `recurring-ical-events`.
  - `[NEW]` `backend/app/models/calendar_feed.py` (`calendar_feed_tokens`, `external_calendar_feeds`) + Alembic migration.
  - `[NEW]` `backend/app/services/ics_export.py`, `backend/app/services/ics_import.py`, `backend/app/routers/calendar_sync.py`:
    - `GET /api/export/events.ics` — One-time `.ics` download.
    - `POST /api/import/ics` — Upload `.ics` → optional target Life Area → normalize UTC & Windows `TZID`s to `settings.timezone` (keep all-day floating) → **deduplicate by `UID`** → skip individual malformed `VEVENT`s and return a warning count.
    - `GET /api/calendar/feed/{token}.ics` — Public tokenized outbound feed (32-byte random URL-safe token, scrubbed from logs, rate-limited, `ETag` + TTL cached). Configurable per-user toggles (`events` & `timed_tasks` on by default; `all_day_tasks` & `blocks` optional) + `POST /api/calendar/feed/regenerate`.
  - `[NEW]` `frontend/src/features/settings/CalendarSyncSection.tsx` — Copyable feed URL, 1-click **Regenerate link**, toggles, Google Calendar 12–24h lag helper note, and `.ics` file upload flow.
- **Verification:** `just api`, Windows `TZID` + `UID` deduplication tests, `ETag` + token regeneration tests, `just check`.

---

### Slice 3.3 — Inbound External `.ics` Subscriptions (Server-Side Cached + SSRF-Safe)
- **Branch:** `feat/ics-inbound-feeds`
- **Files to Modify / Create:**
  - `[NEW]` `backend/app/services/ics_inbound.py` —
    - **Strict SSRF guard:** HTTPS-only, resolve DNS & block private/loopback/link-local/cloud-metadata IPs (including after HTTP redirects), `5–10s` timeout, `5 MB` max payload cap.
    - Expand rolling **-3 to +12 month** window into cached occurrence table (`external_calendar_events`).
    - Wire `POST /api/internal/cron/refresh-ics` (every 15–30 min) + `POST /api/calendar/subscriptions/{id}/refresh` manual refresh button. Store `last_error` for inline error badge on failed feeds.
  - `[MODIFY]` `backend/app/services/week.py`, `backend/app/services/home.py` — Include visible subscribed feed events as read-only entries (`is_external: true`).
  - `[MODIFY]` `frontend/src/features/calendar/` & `frontend/src/features/home/` — Render subscribed events in muted/external-icon read-only style (non-draggable) with Calendar sidebar visibility toggles and Settings management UI.
- **Verification:** `just api`, SSRF unit tests (localhost, `169.254.169.254`, HTTP redirect to private IP, `> 5 MB` payload), Playwright E2E verifying read-only rendering, `just check`.

---

## Stop Gate & Verification Summary

When Slice `3.3` is merged to `main`:
1. Run `just check` (Ruff, Biome, Pyright, TypeScript, full Postgres `pytest` including `test_tenancy.py`, Vitest, and Playwright E2E).
2. Confirm all Stage 2, Stage 3, and Stage 4 checkboxes in `docs/V1_CHECKLIST.md` are marked `[x]`.
3. Update `docs/LOG.md` with the final summary.
4. **Stop and hand back to the user** to discuss **Stage 5 (brand assets/tagline)**, **Stage 6 (onboarding/legal/Lemon Squeezy)**, and **Stage 7 (production hosting & launch)**.

---

## Handoff Prompt for Claude Code

Copy and paste the following prompt to start Claude Code on this build plan:

```text
Read docs/BUILD_PLAN.md, CLAUDE.md, docs/V1_CHECKLIST.md, and docs/GLOSSARY.md.

You are executing Stages 2A → 4 → 2B → 3 slice-by-slice exactly as specified in docs/BUILD_PLAN.md.
- Start on the current branch `feat/unified-sidebar-shell` to finish Slice 2A.1.
- Follow the Operating Instructions in Section 0 strictly (one branch/PR per slice, `just api` after backend changes, `pnpm tokens` after token edits, `just check` before every PR, update `docs/V1_CHECKLIST.md` and `docs/LOG.md` after each slice).
- Do NOT start Stage 5, Stage 6, or Stage 7 — stop at the Stop Gate after Slice 3.3 is merged and verified.

Begin with Slice 2A.1 now.
```
