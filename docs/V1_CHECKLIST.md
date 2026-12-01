# Life OS — v1 Launch Checklist

This is the single active roadmap for getting Life OS ready to launch commercially as a browser-based web app (\$0 upfront cost, works on Windows, Mac, and Linux on Day 1, and ready for iOS/Android later).

---

## Stage 1 — Lock In What’s Included & Clean Up
- [x] **One single plan:** Keep just one clear checklist (`docs/V1_CHECKLIST.md`) so you always know where you are.
- [x] **Save & tidy up current work:** Finish up the Blocks timer work and clean up old draft branches so everything is in one place.
- [x] **Decide what’s in v1:**
  - **Core features:** Home, Life Areas, Projects (standalone or in an Area, 1-level Sub-projects, Sections, opt-in Project Metrics), Tasks & Recurring Tasks (binary Subtasks, per-task rollover), Events (optional Area), Inbox (`Unfiled` + `Needs details` drag-and-drop organize tab), Calendar (Week, Month, Linear Quarter/Year), Table View, Interactive Timeline View, Tags, Attachments (Cloudflare R2), Smart Typing on titles, Expanded Keyboard Shortcuts, Quick Search (`Ctrl K`), Settings, and 30-day Trash (cascade delete or unlink children).
  - **Optional modules (toggleable; Free vs. Pro decided later):** Routines & Streaks (optional step owner), Blocks & Focus Timer, Metrics & Goals.
  - **Cut / Save for later (v1.1+):** Non-recurring Task Templates, Local disk backups, iPhone/Android apps, Multi-select bulk actions, Start Routine in Block Timer, Neglected Area activity summary, Reusable Project section templates, Plugins, AI assistant, and 2-way Google Calendar editing.

---

## Stage 2 — Make the App Feel Clean, Calm & Polished
- [x] **New UI Shell — Option A (Unified Single Sidebar + Calm Canvas):** *(Slice 2A.1; hiding empty metadata chips is finished with the card declutter in 2A.4)*
  - Replace the Icon Rail + Secondary Sidebar with **one collapsible 240px sidebar** (`Home`, `Inbox`, `Today`, `Calendar`, `Tasks`, `Areas & Projects`, optional `Modules`, footer `Trash` & `Settings`) and a slide-over Detail Panel.
  - **One canonical Project URL** (`/projects/:id`) with a view switcher (`Overview | List | Board | Table | Timeline`), eliminating duplicate `/areas/projects/:id` vs `/tasks/projects/:id` routes.
  - **Progressive disclosure (anti-overwhelm):** Optional modules (`Routines`, `Blocks`, `Metrics`) are opt-in during onboarding/Settings and hidden everywhere when off; single `+ New` capture flow; hide empty metadata chips and redundant Area/Project badges; replace heavy `BlockRunnerBar` with a compact **Floating Focus Pill**.
