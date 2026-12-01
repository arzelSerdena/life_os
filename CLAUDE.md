# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Current state

Life OS is a single-user, local-data desktop life-planning app. **Phase 1 (Foundations + Life Areas)** is complete: the app shell (one unified sidebar, `components/UnifiedSidebar.tsx`, with optional modules gated by `stores/modulesStore.ts`) is built, and life areas can be created, edited, archived, restored and deleted. The backend is built ahead through Phase 4. The UI design phase is finished (Nov 16): every screen is approved in `design/html_mockups/approved-*.html`. Phase 2 screens are in progress: the Tasks group's All, Today, Inbox, Unscheduled, Next 7 days, Routines, Completed and Cancelled screens are built, with the filter-and-sort menu, New task and the shared pickers (`features/pickers/`, also used by the detail panel's breadcrumb and the Inbox), the Calendar's Week, Month, Quarter and Year (`features/calendar/`; Quarter and Year are the linear calendar in `LinearCalendar.tsx`, with dragging in `useLinearDrag.tsx`), New event (`features/events/`, from the Calendar and an area's Add menu), the routine page with its header and step editing, New routine with the first-run state and sidebar dragging, the Routines overview (`features/routines/`, with its routines under Modules › Routines in the sidebar), the Blocks library (`features/blocks/`, `/areas/blocks`: a split view of the blocks and `BlockTemplateEditor` for the one in `?block=`, from Modules › Blocks in the sidebar; slice 1 of `docs/BLOCKS_PLAN.md`), a block's days (slice 2: `services/block_instances.py`, `/api/blocks/days`, `BlockContainerCard` on Home, Today, Next 7 days and the Calendar, and the block day panel, `PanelTarget` kind `block`), blocks in every view (slice 3: `block_ref` on `TaskRead` from `services/block_refs.py`, grouped by `features/blocks/groupByBlock.ts` into `BlockGroupCard` on Tasks › All, project boards and agendas; boards filtered to an area or project show the blocks holding their tasks), the block timer (slice 4: Play on today's block cards, `BlockRunnerBar` mounted in `AppLayout`, shown as the compact Focus Pill, the run persisted in `stores/blockTimerStore.ts` with its math in `blockTimer.ts`, chime and notifications in `blockAlarms.ts`, start alarms, the Document PiP pop-out in `useDocumentPiP.ts`; time spent saved with `add_seconds` on the block day item PATCH), the project page with its Overview, List, Board, Table and Timeline views (`features/projects/`, canonical at `/projects/:id`, built with `projectPath`; the old `/areas/projects/:id` and `/tasks/projects/:id` redirect; projects open it everywhere; the Timeline in `ProjectTimelineView.tsx` with its date math in `timeline.ts`), the Table view (`features/tasks/TaskTableView.tsx`, on the Tasks views and project pages), optimistic task edits (`features/tasks/useTaskUpdate.ts`: use it for task PATCHes from rows) and list virtualization from 100 rows (`SectionedRows.tsx`, `@tanstack/react-virtual`; pass the scroller as state, not a ref object), tags (`features/tags/`: `TagPills`, `TagsChip`/`TagPickerPanel`; Settings › Tags in `features/settings/TagsSection.tsx`; `services/tags.py`), Smart Typing in New task's title (`features/smart-typing/`: `#tag`, `@date`, `!priority`, `+project`), task attachments (`features/attachments/TaskAttachments.tsx` in the task panel; `services/attachments.py`: presign → upload → confirm), estimate chips (`pickers/EstimateChip.tsx`, `tasks/estimates.ts`), Promote to project and Skip next / Pause until (`item-menu/recurringActions.tsx`), metrics with derived sources, ranges, baselines and pausable targets (`features/metrics/`: the shared New/Edit fields in `MetricForm.tsx`, the panel's `MetricHero` and `EntryRow`; `services/metric_entries.py` derives entries, `metric_targets.py` judges targets), ad-hoc focus sessions and multi-tab timer sync (`blockTimer.ts` `startFocus`, `timerSync.ts`) browser reminders for timed tasks and events (`features/reminders/`, `stores/remindersStore.ts`, Settings › Reminders; the only place notification permission is asked), G-then-key navigation (`features/commands/goShortcuts.ts`), with Postgres full-text search for `Ctrl K` (generated `search_vector` columns, `app/models/search.py`; the palette's Recent items and `>` commands) and the Inbox's Unfiled / Needs details tabs, the Projects overview (`/areas/projects`, from All projects in the sidebar), Finished & archived (`features/archive/`, `/areas/archived?tab=`, with the read-only area panel and archived routine page), the Trash (`features/trash/`, `/trash`; two-option delete in `features/deleting/ContainerDeleteDialog.tsx`), Home (`features/home/`, `/home`; `GET /api/home`), Settings (`features/settings/`, `/settings`; Settings › Data in `ImportExportSection.tsx`: the JSON backup and Restore (merge or replace) in `services/export.py` and `services/json_import.py`, the tasks CSV export and import with column mapping and preview in `CsvImportDialog.tsx` and `services/csv_import.py`, the zip of every table; Settings › Calendar sync in `CalendarSyncSection.tsx`: the `.ics` import and export (`services/ics_import.py`, `ics_export.py`; imported events keep their UID in `events.ical_uid`) the tokenized outbound feed (`services/calendar_feed.py`, the public `GET /api/calendar/feed/{token}.ics` on `public_router` in `routers/calendar_sync.py`), and subscribed calendars (`services/ics_inbound.py`: SSRF-guarded fetch pinned to the checked IP, dateutil expansion into `external_calendar_events`, the `refresh-ics` cron; read-only `external_events` on `/api/days` and `/api/home`, drawn by `features/calendar/ExternalEvent.tsx`; tests stub `ics_inbound.download` and the conftest blocks real lookups)); `/` follows its Open on start), the welcome dialog for new accounts (`features/onboarding/WelcomeDialog.tsx`, shown while `settings.onboarded_at` is NULL; `POST /api/settings/onboarding` and `services/onboarding.py` add the starter workspace once; modules are saved in `settings.enabled_modules` and synced by `useModulesSync`), sign-in (`src/auth/`, `features/auth/`; the sidebar's `ProfileMenu`, Settings › Account with Delete my account, `TimeZonePrompt`), the `Ctrl K` command palette with the `?` shortcuts list (`features/commands/`, `GET /api/search`; shared key checks in `src/keyboard.ts`, the Calendar's 1–4, T, ← → in `calendarKeys.ts`), right-click menus (`features/item-menu/`: each item's ⋯ actions come from one hook in `entityActions.tsx` or `routineActions.tsx`, shared with the detail panel and the routine page; mark a new row, card or bar with `itemMenuProps`, which `PanelLink` already sets), storage and guardrails (`app/storage.py` with local and R2 backends, R2 signed by `app/s3.py`; `CRON_SECRET` endpoints in `routers/internal_cron.py`; security headers, CORS and GZip in `app/security.py`; rate limits in `app/rate_limit.py`; log scrubbing in `app/log_scrub.py`; opt-in Sentry crash reports, scrubbed the same way, in `app/monitoring.py` and `src/monitoring.ts`), and one command to run the app (`just app`: FastAPI serves the built `frontend/dist` from `app/frontend.py`, with an SPA fallback that never touches `/api`); the rest is listed under Next in `docs/LOG.md`. Frontend features live in `frontend/src/features/<name>/`.

## Commands

From the repo root, `just` lists the commands (`justfile`; recipes run in PowerShell on Windows):

- Run the app with one command: `just app` (builds the frontend, applies migrations, serves everything on http://127.0.0.1:8000; `just app 8200` for another port). `just serve` skips the build and migrations.
- Develop: `just dev` runs the API with reload on 8000 and Vite on 5173 together (or `just dev-api` and `just dev-web`).
- Before a PR: `just check` (fix lint and formatting, type-check, unit tests, browser tests); also `just fmt`, `just typecheck`, `just test`, `just e2e`, `just build`, `just migrate`, `just install`, `just db-up` (Postgres in Docker), and `just api` to regenerate the client.

The tools behind them, run these from `backend/`:

- Install dependencies: `uv sync`
- Run the API: `uv run uvicorn app.main:app --reload`
- Run all tests: `uv run pytest`
- Run a single test: `uv run pytest tests/test_db.py::test_foreign_key_violation_is_rejected`
- Lint and format: `uv run ruff check --fix .` and `uv run ruff format .`
- Type-check: `uv run pyright`
- Create a migration: `uv run alembic revision --autogenerate -m "describe the change"`
- Apply migrations: `uv run alembic upgrade head`

New models must be imported in `app/models/__init__.py`, or Alembic won't see them.

Run these from `frontend/`:

- Install dependencies: `pnpm install`
- Run the dev server (the API must also be running): `pnpm dev`
- Run all tests: `pnpm test`
- Run the browser tests (Playwright; first run `pnpm exec playwright install chromium`): `pnpm e2e`. They start their own API on 8100, on a fresh `evern_e2e` database, and Vite on 5180, so they never touch the dev servers or real data. Specs live in `frontend/e2e/`.
- Run a single test: `pnpm test src/App.test.tsx -t "shows that the API is connected"`
- Lint and format: `pnpm format`
- Type-check: `pnpm typecheck`
- Regenerate the API client after any backend API change: `pnpm api:generate` (CI fails if `src/client` is stale)
- Rebuild `src/styles/tokens.css` after changing `design/tokens/*.json`: `pnpm tokens` (CI fails if it is stale). Never edit `tokens.css` by hand; HeroUI overrides go in `src/styles/heroui-theme.css`.
- Build: `pnpm build`, then `pnpm size` (fails when the first load passes 450 kB gzipped; load heavy code with `React.lazy` or `import()`)

Add new commands to the `justfile` too. TypeScript stays on 6.x until Hey API supports TypeScript 7, which it crashes on.

## Source documents

- `docs/V1_CHECKLIST.md` is the **single active v1 launch roadmap** (Cloud SaaS commercialization). Consult it first for current priorities.
- `docs/project_details.md` is the spec: stack, phase roadmap, status rules, service-layer rules and a decision log. Read the relevant section before implementing a feature, and add new decisions to the log.
- `docs/schema.sql` is the settled schema. It is the reference for writing the models in Phase 1. After that, **SQLAlchemy models are the source of truth**, and every model change needs an Alembic migration.
- `docs/DOMAIN.md` holds the business rules and a list of open questions. Check those before implementing the behavior they cover.
- `docs/LOG.md` records what was done and what's next.
- `docs/FEEDBACK.md` collects notes from daily use (bugs, friction, ideas, by screen and date) and a triage table that links each one to its branch or PR.
- `design/STYLE_GUIDE.md` holds the UI rules. Its "Current rules" section at the top wins over everything else; after that, later dated sections override earlier ones.
- `design/html_mockups/approved-*.html` holds the approved screen mock-ups (14 screens, each with all its mock states; a switcher bar at the bottom). Build screens to match them. They are generated by `design/mockup_src/`; if a generator rebuilds an approved file, run `review_fixes.py` and then `review_fixes2.py` on it again.

## Stack constraints that are easy to get wrong

- Backend: Python 3.14+ with uv, FastAPI, Pydantic v2, SQLAlchemy 2.0 (Pydantic schemas are kept separate from models), Alembic, PostgreSQL (psycopg 3; locally `evern_dev` and `evern_test`, see `backend/.env.example` or `just db-up`), python-dateutil for RRULE. Quality: Ruff, Pyright, pre-commit.
- Frontend: React + TypeScript + Vite with pnpm, Tailwind v4, TanStack Query, React Router, Zustand, React Hook Form + Zod, dnd-kit. Quality: Biome.
- **No boto3**: botocore pins `python-dateutil<3`; R2 goes through `app/s3.py` (SigV4 on the standard library). The CSP has no `unsafe-eval`, so Zod runs `jitless` (`src/zodConfig.ts`, imported first in `main.tsx`); don't add libraries that need `eval`.
- **HeroUI is v3**: use only the v3 docs, and there is no `HeroUIProvider`. A `Switch` needs `Switch.Content` around its control, or it renders no input and can't be toggled.
- Style with the design tokens, not raw colors: `bg-(--card-border)`, `type-meta`, `bg-brand-700`. A life area's `color` is a palette key (`blue`, `teal`, `rose`, `plum`, `ochre`, `terracotta`); put `data-area={areaDataAttribute(color)}` on an element and use the `--area-*` roles inside it.
- **Calendar:** Week and Month use FullCalendar 7 (a time grid for timed tasks, events and blocks, and the day grid), imported from `@fullcalendar/react/daygrid` and `@fullcalendar/react/timegrid` (v7 has no separate `@fullcalendar/daygrid`; don't install v6 packages) and styled in `features/calendar/calendar.css` with no theme plugin; Quarter and Year are a custom linear calendar. Tasks may have a scheduled time and end time (a block sets them). The Tasks boards (Next 7 days included) are built with dnd-kit and HeroUI. Day columns load from `GET /api/week` and reorder with `POST /api/tasks/reorder`.
- **Placement rule:** a task sits on its scheduled date, else its due date, else Unscheduled. Overdue = an open task with a past due date, listed in Today.
- **Routines and routine steps never open the detail panel**; they are edited on their own page. Every other existing entity opens the detail panel, except projects, which always open their project page.
- The API client is **generated by Hey API** from FastAPI's OpenAPI (TS types and TanStack Query hooks). Regenerate it after backend API changes instead of hand-writing API code.
- **Test execution on Windows / Sandboxes:** Under Windows with Python 3.14+, Starlette's `TestClient` and `asyncio`'s Proactor loop initialize loopback socketpairs (`socket.socketpair()`). In sandboxed environments blocking loopback network sockets, test execution blocks indefinitely. Run test suites (`just test`, `just e2e`) unsandboxed (`BypassSandbox: true`) so loopbacks bind without hanging.
- **Playwright locator strictness:** In E2E tests, pass `{ exact: true }` when clicking short button labels (e.g. `getByRole("button", { name: "Add", exact: true })`) to avoid strict mode collisions with compound names like `"Add metric"` or `"Add step"`.
- Tauri desktop (Phase 7), modular plugins (Phase 8), and AI (Phase 9) come later. The app must keep working with AI turned off.

## How work is built

Build in vertical slices following the phases in `docs/project_details.md`: backend → tests → regenerate client → UI. The app should be usable after every phase. Every AI prompt change gets an eval run.

## Git workflow

- Never commit directly to `main`. Each change gets its own short-lived branch named `<type>/<short-description>`, where type is `feat`, `fix`, `docs`, `chore` or `refactor`.
- Open a PR with `gh pr create` and squash-merge it once CI passes, then delete the branch.
- CI runs on GitHub Actions (`.github/workflows/ci.yml`), and its jobs are required status checks on `main`.
- The repo is public and `main` is protected: changes must arrive through a PR, even from admins, and force pushes are blocked. Never commit secrets; put them in an ignored `.env`.

## Data model essentials

The full rules are in `docs/DOMAIN.md`; these are the ones easiest to get wrong.

### Database setup (PostgreSQL)

- Use `create_db_engine` in `app/db.py`: it accepts only PostgreSQL and runs every connection in UTC, so `func.now()` matches the naive UTC `_at` columns.
- Ids are native `UUID`s made in Python as UUIDv7 (`new_id` in `app/models/base.py`), so they sort by creation time; the frontend sees them as strings (`src/ids.ts`). Only `settings` has no `id`: it is one row per user, keyed by `user_id`.
- Full-text search uses the generated, deferred `search_vector` columns (`search_column`/`search_index` in `app/models/search.py`) over `evern_unaccent`, an IMMUTABLE wrapper the migration and the tests' `create_all` both create. Export and history snapshots skip them.
- Partial indexes need `postgresql_where=` (keep `sqlite_where=` beside it only where it already is). Booleans are real booleans in CHECKs (`NOT alarm_enabled`, never `= 0`).
- Migrations start from `0001_initial_postgres_uuidv7.py`; `direct_database_url`, when set, is what Alembic uses.
- Tests run on `test_database_url` (`evern_test`), each inside a rolled-back transaction; Playwright uses a fresh `evern_e2e`. `backend/data/life_os.db` is the old SQLite data, kept as a backup; `app/legacy_import.py` copied it into `evern_dev`.
- The base mixin sets `updated_at` with `onupdate=func.now()`; the DB default only covers inserts.
- Deliberate exceptions to the timestamp convention: `routine_logs` has only `created_at`, and `status_changes` has only `changed_at`.
- The models must carry over the CHECKs, composite FKs, unique and partial unique indexes from `schema.sql`, not just the columns. Alembic's autogenerate misses some of these, so check each migration.

### Tenancy and time zones

- Every table has `user_id` (`TenantMixin`, which `BaseMixin` includes; a new table without `BaseMixin` must add `TenantMixin`). `app/tenancy.py` scopes every ORM query to the session's user, stamps `user_id` on new rows and refuses keys to another user's rows, so services never filter or set `user_id` by hand. Core statements on plain tables (`table.select()`, as the export uses) are not covered: filter `user_id` yourself. Another user's id must read exactly like a missing one (404, never 403); `tests/test_tenancy.py` walks every operation in the OpenAPI schema, so a new endpoint is covered automatically, but one with a required body needs an entry in its `_BODIES`.
- Every user router is included in `user_api` in `main.py`, which runs `_apply_settings`; only routes that need no sign-in (the cron endpoints, signed storage URLs) go straight on `app`. Cron jobs use `SystemSessionDep` (`get_system_session`), the one session that sees every user. Heavy or public endpoints take `rate_limit(...)` / `rate_limit_by_ip(...)` dependencies. New hot endpoints belong in `tests/test_query_counts.py` (the query count must not grow with the data).
- Who is asking comes from `app/auth.py`: a Clerk session token (RS256, cached JWKS), or, with `LIFE_OS_DEV_AUTH_BYPASS=true` (refused in production; on in `backend/.env`, the tests, the e2e API and CI), `dev_user_1` or `X-Dev-User-Id` (the tests' `client` fixture follows it). With neither, every request is 401. The frontend signs in with `@clerk/react` only when built with `VITE_CLERK_PUBLISHABLE_KEY` (`src/auth/`); its `fetch` adds the token per request and retries a 401 once. Sessions made outside a request need `bind_user(session, user_id)`. `DELETE /api/account` (`services/account.py`) deletes every row of the user and their files (`users/{user_id}/` in storage): a new store of user data (feeds, billing) must be cleared there too.
- `clock.today()`, `now()` and `local_date()` read the user's zone and `day_ends_at` from ContextVars that the async `_apply_settings` dependency in `main.py` sets per request. Never set them in a sync dependency (it runs in a copied context, so the value is lost). With no settings the clock is in UTC.

### Ownership

- Tasks, task templates, events, metrics and routine steps belong to **a project or a life area, never both**. Tasks, task templates, events and routine steps may have neither (unowned tasks, templates and events are the **Inbox**); metrics always have an owner. A project may have no life area (**standalone**): its items then have `life_area_id` NULL, the composite FK isn't checked, and a plain FK on `project_id` plus the service keep them consistent.
- A project-owned item stores its project's `life_area_id`. The composite FK `(project_id, life_area_id)` → `projects(id, life_area_id)` with `ON UPDATE CASCADE` enforces it, and moving a project moves its items (moving a standalone project into an area moves them in the service, since the key can't see NULL areas).
- **Unlink** means clearing `project_id` so the item falls back to its life area.
- Sections belong to one project (composite FK `(section_id, project_id)`) and never move. Before deleting a section, the **service moves its tasks to unsectioned**; the composite FK's `SET NULL` would also clear `project_id`.
- Nothing can be created in, moved into or restored into an archived life area or a finished (done/cancelled) project: return 409. Projects can be `on_hold` and still take items.
- There are no priorities, goals, project groups or milestones. A task's `priority` (high/medium/low/none) is a column, not an entity.

### Status, archive and dates

- Archiving is separate from status: `archived_at` set means hidden, so queries filter on `archived_at IS NULL`. Tasks and projects have no `archived_at`; they are hidden while their life area is archived (`in_live_area`). Cancelled tasks are hidden by default, with a toggle to show them. Subtasks are only `todo`/`done`.
- **Deleting moves to the 30-day Trash** (`deleted_at`, `services/trash.py`). Attachments are hard-deleted; purging a task deletes its stored files (`attachments.delete_objects` after the commit), and the purge cron clears uploads still `pending` after 24 h. `app/models/soft_delete.py` hides trashed rows from every ORM SELECT; pass `execution_options(include_deleted=True)` (`INCLUDE_DELETED`) to see them. Life areas and projects with contents need `mode=cascade|unlink`. Blocks, sections, subtasks, entries and targets are still hard deletes.
- DB CHECKs require status and its timestamp to match (`completed_at`, `cancelled_at`), so **set both in the same UPDATE**.
- Some rules are enforced by both the DB and the service. The service validates first so the API returns a clear 4xx instead of a DB error.
- `scheduled_date`, `due_date` and similar are local calendar dates; `_at` datetimes are UTC. Event times are floating local times. Weeks start on Monday.
- Notes are Markdown in a `notes` TEXT column (max 50,000 characters).
- Derived values are never stored: project progress, target state (met/missed), event upcoming/past. Life areas have no progress.
- A routine step's daily state lives in `routine_logs`; no row means to-do, or missed once the day is over unless a `routine_pauses` row covers it.

### Cascades and undo

The status and cascade table is in `docs/DOMAIN.md` section 3. Cascades follow one flow: preview all affected items → confirm → apply in one transaction → record in `status_changes` under a `batch_id` → undo restores the batch. Checking off, cancelling or archiving a task skips preview and confirmation but is still recorded.

Undo must group a batch's rows by entity and restore all of an entity's fields in a **single UPDATE**, or the status/timestamp CHECK fails. Undo covers field changes, and removes tasks a change created (recorded with a snapshot) if they are unchanged since. Series edits, which split series and regenerate occurrences, can't be undone.

### Repeating items

- Edits and cancellations offer **this one / this and following / all**. "This and following" ends the series the day before and starts a new one.
- **Events** are expanded when a range is viewed, never stored. One-off changes live in `event_exceptions`, keyed by the occurrence's original date.
- **Task templates** hold reusable task content and subtasks, as in Notion; creating a task copies them. A template with an `rrule` is a recurring task: occurrences are rows in `tasks`, unique on `(template_id, occurrence_date)`, and can't be deleted, only cancelled. Repeat rules are validated by `app/rrules.py` (no `DTSTART`, `UNTIL` or `COUNT`; the series runs from `starts_on` to `ends_on`). Services read today's date from `app.clock.today()`; tests pin it with `monkeypatch`. Generate missing occurrences for the viewed week, from today forward, unless the template repeats from completion (one open occurrence at a time). Never recreate an existing occurrence. Paused or archived templates generate nothing. Done and cancelled occurrences never change. Recurring occurrences don't roll over; only one-off tasks do.
- **Routines** take their due days from `routine_schedules` (one row per schedule change) and their paused days from `routine_pauses`, so history never changes.
