# Life OS — Log

## 2026-12-01

**Done**

- **Slice 3.1 (JSON workspace backup/restore & CSV task import/export)** on `feat/json-csv-portability`:
  - API (`routers/portability.py`): `GET /api/export/json` (every row the user owns, Trash included, by table, without `user_id`; `schema_version: 1` in the body and an `X-Schema-Version` header; undo history left out), `POST /api/import/json?mode=merge|replace` (`services/json_import.py`), `GET /api/export/tasks.csv` (BOM, readable columns with area/project/section/tag names), `POST /api/import/tasks.csv/preview` and `POST /api/import/tasks.csv` (`services/csv_import.py`). Imports are rate-limited (4/min; preview 30/min).
  - JSON import: one transaction with Core inserts (`ON CONFLICT DO NOTHING`, so merge skips existing ids); replace deletes the user's rows first (keeping settings when the file has none). Every reference is checked against the importing user's own rows, so a row pointing at another user's (or at nothing) is skipped; ids another account already uses get new ids, with every reference remapped; attachments are kept only under the user's storage prefix, and files a replace drops are deleted after the commit. A file that breaks a constraint imports nothing (422).
  - CSV import: BOM stripped, delimiter sniffed, header found under TickTick's metadata lines, columns auto-mapped by alias (Todoist, TickTick, Notion, Evern's own CSV, generic), source-aware priorities and statuses (Todoist 4 = high, TickTick 5/3/1, `-1` won't do), dates from ISO, US and written forms (Notion ranges take their start), tags split on commas/semicolons, a project or area column filing tasks by name (else the Inbox), optional `import-YYYY-MM-DD` tag; all in one commit.
  - Fix: the zip and JSON exports read through `session.connection()`, since `session.execute` applied the Trash filter even to plain-table selects (the zip had been leaving trashed rows out).
  - Frontend: `features/settings/ImportExportSection.tsx` replaces `DataSection.tsx` (Back up everything, Restore from backup with a Merge/Replace dialog, Export tasks, Import tasks, Export all data) and `CsvImportDialog.tsx` (column selects, the parsed first 5 rows with warnings, the import-tag switch).
  - Checks: pytest (new `test_portability.py`: round-trip parity, merge idempotence, cross-account import, references to another user's rows, bad files, BOM/Todoist/TickTick/Notion mapping, atomic CSV import), Vitest (new `ImportExportSection.test.tsx`), Playwright (backup → restore and CSV import in `settings.spec.ts`).

**Next**

- Slice 3.2 (`feat/ics-import-and-outbound`), then 3.3 and the Stop Gate.

**Earlier the same day**

- **Slice 2B.5 (Browser reminders, shortcuts cheat-sheet & frontend performance)** on `feat/reminders-shortcuts-perf` (frontend only):
  - Reminders (`features/reminders/`): `reminders.ts` (`remindersFor` a day's open timed tasks and timed events, `dueReminders` from the lead time to 5 min after the start, once, snoozes due again whenever they end, `startsIn`), `useBrowserReminders` (today's `GET /api/days`, refreshed every 5 min, checked every 15 s; chime unless the block timer is muted, a system notification per item with its own `tag`, clicking it opens the item), `ReminderToast.tsx` (`ReminderHost` in `AppLayout`, top right, up to 3 cards with **Snooze 10m**, **Open** and ×). `stores/remindersStore.ts` keeps on/off, the lead time, fired keys (today's) and snoozes in the browser. Settings › Reminders (`RemindersSection.tsx`): the switch (off by default; turning it on is the only place notification permission is asked) and When (at the start, 5, 10, 15 or 30 min before). `blockAlarms.ts`: `notify` takes `tag` and `onClick`, `askForNotifications` resolves with the answer, `notificationPermission`.
  - Shortcuts: `features/commands/goShortcuts.ts` adds G then H / T / I / U / C / P / S (Home, Today, Inbox, Next 7 days, Calendar, Projects, Settings), listening in the capture phase so the second key never also acts on the page; the `?` sheet is regrouped into Capture, Navigation, Task lists, Calendar, Inbox card and Everywhere, with "then" between sequence keys.
  - Performance: the notes editor (Tiptap/ProseMirror) is lazy in `PanelParts` (the item menus imported it at startup), Clerk moved to `auth/ClerkAuth.tsx` and loads only with a Clerk key, the project Timeline is lazy, `ProgressRing` moved to `components/ProgressRing.tsx` so the Routines page splits, and React/React Router are their own long-cached chunk (`vite.config.ts` `codeSplitting`). First load went from 570 kB to 390 kB gzipped; `pnpm size` (`scripts/check-bundle.mjs`, in `just build` and CI) fails above 450 kB. Lazy routes and `Cache-Control: immutable` on `assets/` were already in place (`app/frontend.py`, `test_frontend.py`).
  - Fix: Settings › Modules switches had no `Switch.Content`, so HeroUI 3.2 rendered no input and they couldn't be toggled; they (and the Reminders switch) now use it.
  - Checks: Vitest (new `reminders.test.ts`; Settings tests for the Reminders switch and a module switch; the `?` sheet), Playwright (new `reminders.spec.ts`; G-navigation in `shortcuts.spec.ts`), `pnpm size`, `just check`.

- **Slice 2B.4 (Metrics & goals upgrades, routines & blocks polish)** on `feat/modules-v1-polish`:
  - Migration `0006_metric_sources_and_targets.py`: metrics gain `routine_id`, `block_template_id`, `show_in_log_today`, the sources `routine`, `block_time`, `task_count`, `event_time` and the `count` aggregation (`ck_metrics_derived_display` replaces `routine_step_display`); targets gain `quarter`/`year`, `target_max` (ranges), `start_value` (reach-by baseline) and `paused_on`.
  - Metrics backend: derived entries for every source in `services/metric_entries.py` (cached on the session until its next flush); the source can change (`MetricUpdate.source` and its reference), `convert_values` converts entries and targets between km/mi, kg/lb, g/kg, ml/L, m/km; `metric_targets.py` adds quarter/year periods, `count`, `meets` (ranges), `period_value` (an empty sum or count is 0, so lower-is-better limits are met) and pauses (`last_judged`); `POST /api/metric-targets/{id}/pause` and `/resume`. Outcomes, Wins and Home use the same rules; Home's Log today takes opt-in metrics and returns `recent` (14 days) and `target_max`. Deleting a block, or a routine, that feeds a metric is refused (409); purging a routine turns its metrics manual.
  - `POST /api/blocks/days/{schedule}/{day}/move-unfinished`: the block day's open tasks move to today out of the block, all-day, leaving ghosts (not undoable, like rollover).
  - Frontend: `features/metrics/MetricForm.tsx` (the shared New/Edit metric fields: Source menu with the step, routine and block pickers, presets incl. Steps, Calories, Volume and Rating, the full ISO currency list, aggregations per source, range, start value, quarter/year, Show in Log today); Edit metric converts values when units convert and pauses/resumes the target; durations need a unit (`valueProblem`, `inputPlaceholder`); the metric panel's hero (`MetricHero.tsx`, `hero.ts`: this period's value in tabular figures, change vs the last period, hover sparkline) and inline-editable entries (`EntryRow.tsx`); Log today rows show a hover sparkline; `Ctrl K` quick-log ("Log Weight…" commands, found by typing) and Start focus (25m), also in every open task's ⋯ menu.
  - Routines and blocks: the Routines today card's Yesterday toggle (check off yesterday's steps); ad-hoc focus sessions in the Focus Pill (`startFocus`, `kind: "focus"`; Done checks the task off); "Move N to Today" on ended blocks (`MoveUnfinishedButton.tsx`); the block timer stays the same in every tab (`timerSync.ts`: `BroadcastChannel`, newest change wins, a Web Lock leader alone chimes and auto-advances); the Roll over if missed switch on recurring tasks' panels.
  - Checks: pytest (new `test_metric_sources.py`; quarter/year and empty-period cases in `test_metrics.py`; `move-unfinished` in `test_block_days.py`), Vitest (new `hero.test.ts`, `timerSync.test.ts`, quick-log in `commands.test.ts`, duration and conversion cases in `format.test.ts`, block helpers in `blockDay.test.ts`, range lines in `home.test.ts`), Playwright (`context-menus.spec.ts` lists Start focus).

- **Slice 2B.3 (Smart Typing, attachments & task power actions)** on `feat/smart-typing-attachments`:
  - Migration `0005_attachments.py`: `attachments` (task, file name, type, size, `storage_key`, `status` `pending`/`confirmed`; cascade with the task). `Task.attachment_count` is a correlated `column_property`, so lists get it with no extra query.
  - API (`routers/attachments.py`, `services/attachments.py`): `POST /api/attachments/presign` (10 MB and the per-user `storage_quota_bytes`, 1 GB, both 413; a pending row before the URL is signed; rate-limited 60/min), `POST /api/attachments/{id}/confirm` (checks the object with `size`), `GET /api/attachments/{id}/download`, `DELETE /api/attachments/{id}`, `GET /api/tasks/{id}/attachments` (with signed links; raster images are served as images for thumbnails, everything else as `application/octet-stream`). Storage errors are a 502 everywhere. The Trash purge deletes purged tasks' objects; the purge cron also clears uploads pending over 24 h (`{"purged", "uploads"}`).
  - `POST /api/tasks/{id}/promote-to-project` (project with the task's title, notes and dates, subtasks as tasks, the task to the Trash) and `POST /api/task-templates/{id}/skip-next` (cancels the next occurrence, making it if its week hasn't been shown; undoable).
  - Frontend: `features/smart-typing/` (`smartTyping.ts` parser, `SmartTitleInput` with the mirror highlighter, token chips and `#`/`+` suggestions) in New task; `features/attachments/` (`TaskAttachments` in the task panel, `useAttachmentUploads` with XHR progress); `EstimateChip` (New task, panel), estimates on cards and rows, Today's "planned" total, Calendar drops last the estimate; Promote to project (`PromoteTaskDialog`), Skip next and Pause until ▸ / Resume (`recurringActions.tsx`) on occurrence and recurring-task menus; paperclip on cards.
  - Checks: pytest 854 (new `test_attachments.py`, `test_task_power_actions.py`; attachments in `test_tenancy.py` and `test_query_counts.py`), Vitest 460 (new `smartTyping.test.ts`, `SmartTitleInput.test.tsx`, `attachments.test.ts`), Playwright 100 (new `e2e/smart-typing-attachments.spec.ts`; `context-menus.spec.ts` lists Promote to project).

- **Slice 2B.2 (Tags, full-text search & Inbox tabs)** on `feat/tags-fts-inbox`:
  - Migration `0004_tags_and_search.py`: `tags` (case-insensitive unique live names), `task_tags`, `event_tags`, the `evern_unaccent` function and generated `search_vector` columns with GIN indexes on tasks, subtasks, projects and tags.
  - API: `GET/POST /api/tags`, `PATCH/DELETE /api/tags/{id}`, `POST /api/tags/{id}/merge`, `PUT /api/tasks/{id}/tags`, `PUT /api/events/{id}/tags`, `tag_ids` on task create, `tags` on `TaskRead`/`EventRead`, `GET /api/events?inbox=true`. `GET /api/search` adds full-text matches in notes, subtasks and tags, `#tag` queries, `matched_in` and `snippet`. Deleted tags leave with the Trash purge.
  - Frontend: `features/tags/` (pills, the picker with create, helpers), Tags in the task and event panels, New task, cards, list rows and a Table column; Settings › Tags (`TagsSection.tsx`); the Ctrl K palette's Recent items, `>` commands and match snippets; the Inbox's Unfiled / Needs details tabs with unfiled events.
  - Checks: pytest (new `test_tags.py`, full-text cases in `test_search.py`, tags in `test_tenancy.py` and `test_query_counts.py`), Vitest (new `tags.test.ts`, Inbox tabs, palette rows), Playwright (new `e2e/tags.spec.ts`; `inbox.spec.ts` covers the tabs and an unfiled event).

- **Slice 2B.1 (Table view, Timeline view & list virtualization)** on `feat/table-timeline-views` (frontend only):
  - `features/tasks/TaskTableView.tsx`: sticky header and Title column, 36 px rows, sortable headers (`table.ts`: `sortRows`, `nextSort`), inline editing of title (double-click), status, priority, scheduled and due dates, estimate (`parseEstimate`) and area/project. On Tasks › All/Today/Completed/Cancelled (Layout › Table, which was a placeholder) and the project page (`ProjectTaskTable`).
  - `features/projects/ProjectTimelineView.tsx` + `timeline.ts`: Gantt-style bars from scheduled to due date, Week/Month/Quarter zoom, drag to move, drag an end to resize, arrow keys on a focused bar, click an empty track to schedule, Today hairline, opens on today.
  - `features/tasks/useTaskUpdate.ts`: optimistic task edits across every cached task list with rollback; `TaskRow` uses it too.
  - `features/tasks/SectionedRows.tsx`: List rows (Tasks and project List) virtualized with `@tanstack/react-virtual` from 100 rows; the Table likewise.
  - Project header: parent progress includes sub-projects (`rollup.ts`), with an Include sub-projects checkbox; the period switch shows only on Overview.
  - Checks: Vitest (new `table.test.ts`, `timeline.test.ts`, `rollup.test.ts`, `useTaskUpdate.test.ts`, Table/Timeline/rollup tests in `ProjectPage.test.tsx`), Playwright (new `e2e/table-timeline.spec.ts`: Table sort and edits, Tasks › All Table, Timeline drag and resize, 120-row virtualization).

- **Slice 4.5 (Storage, cron endpoints & security/perf guardrails)** on `feat/storage-cron-security`:
  - `app/storage.py`: one `Storage` interface (`sign_upload`, `sign_download`, `size`, `delete`, `delete_prefix`) with `LocalStorage` (writes under `backend/data/uploads/`, HMAC-signed URLs served by `routers/local_storage.py`) and `R2Storage`. Keys are `users/{user_id}/{attachment_id}/{filename}` with sanitized names; 10 MB per file; downloads are always `Content-Disposition: attachment`. `app/s3.py` is a small standard-library SigV4 client (presigned PUT/GET, HEAD, ListObjectsV2, DeleteObjects), checked against AWS's published signature example: boto3 can't be installed alongside `python-dateutil` 4.
  - `DELETE /api/account` also deletes the user's files (`users/{user_id}/`); a storage failure is a 502 that can be retried.
  - `routers/internal_cron.py`: `POST /api/internal/cron/purge-trash` (every user's Trash older than 30 days, through `get_system_session` with `ALL_TENANTS`) and `/refresh-ics` (placeholder), behind `Authorization: Bearer <LIFE_OS_CRON_SECRET>` (503 when unset), outside the per-user API and the OpenAPI schema.
  - `main.py`: the user routers now sit in one `APIRouter` carrying `_apply_settings`, so cron and storage routes skip sign-in. `app/security.py`: security headers on every response (CSP, `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`; HSTS in production), GZip over 1 KB, and CORS only when `LIFE_OS_CORS_ORIGINS` is set. The frontend sets Zod to `jitless` (`src/zodConfig.ts`) so the CSP needs no `unsafe-eval`; the built app was opened on every main screen with no violations.
  - `app/rate_limit.py`: in-memory sliding window, 429 with `Retry-After`: search 120/min and export 6/min per user, local uploads 60/min and cron 30/min per address. `LIFE_OS_RATE_LIMITS_ENABLED`.
  - `app/log_scrub.py`: a log record factory redacts JWTs, `Bearer` values, `/feed/<token>.ics`, URL signatures, `"notes"` values and SQL parameters (tracebacks too); production engines also use `hide_parameters`.
  - N+1 audit (`tests/test_query_counts.py`: ten hot endpoints must run the same number of queries with 4× the data): fixed Home (subtasks now `selectinload`), `GET /api/projects` (sections, progress and has-items batched: `sections_by_project`, `progress_by_project`, `projects_with_items`) and the life-areas overview (batched progress).
  - Checks: pytest 806 (new `test_security.py`, `test_storage.py`, `test_query_counts.py`), Vitest 407, Playwright 87 ("steps are added, renamed, moved…" on the routine page failed once in the full run on a menu re-render and passes alone).

- **Slice 4.4 (Clerk sign-in & account deletion)** on `feat/clerk-auth-account`:
  - `app/auth.py`: Clerk session tokens verified RS256 against the cached JWKS (`exp`/`iat`/`sub` required, `azp` checked when `LIFE_OS_CLERK_AUTHORIZED_PARTIES` is set); `LIFE_OS_DEV_AUTH_BYPASS=true` keeps `dev_user_1` / `X-Dev-User-Id` locally (never in production). Turned on in `backend/.env`, `.env.example`, `conftest.py`, the e2e API and CI.
  - `DELETE /api/account` (`services/account.py`, `routers/account.py`): every row of the user in one transaction, then the Clerk user when `LIFE_OS_CLERK_SECRET_KEY` is set.
  - Settings no longer adopt the browser's zone after the first request; `TimeZonePrompt` offers the switch instead.
  - Frontend: `@clerk/react`, `src/auth/` (`AuthProvider`, `account.ts`, `session.ts` with the per-request token and one 401 retry), `features/auth/SignInPage.tsx`, `ProfileMenu` in the sidebar foot, Settings › Account (Sign out, Delete my account), `TimeZonePrompt` in `AppLayout`.
  - Checks: pytest 745 (new `test_auth.py`; account deletion in `test_tenancy.py`), Vitest 407 (new `session.test.ts`; Settings tests for Account, the profile menu and the prompt), Playwright 87 (the browser tests now run in UTC, like CI; "Ctrl N and N open New task" failed once in a full local run and passes alone).

- **Slice 4.3 (Multi-tenancy & personal time zones)** on `feat/multi-tenancy-timezones`:
  - Migration `0003_multi_tenancy.py`: indexed `user_id TEXT NOT NULL` on all 27 tables (existing rows → `dev_user_1`), `settings` keyed by `user_id` with `timezone`, `week_starts_on`, `enabled_modules`, `onboarding_seeded`, and the `(user_id, deleted_at, scheduled_date|status)` and `(user_id, project_id, deleted_at)` task indexes deferred from 4.2. Round-trips up/down/up.
  - `app/tenancy.py`: one session filter scopes every ORM read, bulk update and delete to the request's user, stamps new rows, refuses keys to another user's rows (404) and fails closed for a session with no user. `app/auth.py` `get_user_id` (`dev_user_1`, or `X-Dev-User-Id` outside production; 401 in production until Clerk). No service had to change; the export filters its plain-table reads itself.
  - `app/clock.py`: time zone, `day_ends_at` and `week_starts_on` in ContextVars, set per request by an async dependency. Settings are made on a user's first request from the `X-Timezone` header, which the frontend now sends (`src/apiClient.ts`); a row still on UTC adopts the browser's zone.
  - `tests/test_tenancy.py` (21 tests): every operation with an id in its path reads another user's id exactly like a missing one (checked against the real lookup, with a valid body where one is needed); lists, pages, search and the export show nothing of another user even with their ids as filters; another user's parents can't be used; their rows are unchanged column for column afterwards. Turning the filter off fails 15 of them.
  - Checks: pytest 728 (new `test_tenancy.py`; `test_settings.py` covers zones), Vitest 398, Playwright 87 (the two Home toast tests failed once in the full run, the known ordering flake, and pass on their own).

- **Slice 4.2 (Domain v2 & 30-day Trash)** on `feat/domain-v2-and-trash`:
  - Migration `0002_domain_v2_and_trash.py` (CHECKs and partial indexes written by hand, round-tripped up/down/up on a scratch DB): tasks and projects lose `archived_at` (archived open ones would become cancelled; your data had none), projects gain `on_hold`, subtasks are `todo`/`done` only, projects/events/routine steps may have no life area, plain FKs on `project_id` and `parent_project_id`, `deleted_at` on 8 tables with partial indexes, `tasks.estimate_minutes`, `task_templates.paused_until` and `rollover_if_missed`. It also renames the subtask CHECKs 0001 had named `ck_tasks_*`.
  - **Trash** (`services/trash.py`, `routers/trash.py`): deleting now moves items to the Trash; `soft_delete.py` hides them from every query. `GET /api/trash` (search, `expires_in_days`), restore (`restore_with_parent` / `restore_to_inbox`; a purged parent means it comes back without it), `DELETE /api/trash/{kind}/{id}` (Delete forever), `DELETE /api/trash` (Empty trash), and `purge_older_than` for the 30-day clean-up (its cron endpoint is 4.5). Undo restores a delete's exact batch.
  - **Two-option delete** for life areas and projects (`mode=cascade|unlink`, `GET .../delete-preview` counts; no mode with contents → 409). UI: `ContainerDeleteDialog` ("Move everything to the Trash" / "Keep its contents") everywhere an area or project is deleted; delete is no longer disabled for non-empty ones.
  - **On hold**: `POST /api/projects/{id}/hold`; menus show Put on hold / Resume project; on-hold projects stay in pickers, the sidebar and the Calendar.
  - **Standalone projects**: New project has a "No area" choice (the default); they list after the areas in the sidebar; the project page works without an area. Moving a project in or out of an area carries its items, undoable. Events and routine steps can be created with no owner.
  - **Rollover**: a timed task rolls over as all-day; recurring occurrences roll over only with "Roll over if missed"; "Pause until" resumes a series by itself (API only for now).
  - Archived areas hide their projects and tasks by a filter instead of stamping them; Finished & archived lists only done and cancelled projects; Archive task and Archive/Restore project are gone.
  - `/trash` page (search, Expires in N days, Restore with the parent-in-Trash prompt, Delete forever, Empty trash) and a Trash link in the sidebar footer.
  - Docs: `DOMAIN.md` (ownership, status, Deleting), decision log entry, `CLAUDE.md` data rules, `V1_CHECKLIST.md`.
  - Checks: pytest 691 (new `test_trash.py`, `test_rollover_rules.py`), Vitest 396, Playwright 89 (new `e2e/trash.spec.ts`).

**Next**

- Slice `2B.5` (`feat/reminders-shortcuts-perf`: browser reminders, the full shortcuts cheat-sheet, frontend perf), then 3.1–3.3.
- Production: set `LIFE_OS_CRON_SECRET` and schedule the two cron calls daily; set `LIFE_OS_STORAGE_BACKEND=r2` with the four `LIFE_OS_R2_*` values; run uvicorn with `--proxy-headers` behind the host's proxy so per-address limits see the real client.
- To turn on real sign-in: set `VITE_CLERK_PUBLISHABLE_KEY` (frontend), `LIFE_OS_CLERK_JWKS_URL`, `LIFE_OS_CLERK_AUTHORIZED_PARTIES` and `LIFE_OS_CLERK_SECRET_KEY` (backend), and turn the bypass off.
- Run `just migrate` (or `just app`) to apply `0002`–`0006` to `evern_dev`; your data becomes `dev_user_1`'s and your zone is picked up from the browser on the first page load.

## 2026-11-30

**Done**

- Saved the single plain-English v1 launch roadmap in `docs/V1_CHECKLIST.md` and pointed `CLAUDE.md` to it as the active roadmap.
- Locked the v2 Commercial Glossary and SaaS domain baseline in `docs/GLOSSARY.md` (pure Cloud SaaS on Postgres, UUIDv7 PKs, per-user timezone/settings, cascade-delete + 30-day Trash, strict Inbox + quick-capture Events, unified "Streak" + "Metrics & Goals" UI naming, Core vs. Optional Modules, per-recurring-task rollover).
- Locked the simplified v2 Entity Status Model in `docs/GLOSSARY.md` (dropped `archived_at` on Tasks/Projects, added `on_hold` to Projects, simplified Subtasks to binary `todo`/`done`).
- Completed **Stage 1 (v1 Scope)** in `docs/V1_CHECKLIST.md` and `docs/GLOSSARY.md`: optional owners on Projects, Events, and Routine Steps; opt-in Project Metrics kept; two-option delete confirmation (cascade to 30-day Trash or unlink children); non-recurring Task Templates deferred to v1.1+; Inbox paired with `Needs details` organize tab; added Tags, Attachments (Cloudflare R2), Smart Typing on titles, Expanded Keyboard Shortcuts, Table View, and stronger Interactive Timeline View to v1 Core.
- Locked 7 non-UI operational & edge-case rules in `docs/GLOSSARY.md` (Section 4): timed rollover clears time, Trash restore with missing parent falls back to Inbox/parent restore, Block Timer multi-tab sync, server-side `.ics` caching, timezone mismatch prompt, R2 attachment caps & purge cleanup, and `.ics`/`CSV` import deduplication.
- Added 5 SaaS/non-UI items (Browser Reminders, Full-Text Search, Network Resilience & Optimistic UI, Self-Serve Account Deletion, API Rate Limiting) plus Frontend & Backend optimization checklists to `docs/V1_CHECKLIST.md` and `docs/GLOSSARY.md`.
- Locked the Stage 2 UI architecture in `docs/V1_CHECKLIST.md`: **Option A (Unified Single Sidebar + Calm Canvas)** dropping the Icon Rail, plus progressive disclosure rules (opt-in optional modules, unified view switchers, single `+ New` capture, hidden empty metadata, floating Focus Pill) and consistent modals/side panels.
- Built the **Unified Single Sidebar shell** on branch `feat/unified-sidebar-shell`:
  - Added `frontend/src/components/UnifiedSidebar.tsx` (brand + Search / New task quick actions, Primary nav with live counts, scrollable Life areas / collapsible Projects tree / Modules, footer Finished & archived + Settings, inline error/empty states, and right-click item menu support).
  - Updated `frontend/src/components/AppLayout.tsx` to replace the Icon Rail with `<UnifiedSidebar />` and a floating `Show sidebar (Ctrl B)` button when collapsed.
  - Simplified `frontend/src/features/life-areas/AreasLayout.tsx` and `frontend/src/features/tasks/TasksLayout.tsx` into lightweight context/modal/data providers without duplicate sidebars.
  - Updated `App.test.tsx`, `SettingsPage.test.tsx`, and `LifeAreas.test.tsx` for the unified shell; verified `pnpm format` (0 issues), `pnpm typecheck` (0 errors), and `pnpm test` (`46/46` files, `352/352` passed).

- Finalized the detailed **Stage 2 (UI/UX Declutter, Design System & Polish)** checklist in `docs/V1_CHECKLIST.md`:
  - Locked Option A Unified Single Sidebar, one canonical `/projects/:id` URL, Floating Focus Pill, screen-by-screen declutter targets, 2-column Detail Panel property grid, borderless auto-growing Notes, standardized 3-group `⋯`/Right-Click menus with quick-triage submenus, active inline filter pills, quick-capture modals, Item & Metric card polish, Lucide icon rules, 90/10 neutral color & dark-mode tint rules, hover/DnD/animation specs, `Ctrl K` search+commands, and narrow-screen sidebar auto-collapse.
  - Added Stage 2 **Fluidity & Tactile Polish** (inline-first row editing, check-off settle, smooth expand/collapse, `J`/`K` keyboard list nav, Calendar anchored slot-drag quick-create, live drag time readout, auto-scroll to working hours, styled `+N more` popover), **3-tier Responsive Layout** (Wide Desktop / Split-Screen / Mobile Web — replacing the Stage 5 phone notice), **Trash View / Error Boundaries / Offline Pill / Dynamic Tab Title / A11y Baseline**, **Power Feature UI Surfaces** (Table, Timeline, Smart Typing escape hatch, Tags, R2 Attachments, Browser Reminders, Auth/Profile popover), and **Implementation Guardrails** (centralized shortcut guard, touch DnD delay, Notes flush-on-switch, optimistic rollback, `100+` row virtualization, 2A/2B slicing).
- Finalized **Stage 3 (Import, Export & Calendar Sync)** in `docs/V1_CHECKLIST.md` with friction resolutions baked in:
  - Full `.json` backup (`schema_version`, atomic Merge/Replace restore), `.csv` task export/import (UTF-8 BOM strip, column mapping + 5-row parsed-date preview, auto-tag), `.ics` one-time import (UTC/Windows `TZID` normalization, `UID` deduplication, skip malformed `VEVENT`s), outbound tokenized `.ics` feed (32-byte token, toggles, `ETag`/rate-limit, Google 12–24h lag note), and inbound `.ics` subscriptions (server-side 15–30 min cache, -3/+12m rolling window, read-only display, SSRF protection + 5 MB cap).
- Finalized **Stage 4 (Multi-User Cloud Backend, Auth, Security & Performance)** and added **Stage 5 (Brand Identity & Name)** in `docs/V1_CHECKLIST.md`:
  - Locked Postgres + UUIDv7 clean baseline migration (Neon pooled runtime vs. direct migration URL), strict `user_id` multi-tenancy with `404` FK checks and `test_tenancy.py`, `ContextVar` personal timezones with idempotent first-request onboarding seed, 30-day Trash with partial unique indexes (`WHERE deleted_at IS NULL`), presigned Cloudflare R2 uploads with `pending` orphan cleanup, external `CRON_SECRET` scheduled jobs, Clerk RS256 JWT auth (per-request `getToken()`), self-serve account deletion, and full Security/Trust/Performance guardrails (CSP/HSTS headers, Markdown XSS sanitization, R2 `Content-Disposition: attachment`, SSRF protection, token/PII log scrubbing, composite/GIN indexes, N+1 eager loading, lazy loading, virtualization).
  - Added **Stage 5 — Brand Identity & Name** (to replace the generic "Life OS" placeholder in a dedicated chat), kept **Stage 6 — Make It Ready to Sell** deferred until the app is built, and shifted **Stage 7 — Put It Online & Launch (\$0/Month)**.
- Updated **Stage 2** in `docs/V1_CHECKLIST.md` with the **Metrics & Goals (Optional Module)** improvements: elevated logging (`Ctrl K` quick-log, opt-in Home `Log today`, inline-editable history), expanded derived sources (`block_time`, `task_count`, `routine`, `event_time`) + `count` aggregation, unit/format fixes (duration input ambiguity, unit conversion prompt, expanded presets, full ISO currencies), and target upgrades (`quarter`/`year` periods, range targets, empty `lower`-period handling, `reach_by` baseline, target pause).
- Updated **Stage 1 & Stage 2** in `docs/V1_CHECKLIST.md` with cross-entity friction fixes (`No Area` filter, "Promote to Project", sub-project rollup toggle, Task `estimate_minutes` chip, recurring task "Skip next" / "Pause until", scrollable Week all-day header, Routines `Yesterday` backfill toggle, ad-hoc "Start Focus (25m)" + Pause/`+5m`/`+15m` + `Move N unfinished to Today` on Blocks, case-insensitive unique Tags + Merge, and separate muted Note/Attachment icons on cards; deferred Neglected Area summary & reusable Project section templates to v1.1+).
- Locked two more Stage 2 polish rules in `docs/V1_CHECKLIST.md`: expand Life Area palette from 6 to **15 curated muted tokens** (Light/Dark WCAG AA), and use progressive disclosure for Task dates (primary `Date`/`scheduled_date` by default, `Due date` tucked behind `+ Add property`/Deadline chip, Calendar/Today drag always updates `scheduled_date`).
- **Brand Identity & Icon Locked (Stage 5)**:
  - Selected and locked the official brand name: **Evern** (replacing the temporary "Life OS" project title).
  - Designed and finalized the core brand icon mark: a 3-container modernist emblem representing the app's triad of time architecture (top coral calendar with physical binder loops, middle golden task row with status circle, and bottom split mint/teal time block).
  - Built calibrated **Light Theme** and **Dark Theme** vector assets ([evern_icon_light.svg](file:///C:/Users/arzel/.gemini/antigravity/brain/e25e16f3-0282-4a76-b8bc-16143e80eae0/evern_icon_light.svg), [evern_icon_dark.svg](file:///C:/Users/arzel/.gemini/antigravity/brain/e25e16f3-0282-4a76-b8bc-16143e80eae0/evern_icon_dark.svg)) and high-resolution master PNGs ([evern_icon_light.png](file:///C:/Users/arzel/.gemini/antigravity/brain/e25e16f3-0282-4a76-b8bc-16143e80eae0/evern_icon_light.png), [evern_icon_dark.png](file:///C:/Users/arzel/.gemini/antigravity/brain/e25e16f3-0282-4a76-b8bc-16143e80eae0/evern_icon_dark.png)) with exact optical centering and authentic U-shaped binder socket cutouts.
  - Updated `docs/V1_CHECKLIST.md` Stage 5 items.

- Created the executable slice-by-slice build plan for **Stages 2A → 4 → 2B → 3** in `docs/BUILD_PLAN.md` for Claude Code handoff (17 vertical slices across 4 phases, locking hybrid token Smart Typing, zero-config local dev mock mode for Clerk/Postgres/R2, exact file targets, verification gates, and a copy-paste Claude Code handoff prompt; Stages 5–7 explicitly gated for post-build user discussion).

- **Slice 2A.1 (Unified sidebar, canonical `/projects/:id`, modules, Focus Pill)** on `feat/unified-sidebar-shell`:
  - One canonical project page at `/projects/:projectId` (`features/projects/paths.ts`) with breadcrumbs (`Area / Parent project`), a status pill and an `Overview | List | Board | Table | Timeline` switcher in `?view=` (Table and Timeline say they're coming until 2B.1). The new List view is `ProjectTaskList.tsx`. `/areas/projects/:id` and `/tasks/projects/:id` redirect there (the Tasks one opens Board); `TasksProjectPage.tsx` is gone. `/projects` goes to the Projects overview.
  - `UnifiedSidebar.tsx`: `+ New` menu (Task, Event, Project, Life area), Home / Inbox / Today / Calendar / Tasks (All, Next 7 days, Routine steps and Completed show under Tasks while a Tasks page is open), an **Areas & Projects** tree (projects and sub-projects fold under their area; areas and projects drag to reorder with `SortableSidebarList.tsx`), **Modules** (Routines with its routines in `SidebarRoutines.tsx`, Blocks), and Archive + Settings at the foot. The product name lives in `src/brand.ts` (Evern).
  - `stores/modulesStore.ts`: Routines, Blocks and Metrics can be turned off in the new Settings › Modules section; off hides them from the sidebar, Home cards and `Ctrl K` (data is kept). Browser-stored until Stage 4 moves it to `app_settings`.
  - The block timer is now a compact **Floating Focus Pill** (Pause/Resume, step, clock, `+5m`, `+15m`, pop-out, Stop); clicking the step shows the full controls. The tab title reads `14:32 · Focus · Evern` while it runs.
  - `RouteErrorBoundary.tsx` (calm fallback card per page, resets on navigation) and `OfflineBanner.tsx` (`Offline · Reconnecting…` pill).
  - Fixed regressions from the shell work: the Tasks and Plan layouts get their flex-column `<main>` back (headers and boards had laid out side by side), and the Calendar filters and Settings sections use a new `PageSidebar` with their own hide state instead of sharing the main sidebar's.
  - Tests: unit tests for module gating, legacy redirects, breadcrumbs, the List view and the error boundary (`360/360`); e2e specs moved to the new sidebar and `/projects/:id`.

- **Slice 2A.2 (Responsive shell & design system)** on `feat/responsive-design-system`:
  - `src/layout.ts` (`useLayoutTier`: wide ≥ 1280, laptop 768–1279, mobile < 768). `AppLayout` drops its fixed `min-w-[1280px]`; on a laptop the sidebar is an overlay drawer opened from a 48 px strip (`ShellBars.tsx`), on a phone there's a top bar and a bottom nav with `+` New task. The drawer (`stores/shellStore.ts`) closes on navigation, when the detail panel opens and on wide windows; Ctrl B toggles it below wide.
  - The detail panel is a full-screen sheet on a phone. Home reflows 3 → 2 → 1 columns (dragging stays on wide). Boards snap one column at a time on a phone. The Calendar opens with its filters and right panel folded below wide, and on one day on a phone.
  - Tokens: 15 area palettes (new: sky, olive, pine, violet, sand, generated in OKLCH on the existing ramps' lightness and chroma profile), a 10 px radius, and dark-mode area tints as `color-mix` of the 400 step (12% / 8% / 28% border) in `scripts/build-tokens.mjs`.
  - `index.css`: 110 ms colour-only hover transitions, 98% press, drawer/sheet keyframes, a `prefers-reduced-motion` guard, `app-focus-ring` and `app-numeric` utilities, tabular numbers on `time` and timers.
  - Shared primitives `EmptyState`, `Skeleton`/`SkeletonRows`, `PropertyRow`, `Badge` (used by the project List view and status pill).
  - Fixed: sidebar area dots and project folders used a non-existent `--area-accent` token and showed no colour; now `--area-solid`.
  - Style guide "Current rules" updated. Tests: `layout.test.ts`, drawer and phone-shell tests in `App.test.tsx`, Playwright `responsive.spec.ts` at 1440, 1024 and 390 px (no sideways scroll, 44 px tabs, full-width sheet).

- **Slice 2A.3 (Detail panel, menus & modals)** on `feat/detail-panel-and-menus`:
  - Detail panel: 420 px default, 360–600 px resizable; a sticky 52 px header with breadcrumb, **Copy link**, ⋯ and ×. Copied links use `?item=<kind>-<id>[-<day>]` (`itemParam` / `parseItemParam` in `stores/detailPanelStore.ts`), which `AppLayout` opens in the panel and then drops from the address.
  - `PanelView` takes `properties`: a label / value grid (`PropertyGrid` on `components/PropertyRow`) where empty optional rows wait behind **+ Add property**. The task panel uses it: **Date** (`scheduled_date`, calendar icon) first; Time, Priority and **Due date** (calendar-clock icon) only when set or added. Other entities keep their chip rows for now.
  - Notes: borderless section, a quiet `Saved` / `Unsaved — Retry` status, and links limited to http(s), mailto and scheme-less addresses (`isSafeLink`, Tiptap's `isAllowedUri`); flush-on-switch was already in place and now has a test.
  - Menus: one order everywhere (`orderActions`: edits → state changes → divider → destructive in `--text-danger`), right-aligned `Kbd` shortcut hints (`shortcut` on an action) and submenus (`submenu`). Task menus gain **Priority ▸**, **Schedule ▸** (Today, Tomorrow, Next Monday, No date) and **Move to… ▸** (Inbox, areas, projects). Viewport flipping comes from React Aria; text fields and Notes keep the browser's menu.
  - Pop-ups: Ctrl/⌘ + Enter submits every create/edit modal (`components/forms.ts`); the DatePicker's top row is now labelled presets **Today · Tomorrow · Next Mon · No date**. Headers/footers were already 52 px with autofocus and the discard guard.
  - Tests: `NotesEditor.test.tsx` (flush on switch, Retry, link allow-list), `PanelParts.test.tsx` (menu order, divider, shortcut hint, + Add property), `detailPanelStore.test.ts` (item links); menu expectations updated.

- **Slice 2A.4 (Screen declutter)** on `feat/screen-declutter`:
  - Tasks: a `List | Board | Table` switch on every Tasks view, remembered per view (`layouts` in `stores/taskBoardStore.ts`; `useTaskLayout` defaults to List on a phone; Table says it's coming until 2B.1). The List (`TaskList.tsx`) turns each board column into a section of 40 px `TaskRow`s with an inline **+ Add task**. A row ticks and strikes through for 180 ms before completing (`SETTLE_MS`), double-click renames it in place, and its owner, priority and date pickers show when set, or on hover and focus. Keys (`onListKey`, guarded by `canUsePageKey`): J/K or ↓/↑ move, Space completes, Enter opens the panel, P/D/M open the priority, date and move pickers. The project List view uses the same rows.
  - Active filters show as pills under the header (`FilterPills.tsx`: "Hiding Priority: Low ×", "Area: No area ×", **Clear all**).
  - Task menus show key hints (Space, P, D, M); menu items take their label as their accessible name so hints stay out of it. The `?` list gains Task lists and the new Calendar keys.
  - Calendar: D (one day), W / M / Q / Y (as well as 1–4); the timed grid opens an hour before now when that's after 7 AM (`startHour`); the dragged or resized copy shows its new time range. Tinted left-border bars, the single-click preview popover (double-click opens the panel) and `+N more` were already in place.
  - Settings: one centred 640 px column of quiet sections (General, Modules, Data, About) with hairline dividers; its sections panel is gone.
  - Home's daily briefing (Overdue with Move all to today, Quick Note, mini calendar, module cards only when on) was already in place from 2A.1–2A.2.
  - Tests: `TaskList.test.tsx` (keys, settle, P/D, pills), calendar key and `startHour` tests, Settings column test, e2e List view in `tasks.spec.ts`.
  - Not done in 2A.4 (moved to 2B): the anchored quick-create popover on slot drag in the Calendar, Week all-day header scrolling, the Timeline/Table, and a 250 ms touch drag delay.

- **Slice 4.1 (PostgreSQL + UUIDv7)** on `feat/postgres-uuidv7`:
  - The app runs on PostgreSQL only (`psycopg[binary]`). `app/db.py`'s `create_db_engine` refuses anything else, pools (`pool_pre_ping`, `pool_recycle=300`, `pool_size=5`, `max_overflow=10`) and runs every connection in UTC (`_at` columns stay naive UTC). Locally: PostgreSQL 19 installed on the machine with `evern_dev` and `evern_test` owned by an `evern` role (credentials only in the git-ignored `backend/.env`); `docker-compose.yml` (`just db-up`) gives the same setup with Docker, and `backend/.env.example` documents the variables.
  - `app/config.py` gains `app_env`, `test_database_url`, `direct_database_url` (used by migrations when set), `cors_origins`, `clerk_jwks_url`, `dev_auth_bypass` (refused in production), `storage_backend`/`local_storage_dir`, `r2_*` and `cron_secret` for the later slices.
  - Every primary and foreign key is a native `UUID`, made in Python as a UUIDv7 (`new_id` in `models/base.py`; `uuid.uuid7` is stdlib in 3.14), so ids still sort by creation time. `settings` keeps its single integer row. `AUTOINCREMENT` is gone; SQLite-only SQL became Postgres (boolean CHECKs, `GLOB` → `~`, partial indexes get `postgresql_where`).
  - The 22 SQLite migrations are squashed into `0001_initial_postgres_uuidv7.py` (also enables `unaccent`). Search drops the SQLite FTS5 table for accent- and case-insensitive `unaccent(title) ILIKE` until 2B.2's `tsvector`.
  - **Your data moved over:** `app/legacy_import.py` (`just import-sqlite`) copied `backend/data/life_os.db` into `evern_dev` (7 areas, 6 projects, 10 sections, 70 tasks, 120 subtasks, 36 events, routines, metrics, blocks, settings) with new UUIDv7s in old-id order and every foreign key rewritten. The SQLite file is opened read-only and kept as a backup. The 102 rows of undo history were left out (Undo is only offered right after a change).
  - Backups retired early (planned for 4.3): with the data in Postgres the file copies, Restore, the backup folder and the scheduler no longer apply. Settings › Data keeps Export; About shows the database as `evern_dev on 127.0.0.1:5432`.
  - pytest runs on `evern_test`: the schema is built once per run and each test runs in a transaction that is rolled back (`join_transaction_mode="create_savepoint"`). Migration and import tests use their own scratch databases. The test client sends and reads ids as `UUID`s. Playwright's API runs on a fresh `evern_e2e` (`app/dev_db.py reset`); `just demo` seeds `evern_demo`. CI runs a `postgres:16` service for the backend and e2e jobs.
  - Frontend: the regenerated client has string ids; every id type, `Number(...)` parse and `a.id - b.id` sort became string-based (`compareIds`, `isId`, `ID_PATTERN` in `src/ids.ts`). `?item=` links parse UUIDs (they contain hyphens). A block timer saved with an old integer id is dropped once on load (`legacyStorage.ts`).
  - Checks: pytest 668, Vitest 391, Playwright 85 (the two specs that matched `\d+` ids now match UUIDs).

**Next**

- Slice `4.2` (`feat/domain-v2-and-trash`): simplified statuses, optional owners, `deleted_at` + 30-day Trash with two-option delete.
- Restart `just app` (or `just dev`) to switch the running app from the SQLite file to `evern_dev`.
- After Slice `3.3` merges (Stop Gate), review and finalize **Stage 5** (Evern favicon package, OpenGraph card, tagline/voice), **Stage 6** (onboarding seed, legal pages, Free vs. Pro & Lemon Squeezy), and **Stage 7** (production deploy & Sentry).

## 2026-11-29

**Done**

- Formulated and documented the **Commercialization Roadmap** (`docs/COMMERCIALIZATION_ROADMAP.md`) and the concrete 5-slice **SaaS Migration Plan** (`docs/SAAS_MIGRATION_PLAN.md`):
  - Evaluated zero-cost distribution paths to bypass OS Code Signing warnings (Windows SmartScreen / Apple Gatekeeper).
  - Selected the standard **Hosted Web App (SaaS)** model: React on Cloudflare Pages ($0), FastAPI on Fly.io ($0), Clerk Auth ($0 up to 10k MAU), Lemon Squeezy MoR checkout ($0/mo), and PostgreSQL with shared multi-tenancy (`user_id`).
  - Audited `app/db.py`, `app/clock.py`, and `app/main.py` to specify exact cloud migration requirements (replacing global `_day_ends_at` with per-request `ContextVar` + user timezone, disabling local disk backup scheduler, multi-tenant isolation tests, and deferring 2-way calendar sync in favor of post-launch 1-way `.ics` feeds).
- Shipped the Nov 26–27 sub-projects, project-metrics toggle and board UX work (`feat/sub-projects-and-board-ux`), after fixing what kept it from passing CI: `ProjectPage` now declares `parent_project` and `sub_projects`; `ProjectUpdate` no longer declares `metrics_enabled` twice and `SectionUpdate` drops a stray one; the area page and overview tests again prove a project's metric isn't listed as the area's own; `NewProject.test.tsx` expects `parent_project_id`; the metric e2e enables metrics on its project; and the Unscheduled e2e (that view is gone) now covers only Completed.
- Designed and documented the 4-slice implementation plan for **Blocks** in `docs/BLOCKS_PLAN.md` (reusable Block Templates with 1-level multi-child nesting, Reusable Block Steps & Named Duration Presets, recurring schedules/pauses, same-day time shifting, fixed-time event anchoring, all-views container projection, and Pomodoro Timer + Document PiP always-on-top widget).
- Built **Blocks slice 1** (`feat/blocks-core`, stacked on `feat/sub-projects-and-board-ux`) from `docs/BLOCKS_PLAN.md`:
  - **Schema (`app/models/block.py`, migration `50abed063778_add_blocks.py`):** eight tables (the plan says seven but lists eight): `duration_presets`, `block_steps`, `block_templates`, `block_template_items`, `block_schedules`, `block_pauses`, and `block_instances` / `block_instance_items` ahead of slice 2. Every table has `AUTOINCREMENT`, CHECKs (item target matches kind, `no_self_child`, child blocks take no length, minutes 1–1440, alarm needs a start time, status/timestamp pairs) and the partial unique indexes (one open pause per schedule; single membership of a task or `(event, occurrence_date)`). `status_changes` accepts four new entity types for undo.
  - **API (`/api/blocks/...`, `app/services/blocks.py`, `app/routers/blocks.py`):** CRUD, reorder and archive/restore (with undo) for durations, steps and templates; template items (add, edit length or label, remove, reorder) with one-level nesting enforced (422); schedules (one-off or repeating, start time, alarm, pause/resume, archive, delete) with derived end time and next day. Live length resolution: item minutes → item duration → step minutes → step duration; child block = total of its items.
  - **UI (`features/blocks/`):** BLOCKS in the Plan sidebar under ROUTINES (drag to reorder, + New block), the library at `/areas/blocks` (Blocks | Steps | Durations | Schedules), and the block page at `/areas/blocks/:id` (items dragged into order with child blocks shown inline, the add bar, length chips, Schedules with start time, alarm and pause, and Notes). "Go to Blocks" in the command palette.
  - **Tests:** `backend/tests/test_blocks.py` (56), `src/features/blocks/blocks.test.ts` (8), `e2e/blocks.spec.ts` (3).
  - Decisions are in the decision log (`docs/project_details.md`) and the rules in `docs/DOMAIN.md` section 6a.

- Merged PR #80 and Blocks slice 1 (PR #81, rebased onto main after #80's squash).
- Built **Blocks slice 2** (`feat/blocks-day-views`):
  - **Backend:** `services/block_instances.py` expands schedules onto days (child blocks flattened, bound recurring tasks and repeating events slotted in on their days), stores a day on its first change, lays out item times from the start around fixed-time events, attaches and detaches tasks and events (same day only, one block at a time, `move`), shifts a day's start (its open tasks follow), cancels a day and checks steps and tasks off. `services/block_membership.py` takes a task out of its block when an edit or rollover moves it to another day (rollover leaves a ghost). Endpoints: `GET /api/blocks/days`, `GET|PATCH /api/blocks/days/{schedule_id}/{day}`, `.../attach`, `.../items/{position}/detach`, `PATCH .../items/{position}`, `GET /api/blocks/eligible`. `blocks` added to `DayRead` (`/api/week`, `/api/days`, with `include_blocks`) and `HomeRead`.
  - **Frontend:** `BlockContainerCard` and `BlockDayItems` (steps, tasks, events, empty slots with the pick-a-task popover, ghosts), the block day detail panel (`PanelTarget` kind `block`: start time, back to the schedule's time, add task or event, cancel or restore the day, the block's notes, Edit template), and blocks on Home (Blocks group), Tasks › Today (strip above the board), Next 7 days (top of each day) and the Calendar (one entry per block; time grid drag within the day only; the agenda shows the container; SHOW › Blocks). A block's tasks and events are taken out of each view's own lists.
  - **Tests:** `backend/tests/test_block_days.py` (24), `src/features/blocks/blockDay.test.ts` (4), 4 Calendar tests, and one more in `e2e/blocks.spec.ts`.

- Merged PR #82 (slice 2).
- Built **Blocks slice 3** (`feat/blocks-all-views`):
  - **Backend:** `block_ref` (`schedule_id`, `occurrence_date`, `block_title`, `start_time`, `end_time`, `item_count`) on `TaskRead`, from `services/block_refs.py`, on the task list, single task, reorder and change responses and on the area and project agendas. Filtered `/api/week` and `/api/days` return the blocks holding the area's or project's tasks or events.
  - **Frontend:** `features/blocks/groupByBlock.ts` and `BlockGroupCard.tsx` (`BlockEntries`): each block's tasks in a card on Tasks › All, the project Board (Priority and Section) and the area and project agendas, with "+N other steps" opening the block's day. The project's Next 7 days shows blocks with only the project's items (`itemShown` on `BlockContainerCard`).
  - **Tests:** `backend/tests/test_block_refs.py` (6), `src/features/blocks/groupByBlock.test.ts` (5), one more in `e2e/blocks.spec.ts`.
  - CLAUDE.md's Calendar note now says Week has a time grid.

- Merged PR #83 (slice 3).
- Built **Blocks slice 4** (`feat/blocks-timer`):
  - **Backend:** `PATCH /api/blocks/days/{schedule_id}/{day}/items/{position}` takes `add_seconds` with or without `status` (`block_instances.record_time`); `actual_seconds` on `BlockDayItemRead`.
  - **Frontend:** `features/blocks/blockTimer.ts` (the timer's pure, wall-clock math), `stores/blockTimerStore.ts` (persisted run, auto-advance, mute, alarms given), `useBlockTimerActions.ts` (start, pause/resume, +5m, Done, Skip, stop; sends time spent), `blockAlarms.ts` (Web Audio chime, notifications), `useBlockStartAlarms.ts`, `BlockRunnerBar.tsx` (`BlockRunnerHost` in `AppLayout`), `useDocumentPiP.ts`, and `BlockPlayButton.tsx` (Play on block cards, the Play chip in the block day panel). Item rows show the time spent.
  - **Tests:** 4 more in `backend/tests/test_block_days.py` (one with 4 cases), `src/features/blocks/blockTimer.test.ts` (12), one more in `e2e/blocks.spec.ts` (uses `page.clock`).
- **Blocks screen unified, block notes removed** (on `feat/blocks-timer`):
  - **Plan › Blocks** is now `Blocks | Steps | Durations` (the Schedules tab is gone; each block shows its schedules). The Blocks tab is a split view: the blocks on the left (drag to reorder, active ones selected with the accent bar, Archived below) and `BlockTemplateEditor.tsx` (was `BlockTemplatePage.tsx`) on the right, chosen by `?block=<id>` and defaulting to the first active block. `/areas/blocks/:blockId` redirects to `?block=`. Edit template in the block day panel, New block and child/parent links open `?block=`. The Plan sidebar keeps only the BLOCKS heading and +.
  - **No block notes:** migration `b7c3e91d2f40_drop_block_template_notes.py` drops `block_templates.notes` and its CHECK (rebuilt with `sqlite_autoincrement`; downgrade adds them back). Removed from the model, schemas, service, router and client; the block day panel has no notes section (`PanelView`'s `notes` is now optional).
  - **Tests:** `test_blocks.py` checks a template takes no notes (422); `e2e/blocks.spec.ts` covers the split view, the redirect and the missing Schedules tab.

**Next**

- Try the timer in the app (`just app`): the pop-out window over another app, the chime, and a notification with the tab in the background. Then look over the slice 3 block cards on Tasks › All, a project Board and an area agenda.
- Triage or implement pending **Ideas** and **Features** from the Life OS App feedback board (`#43`–`#45`, `#49`, `#54`–`#55`, `#57`, `#62`–`#63`, `#66`–`#68`).

## 2026-11-27

**Done**

- Implemented all 9 **Frictions** (`#71`, `#75`) and **UI** (`#66`, `#70`, `#72`, `#73`, `#74`, `#76`, `#78`) feedback items from the Life OS App board:
  - **Backend Section Reorder (`backend/app/schemas/project.py`, `backend/app/services/projects.py`, `backend/app/routers/projects.py`, `#71`):** Added `SectionReorder` and `POST /projects/{project_id}/sections/reorder`, plus unit tests in `backend/tests/test_projects.py`, and regenerated the frontend OpenAPI client (`just api`).
  - **Tasks Sidebar & Navigation (`TasksLayout.tsx`, `TasksProjectsBoardPage.tsx`, `TasksProjectPage.tsx`, `Sidebar.tsx`, `App.tsx`, `#70`, `#72`, `#73`, `#76`):** Added open-task counts to project rows in the Tasks sidebar (switching to a collapse/expand chevron on hover for parent projects), made `PROJECTS` clickable to open `/tasks/projects` (top-level projects board with subproject tasks rolled in, no tab options), removed the `Unscheduled` board view (`board.ts`, `filters.ts`, `taskBoardStore.ts`, `sidebarStore.ts`, `commands.ts`, `CommandPalette.tsx`, `TasksPage.tsx`), and linked the project header in `/tasks/projects/:projectId` to `/areas/projects/:projectId`.
  - **Board & Column UX (`ProjectBoard.tsx`, `TaskBoard.tsx`, `#71`, `#74`, `#75`, `#78`):** Updated board column sizing to `5.25` columns (`min-w-[200px]`), replaced the `⋯` column action button with a right-click context menu on section headers, added horizontal drag-to-reorder for sections, and added a trailing `+ Add section` column/input.
  - **Side Panel Animation (`DetailPanel.tsx`, `index.css`, `#66`):** Added a `160ms` slide-in/fade animation (`detail-panel-in`) with `prefers-reduced-motion` support.

- Resolved all 11 active **Bugs** and **Friction** items from the Life OS App feedback board (`#42`, `#48`, `#50`, `#52`, `#53`, `#56`, `#58`, `#59`, `#61`, `#64`, `#65`):
  - **Manual Board Sorting (`backend/app/schemas/task.py`, `backend/app/services/tasks.py`, `TaskBoard.tsx`, `ProjectBoard.tsx`, `#56`):** Extended `TaskReorder` with optional `day` and `project_id` scopes, updated `list_tasks` ordering to respect `Task.sort_order` first, enabled `@dnd-kit/sortable` reordering inside `ProjectBoard` columns/subgroups, and fixed `TaskBoard` same-column reordering for multi-date views.
  - **Column Plus Button Focus Ring (`TaskBoard.tsx`, `#59`):** Blurred `AddButton` on pointer press so returning focus after submitting a new task with `Enter` doesn't leave an accent focus ring.
  - **Sort Menu Verification (`filters.ts`, `#65`):** Audited and verified all sort options (`manual`, `priority`, `date`, `due`, `created`) across board views.
  - **Empty Board Overlays (`TasksPage.tsx`, `ProjectBoard.tsx`, `#42`):** Removed the centered floating add-task buttons from empty board screens.
  - **Editable Section Names (`ProjectBoard.tsx`, `#48`):** Added "Rename section" to the section column `⋯` dropdown and double-click inline editing wired to `updateSectionMutation`.
  - **Hide Empty Columns & Filter Labels (`filters.ts`, `TasksPage.tsx`, `ProjectBoard.tsx`, `#50`, `#64`):** Renamed `"Date"` sort label to `"Scheduled date"` and added the `"Empty columns"` toggle under `FilterMenu` → **Show** to hide empty columns.
  - **No-Date Items in Agenda Panels (`TasksAndAgenda.tsx`, `CalendarPanel.tsx`, `CalendarPage.tsx`, `#52`):** Added a collapsible **"No date"** section at the bottom of both the Area/Project Agenda card and the Calendar Agenda panel.
  - **Nested Subprojects & Projects `+` Button (`sidebarStore.ts`, `TasksLayout.tsx`, `AreasLayout.tsx`, `#53`, `#58`):** Nested child subprojects (`parent_project_id`) under their parent project with a persisted collapse/expand chevron in both sidebars, and added the `+` New project button next to the `Projects` header in `TasksLayout`.
  - **Card Title Wrapping (`TaskCard.tsx`, `#61`):** Removed `line-clamp-2` so card titles wrap without truncation.
  - **Verified:** Backend `uv run pytest` (603 passed), `uv run pyright` on modified files (0 errors), `pnpm format`, `pnpm typecheck`, and `pnpm test` (320/321 passed; 1 pre-existing failure in `NewProject.test.tsx`).

- Created/updated custom workspace skill `feedback-triage` under `.agents/skills/feedback-triage/SKILL.md`:
  - Queries user feedback items across the renamed sections (`Bugs`, `Frictions`, `UI`, `Features`, `Modules`) directly from the SQLite database under **Career → Life OS App** (Project ID `7`).
  - Explicitly reads attached task Markdown notes (`t.notes`) and subtasks in full for additional context before presenting items or running `/grill-me` / `/plan`.
  - Documents status updating flow upon resolution.

**Next**

- Triage or implement pending **Ideas** and **Features** from the Life OS App feedback board (`#43`–`#45`, `#49`, `#54`–`#55`, `#57`, `#62`–`#63`, `#66`–`#68`).

## 2026-11-26

**Done**

- Added 1-level **Sub-projects** (`parent_project_id` on `projects`) and removed **Metrics** from projects:
  - **Database & Migration (`app/models/project.py`, `app/models/metric.py`, `fa728afd4e0b_add_sub_projects_and_remove_project_metrics.py`):** Added self-referential `parent_project_id` with `(parent_project_id, life_area_id)` composite FK (`ON UPDATE CASCADE`) and `no_self_parent` CHECK constraint; deleted any existing project-owned metrics and dropped `metrics.project_id` (preserving `sqlite_autoincrement`).
  - **Backend (`app/schemas/*`, `app/services/*`, `app/routers/*`):** Enforced 1-level sub-project nesting, cascaded finish/cancel/archive/delete from parent projects to sub-projects, added `parent_project` and `sub_projects` to `ProjectPageRead`, and removed `project_id` from metrics APIs.
  - **Frontend (`ProjectPage.tsx`, `SideCards.tsx`, `entities.tsx`, `src/client/*`):** Regenerated the API client (`just api`), removed the Metrics card and `"Add metric"` option from `ProjectPage`, and added the **Sub-projects** card on top-level project pages.
  - **Optional Project Metrics (`ec9a67bd7012_restore_project_metrics_with_toggle.py`, `app/models/project.py`, `app/models/metric.py`, `ProjectPage.tsx`):** Restored `metrics.project_id` and added `projects.metrics_enabled` (boolean, default `False`), enforcing that sub-projects cannot enable metrics (`no_subproject_metrics` CHECK + `422`), projects with metrics cannot disable them (`409 Conflict`), and `ProjectPage` only shows the Metrics card and `"Add metric"` when `metrics_enabled` is `true`.

- Imported 36 recurring annual birthday and anniversary events into the **Relationships** life area (ID 8) from user-provided `.ics` export (`Birthdays/Important Days_*.ics`):
  - Parsed all 36 `VEVENT` entries with yearly recurrence (`RRULE: FREQ=YEARLY`), clean titles, and start dates.
  - Inserted events via `app.services.events.create_event` into the database linked to the active `Relationships` life area.
  - Verified expansion of all 36 occurrences across 2026 with `app.services.events.list_occurrences`.

- App branding & desktop shortcut icon assets:
  - Processed Choice 1 ("The Prism Orbit") into multi-resolution `.ico` (16–256 px) and high-resolution 512×512 PNG assets under `design/icons/` and `frontend/public/` (`favicon.ico`, `icon-512.png`, `icon-192.png`).
  - Added favicon and apple-touch-icon links to `frontend/index.html` and verified production build with `just build`.
  - Added `scripts/create_desktop_shortcut.ps1` and created/updated the `Life OS` desktop shortcut on `C:\Users\arzel\Desktop\Life OS.lnk` with the new `.ico` icon and background startup command.

- One-command standalone app window launch (`justfile`):
  - Added `launch` (builds frontend, applies migrations, launches browser app window, and starts uvicorn) and `serve-window` (launches browser app window and runs uvicorn from existing build) to `justfile`.
  - Automatically targets Chrome or Microsoft Edge in standalone `--app` window mode after background server initialization.

- Full test suite alignment & Calendar Inbox drag restoration:
  - **Calendar Inbox drag (`CalendarPanel.tsx`, `CalendarPage.tsx`):** Restored `Draggable` and `onDragStart` wiring on `InboxPanel` so undated/unscheduled tasks can be dragged directly onto FullCalendar days (Week/Month) and Linear calendar rows (Quarter/Year).
  - **E2E test suite fixes (`calendar.spec.ts`, `inbox.spec.ts`, `new-task.spec.ts`, `project-board.spec.ts`):** Adjusted drag starting coordinates past `EntityCheckbox` hit targets (`x + 60`) on Kanban and Inbox cards, added `{ exact: true }` on short `"Scheduled"` button selectors to prevent strict mode collisions with `"Scheduled time"`, and restored calendar drop assertions.
  - **Verified:** Complete test suite passes with 0 errors: `just fmt` (ruff + biome), `just typecheck` (pyright + tsc), `just test` (603 backend pytest + 318 frontend vitest across 42 files), and `just e2e` (all 76 Playwright browser tests passed).

- Dark theme (`System` / `Light` / `Dark`) & bug fixes:
  - **Backend (`app_settings.py`, migration `3729849b220a_add_theme_to_settings.py`, `test_settings.py`):** Added `theme` (`'system'`, `'light'`, `'dark'`, default `'system'`) to `AppSettings` and `SettingsRead`/`SettingsUpdate`, fixed `76725818fafe` to preserve `sqlite_autoincrement` and `ck_routines_end_time_needs_start`, and regenerated the frontend API client (`just api`).
  - **Theme sync & Settings UI (`theme.ts`, `main.tsx`, `App.tsx`, `SettingsPage.tsx`, `settings.ts`, `SettingsPage.test.tsx`):** Added `resolveTheme`/`applyTheme`/`useThemeSync` with `localStorage` boot caching, `prefers-color-scheme` listener, `color-scheme` CSS property, and a **Theme** `SegmentSwitch` (`System` / `Light` / `Dark`) in Settings → General.
  - **Dark theme CSS & component tokens (`heroui-theme.css`, `notes.css`, `calendar.css`, `StepsHeatmap.tsx`, `PeriodSwitch.tsx`, `CalendarHeader.tsx`, `InboxPage.tsx`, `RoutinesPage.tsx`, `OutcomesCard.tsx`, `GridEntry.tsx`, `RoutinePage.tsx`, `chips.tsx`, `ProjectPage.tsx`, `ProjectsOverviewPage.tsx`, `TimelineCard.tsx`, `ProjectsAndRoutines.tsx`, `RoutineHeader.tsx`, `NewRoutineModal.tsx`, `RoutinesOverviewPage.tsx`, `PanelParts.tsx`, `entities.tsx`, `CalendarPopovers.tsx`, `settings/controls.tsx`, `settings/DataSection.tsx`):** Completed `[data-theme="dark"]` semantic/component token overrides (including `--danger-bg`, `--danger-border`, `--danger-text`, `--danger-bg-hover`) and replaced hardcoded light `white` / `--color-neutral-*` / `--color-brand-50` / `--color-negative-50` values with theme-aware semantic tokens, including `Notes for` switch (`bg-(--switch-container-bg)`) and quieter Settings row dividers (`border-(--border-default)/50`).
  - **Event scope dialog (`EventScopeDialog.tsx`):** Replaced HeroUI `RadioGroup`/`Radio` with native `<input type="radio" name="event-scope">` controls so `"This and following events"` and `"All events"` can be selected reliably.
  - **Verified:** `just fmt` (ruff + biome), `just typecheck` (pyright + tsc), `pytest` (`603` passed), and `vitest run` (`42` files / `318` passed).

- Task scheduled time & Routine detail panel time editing:
  - **Shared `TimeRangeChip` (`frontend/src/features/pickers/TimeRangeChip.tsx`):** Extracted a reusable start/end time popover chip (supporting `requireEndAfterStart` validation for tasks and Clear time) and delegated `RoutineTimeChip.tsx` to it.
  - **Tasks (`NewTaskModal.tsx`, `detail-panel/entities.tsx`):** Added `TimeRangeChip` next to the Scheduled date chip in both `NewTaskModal` and `TaskPanel` (`TaskChips`) to input, edit, and clear `scheduled_time` and `scheduled_end_time` (auto-setting `scheduled_date` to today when a time is picked on an unscheduled task, and clearing times when unscheduling a task).
  - **Routines (`detail-panel/entities.tsx`):** Added `TimeRangeChip` (read-only chip when archived) to `RoutineDetailPanel` alongside `NewRoutineModal` and `RoutineHeader` so routine `start_time`/`end_time` can be edited from the side panel too.
  - **Verified:** `biome check --write`, `tsc -b`, and `vitest run` (`42 passed`, `318 passed`).

- Timed calendar resize, recurring event popup styling & routine times:
  - **Timed item resize container (`CalendarGrid.tsx`, `GridEntry.tsx`, `calendar.css`):** Scoped timed entry height rules to `.calendar-entry.is-timed-entry` (including FullCalendar's inner wrapper and child) and passed `timed={isTimeGrid && !info.event.allDay}` to `GridEntry` so `EventEntry`, `TaskEntry`, and `RoutineEntry` expand (`h-full items-start py-1`) with the resized container.
  - **Recurring event popup design system alignment (`EventScopeDialog.tsx`):** Updated modal sizing (`w-[400px]`), 52px bordered header with `type-panel-title` and close `IconButton`, `px-5 py-4` body with compact radio spacing, and bordered `px-5 py-3` footer with `variant="secondary"` Cancel and primary OK buttons.
  - **Routine start/end time & timed calendar placement:** Added `start_time` and `end_time` to `Routine` (`backend/app/models/routine.py`, migration `76725818fafe_add_start_and_end_time_to_routines.py`), schemas (`RoutineRead`, `RoutineCreate`, `RoutineUpdate`, `RoutineStepDay`), service (`backend/app/services/routines.py`), router (`backend/app/routers/routines.py`), and regenerated the frontend API client. Added `RoutineTimeChip.tsx` in `NewRoutineModal.tsx` and `RoutineHeader.tsx`, wired `startTime`/`endTime` into `RoutineDay` (`next7.ts`), and placed timed routines onto FullCalendar's time grid with drag/resize time updates in `CalendarGrid.tsx`, `CalendarPage.tsx`, `calendar.ts`, and `GridEntry.tsx`.
  - **Verified:** `ruff check`, `ruff format`, `pyright`, `pytest tests/test_routines.py` (43 passed), `biome check`, `tsc -b`, and `vitest run src/features/calendar/calendar.test.ts` (24 passed).

- Full-app bug audit & fixes pass:
  - **Backend (`events.py`, `tasks.py`, `templates.py`, `history.py`, `task_rules.py`, `routine_page.py`, migrations):**
    - Added `is_all_day` to `EventException` + `GET /api/events/{event_id}/occurrences/{day}` + `start_time`/`end_time` support on `POST /api/events/{id}/reschedule` and date-shift support on `edit_occurrence` (`following`/`all`); fixed `_change_one` duration preservation, `_occurrences_near` truncation bounds, `_is_past` `day_ends_at` handling, and `MAX_RANGE_DAYS = 371`.
    - Added `scheduled_end_time >= scheduled_time` validation on `Task` model/schema/service + migration `c0a0af1d1d36`; preserved `sqlite_autoincrement=True` in migration `e5d4b2ead878`.
    - Fixed `history.undo_batch` to validate parent existence/ownership and `ensure_owner_open` before restoring; fixed `templates.edit_series` `ends_on < occurrence_date` validation and `repeat_from="completion"` same-day chain; fixed `task_rules.in_inbox()` to check `occurrence_date.is_(None)` and `routine_page.py` to filter archived metrics.
  - **Calendar & Events (`calendar.css`, `CalendarGrid.tsx`, `CalendarPage.tsx`, `newEvent.ts`, `linearDrag.ts`):**
    - Fixed Timed-view `.calendar-resizer` 100% height hijack and Biome specificity warning; prevented `dateClick` from wiping `startTime`/`endTime` after `select`; fixed midnight (`00:00`) task end-date rendering, `newEvent.ts` `initialValues` `endDate` and `23:45` `endTimes`; fixed `EventScopeDialog` 422 on time-only edits, All-day ↔ Timed multi-day span preservation, live `EntryPreviewPopover` lookup, and `linearDrag.ts` multi-day event span.
  - **Detail Panel, Home, Tasks, Settings & Shortcuts (`entities.tsx`, `NotesEditor.tsx`, `DumpNoteCard.tsx`, `HomePage.tsx`, `TodayCard.tsx`, `RoutinesTodayCard.tsx`, `TaskBoard.tsx`, `ProjectBoard.tsx`, `NewTaskModal.tsx`, `RestoreDialog.tsx`, `pendingDeleteStore.ts`, `UndoToast.tsx`, `Sidebar.tsx`, `DatePicker.tsx`):**
    - Fixed `EventPanel` occurrence loading hang, `useMutation` cache invalidation, and `menu.error` propagation; enforced read-only mode on archived `ProjectPanel` and `MetricEntries`; fixed `RoutineDetailPanel` `data.rrule` and non-due step checkboxes; fixed `DumpNoteCard` clear resurrection and `NotesEditor` `pagehide` flush.
    - Fixed `HomeGrid` resize padding/bounds and `onDragCancel` snapshot restore; awaited `Promise.allSettled` in `TodayCard.moveOverdueToToday` and `RoutinesTodayCard.completeRemaining`.
    - Fixed `TaskBoard` `"No project"` drop, `ProjectBoard` error-toast fallthrough, `NewTaskModal` orphaned `scheduledTime` 422, `RestoreDialog` `cancelAll()` on pending deletes, `UndoToast` / `Sidebar` shortcut guards, and `DatePicker` `clearLabel` guard.
  - **Verified:** Backend `ruff check`, `pyright`, and `pytest` (`601 passed`); frontend `biome check`, `tsc -b`, `vitest run` (`318 passed`), and `vite build`.

- Calendar time blocking, repeating event drag popup & UI fixes:
  - **Task time-blocking duration (`scheduled_end_time`):** Added `scheduled_end_time` to `Task` (`backend/app/models/task.py`), schemas (`backend/app/schemas/task.py`), `update_task` service (`backend/app/services/tasks.py`), generated Alembic migration `964e5326594e_add_scheduled_end_time_to_tasks.py` (with `sqlite_autoincrement` and CHECK constraints), and regenerated the frontend API client (`just api`).
  - **Calendar Timed view & Time blocking:** Wired FullCalendar v7 native class hooks (`slotLaneClass`, `slotHeaderClass`, `dayLaneClass`, `allDayDividerClass`, `nowIndicatorLineClass`) in `CalendarGrid.tsx` and `calendar.css` for crisp hour/half-hour gridlines and aligned time-axis labels; enabled `selectable` / `selectMirror` in Timed view to drag-select time ranges and create pre-filled timed Events (`newEvent.ts`) or Tasks (`newTask.ts`, `NewTaskModal.tsx`), plus resizing time-blocked tasks and dragging between All-day and Timed slots.
  - **Repeating event drag scope popup & Past-date dragging:** Added `EventScopeDialog.tsx` (`This event` / `This and following events` / `All events`) when dragging/resizing repeating events in `CalendarPage.tsx`; updated `canMove` in `calendar.ts` so non-cancelled tasks (including completed), non-cancelled events, and active project due dates are draggable on any date (past, today, or future).
  - **Non-draggable Calendar panels, Board past events & Scroll shadow:** Removed `Draggable` and drag attributes from `InboxPanel` and `AgendaPanel` in `CalendarPanel.tsx` / `CalendarPage.tsx`; filtered out past events (`!ev.is_past`) in `TasksPage.tsx` Board view; passed `fade={!panelOpen}` to horizontal `<Scroll>` in `TaskBoard.tsx`, `Next7Page.tsx`, `RoutinesPage.tsx`, and `ProjectBoard.tsx`.
  - **Routine step checkboxes:** Added `onPointerDown` `stopPropagation` in `EntityCheckbox.tsx`, `Next7Page.tsx` (`RoutineStepRow`), and `DayCard.tsx` (`StepRow`), and made step titles clickable to toggle completion.
  - **Verified:** Backend `test_migrations.py` (5/5) + 600/600 other backend tests, `biome check`, `tsc -b`, `vitest run` (318/318), `vite build`, and Playwright E2E (`calendar.spec.ts`, `tasks.spec.ts`, `next7.spec.ts`, `routines.spec.ts`).

- UI polish, drag-and-drop, Calendar & bug fixes pass:
  - **Tasks Board & Sidebar:** Removed column width resizing from `taskBoardStore.ts` and `TaskBoard.tsx` so columns stay equal-width; added `@dnd-kit` drag-and-drop to `TaskBoard.tsx` (cross-column/subgroup Priority, Area, and Project updates with undo toast, plus manual vertical reordering via `POST /api/tasks/reorder` when Sort is Manual); made Board sidebar Projects drag-and-drop reorderable (`sidebarStore.ts`, `TasksLayout.tsx`); routed sidebar project clicks to `/tasks/projects/:projectId` (`TasksProjectPage.tsx` in `App.tsx`) keeping the Tasks sidebar and Board layout; made Area column headers clickable to open `AreaPanel`.
  - **Home & Quick Notes:** Added persisted `columnRatios` and drag-resize handles between the 3 Home columns in `homeStore.ts` and `HomePage.tsx` (double-click to reset); added `variant="plain"` to `NotesEditor.tsx` to remove the `NOTES` label in `DumpNoteCard.tsx` and fixed the backspace remount bug by replacing the `dumpNote`-derived `key` with an explicit `clearCount` incremented only on Clear.
  - **Routines:** Added `useRoutineDragGuard.ts`, `.animate-routine-shake` in `index.css`, and `showNotice` in `changeToastStore.ts` / `UndoToast.tsx` so attempting to drag a routine across Next 7 days, Calendar, Home, or Routines shakes the item and shows a `"Cannot drag routines"` toast; wired routine clicks in `Next7Page.tsx`, `AgendaRow.tsx`, `ProjectsAndRoutines.tsx`, and `CalendarPopovers.tsx` (`RoutinePopover` Open side panel button + double-click in `GridEntry.tsx`) to open `RoutineDetailPanel`; unified segmented area-colored `ProgressRing` across `GridEntry.tsx`, `CalendarGrid.tsx` (`calendar.ts` `routineTotals`), `AreasLayout.tsx`, `DayCard.tsx`, `RoutineHeader.tsx`, and `RoutinesOverviewPage.tsx`.
  - **Calendar:** Replaced fixed `2d–6d` pills in `CalendarHeader.tsx` with a custom date-range selector in `PeriodPicker` (`MonthGrid` start/end range up to 14 days); moved the Hide/Show right panel button (`lastPanel` in `calendarStore.ts`) into `CalendarHeader.tsx` so it remains accessible when hidden; fixed `Days` view class/duplicate cell bug and `timeGrid` styling/scrolling/now-indicator/Inbox-drop time/repeating-event time edits in `CalendarGrid.tsx`, `CalendarPage.tsx`, `calendar.ts`, and `calendar.css`; set `.linear-grid.is-year .linear-row` to `flex: 1 0 auto` so Year view fills its container.
  - **Metrics, Area Headers & Card Buttons:** Updated Year view `MetricChart.tsx` ticks to single-letter month names and fixed duplicate point keys; made area name headers clickable to open `AreaPanel` in `OutcomesCard.tsx` and `AreaPage.tsx` (`PageHeader.tsx`); removed solid empty-state buttons inside `ProjectPage.tsx` cards and changed `QuickAction` in `ProjectsOverviewPage.tsx` to `variant="secondary"`.
  - **Verified:** `biome check`, `tsc -b`, `vitest run`, `vite build`, and all 76 Playwright E2E tests (`76 passed`) pass.

- Isolated demo database seeding:
  - Added `backend/scripts/seed_demo.py` to create and migrate an isolated SQLite database (`backend/data/demo.db` by default, refusing to overwrite `life_os.db` without `--force`) populated with **1 full year** of realistic sample data across life areas, projects, sections, tasks, subtasks, task templates, routines (300 days of schedules, steps, logs, pauses), events (timed, multi-day, repeating + exceptions across all 4 quarters), metrics (1 year of entries + targets), and archived items.
  - Added `just seed-demo` and `just demo` recipes to `justfile` to build, seed `demo.db`, and serve the app against it (`LIFE_OS_DATABASE_URL=sqlite:///data/demo.db`, `LIFE_OS_BACKUP_SCHEDULER=false`).
  - Verified with `just seed-demo`, `uv run ruff check`, `uv run ruff format --check`, `uv run pyright`, and API smoke checks against `demo.db`.

- Feedback pass (Board sidebar/Inbox, Home, Timeline, Year charts, Colors, Side panel, Calendar):
  - **Board:** Reverted `Group by: Project` columns on `TasksPage`; added a **Projects** section to `TasksLayout` sidebar; added `All / No area / No scheduled / No due` tabs to `InboxPage`; added drag-resizable column widths (`columnWidth` in `taskBoardStore` + `BoardColumn` handle).
  - **Calendar:** Reverted `No area` tab from Calendar's `InboxPanel`; added `min-h-full` to `AgendaPanel` / `InboxPanel` scroll area; added clickable subtasks/routine steps and a compact discrete `Open side panel` icon button to `EntryPreviewPopover`.
  - **Home:** Removed `QuickAdd` input from header; converted `DumpNoteCard` to a borderless, transparent Markdown `NotesEditor`; updated quick action label to `Schedule tomorrow`; aligned `RoutinesTodayCard` header icons with step checkboxes and passed `segments` to `ProgressRing` across all call sites.
  - **Life Areas / Timeline:** Removed solid `Add metric` button inside `AreaPage` empty Metrics card; grouped repeating events onto one row per `event_id` in `TimelineCard` and clipped label/metric lanes to prevent overlap; downsampled dense daily points in `MetricChart` and tightened Year `RoutinesRow` bar gaps in `OverviewCards`.
  - **Overall & Side Panel:** Made priority colors more distinct (`ochre.400` medium, `blue.600` low) and regenerated `tokens.css`; made `LifeAreaFormModal` color picker compact without text labels; unified dashed brand-500 drag placeholder in `InboxPage` and `HomePage`; replaced `TaskMarker` tinted background in `PanelParts` with `EntityCheckbox`; wired routine title clicks in `RoutinesTodayCard` and `RoutinesPage` to open `RoutineDetailPanel`.

- Phase 4 features (Project board grouping + Timed & selectable Days calendar views):
  - Added **Project** group (`board.ts`, `filters.ts`, `TasksPage.tsx`) to Tasks board views (`Today`, `All`, `Unscheduled`), with project columns ordered by life area and events shown in non-priority views.
  - Added `scheduled_time` to `Task` model (`backend/app/models/task.py`), schemas (`backend/app/schemas/task.py`), `update_task` service (`backend/app/services/tasks.py`), generated Alembic migration `e5d4b2ead878_add_scheduled_time_to_tasks.py`, and regenerated the frontend API client (`just api`).
  - Added **Days** view (`2d`–`6d` selectable) and a **Timed** toggle (`@fullcalendar/react/timegrid`) for Days and Week in `calendar.ts`, `calendarStore.ts`, `CalendarHeader.tsx`, `CalendarGrid.tsx`, and `CalendarPage.tsx`.

- Polish & quick actions batch:
  - Added `fade` prop to `Scroll.tsx` and passed `fade={false}` in `PanelParts.tsx` to remove the scroll fade shadow inside the side panel.
  - Unified `Sidebar.tsx` resize handle design with `DetailPanel.tsx` (matching vertical accent line and center pill on hover/focus/drag).
  - Added `onPointerDown` stopPropagation and `z-10` on `EntityCheckbox.tsx` so routine step checkboxes in item cards always respond cleanly.
  - Added **Cancel event** / **Uncancel event** to `useEventActions` in `entityActions.tsx`.
  - Expanded life-area palettes from 6 to 10 (`indigo`, `sage`, `amber`, `slate`) in `design/tokens/life-os.tokens.json`, `frontend/src/features/life-areas/palette.ts`, and regenerated `tokens.css`.
  - Thickened `CalendarDays` icon in `Next7Page.tsx` `EventCard`.

- Phase 3 features:
  - **Home:** Added `homeStore.ts`, `MiniCalendarCard.tsx` (monthly calendar with dots on days that have events/tasks), `DumpNoteCard.tsx` (persistent quick scratchpad), and drag-and-drop card reordering by card header across the 3 Home columns (`HomePage.tsx`).
  - **Side panel:** Added dedicated `RoutineDetailPanel` (`detailPanelStore.ts` + `entities.tsx`) showing schedule, today's step checkboxes, notes, and a shortcut to the full routine page.
  - **Calendar panel:** Added a `No area` tab alongside `Scheduled` and `Due` in `InboxPanel` (`calendar.ts` + `CalendarPanel.tsx`), and made non-routine items in `AgendaPanel` draggable onto the calendar (`CalendarPanel.tsx` + `AgendaRow.tsx` + `CalendarPage.tsx`).
  - **Tasks board:** Displayed events in non-priority views (`Today` and `All` grouped by area or due bucket) in `board.ts`, `TaskBoard.tsx`, and `TasksPage.tsx`.

- Phase 2 quick UI fixes (second batch):
  - Contained scrolling per column in `HomePage.tsx` (`Scroll` with `overscroll-contain`) so scrolling inside a card doesn't scroll the entire main page.
  - Vertically aligned `CrumbPicker` in `chips.tsx` (`inline-flex h-5 items-center leading-4`) with the area dot in the side panel header, and made event date/time and location editable in `EventPanel` (`entities.tsx`).
  - Increased default Lucide icon stroke thickness (`stroke-width: 2.15`) in `heroui-theme.css`.
  - Updated `InboxPage.tsx` drag placeholder to an empty dashed-border card.
  - Updated `CalendarSidebar.tsx` so clicking the checkbox hides/shows an item while clicking the name filters exclusively to that item (with a flag icon for None priority and centered thick checkmarks).
  - Added `EntryPreviewPopover` in `CalendarPopovers.tsx` + `onInspect` in `PanelLink.tsx`/`GridEntry.tsx`/`CalendarGrid.tsx`/`CalendarPage.tsx` so clicking a calendar item opens a floating detail card with an "Open side panel" button, while double-clicking opens the side panel directly.

- Phase 2 quick UI fixes (first batch):
  - Centered and thickened checkmarks in `EntityCheckbox.tsx`.
  - Added distinct blue token for `--priority-low` in `design/tokens/life-os.semantic.tokens.json` + dark-mode `heroui-theme.css` (regenerated `tokens.css`) and added a flag icon for "No priority" in `FilterMenu.tsx`.
  - Divided `ProgressRing` (`RoutinesPage.tsx`) into per-step segments colored by each step's life area.
  - Made the sticky month header in `CalendarPanel.tsx` (`z-20`) opaque above scrolled checkboxes.
  - Fixed Timeline horizontal overflow in `TimelineCard.tsx` (`overflow-hidden`).
  - Fixed Year view vertical clipping in `LinearCalendar.tsx` and `calendar.css` (`flex: 0 0 auto` + `auto` marks row).
  - Centered the Settings column in `SettingsPage.tsx`.
  - Removed the "View Markdown" toggle in `PanelParts.tsx`.
  - Hid areas with no metrics in `OutcomesCard.tsx`, made the area pill clickable on `ProjectPage.tsx`, and added a "Hide finished" toggle to `ProjectsCard` in `ProjectsAndRoutines.tsx`.
  - Showed `TaskRow` quick actions only on hover/popover open (removed `group-focus-within/row:flex`) in `AgendaRow.tsx` and clarified scheduled-date tooltips in `TodayCard.tsx`.

- Design system polish (branch `refactor/design-system-polish`):
  - **Accessibility & contrast tokens:** Added `--area-button-bg` (step `700`, WCAG AA 5.30:1–8.64:1 with white text across all 6 area palettes) and `--neutral-button-bg` in `design/tokens/life-os.semantic.tokens.json` and `design/tokens/life-os.tokens.json`; updated `--priority-high` to `negative.600` (5.05:1) and `--priority-medium` to `warning.600` (4.50:1); regenerated `frontend/src/styles/tokens.css`, removed stale `design/tokens/tokens.css`, and wired `.button--area` in `frontend/src/styles/heroui-theme.css` to `--area-button-bg`.
  - **Stray hex & dark-mode prep:** Replaced hardcoded hex colors with design tokens in `frontend/src/features/life-areas/palette.ts`, `MetricChart.tsx`, `OutcomesCard.tsx`, `OverviewCards.tsx`, and `TimelineCard.tsx`, and replaced `hover:bg-white/60` with `hover:bg-(--bg-surface)/60` in `AppLayout.tsx` and `SegmentSwitch.tsx`.
  - **Shared `<Scroll>` component:** Implemented `frontend/src/components/Scroll.tsx` (with CSS `@property` 16 px mask-image fade shadows in `heroui-theme.css` and unit tests in `Scroll.test.tsx`) and migrated scrolling pages, boards, columns, panels, popovers, and pickers across 20 files (`ArchivePage`, `CalendarPanel`, `CalendarPopovers`, `CalendarSidebar`, `CommandPalette`, `PanelParts`, `HomePage`, `AreaPage`, `AreasOverviewPage`, `OwnerPicker`, `ProjectBoard`, `ProjectPage`, `ProjectsOverviewPage`, `RoutinePage`, `RoutinesOverviewPage`, `RestoreDialog`, `SettingsPage`, `InboxPage`, `Next7Page`, `RoutinesPage`, `TaskBoard`).
  - **Shared checkbox, focus ring & typography:** Added `@utility app-focus-ring` in `heroui-theme.css` (avoiding collision with HeroUI v3's own `.focus-ring` class, which draws a permanent ring), extracted `frontend/src/components/EntityCheckbox.tsx` (+ `EntityCheckbox.test.tsx`, supporting `xs`/`sm`/`md`, `square`/`round`, `overlay`, and a 24×24 px hit target), and unified all 9 entity checkbox call sites (`TaskCard`, `RoutinesPage`, `AgendaRow`, `CalendarPopovers`, `GridEntry`, `detail-panel/entities`, `TasksAndAgenda`, `DayCard`, `Next7Page`). Standardized all 147 `text-[13px]`/`text-[11px]` usages across 55 files onto `type-body`/`type-tag`/`type-counter`, and floored sub-11px fonts in `frontend/src/features/calendar/calendar.css` at `11px`.
  - **Dark-mode token mappings:** Added `[data-theme="dark"]` semantic overrides in `heroui-theme.css` and dark `[data-area]` role generation in `frontend/scripts/build-tokens.mjs` + regenerated `frontend/src/styles/tokens.css`.
  - **Card UX & dark-mode polish:**
    - `SectionCard`: added `min-h-0 flex-1` body wrapper and balanced header right padding (`pr-4` when no `action`).
    - `TaskCard`: replaced raw light-mode tokens with `--border-strong`, `--counter-bg`, `--surface-tertiary`, and surfaced inline error alerts on failed subtask toggles (kept `scheduled_date` off the card).
    - Home cards: added `+` quick-add header button and *"Move all to today"* overdue batch action in `TodayCard`; added *"Complete remaining"* action in `RoutinesTodayCard`; added numeric input placeholder in `LogTodayCard`; added `/calendar` shortcut icon in `ComingUpCard`.
    - `DayCard` (`RoutinePage`): added `<` / `>` previous/next day navigation buttons in the header.
    - `OverviewCards` & `OutcomesCard`: moved `OutcomesCard` above `EffortCard`, made the bottom grid responsive (`grid-cols-1 lg:grid-cols-2/3`) and hid `WinsCard` when empty, fixed dark-mode tokens (`--text-primary`, `--bg-surface`, `--border-default`, `--border-strong`), persisted `OutcomesCard` sort/filter/group state in `outcomesCardStore.ts`, and added an active-filter indicator dot on `CardMenu`.
    - `TimelineCard`: made project bars, event rows, and metric labels left-clickable via `PanelLink`.
  - **Cross-app design consistency pass:**
    - Extracted shared `<Counter>` (`frontend/src/components/Counter.tsx`, backed by `--counter-bg` + `tabular-nums`) and replaced local counter pills in `TaskBoard.tsx`, `TodayCard.tsx`, `CalendarPanel.tsx`, and `TasksAndAgenda.tsx`.
    - Migrated `Next7Page.tsx` from a hand-rolled `<header>` to the shared `<PageHeader>`.
    - Unified item card styling across Boards, Home, Calendar Agenda, and Area/Project Agendas (`AgendaRow.tsx`, `TasksAndAgenda.tsx`, `TodayCard.tsx`, `TaskBoard.tsx`, `Next7Page.tsx`): consistent `rounded-(--radius-8) border border-(--border-default) bg-(--bg-surface) px-3 py-2 hover:border-(--border-strong)` cards, unified tinted event cards (`--event-area-bg-upcoming`, 4 px calendar badge, `--event-title`/`--event-meta`, `Repeat`/`MapPin` icons, `hover:brightness-[0.98]`), and aligned `h-7 type-label` day/group headings.
    - Aligned Calendar Month view day headers with Week view in `calendar.css` (`36px` height, centered weekday names, `border-bottom`, `border-inline-start` dividers) and updated `.calendar-table` / `.linear-grid` border radius from `10px` to `var(--radius-12)`.
    - Fixed docked detail panel (`>= 1600px`) in `DetailPanel.tsx` using `min-[1600px]:relative` (instead of `static`) so the floating Notes formatting toolbar and resize handle stay anchored inside the side panel.
    - Fixed Home `TodayCard` quick-action date picker anchoring to the corner of the screen by keeping `AgendaRow`'s hover actions visible (`has-[[aria-expanded=true]]:flex` + `aria-expanded`) while its `AnchoredPopover` is open.
    - Standardized `AnchoredPopover` and `NotesEditor` (`SlashMenu`, toolbar groups, source textarea) onto `--radius-12` and semantic surface/hover/border tokens.
    - Made Tasks sidebar views (`Inbox`, `Today`, `Unscheduled`, `Next 7 days`, `Routines` in `TasksLayout.tsx`) and icon rail navigation icons (`Tasks`, `Calendar`, `Plan` in `AppLayout.tsx`, keeping `Home` and `Settings` pinned) drag-and-drop reorderable with `@dnd-kit/sortable`, persisted in `sidebarStore.ts`.
    - Standardized filter popups (`FilterMenu.tsx`, `CardMenu.tsx`) onto `rounded-(--radius-12) border border-(--border-default) bg-(--bg-surface)`, `<Scroll>` inside `FilterMenu`, `type-label` section headings, shared `FiltersOnDot`, semantic `--bg-hover` / `--border-strong` states, and consistent menu checkbox colors (`brand-600` for general filters, `--area-solid` for life areas, `neutral-400` for No area — matching `CalendarSidebar.tsx`).
    - Added `openInPanel` prop to `PanelLink.tsx` and enabled it on `ProjectCard` (`TaskBoard.tsx`, shared with `Next7Page.tsx`) so clicking project cards in board views opens the detail side panel, plus an **Open project** (`ArrowUpRight`) quick button in `ProjectPanel`'s header (`entities.tsx`, `PanelParts.tsx`).
    - Locked item card metadata rows to a single line (`flex-nowrap overflow-hidden` + `truncate`) across `TaskCard.tsx`, `Next7Page.tsx` (`EventCard`), `TaskBoard.tsx` (`ProjectCard`), `AgendaRow.tsx`, and `TasksAndAgenda.tsx`.
  - **Verified:** `pnpm tokens:check`, `pnpm format`, `pnpm typecheck`, `pnpm build`, 42 frontend test files / 318 unit tests, and 76 Playwright E2E browser tests all pass.

- UI polish pass:
  - Enabled soft canvas contrast by setting `--bg-app` to `#f8f9fa` against `--bg-surface` (`#ffffff`) across DTCG token files (`design/tokens/life-os.semantic.tokens.json`, `life-os.tokens.json`) and regenerated `frontend/src/styles/tokens.css`.
  - Shifted icon rail container styling to neutral tokens (`--color-neutral-100` background, `--color-neutral-500` icons, `--color-neutral-900` active icon on white pill), clarifying the distinction between Brand purple accents and Personal mauve life area colors.
  - Quiet secondary badge hierarchy on task cards: grouped metadata badges along the card bottom edge separated by a subtle top border divider in `frontend/src/features/tasks/TaskCard.tsx`.
  - Made detail panel responsive/docked at `min-[1600px]` screens (`static`, `h-[calc(100vh-16px)]`, without overlay shadow) while preserving floating overlay behavior on compact laptops and smaller desktop resolutions in `frontend/src/features/detail-panel/DetailPanel.tsx`.
  - Added a 6-second visible animated countdown timer bar to undo toasts (`@keyframes undo-countdown`) along the bottom edge in `frontend/src/features/deleting/UndoToast.tsx` and `frontend/src/index.css`.
  - Verified with full test suite: 601 backend tests, 313 frontend unit tests, 76 Playwright browser tests, pyright, tsc, and ruff/biome formatting.

- Phase 6 Performance & Reliability:
  - Configured in-memory SQLite with `StaticPool` as default database fixture in `backend/tests/conftest.py`, keeping file-backed `tmp_path` fixture overrides for backup and Alembic migration tests.
  - Enabled SQLite WAL mode (`PRAGMA journal_mode=WAL`, `busy_timeout=5000`, `synchronous=NORMAL`, `cache_size=-64000`) on SQLite engine connections in `backend/app/db.py`.
  - Implemented WAL-safe checkpointing (`PRAGMA wal_checkpoint(TRUNCATE)`) and `-wal`/`-shm` sidecar cleanup in `backend/app/services/backups.py` `restore()`, with verified WAL restore test in `backend/tests/test_backups.py`.
  - Integrated SQLite FTS5 `unicode61` full-text search index in `backend/app/services/search.py` with case-folding and diacritics removal, verified by new test in `backend/tests/test_search.py`.
  - Added `pagehide` event listener to flush/commit pending deletes in `frontend/src/stores/pendingDeleteStore.ts`, verified by unit tests in `frontend/src/stores/pendingDeleteStore.test.ts`.
  - Implemented route-level `React.lazy()` code splitting for all route page components in `frontend/src/App.tsx` with `<Suspense>` boundaries.
  - Verified with full test suite: 601 backend unit tests, 313 frontend unit tests, 76 Playwright browser tests, pyright, tsc, and ruff/biome formatting.

**Next**

- Begin Phase 7 (Desktop Tauri): PyInstaller sidecar, Tauri shell, native Ctrl N and native backup directory picker.

## 2026-11-10

**Done**

- Finished Phase 0: domain rules written and open questions resolved.
- Set up the branch and PR workflow, and protected `main`.
- Started Phase 1 with the backend foundation: uv project, config, database engine, Alembic, base mixin, health endpoint, tests, pre-commit and CI.
- Added the Life Area backend: model, migration, schemas, service, API and tests.
- Set up the frontend: Vite, React, Tailwind v4, HeroUI v3, TanStack Query, Biome, Vitest, the generated Hey API client and a CI job.

**Next**

- App layout with sidebar and the Life Area screens, which finishes Phase 1.

## 2026-11-13

**Done**

- Revised the data model: removed priorities, goals, project groups and milestones; added project sections, task priority, metrics with entries and targets, repeating events with exceptions, routine schedules and pauses.
- Made the database enforce that items stay in their project's life area, and switched every table to `AUTOINCREMENT` ids (migration for `life_areas`).
- Chose Notion-style task templates (a template with a repeat rule is a recurring task).
- Started Phase 2 with the tasks backend: projects, sections and templates tables; tasks with priority, subtasks, Inbox, moves, status changes and undo.
- Added the task templates backend: templates with checklists, creating tasks from them, recurring tasks generated per week or from completion, and "this and following" / "all" edits and cancellations.
- Added the events backend: one-off and repeating events, occurrences for a date range, single-occurrence changes and cancellations, and "this and following" / "all".
- Added the week endpoint, rollover and task reordering. The Phase 2 backend is complete.
- Added the routines backend (Phase 3, built ahead while the designs are in progress): schedules with history, steps, checking off, skipping a day, pausing and streaks.
- Added due routine steps to each day of the week board.
- Added the projects and sections API (status changes and archiving come with the cascade engine).
- Added the metrics API: entries, reach-by and per-period targets, with met or missed calculated. Everything the screens won't reshape is now built.

**Next**

- Phase 2 screens from the Figma designs: week board, task drawer, Inbox, repeat picker, undo toast, and restyling the Life Area screens (PR #5).
- The cascade engine, with its preview and confirm screens: project and life area status changes and archiving.

## 2026-11-14

**Done**

- Built the area page: `GET /api/life-areas/{id}/page` and its screen (metrics, timeline, projects, routine heatmap, task tabs, agenda, New metric pop-up, Add and ⋯ menus).
- Made the sidebar collapsible, resizable and responsive.
- Added the cascade engine: archiving an area archives everything in it, and completing, cancelling or archiving a project changes its items, each with a preview and one undo batch. The area page asks before archiving and lists what goes with it.
- Built the detail panel: one panel for areas, projects, tasks, recurring tasks, events, metrics, routines and routine steps, with an editable title, chips, subtasks and Markdown notes (floating toolbar, "/" menu, View Markdown, notes per event or per series). Edit area opens it; the Edit area pop-up and the area page's Notes tab are gone.
- Built the life areas overview: `GET /api/life-areas/overview` (effort, outcomes, projects against pace, routine steps done, wins) and its five cards, with the Outcomes sort and filter menu.
- Updated the data rules from the design chat: metric format and unit, metrics fed by a routine step (entries derived from its days), a current value on create, and delete rules for every item, with delete previews for the confirmation counts. Migration, tests and the regenerated client included.

- Added the UI style guide, the approved mock-ups and the design tokens under `design/`.
- Finished Phase 1 (PR #5): the app shell from the approved mock-ups (icon rail, Areas sidebar with LIFE AREAS heading and Archived areas), an area page header, archived areas, and the period switch. Area colors are now palette keys, and the token CSS is generated and checked in CI. Added the approved overview states: no areas, areas with no data, the New and Edit area pop-ups, the ⋯ menu and Reorder areas (with a reorder endpoint).

**Next**

- Card menus for Effort, Projects, Routine steps done and Wins, and Export as CSV, once their options are designed.
- Project complete, cancel and archive in the UI, with previews from the cascade engine.
- Create forms for tasks, events, projects and routine steps, which turn on the rest of the Add menu.
- Metric formatting on screen (`Intl.NumberFormat`), the New metric presets and current value, and delete confirmations and undo toasts that use the delete previews.
- The project page and projects overview, then the Phase 2 screens.
- The cascade engine, with its preview and confirm screens.

## 2026-11-15

**Done**

- Metric values are shown by the metric's format everywhere (tiles, timeline, agenda, wins and the detail panel): ₱1,500, ₱100K on tiles, 35%, 1 h 30 m.
- New metric form: Source (Manual entries or Routine step), Measure as presets, Unit or Currency, Current value, and a Create button that stays disabled and names what's missing.
- Delete in the detail panel's ⋯ menu for every item, last and in red. Metrics, recurring tasks, routines, steps, events, projects and areas ask first in a red confirmation with counts from the delete previews; a repeating event asks This event / This and following / All events; a step or routine that feeds a metric can't be deleted and the dialog names the metric. Projects and areas with items have Delete disabled (`has_items` added to projects).
- One-off tasks and subtasks delete behind an undo toast (6 s, Undo or Ctrl Z); a recurring occurrence offers Cancel task instead.

- Project Complete, Cancel, Archive, Reopen and Restore in the detail panel's ⋯ menu. Complete, Cancel and Archive confirm with what they do to the project's items (from the cascade preview), and the toast after them has Undo, which restores the whole batch.
- The sidebar stays docked at every window width; it no longer turns into a floating overlay below 1440 px.
- Projects can be created: the sidebar's new PROJECTS group lists active projects and its + opens New project (name, life area, start, due, notes); the area page's Add → Project opens it too. Projects gained an optional start date (migration included).

**Next**

- Undo-toast deletes for metric entries and targets, once a screen lists them.
- Card menus for Effort, Projects, Routine steps done and Wins, and Export as CSV, once their options are designed (only the Outcomes menu is).
- The remaining create forms (tasks, events, projects, routine steps), the project page and the projects overview.

## 2026-11-16

**Done**

- Finished the UI design phase: every screen is approved (`design/html_mockups/approved-*.html`, 14 screens), with the UX review fixes applied by `review_fixes.py` and `review_fixes2.py`. Removed the leftover drafts.
- Brought the docs in line with the approved designs (decision log entries dated 2026-11-16 in `project_details.md`):
  1. Calendar: Week and Month use FullCalendar's day-grid view (no time grid); Quarter and Year are a custom linear calendar. Stack table, roadmap and `CLAUDE.md` updated.
  2. Placement rule (scheduled date, else due date, else Unscheduled) and Overdue (open, past due date, listed in Today): `DOMAIN.md` sections 1 and 8, `CLAUDE.md`.
  3. Inbox stays "open tasks with no life area"; new Unscheduled view for tasks with an area but no scheduled date; Inbox hover actions and keys.
  4. Projects show as bars from start (or creation) to due date in Quarter and Year.
  5. On-the-hour 12-hour times drop ":00".
  6. Routines: full day, run (current, best, longest) and streak (one step only) in `DOMAIN.md` sections 1 and 6.
  7. Navigation: rail Home, Tasks, Calendar, Plan, Settings; the Plan sidebar with LIFE AREAS, PROJECTS, ROUTINES and Finished & archived.
  8. One destination per entity: projects open their project page, which gets a Board view; the Tasks sidebar drops PROJECTS and Archived.
  9. Routines and steps never open the detail panel; they are edited on their page.
  10. Routine page and Routines overview reads: `DOMAIN.md` section 8 (`GET /api/routines/{id}/page`, `GET /api/routines/overview`).
  11. Home reads, done count, quick add and first run: `DOMAIN.md` section 8 (`GET /api/home`).
  12. One ConfirmDialog for every cascade and delete with contents; previews return per-item rows grouped by effect: `DOMAIN.md` section 4.
  13. Settings: single-row `settings` table (added to `schema.sql`), Day ends at shifting "today", Restore from backup: `DOMAIN.md` section 8.
  14. Finished & archived: tabs, restore and reopen with undo, read-only panels and routine page, delete rules, routine restore brings back its steps: `DOMAIN.md` sections 4 and 8.
  15. Settled points: New area pop-up without "optional" or the Vision hint; area archive shows the undo toast; start date edited from the date-range chip; pending deletes hidden everywhere; browser tests for New project and project status actions.
- Roadmap updated: the new screens are placed in Phases 2–6.

- Small fixes to the built screens: the rail's Areas is now Plan (`LayoutGrid`) and Archived areas is Finished & archived; the New area pop-up lost "optional" and the Vision placeholder; archiving an area shows the undo toast (Archived “Career”); the sidebar collapses to an overlay below 1440 px again (PR #28 reverted) and the app's minimum size is 1280 × 720; the accent is neutral (primary buttons, the area Add button, the toast's Undo, checkboxes in menus and notes), with Low priority neutral in the tokens; no text below 11 px; every control has a 24 × 24 px hit area (`hit-24` utility, 24 px icon buttons, wrapped checkboxes) and a focus ring.

- The placement rule in the backend: the week board, task lists, the area page's Unscheduled tab and agenda, new-task positions and reordering use `Task.placement_date` (scheduled date, else due date). New `/api/tasks` filters: `date_from`/`date_to` (renamed), `unscheduled` (neither date), `overdue`, `status`, `with_life_area`; reorder takes `day`.

- One confirm dialog: every preview (area archive; project complete, cancel and archive; template, metric, routine and step deletes; the new `GET /api/events/{id}/delete-preview`) returns `groups` of per-item rows by effect (cancelled, ends from today, archived, deleted, kept), each with its kind, title, owner colour and its data as fields (dates, times, rule, counts, routine or owner). `features/confirming/ConfirmDialog.tsx` replaces `DeleteDialog` and the old looks of `ProjectChangeDialog` and `ArchiveAreaDialog`: 480 px, a group folds after 3 rows with "+n more", the list scrolls at 360 px with shadows, a skeleton while loading, and a footer line (restore, undo, or Can't be undone in red). An archive or status change with nothing listed applies at once with the undo toast. Confirmed deletes show a toast without Undo ("Deleted “X” · Can't be undone"); complete and cancel add "· 2 tasks cancelled".

- Action buttons are solid: the accent, or the area's 500 colour inside an area. The area page's Add split button and its "Add metric" empty-state button use the new `button--area` class (`styles/heroui-theme.css`); Restore (Finished & archived) and Try again (query errors) are solid accent. Style guide updated (Current rules and the Nov 16 Colour section).

- Browser tests (Playwright, `pnpm e2e`, a new `e2e` CI job): `frontend/e2e/projects.spec.ts` covers New project (create and open, due before start) and the project status actions (complete with Undo, cancel with Go back, reopen, archive and restore) against a real API on a fresh temporary database (`e2e/start-api.mjs`, ports 8100 and 5180).

- The sidebar is docked and shown by default at every window width again; it no longer floats as an overlay below 1440 px (the overlay from PR #31 is removed). Hiding with Ctrl B or the hide button and resizing still work. Style guide updated (Current rules and the Nov 16 Components section).

- Settings backend: the single-row `settings` table (model `AppSettings`, migration), `GET /api/settings` (creates the defaults on first read) and `PATCH /api/settings`. `app.clock.today()` and `clock.local_date()` apply `day_ends_at`: every request reads the stored hour first, so Home, rollover, routine logs, completed dates and streaks all follow it.

- Applied the settings migration to the real database (backup kept as `backend/data/life_os.before-settings.db`).

- Tasks group, first part: the rail's Tasks opens it, with its sidebar (ALL, Inbox, Today, Unscheduled, Next 7 days, Routines; Completed and Cancelled at the bottom; open-task counts) and the All, Today, Unscheduled, Completed and Cancelled boards. Priority | Area switch, columns one fifth of the board wide, collapsible subgroups, Today's red Overdue subgroup, project cards leading their subgroup, and task cards (area checkbox, flags for High and Medium, repeat, notes, rollovers, due date and time, project, subtask toggle with checkable subtasks). Checking off shows the undo toast; clicking a card opens the detail panel. Browser tests in `frontend/e2e/tasks.spec.ts`.

- Action buttons are never black: primary buttons (the accent) are brand 700 again, matching the approved mock-ups; inside an area they stay the area's 500 colour. Token, theme comment and style guide (doc and `design/STYLE_GUIDE.md`) updated.

- Inbox (`/tasks/inbox`): open tasks with no life area, oldest first, beside a container that files them, with Areas | Calendar | Priority (remembered). Drag a card onto an area or a project, a day in the month grid, or a priority; or use the card's hover actions (Area ▾ with each area's active projects, Today, Date with the date field and Today / Tomorrow / Next week) or the keys `A`, `T`, `D`. Every filing shows the undo toast (Moved “X” · Career, Scheduled “X” · Today, Set “X” · High priority). `PATCH /api/tasks/{id}` now records its changes (all but notes) under an undo batch and returns `TaskChange`, like `/move`. Browser tests in `frontend/e2e/inbox.spec.ts`.

- Next 7 days (`/tasks/next-7-days`): No date plus today and the six days after it. Each day lists its routines (progress ring, done / total, steps with round checkboxes in the area colour; today's unfinished routines start open, and days that haven't come can't be checked), then events (the area tint, "All day", "11 AM – 12:30 PM", or "From 6 PM" / "Until 3 PM" for a multi-day event), project due dates and tasks, with done tasks last; Today starts with the red Overdue subgroup. Drag a task inside a day to reorder it (`POST /api/tasks/reorder`), or to another day to schedule it there, with the undo toast (Scheduled “X” · Tomorrow); the slot and the +1 counter follow the pointer. New `GET /api/days?start&count` (default today, 7 days) places tasks as the week board does; the Tasks group now loads it instead of `/api/week`, so rollover and recurring tasks cover the whole rolling range. Browser tests in `frontend/e2e/next7.spec.ts`.

- Routines board (`/tasks/routines`): one column per routine, in routine order, with today's progress ring, the done / due-today counter and the schedule as the data line ("Daily", "Sundays"; "· Paused since Nov 10" when paused). Each step is a card with a round checkbox in its area colour (checks today off; grey and disabled when not due today), the title, its next due day when that isn't today ("Sun, Nov 22"), the last seven days as squares (done, skipped, missed, today, paused, not due, blank before the step started) and the done count ("6/7"). New `GET /api/routines/history?end&count` (default the last 7 days; 1–371) gives every active routine and step with a state per day and the next due day, ready for the routine page and the Routines overview. The sidebar's Routines row is now a link. Browser tests in `frontend/e2e/routines.spec.ts`.

- Filter-and-sort menu on the Tasks boards (`features/tasks/FilterMenu.tsx`, rules in `filters.ts`): the header's sliders icon, with an accent dot while filters hide something, opens Subgroup and Sort by, then PRIORITY, LIFE AREAS and SHOW checkboxes and Clear filters. All, Today and Unscheduled subgroup by Area or None (Priority group) or Project, Priority or None (Area group) and sort by Manual, Priority, Date, Due date or Created; hidden priorities and areas take their columns with them; Show completed / cancelled lists finished tasks last. Next 7 days adds Area or Priority subgroups and Show events, routine steps, project due dates, completed and cancelled. The Inbox sorts by Created, Priority or Due date and filters by priority; Completed and Cancelled filter by priority and area. Choices are remembered per view; "No tasks match the filters." with Clear filters when they hide everything. Browser tests in `frontend/e2e/filters.spec.ts`.

- Fixed Undo after dragging a task to a day that already has tasks in Next 7 days: the reorder that follows the move changed `sort_order`, and Undo refused with 409. Undo now ignores later position changes and still restores the old position.

- New task and the pickers (`features/tasks/NewTaskModal.tsx`, rules in `newTask.ts`; shared pickers in `features/pickers/`). New task (brand 700) on All, Today, Unscheduled, Inbox and Next 7 days, and in "No tasks yet."; the column + (always shown) and the subgroup + (on hover) open it pre-filled with their priority, area, project or day (Today also schedules it today). The pop-up has Title, then the Owner (search, Inbox, areas with their projects), Section (when the project has sections), Priority (flags, Do / Schedule / Delegate / Eliminate), Scheduled, Due and Repeat chips, and Add subtask rows; Enter creates, Esc cancels. The date picker types dates ("fri", "nov 20", "+3d") with the match as one row and outlined on the grid, has Today / Tomorrow / Next week icon buttons and the month, and now also serves the detail panel's due and scheduled chips. Repeat offers the presets from the task's date and Custom (every n days/weeks/months/years, weekdays, from schedule or completion, ends never / on a date / after n times). A repeat rule creates a recurring task (`POST /api/task-templates`). No backend changes. Browser tests in `frontend/e2e/new-task.spec.ts`.

- `Ctrl N` quick add (`features/tasks/newTaskShortcut.ts`): Ctrl N (⌘ N) opens New task on every screen, even while typing, and `N` on its own does too outside a text field, since browser tabs keep Ctrl N for a new window. It opens with what the page's New task button would (Today schedules today; elsewhere a blank task, which lands in the Inbox), and waits while another pop-up, picker or menu is open. Browser test in `frontend/e2e/new-task.spec.ts`.

- Calendar Week and Month (`/calendar`, `features/calendar/`): the rail's Calendar opens it. FullCalendar 7's day grid, Monday first: bars across the top for events over several days or all day ("since Nov 7" where the week starts mid-bar, "Fri 6 PM – Sun 3 PM" for timed ones), then each day's timed events, routines (Week: ring, name, done / total; Month: one ring beside the date), project due dates and tasks (checkbox with the undo toast, subtasks toggle); past events in the lighter tint. Month ends a full day with "+n more", which opens the day popover. The sidebar is the filter menu: PANEL (Agenda, Inbox with its count), LIFE AREAS and No area, SHOW (Events, Tasks, Routine steps, Project due dates, Completed, Cancelled, Weekends) and PRIORITY, remembered. The header has Week | Month (Quarter and Year disabled until Phase 4), ‹ the range › (it opens the period picker: This week and a month grid, or a year of months) and Today when today is out of view. The Agenda lists what the grid shows by day, opening at today ("Nothing matches the filters." with Clear filters); the Inbox panel lists open tasks with no scheduled date or no due date (Scheduled | Due). Drag a task to another day, a one-off event to other dates, a bar's end to resize it, or an Inbox row onto a day, each with the undo toast; a routine opens its steps to check off; clicking a day offers New task on that day. New `POST /api/events/{id}/reschedule` (one-off events, recorded for undo). Browser tests in `frontend/e2e/calendar.spec.ts`.

- Shared pickers in the detail panel's breadcrumb and the Inbox: the area and project in the breadcrumb open the owner picker, and the section (shown when the item's project has sections, as "No section" when it has none) opens the section picker, for tasks, recurring tasks, events, metrics and routine steps. Each move uses the item's `/move` and shows the change toast (Moved “X” · Career), with Undo for tasks, events and metrics. The Inbox's Date hover action (and `D`) now opens the shared date picker. No backend changes. Browser tests in `frontend/e2e/panel-owner.spec.ts` and `frontend/e2e/inbox.spec.ts`.

- New event (`features/events/NewEventModal.tsx`, rules in `newEvent.ts`): the 480 px pop-up from the approved mock-up, with Name, Owner (an area or project; events have no Inbox, so Create waits for one), All day beside its switch, Starts → Ends (each date over its time), Repeat and Location. It opens from the Calendar's add menu on the clicked day, the Calendar's "Nothing created yet" state ("No events or tasks yet." and New event, shown when there are no events or tasks at all), and an area's Add menu with that area (whose Task item now opens New task too). It starts at the next whole hour for an hour; moving the start moves the end with it; the time list drops in 15-minute steps, aligned to the field's right edge, and end times on the start's day show their duration ("3:30 PM · 1 h 30 m"). Dates use the shared date picker, Repeat the shared repeat picker (from the schedule only; "After n times" becomes the repeat end date). The pickers gained `PopoverField` (a form field that opens a picker) and `RepeatField`. No backend changes. Browser tests in `frontend/e2e/new-event.spec.ts`.

- Dragging a repeating event on the Calendar: an occurrence (not a cancelled one) can now be dragged to other days, or its bar's end resized, like a one-off event. Only that occurrence moves ("this one"), through `POST /api/events/{id}/occurrences/{day}/edit`, with the undo toast. Changing one occurrence is now recorded for undo (all but its notes): `status_changes` accepts `event_exception` rows (migration `e5f6a7b8c9d0`), and an exception the change created is removed again on Undo if it is unchanged since. The edit now returns `EventChange` (`batch_id` is null for series edits). Browser test in `frontend/e2e/calendar.spec.ts`.

- Fixed a flaky browser test: `e2e/next7.spec.ts` "reorders the day" listed every task in Tomorrow whose title matched "Water the plants" or "Clean the oven", so tasks left by earlier runs in the shared test database (`--repeat-each`) broke it. It now checks only its own two tasks. Test change only.

## 2026-11-17

**Done**

- Applied migration `e5f6a7b8c9d0` (event exceptions for undo) to the real database (backup kept in the session scratchpad).

- Moving a recurring task or a routine step is now recorded for undo: `POST /api/task-templates/{id}/move` returns `TaskTemplateChange` (template and `batch_id`) and `POST /api/routine-steps/{id}/move` returns `RoutineStepChange`, both null when nothing changed. The detail panel's breadcrumb toast now offers Undo for them too. Tests in `test_task_templates.py` and `test_routines.py`; browser test in `frontend/e2e/panel-owner.spec.ts`.

- Fixed New project's footer going off screen when there are many life areas (the chips wrap with no limit): the pop-up now uses HeroUI's `scroll="inside"`, so it stays within the window and its body scrolls. Found when the new browser test added two areas and `projects.spec.ts` timed out clicking Create project.

- Cancelling one occurrence of a repeating event (`POST /api/events/{id}/occurrences/{day}/cancel` with scope "this") is now recorded for undo and returns a `batch_id`: undo removes the exception the cancel created, or clears `is_cancelled` on one that held other one-off changes. No screen cancels a single occurrence yet (Delete → This event still cancels it without undo, as deletes aren't undoable). Tests in `test_events.py`.

- Every other pop-up (New task, New event, New area / Edit area, Reorder areas, New metric) now uses `scroll="inside"` too, so none can push its footer off a short window. New task and New event pick the owner from a popover, so they don't grow with the number of areas, but Reorder areas lists every area and New metric every routine step. Browser test in `new-task.spec.ts` (240px-tall window).

- Routine page, first part (`/areas/routines/:id`; `features/routines/RoutinePage.tsx`, rules in `routine.ts`). New `GET /api/routines/{id}/page?period&date` (`services/routine_page.py`): totals over the period and the one before, the current run and the period's best run with their dates, one point per day, week or month for the tiles, and each active step's state on every day with its done and missed counts, next due day and the metric it feeds. The page has the header (today's ring or a pause icon, the name, Paused since, the schedule chip, the steps' area tags, the period switch), five tiles with small lines (Completion rate, Full days, Current run, Missed, Skipped), the Steps heatmap (All steps, one row per step with its project and metric, the routine key; a week per square in the Year view), Completion by step, Schedule history (only once there was a second schedule or a pause) and the Day card (today, or the day clicked in the heatmap: check off, Skip on hover, Skip day, Resume while paused). The Plan sidebar gains ROUTINES with each routine's ring. Routine names on the area page and the Routines board open the page. Tests in `test_routine_page.py` (9) and `routine.test.ts`; browser tests in `frontend/e2e/routine-page.spec.ts`.

- Checking off and skipping routine steps can be undone (migration `f6a7b8c9d0e1`: `status_changes` records `routine_log` rows). The check-off and Skip day endpoints return a `batch_id` (`RoutineStepDayChange`, `RoutineDayChange`). On the routine page, clicking a step's square opens its popover (Done / Skipped / To do, or Missed for a past day), and skipping a step or a day shows the "Skipped “Read” today" or "Skipped day · Tue, Nov 17" toast with Undo. `AnchoredPopover` moved to `components/`. Tests in `test_routines.py` (7 new); browser test in `routine-page.spec.ts`.

- Applied migration `f6a7b8c9d0e1` to the real database (backup kept in the session scratchpad).

- Routine page header (`features/routines/RoutineHeader.tsx`): click the name to rename it in place (Enter or leaving saves, Esc puts it back); the schedule chip opens the Repeat picker (no "Does not repeat", no Ends), then Change schedule? asks From a date (default tomorrow; "Keeps 40 past days as they were") or All days ("Changes which of 40 past days were due · 6 Sundays no longer due"), and a routine with no past yet changes at once. The ⋯ menu has Skip today (with the Skipped day toast and Undo), Pause or Resume, Archive (toast with Undo) or Restore for an archived routine, and Delete (its preview dialog, then back to `/areas`; disabled with a hint while a step feeds a metric). Rules in `routine.ts` (`ruleDueOn`, `scheduleImpact`) with tests in `routine.test.ts`; browser test in `routine-page.spec.ts`. `PanelMenu` and `metricNames` are exported for it, `matches` in `pickers/repeat.ts` too, and `ConfirmDialog` has a `plain` tone with no footer line.

- Routine page, steps (frontend only; the API already had every step endpoint). Add step in the header (and in the empty Steps card) opens New step (`NewStepModal.tsx`): Title, the routine, the owner (the last step's to start with; a dashed "Owner" chip when there is none, since steps are never in the Inbox) and Starts today, which the date picker can change. Each step's heatmap label edits in place (`EditableStepLabel.tsx`): click the title to rename it (Enter saves, Esc puts it back), and while the row is being edited its owner chip moves the step (toast with Undo) and its Feeds chip opens the metric it feeds in the detail panel, or New metric set to count this step. A click outside the row finishes. The row's ⋯ (shown on hover; opening it also starts editing) has Pause or Resume step, Archive step (toast with Undo) and Delete step (its preview dialog; disabled with a hint while the step feeds a metric). The Notes card sits under the Day card (`NotesEditor` has a `card` variant; no floating toolbar there, Markdown shortcuts and the `/` menu work). The stopgap routine and step detail panels are gone; step titles on the area page open the routine page. `OwnerChip` shows the dashed chip when `allowInbox` is off and nothing is picked; `PanelMenu` takes a label, placement and `onOpenChange`; `NewMetricModal` takes a `stepId`. Fixed in passing: editing a title again while its rename was still saving started from the old title, and finishing put it back (the routine name had the same bug). Browser tests in `routine-page.spec.ts` (3 new); the delete-step dialog test now renders the dialog directly.

- New routine and routine order. The ROUTINES heading in the Plan sidebar now opens `/areas/routines` and has a + for New routine (`features/routines/NewRoutineModal.tsx`, rules in `newRoutine.ts`): Name, the Repeat chip (Every day to start; no "Does not repeat" or end), Starts today, the steps (title and owner chip, dragged into order by their grip, removed on hover; each new step starts owned like the one before, the first with the dashed "Owner" chip), Add step, and the routine's sidebar row as a preview. Create routine is disabled until there is a name and every step has an owner, saying which on hover; it opens the new routine's page. With no routines, `/areas/routines` shows "Set up your first routine" with New routine and the Morning routine, Evening routine, Weekly reset and Workout chips; otherwise a plain list until the Routines overview replaces it. Routines in the sidebar are dragged into a new order (the row lifts, a dashed spot shows where it lands), saved with the new `POST /api/routines/reorder`. `POST /api/routines` now takes `steps` and creates them with the routine in one transaction. Tests in `test_routines.py` (5 new) and `newRoutine.test.ts`; browser tests in `frontend/e2e/new-routine.spec.ts`. Two unit tests now find the undo toast by its text, as dnd-kit adds its own status region.

- `Ctrl K` command palette and keyboard shortcuts (`features/commands/`). New `GET /api/search?q&limit` (`services/search.py`): life areas, projects, routines and tasks whose title contains the query (case-insensitive; `%` and `_` match literally), up to `limit` (default 5, max 20) of each kind in that order; titles starting with the query first, then a word starting with it, then the app's own order (active projects and open tasks before finished ones). Archived items and cancelled tasks are left out. `Ctrl K` (⌘ K) opens the palette on every screen, even while typing, and closes it again; it waits while another pop-up or menu is open. The palette is a 560 px pop-up near the top (12 px radius, overlay shadow, 32% backdrop): a search field with Esc, then rows under label headings (COMMANDS, LIFE AREAS, PROJECTS, ROUTINES, TASKS), each with the item's own marker (area square, folder in the area colour, repeat icon, task checkbox), the title and a data line ("Health · Run a marathon", "Inbox", "Done"), and commands with their keys. Empty, it lists the commands: New task, New event, Go to Home / Today / Inbox / Next 7 days / All tasks / Unscheduled / Calendar / Plan / Projects / Routines / Finished & archived / Completed / Cancelled / Settings, Show or hide the sidebar and Keyboard shortcuts. Typing searches 120 ms after the last key; found items come first, unless a command matches from its first letter ("inb"). ↑ ↓ (Home, End) move, Enter or a click opens: an area, project or routine its page, a task the detail panel. "No matches." when nothing does. `?` (outside text fields) opens Keyboard shortcuts, listing Everywhere (Ctrl K, Ctrl N or N, Ctrl B, Ctrl Z, Esc, ?), Calendar and Inbox card keys. The Calendar takes 1–4 (Week / Month / Quarter / Year), T (today) and ← → (previous or next period) outside text fields and pop-ups; arrows leave the view switch and other arrow widgets alone. The shortcut checks shared by Ctrl B, Ctrl N, Ctrl Z and these moved to `src/keyboard.ts`. Tests in `test_search.py` (9), `commands.test.ts` (12) and `CommandPalette.test.tsx` (7); browser tests in `frontend/e2e/shortcuts.spec.ts` (3).

**Next** (code, one branch and PR each, in this order)

- Phase 6: right-click on any row, card, bar or heatmap square opens that item's ⋯ menu.
- Phase 6: FastAPI serves the built frontend, and `just` commands (one command runs the app).
- Phase 6: 1–2 weeks of daily use, with `docs/FEEDBACK.md`.

## 2026-11-18

**Done**

- Right-click menus (frontend only; `features/item-menu/`). Right-clicking any row, card, bar or heatmap square opens that item's ⋯ menu at the pointer, with the same items as its ⋯ button: tasks, recurring tasks, events and metrics get the detail panel's (Complete or Mark not done, Archive, Cancel or Delete; Delete), areas and projects their page header's (Edit, status, Archive or Restore, Delete), routines the routine page's (Skip today, Pause or Resume, Archive or Restore, Delete) and routine steps their heatmap row's (Pause or Resume, Archive, Delete). Each item's actions and dialogs now come from one hook (`entityActions.tsx`, `routineActions.tsx`) that the detail panel, the routine header, the step labels and the right-click menu all use. One listener (`ItemMenuHost`, in `AppLayout`) finds the item from a `data-item-menu` attribute (`itemMenuProps`): every `PanelLink` carries it, so every card and row that opens the panel has it, and a control over a stretched row (a card's checkbox) finds the row's link. The rest are marked by hand: the Plan sidebar's areas, projects and routines; Projects overview rows, cards and timeline bars; the area page's Timeline lanes and routine heatmap rows; Routines overview and routine page heatmap rows (label or any square), the Day card, Pick up, Tasks › Routines, Next 7 days and Calendar routines, Home's step rows, and the Life areas overview's per-area rows, Effort segments and Wins. Rows that hold their own ⋯ actions (Finished & archived, Home's routine headers) open that menu (`useRowContextMenu`). Text fields and unmarked places keep the browser's menu; Shift F10 and the menu key open it under the focused item (added to the `?` list); a right-click doesn't count as clicking away from the detail panel. The panel's Complete, Archive and Cancel task now show the change toast with Undo, as the cards do. No mock-up draws it, so it is flagged for review in the PR. Tests in `ItemMenuHost.test.tsx` (4); browser tests in `frontend/e2e/context-menus.spec.ts` (3).

- One command runs the app (`backend/app/frontend.py`, `justfile`). `just app` builds the frontend, applies migrations and starts the API on http://127.0.0.1:8000, which now serves `frontend/dist` too: a catch-all GET/HEAD route, added last, returns a file from `dist`, else `index.html` for app paths, while anything under `/api` stays a JSON 404 and a wrong method on an API route stays a 405. Hashed `assets/` files are cached for a year, `index.html` is `no-cache`, a missing file is a 404 rather than the page, and paths can't leave `dist`. The folder is the `LIFE_OS_FRONTEND_DIST` setting. Other `just` commands: `serve` (last build, no rebuild), `dev` (API with reload plus Vite), `install`, `build`, `migrate`, `fmt`, `typecheck`, `test`, `e2e`, `check` (everything before a PR) and `api` (regenerate the client). Tests in `backend/tests/test_frontend.py` (17). Checked by hand: `just app 8200` on a scratch database served `/settings` and `/home` in a browser with no errors. No API change, so no client regeneration.

- Added `docs/FEEDBACK.md` for the daily-use period: one-line notes by date (`bug`, `friction` or `idea`, the screen, and a severity), and a triage table linking each note to its `fix/` or `feat/` branch and PR. It starts with the two designs flagged for review: the right-click menu (#70) and the `Ctrl K` palette (#69).

**Next**

- Phase 6: 1–2 weeks of daily use with `just app`, writing notes in `docs/FEEDBACK.md`; then one `fix/` or `feat/` branch per triaged note, blockers first.

## 2026-11-19

**Done**

- Triaged the first daily-use notes into `docs/FEEDBACK.md` (#3–#10).
- The Inbox is everything still to sort (FEEDBACK #9): open tasks with no life area, plus one-off tasks with no scheduled date or no priority; recurring occurrences only when they have no area. One rule per side: `in_inbox()` in `services/task_rules.py` (used by `GET /api/tasks?inbox=true` and Home's Needs a push count) and `needsSorting` in `features/tasks/board.ts` (the Inbox page and the Tasks sidebar count). `inbox` can be combined with the area and project filters now. Inbox cards show their area colour and project, and the Inbox's filter menu has the Life areas filter. DOMAIN.md, the decision log and STYLE_GUIDE.md ("Update: Inbox (Nov 19)") record the new rule. Tests in `test_tasks.py` (2 new), `inbox.test.ts` and `board.test.ts`.
- Date fields in New project and New metric use the shared Monday-first date picker instead of the browser's (FEEDBACK #5): `DatePickerField` in `features/pickers/DatePicker.tsx`, also used by New event. `PopoverField` takes `isInvalid`.
- `just serve` (and so `just app`) no longer prints "recipe `serve` failed … exit code 1" when you quit with Ctrl C (FEEDBACK #10).

**Next**

- The other open notes in `docs/FEEDBACK.md`: metrics (#3 archive, #6 add a log, #7 edit every field), #8 ask before discarding a pop-up's edits, #4 drag areas and projects in the Plan sidebar.

## 2026-11-26

**Done**

- Fixed dark theme gaps across the frontend (`FEEDBACK.md` #12):
  - Added `color-scheme: dark;` under `[data-theme="dark"]` in `frontend/src/styles/heroui-theme.css`.
  - Replaced hardcoded light/primitive colors (`bg-white`, `bg-neutral-*`, `hover:bg-neutral-*`, `border-neutral-*`, `--color-neutral-50/100/200/300/600/900`, `--color-brand-50/100/200`, `text-brand-700`) with semantic theme tokens (`--bg-hover`, `--bg-pressed`, `--border-default`, `--border-strong`, `--text-primary`, `--text-secondary`, `--accent-subtle`, `--accent-soft`, `--accent-text`, `--switch-active-bg`, `--switch-active-text`, `--counter-bg`, `--checkbox-neutral-done`) across `NewRoutineModal.tsx`, `NewTaskModal.tsx`, `NewMetricModal.tsx`, `ConfirmDialog.tsx`, `deleteDialogs.tsx`, `CommandPalette.tsx`, `ArchivePage.tsx`, `AreasOverviewPage.tsx`, `TasksAndAgenda.tsx`, `MetricChart.tsx`, `RoutineHeader.tsx`, `RestoreDialog.tsx`, `InboxPage.tsx`, `chips.tsx`, `DatePicker.tsx`, `EntityCheckbox.tsx`, `RoutinesPage.tsx`, and `CalendarHeader.tsx`.
- Added section deletion on the Project Board (`FEEDBACK.md` #11): section columns in `frontend/src/features/projects/ProjectBoard.tsx` now have a `⋯` menu with **Delete section**, backed by `ConfirmDialog` and `deleteSectionMutation` (moving any tasks in the section to **No section**).
- Verified with `pnpm typecheck`, `pnpm format`, `pnpm test` (42 files, 318 tests), and `pnpm build`.

**Next**

- Continue daily use with `just app` and triage any remaining items in `docs/FEEDBACK.md` (#1, #2).