- [ ] **Screen-by-Screen Declutter:** *(2A.4 done: Tasks List/Board/Table switch, compact rows with inline editing, keyboard triage, filter pills, check-off settle; Calendar D/W/M/Q/Y, smart scroll start, drag time readout; single-column Settings. Left for later slices: Inbox tabs (2B.2), Calendar slot-drag quick-create popover, Metrics (2B.4); Trash view done in 4.2, Routines/Blocks polish (2B.4))*
  - **Home:** Daily Briefing layout (Today's Agenda with Overdue banner + Scratchpad + Mini Calendar + enabled module cards only); quiet 1px hairline dividers.
  - **Inbox:** Two tabs — `Unfiled` (Tasks & Events with no Area/Project) and `Needs details` (drag-and-drop triage for missing dates/priority).
  - **Tasks:** Unified view switcher (`List | Board | Table`); compact 36–40px single-line List rows with hover quick-actions and inline editing; separate View options from Data filters (including a quiet `No Area` filter); show inline active filter pills (`Priority: High ×`, `Clear all`); progressive-disclosure dates (show one primary `Date`/`scheduled_date` by default, tuck `Due date` behind `+ Add property`/Deadline chip; distinct calendar vs. flag icons; Calendar/Today drag always updates `scheduled_date`); optional lightweight `estimate_minutes` chip (`15m`, `30m`, `1h`) summed in Today's header and used as default Calendar drag length; "Promote to Project" on Task `⋯` menu (converts subtasks to tasks); "Skip next" & "Pause until [date]" on recurring tasks.
  - **Calendar:** Soft tinted left-border bars (3px Area border + 8–10% tint) for timed entries; 8px Area color dots; single-click preview popover + title/double-click to open Detail Panel; anchored quick-create popover on slot drag (`Title` + `Event | Task` + `Enter`, optional Area); live time-range readout while dragging/resizing; auto-scroll Timed view to ~7 AM / 1h before now; scrollable Week all-day header after ~3 rows; styled `+N more` Month overflow popover; `T` / `←` / `→` / `D` / `W` / `M` / `Y` shortcuts.
  - **Areas & Projects:** Clickable breadcrumbs (`Area / Project / Sub-project`); compact Project header (`Status pill` + View Switcher); `No Area` filter on Projects; parent Project progress includes sub-projects by default with an `Include sub-projects` toggle in view options; Sub-projects & opt-in Metrics tucked cleanly so they don't push tasks down.
  - **Routines & Blocks (Optional Modules):** Allow unowned Routine Steps; calm day-view cards with a subtle `Yesterday` toggle on Home/Today for quick backfill; unified `Blocks | Steps | Durations` split view; ad-hoc "Start Focus (25m)" from any Task `⋯` menu / `Ctrl K` into the Floating Focus Pill (with Pause/Resume and `+5m`/`+15m`); `Move N unfinished to Today` action on ended Blocks.
  - **Metrics & Goals (Optional Module):**
    - *Elevated Logs:* `Ctrl K` quick-log, opt-in "Show in Log today" on Home (even without daily/weekly targets) with quick note/backfill, and an inline-editable log history feed alongside charts.
    - *More Sources & Aggregations:* Add derived internal sources (`block_time` from Block timer, `task_count` from completed Tasks/Templates, `routine`, `event_time`), allow switching source later, and add `count` aggregation.
    - *Units & Formats:* Fix duration input ambiguity (prevent bare `30` from silently logging 30 hours), offer value conversion when changing units, expand presets (`steps`, `kcal`, `ml/L`, `/10` rating), and support full ISO currency selection.
    - *Targets:* Add `quarter`/`year` periods, range (`between X and Y`) targets, treat empty `lower` periods as `0` (met, not missed), add `start_value` baseline on `reach_by`, and support pausing targets.
  - **Settings:** Single centered column, quiet dividers, Modules toggle section, Theme, Timezone/Day-end/Week-start.
  - **Trash View:** Searchable list showing `Expires in X days`, 1-click **Restore** (with missing-parent prompt if needed), **Delete forever**, and **Empty trash**.
  - **Resilience, Tab Title & A11y:** Route Error Boundaries (calm fallback card, never a white screen), non-blocking `Offline` / `Reconnecting…` pill, dynamic `<title>` per route (including live `14:32 · Focus · Life OS` when Block Timer runs), and A11y baseline (`app-focus-ring`, `aria-label` on icon buttons, `aria-live` on Undo toasts, WCAG AA in Light/Dark).
- [ ] **Consistent Modals, Side Panels & Menus:** *(2A.3 done: panel header + Copy link, task property grid, Notes status/links, 3-group menus with submenus, Ctrl+Enter, date presets. Left: property grids for non-task panels, attachments (2B.3), shortcut hints once keyboard triage lands (2A.4))*
  - **Standardized Modals:** Quick-capture first (auto-focused Title with Smart Typing + compact chip row below), consistent 52px header/footer, `Esc`/`Ctrl+Enter`, focus trapping, unsaved-changes guard, and action-specific confirm buttons (including Two-option Delete Modal: Cascade to 30-day Trash vs. Unlink children).
  - **Standardized Slide-Over Detail Panel:** Default `420px` width (resizable `360–600px`, persisted), sticky `52px` header (`Breadcrumb`, `Copy link`, `⋯`, `×`), editable title, **2-column property grid** (hide empty optional fields behind `+ Add property` / hover), borderless auto-growing Markdown Notes (floating selection toolbar / `/` shortcuts, quiet `Saved` / `Unsaved — Retry` indicator), inline `+ Add subtask` (`Enter` chains next), and drag-and-drop Attachments.
  - **Consistent Menus (`⋯` & Right-Click):** Identical 3-group order everywhere (Primary edits → State changes → Divider → Destructive in `--danger-text`) with right-aligned keyboard shortcut hints. Right-click works on all entities (sidebar items, tasks, calendar entries, board sections, subtasks) with quick-triage submenus (`Priority ▸`, `Schedule ▸`, `Move to… ▸`), viewport-edge flipping, and preserves native browser right-click inside text inputs/Notes.
  - **Date Picker & Feedback:** Quick presets (`Today`, `Tomorrow`, `Next Mon`, `No date`) at top of every DatePicker; layout-matched loading skeletons; clear Undo toasts (max 2–3 stacked); inline field validation errors (no silent no-ops or raw `422` toasts); calm 1-line Empty States.
  - **Item & Metric Cards:** Cap Task/Event cards to 1 quiet footer metadata row (hidden when empty, with separate tiny muted icons for Notes and Attachments when present), `1px` border at rest, inline `+ Add task` at bottom of Board columns; Metric cards show hero `tabular-nums` value + trend delta + Target progress bar + inline `+ Log` input + clean hover-only sparklines.
  - **Command Palette & Narrow Windows:** `Ctrl K` combines instant Full-Text Search (with recent items) and `>` quick commands; auto-collapse sidebar when Detail Panel opens on narrower laptop/split-screen widths (`1024–1280px`).
- [ ] **Design System, Icons & Color Polish:**
  - Consolidate onto shared UI primitives (`Button`, `IconButton`, `Modal`, `Popover`, `ContextMenu`, `PropertyRow`, `EmptyState`, `Skeleton`, `Badge`); lock 4px spacing scale, 3 border radii (`6/10/12px`), 5 semantic text roles (≥ 11px), and `tabular-nums` on dates/times/counts/timers.
  - **Icons:** Single **Lucide** family (`1.75–2px` stroke), 3 standard sizes (`14px` meta, `16px` nav/menus/buttons, `18–20px` headers), one consistent icon per entity (`Area` = 8px dot only), muted `--text-muted` at rest.
  - **Colors (90/10 Neutral Canvas):** Quiet neutrals + muted hairline dividers; expand Life Area palette from 6 to **15 curated muted tokens** (tuned for Light/Dark WCAG AA); tame dark-mode Area tints (`10–14%` bg, `25–30%` border); distinguish Priority via icon shape + subtle color so it doesn't collide with Area colors; restrained status colors (`Active`, `On Hold`, `Done`, `Cancelled`).
- [x] **Simplify Domain & Status Options:** *(4.2: statuses, optional owners, rollover rules and Pause until in the API and data; the Roll over / Pause until / estimate controls in the UI come with 2B.3–2B.4.)*
  - Drop `archived_at` on Tasks & Projects; add `on_hold` to Projects; keep Subtasks binary (`todo`/`done`).
  - Optional owners on Projects (standalone allowed), Events, and Routine Steps; per-recurring-task "Roll over if missed" switch (clear time on timed one-off rollover).
- [ ] **Hover, Drag-and-Drop, Fluidity & Animations:**
  - Subtle `100–120ms` hover tints (no 1px border jitter; reveal secondary row actions on hover on desktop, keep visible `⋯` on touch devices); tactile button/chip press (`active:scale-[0.98]`), sliding active pill on `SegmentSwitch`, and smooth progress-ring/bar fills.
  - Inline-first editing on List/Table rows (click date/priority pills in-place, double-click title to rename, inline `+ Add task` at bottom of lists/sections); brief check-off settle (~180ms checkbox spring + strikethrough before moving) and `150ms` expand/collapse on sidebar trees & sections.
  - Keyboard-first list navigation (`↑`/`↓` or `J`/`K` row focus, `Space` to complete, `Enter` to open Detail Panel, single-key `P`/`D`/`M` triage).
  - Crisp DnD feedback: `5–6px` activation guard, slight lift (`scale(1.01)` + soft shadow + `0.95` opacity), `2px` brand insertion line for reorders, dashed brand outline for cross-column/calendar drops, shake + toast on forbidden drops.
  - Fast, purposeful timings (`120–150ms` popovers, `160–180ms` panels/modals with `cubic-bezier(0.16, 1, 0.3, 1)`), respecting `prefers-reduced-motion`.
- [x] **Responsive Layout (Desktop → Split-Screen → Mobile Web):** *(Slice 2A.2; Tasks' List default on mobile lands with the List view in 2A.4)*
  - **Wide Desktop (`≥ 1280px`):** Full 240px Sidebar + Main Canvas + optional 420px Detail Panel.
  - **Laptop / Split-Screen (`768px – 1279px`):** Sidebar collapses to a drawer (or auto-collapses when Detail Panel opens); Detail Panel overlays cleanly; Home reflows 3 → 2 columns; Calendar's right panel defaults to collapsed.
  - **Mobile Web (`< 768px`):** Compact top bar + slide-over Sidebar drawer + bottom nav bar (`Home`, `Inbox`, `Today`, `Calendar`, `+` capture); full-screen Detail Panel sheet; 1-column Home; Tasks defaults to List (horizontal snap on Board); Calendar defaults to Day/Agenda view; touch-friendly `40–44px` tap targets.
- [ ] **Core v1 Power Features & UI Surfaces:** *(2B.1 done: Table view (Tasks and project pages) and the project Timeline with Week/Month/Quarter zoom, draggable and resizable bars and a Today hairline. Tags in the Table wait for 2B.2.)*
  - **Table & Interactive Timeline Views:** Table with sticky header + sticky Title column, sortable headers, 36px density, and inline cell editing; Timeline with `Week | Month | Quarter` zoom, draggable date bars, and a vertical Today hairline.
  - **Smart Typing:** Live token highlighting on titles with a 1-click **Keep as text** / `Backspace` escape hatch so literal dates/words aren't hijacked.
  - **Tags:** Muted tinted pills (max 2 on cards + `+N`), `#tag` inline autocomplete, case-insensitive unique tag names, and a **Manage Tags** list in Settings (rename, recolor, merge into…, delete).
  - **Attachments (Cloudflare R2, 10 MB/file):** Drag-and-drop + `Ctrl V` paste in Detail Panel, image thumbnails with lightbox preview, compact file rows, inline upload progress, and clear `> 10 MB` error.
  - **Browser Reminders:** Prompt for notification permission only when enabling reminders in Settings or setting a first timed reminder (never on first load); in-app toast with **Snooze 10m** / **Open** when active.
  - **Auth & Account Surfaces:** Calm Sign-in/Sign-up matching the 90/10 canvas, sidebar footer Profile popover (`Free`/`Pro` badge, Settings, Sign out), and quiet upgrade prompts only on gated features.
  - **Expanded Keyboard Shortcuts** (`?` cheat-sheet modal), **Inbox `Needs details` tab**, and **Full-Text Search** (titles, notes, subtasks, tags).
- [ ] **Frontend Optimizations & Guardrails:** *(2B.1 done: optimistic task edits with rollback (`useTaskUpdate`), `100+`-row virtualization on List and Table. Left: lazy loading and asset caching (2B.5), Notes flush-on-switch.)*
  - Route-based code splitting / lazy loading (Calendar, Timeline, Settings, Metrics), TanStack Query optimistic updates (`cancelQueries` + rollback + `onSettled` badge sync), fixed-height virtualization for `100+`-row List/Table views (keep Board standard DOM), and Notes `entityId`-keyed flush-on-switch + "Unsaved / Retry" resilience.
  - Centralized keyboard-shortcut guard (ignore inputs/open modals), `250ms` touch DnD delay on mobile, and slice-based execution (**2A:** Shell, `/projects/:id`, Responsive, Detail Panel & Menus → **2B:** Table/Timeline, Tags, R2 Attachments, Smart Typing & Polish).

---

## Stage 3 — Import, Export & Sync With Other Calendars (\$0 Cost)
- [ ] **Export Data (Zero Lock-In):**
  - **Full JSON Backup (`.json`):** One-click download of the entire workspace (Areas, Projects, Sections, Tasks, Subtasks, Recurring Tasks, Events + Exceptions, Tags, Routines + Logs, Blocks, Metrics + Entries/Targets, Settings, plus attachment metadata/links) with a `schema_version` header.
  - **CSV & `.ics` Exports:** Export Tasks as human-readable `.csv` (title, status, priority, area, project, section, scheduled date/time, due date, tags, notes) and Events as `.ics`.
- [ ] **Import Data (Migration & Deduplication):**
  - **JSON Restore / Merge:** Validate `schema_version`, run inside a single atomic DB transaction, default to **Merge (skip existing IDs)**, and require explicit confirmation for **Replace workspace**.
  - **CSV Task Import:** Strip UTF-8 BOM, auto-map common headers (Todoist/TickTick/Notion/generic) with a **column-mapping + 5-row parsed-date preview**, run atomically, and optionally auto-tag imported items (`import-YYYY-MM-DD`) for easy cleanup.
  - **`.ics` File Import:** Upload `.ics` from Google/Apple/Outlook → pick target Life Area (or None) → normalize UTC & Windows `TZID`s to `settings.timezone` (keep all-day floating) → **deduplicate by `UID`** → skip individual malformed `VEVENT`s with a warning count.
- [ ] **Outbound 1-Way `.ics` Feed (Life OS → Google / Apple / Outlook):**
  - Per-user 32-byte random tokenized URL (`GET /api/calendar/feed/{token}.ics`, scrubbed from logs/Sentry) with a 1-click **Regenerate link** button in Settings → Calendar Sync.
  - Configurable feed toggles (**Events** & **Timed Tasks** on by default; **All-day / Due Tasks** & **Blocks** optional), `ETag`/TTL caching, rate limiting, and a clear helper note about Google Calendar's 12–24h external feed polling lag.
- [ ] **Inbound External `.ics` Subscriptions (Google / Apple / Outlook → Life OS):**
  - Paste external `.ics` URLs in Settings with custom name, color, and Calendar sidebar visibility toggle; render **read-only** (muted/external-icon style, non-draggable) on Calendar & Home Today's Agenda.
  - **Server-side caching & safety:** Background refresh every **15–30 min** + manual **Refresh** button; expand rolling **-3 to +12 month** window; inline error badge on failed feeds; **SSRF protection** (HTTPS-only, block private/loopback/metadata IPs, 5–10s timeout, 5 MB max feed size).

---

## Stage 4 — Turn It Into a Real Multi-User Web App
- [x] **Move to a cloud database (Postgres + UUIDv7):** *(4.1: local Postgres + UUIDv7 baseline; Neon hookup comes with Stage 7.)*
  - Switch to `psycopg[binary]` (`postgresql+psycopg://`) on Neon/Supabase Free tier; use Neon's **pooled** connection string (`-pooler`) for runtime (`pool_pre_ping=True`, `pool_recycle=300`, `pool_size=5`, `max_overflow=10`) and the **direct** connection string for `alembic upgrade head`.
  - Squash legacy SQLite `AUTOINCREMENT` migrations into a **clean Postgres-native initial Alembic migration** using native `UUID` primary/foreign keys (Python-generated **UUIDv7** defaults for time-sortability & zero IDOR enumeration); skip SQLite `PRAGMA` hooks in `migrations/env.py`.
- [x] **Keep every user's data private (Strict Multi-Tenancy):** *(4.3: `user_id` on all 27 tables via `TenantMixin`; one session filter in `app/tenancy.py` scopes every query, stamps new rows and refuses keys to another user's rows; `test_tenancy.py` walks every operation in the OpenAPI schema. `tags`, `attachments` and `calendar_feeds` get it when they're created (2B). The real user id comes from Clerk in 4.4.)*
  - Add indexed `user_id` (`TEXT NOT NULL`, Clerk `user_xxx`) to every tenant-owned table (`app_settings`, `life_areas`, `projects`, `project_sections`, `tasks`, `subtasks`, `task_templates`, `events`, `event_exceptions`, `tags`, `attachments`, `routines`, `routine_steps`, `routine_logs`, `metrics`, `metric_entries`, `metric_targets`, `duration_presets`, `block_steps`, `block_templates`, `block_schedules`, `block_instances`, `calendar_feeds`, `status_changes`).
  - Inject `UserIdDep` into every router/service; verify every parent FK (`life_area_id`, `project_id`, `section_id`, etc.) belongs to `user_id` (return `404`, never `403`, to prevent existence leaks); add a dedicated `test_tenancy.py` isolation suite across all endpoints.
  - Scope `status_changes` (Undo) by `user_id` and respect `deleted_at` so undoing a cascade-delete cleanly restores the exact batch. *(`deleted_at` part done in 4.2.)*
- [x] **Personal timezones (`ContextVar`):** *(4.3: `clock.py` ContextVars set per request; settings are one row per user, provisioned on the first request from `X-Timezone`. `onboarding_seeded` is stored but nothing seeds yet; the timezone mismatch prompt came in 4.4 (`TimeZonePrompt`). `week_starts_on` is stored and in the clock, but weeks still start on Monday everywhere.)*
  - Replace process-global `_day_ends_at` in `app/clock.py` with request-scoped `ContextVar`s (`_user_tz`, `_day_ends_at`, `_week_starts_on`) loaded per request from `app_settings`.
  - Frontend sends `X-Timezone` (`Intl.DateTimeFormat().resolvedOptions().timeZone`); first authenticated call provisions `app_settings` idempotently (`INSERT ... ON CONFLICT (user_id) DO NOTHING` + `onboarding_seeded` guard inside a transaction/advisory lock so parallel first-load requests never double-seed).
  - Run rollover/recurrence evaluation lazily on read (or per-user timezone in background jobs), never assuming server UTC.
- [ ] **30-day Trash & Cloudflare R2 Attachments:** *(4.2 done: `deleted_at`, two-option delete, restore with parent or to Inbox, Delete forever, Empty trash, Trash view, undo of deletes. 4.5 done: `CRON_SECRET` purge-trash cron across users, storage adapter (`app/storage.py`, local + R2 via a built-in SigV4 client, keys under `users/{user_id}/`, attachment downloads, 10 MB), account deletion clears files. Left: the attachments table, pending uploads and their clean-up, UI (2B.3).)*
  - Add nullable `deleted_at` (`TIMESTAMPTZ`) to all soft-deletable entities; use Postgres **partial unique indexes** (`WHERE deleted_at IS NULL`) so soft-deleted names/rows never collide with newly created items.
  - Support Two-option Delete (`mode=cascade | unlink`) and Trash Restore (`restore_to_inbox | restore_with_parent`).
  - **R2 Attachments (10 MB/file):** Presigned direct-to-R2 PUT/GET URLs scoped to `users/{user_id}/{attachment_id}/{filename}` with a `pending` row created before upload and confirmed after; enforce per-file `10 MB` limit and per-user storage cap.
  - **Scheduled Cleanup (External Cron):** Expose `CRON_SECRET`-protected internal endpoints (`/api/internal/cron/purge-trash`, `/api/internal/cron/refresh-ics`) triggered by a free external scheduler (Cloudflare Workers Cron Trigger or GitHub Actions) to hard-delete `deleted_at < now() - 30 days` rows, purge orphaned `pending` uploads (`> 24h`), and remove associated R2 objects.
- [x] **Sign up, Log in & Account Lifecycle (Clerk):** *(4.4: `app/auth.py` verifies Clerk tokens (RS256, cached JWKS, `azp`); `LIFE_OS_DEV_AUTH_BYPASS` refused in production. `@clerk/react` (the successor of `@clerk/clerk-react`), a token per request with one retry on 401, profile popover, Settings › Account. `DELETE /api/account` deletes every row and the Clerk user; R2 objects, `.ics` tokens and billing join it when they exist.)*
  - Backend `get_current_user` verifies Clerk RS256 JWTs via cached JWKS (`PyJWT[crypto]`); `DEV_AUTH_BYPASS` strictly disabled when `APP_ENV == "production"`.
  - Frontend `<ClerkProvider>` + Hey API interceptor calling `getToken()` fresh per request (avoids 60s JWT expiry race, with single silent retry on `401`) + `X-Timezone` header + sidebar profile popover.
  - Self-serve **Delete my account** (`DELETE /api/account`): deletes all user DB rows in a transaction, purges R2 objects, revokes `.ics` tokens, cancels active billing subscription (if any), and deletes the Clerk user.
- [x] **Remove computer-only settings:** *(done early in 4.1.)* Retire the local-disk SQLite backup scheduler and local backup/restore endpoints/UI (keep cloud-safe JSON/CSV/`.ics` export & import).
- [ ] **Security, Trust & Performance Guardrails (Backend + Frontend):** *(4.5 done: security headers + CSP (`app/security.py`; Zod jitless so no `unsafe-eval`), CORS only for `CORS_ORIGINS`, GZip, rate limits on search/export/uploads/cron (`app/rate_limit.py`), log scrubbing of JWTs, `.ics` tokens, signatures, notes and SQL parameters (`app/log_scrub.py`), N+1 fixes guarded by `test_query_counts.py`. Left: Markdown XSS sanitizing, `.ics` SSRF and rate limits when feeds land (Stage 3), Sentry, the rest of the frontend items.)*
  - **Security & Trust:** Enforce HTTP security headers (`Content-Security-Policy`, `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`); lock `CORSMiddleware` to `CORS_ORIGINS`; sanitize Markdown Notes against XSS (no raw HTML / `javascript:` links); serve R2 downloads with `Content-Disposition: attachment` (or a separate `files.` origin) so uploaded HTML/SVG can never execute scripts on the app origin; enforce SSRF protection on inbound `.ics` URLs (HTTPS-only, block private/loopback/metadata IPs including after redirects, 5–10s timeout, 5 MB cap); rate-limit public/heavy endpoints (`.ics`, uploads, search, import/export); scrub `.ics` tokens, JWTs, and user note content from server logs and Sentry.
  - **Backend Optimizations:** Add composite Postgres indexes (`(user_id, deleted_at, scheduled_date)`, `(user_id, deleted_at, status)`, `(user_id, project_id, deleted_at)`) and GIN `tsvector` index for `Ctrl K` Full-Text Search; eliminate N+1 queries with `selectinload`/`joinedload`; enable `GZipMiddleware` (or Brotli at Cloudflare edge) and `ETag` caching on `.ics` feeds; run `EXPLAIN ANALYZE` on hot endpoints before launch.
  - **Frontend Optimizations:** Route-based lazy loading (Calendar, Timeline, Settings, Metrics), TanStack Query optimistic updates with rollback, `100+`-row virtualization on List/Table views, `Cache-Control: immutable` on Vite hashed assets, and `entityId`-keyed Notes flush-on-switch.

---

## Stage 5 — Brand Identity & Name
- [x] **Choose a distinctive product name:** Locked in **Evern** (replaces the placeholder "Life OS" name).
- [x] **Visual identity & app icon:** Locked in final 3-container icon emblem (coral calendar with binder loops, golden task row, and split mint/teal time block) with verified Light and Dark theme vector assets (`evern_icon_light.svg`, `evern_icon_dark.svg`) and high-res master PNGs (`evern_icon_light.png`, `evern_icon_dark.png`).
- [ ] **Marketing & launch assets:** OpenGraph social preview card, favicon package (`favicon.ico`, `apple-touch-icon.png`), brand typography, and tagline/voice.

---

## Stage 6 — Make It Ready to Sell *(Finalize once the app is built)*
- [ ] **Welcoming first-time experience:** When a brand-new user signs up, automatically give them 3 starter Life Areas, 1 sample Project with a few tasks, and 1 sample Routine so they never stare at an empty screen, plus a lightweight onboarding prompt for Timezone / Week start / Optional Modules.
- [ ] **Privacy Policy, Terms & Feedback:** Add standard `/privacy`, `/terms`, and `/refund` pages (required by Google Login and payment processors), self-serve **Delete my account** in Settings, plus a simple way for users to send feedback.
- [ ] **Payments & Pro plan:** Finalize Free vs. Pro packaging (with graceful downgrade so users never lose access to their own data) and connect Lemon Squeezy (free until you make a sale) with HMAC-verified, idempotent webhooks and a Customer Portal link in Settings.

---

## Stage 7 — Put It Online & Launch (\$0/Month)
- [ ] **Host the app online:** Put the app live on the internet using free-tier hosting (Cloudflare Pages + Fly.io + Neon Postgres + Cloudflare R2) so anyone on Windows, Mac, or Linux can open it in their browser.
- [ ] **Crash alerts:** Set up free automatic alerts (Sentry) so you get notified if a user ever hits an error.
- [ ] **Final test as a real customer:** Sign up with a fresh account, go through onboarding, create/edit/sync/export items, test upgrading to Pro, and make sure everything feels smooth.
