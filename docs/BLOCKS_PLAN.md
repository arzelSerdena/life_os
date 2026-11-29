# Implementation Plan — Blocks (Reusable Time-Boxed Execution Containers)

## Goal Description

Introduce **Blocks** to Life OS: reusable, nestable (1-level Parent → multiple Child Blocks), time-boxed execution containers that group tasks, recurring task instances, events, and reusable block steps with named Pomodoro/focus durations. Unlike Routines (which track daily habits & metrics), Blocks have **no metrics** and **no Life Area/Project owner** — they are pure execution containers that appear across all views and power step-by-step timers, alarms, and an always-on-top Document Picture-in-Picture widget.

Delivery is structured as **4 sequential vertical slices** (one short-lived branch & PR per slice: backend → tests → `just api` → UI → E2E) so the app stays green and usable after every slice.

---

## Locked Design Contract

1. **Templates vs. Scheduled:** Reusable **Block Templates** live in a library under **Plan → Blocks** (`/areas/blocks`), and are scheduled onto days (one-off or recurring, pausable) with optional **task/event slots** filled per occurrence.
2. **Nesting:** A Parent Block Template can live-reference **multiple Child Block Templates** (even repeating the same child block), capped strictly at **1 level** (Parent → Child only; no grandchildren).
3. **Reusable Primitives:** Two lightweight libraries:
   - **Named Duration Presets** (`duration_presets`: e.g. *Learning focus mode · 25m*, *Deep focus · 50m*).
   - **Reusable Block Steps** (`block_steps`: e.g. *Recall · 5m*, *Diffuse mode · 5m*), live-linked with per-block duration overrides.
4. **Same-Day Time Authority & Attachment Rules:**
   - A Block occurrence can **only shift time within its own day** (never across days).
   - Shifting a Block's time updates the `scheduled_time` / `scheduled_end_time` of attached tasks — for attached recurring task instances, **only that specific occurrence** is shifted.
   - When filling a slot / attaching an item to a block on date `D`, the picker **only shows unscheduled tasks and items scheduled for date `D`** (eliminating cross-day conflicts).
   - **Fixed-time Events** keep their own time fixed; the Block spans/anchors around them rather than mutating event times.
   - **No manual calendar resizing:** Block duration is always derived from the sum of its steps' durations (and any anchored fixed-time events). FullCalendar `durationEditable` is `false` for blocks.
5. **Single Membership:** A `Task` or `(Event, occurrence_date)` can belong to **at most one** Block occurrence (`UNIQUE` constraint).
6. **Ownership & Rollover:** Blocks have **no owner** (like Routines). Blocks **never roll over**; when `rollover.roll_over()` moves an unfinished one-off task from a past day to `today`, it detaches the task from yesterday's block (leaving a dimmed `rolled_out` ghost on yesterday's block).
7. **Views & Interaction:**
   - Blocks render as **container groups everywhere** (Home, Calendar, Tasks Today / Next 7 days / All, Project Boards, and Area pages), with context-filtered projection on scoped boards so cross-project blocks never break Kanban columns.
   - Clicking a scheduled Block opens the **Detail Panel** (time adjust, slot-fill, step check-off, pause/cancel, Play), with a link to edit the template at `/areas/blocks/:id`.
8. **Timers, Alarms & Always-on-Top Widget:** Manual start (with optional scheduled `start_time` alarm reminder), chime + notification when a step finishes waiting for Done / Next / `+5m` (plus an opt-in **auto-advance** toggle), and a Chromium **Document Picture-in-Picture** pop-out widget (with in-app floating bar fallback).

---

## Key Architectural Invariants

- **Calendar drag behavior:** On Calendar Week (time grid), dragging a Block vertically within the same day adjusts its `start_time` for that occurrence (`start_time_override`). Dragging a Block horizontally to a different day is blocked/reverted with a tooltip (*"Blocks shift time within the same day"*) to uphold the same-day rule.
- **Project Board multi-section blocks:** If a single Block contains tasks in *two different sections* of the same Project Board, the Block renders as a grouped container card in each relevant section showing that section's matching tasks (with a subtle `+N in other sections` link to open the full Block in the Detail Panel), preserving section-based drag-and-drop.
- **Alembic & SQLite rules:** All 7 new tables include `AUTOINCREMENT`, `BaseMixin` timestamps, explicit `CHECK` constraints, and partial `UNIQUE` indexes, and are registered in `backend/app/models/__init__.py`.

---

## Architecture Overview

```mermaid
erDiagram
    duration_presets ||--o{ block_steps : "default preset"
    duration_presets ||--o{ block_template_items : "override preset"
    block_steps ||--o{ block_template_items : "step ref"
    block_templates ||--o{ block_template_items : "contains"
    block_templates ||--o{ block_template_items : "child block ref (1-level)"
    block_templates ||--o{ block_schedules : "scheduled by"
    block_schedules ||--o{ block_pauses : "paused ranges"
    block_schedules ||--o{ block_instances : "materialized days"
    block_instances ||--o{ block_instance_items : "concrete steps"
    tasks ||--o| block_instance_items : "unique attachment"
    events ||--o{ block_instance_items : "unique (event, date)"
    task_templates ||--o{ block_template_items : "recurring task binding"
```

---

## Proposed Changes

### Slice 1 — Core Library, Templates, Nesting & Scheduling (`feat/blocks-core`)

#### Backend Models & Migration
- **[NEW] `backend/app/models/block.py`**
  Define all 7 SQLAlchemy 2.0 models (with `AUTOINCREMENT`, `BaseMixin`, CHECK constraints, and indexes):
  - `DurationPreset`: `id, name (1..100), minutes (CHECK > 0 AND <= 1440), sort_order, archived_at`
  - `BlockStep`: `id, title (1..200), notes (<=50000), duration_preset_id (FK SET NULL), default_minutes (CHECK IS NULL OR BETWEEN 1 AND 1440), sort_order, archived_at`
  - `BlockTemplate`: `id, title (1..200), sort_order, archived_at` (notes were dropped on 2026-11-29)
  - `BlockTemplateItem`: `id, block_template_id (FK CASCADE), kind IN ('block_step', 'child_block', 'task_slot', 'event_slot', 'task_template', 'event_series'), block_step_id?, child_block_template_id?, task_template_id?, event_id?, slot_label?, duration_preset_id?, duration_minutes?, sort_order`
    - CHECK constraints ensuring exact target column matches `kind`, `child_block_template_id != block_template_id` (`no_self_child`), and positive durations.
    - Service enforces **1-level nesting**: a template that contains a `child_block` item cannot be referenced as a `child_block` in another template, and a template referenced as a `child_block` cannot add a `child_block` item (`422 UnprocessableError`).
  - `BlockSchedule`: `id, block_template_id (FK CASCADE), starts_on (Date), ends_on (Date | None), rrule (Text | None), start_time (Time | None), alarm_enabled (Boolean default False), archived_at`
    - CHECK: `ends_on IS NULL OR ends_on >= starts_on`, `ends_on IS NULL OR rrule IS NOT NULL`.
  - `BlockPause`: mirrors `RoutinePause` (`block_schedule_id, starts_on, ends_on`, partial unique index for at most one open pause per schedule).
  - `BlockInstance` & `BlockInstanceItem` (created in the same initial migration so Slice 2 needs no second schema churn):
    - `BlockInstance`: `id, block_schedule_id (FK CASCADE), occurrence_date (Date), start_time_override (Time | None), is_cancelled (Boolean), status IN ('todo', 'in_progress', 'done', 'skipped'), completed_at` — `UNIQUE(block_schedule_id, occurrence_date)`.
    - `BlockInstanceItem`: `id, block_instance_id (FK CASCADE), template_item_id (FK SET NULL), parent_child_title (Text | None), kind IN ('block_step', 'task', 'event', 'task_slot', 'event_slot'), title (Text), duration_minutes (Int | None), duration_label (Text | None), task_id (FK SET NULL, UNIQUE), event_id (FK SET NULL), event_occurrence_date (Date | None), status IN ('todo', 'done', 'skipped'), completed_at, rolled_out (Boolean default False), actual_seconds_spent (Int default 0), sort_order` — partial `UNIQUE(event_id, event_occurrence_date) WHERE event_id IS NOT NULL`.
- **[MODIFY] `backend/app/models/__init__.py`**
  Export all 7 block models so Alembic autogenerate sees them.
- **[NEW] Alembic migration (`backend/migrations/versions/<rev>_add_blocks.py`)**
  Generated via `uv run alembic revision --autogenerate -m "add blocks"`, verified for `sqlite_autoincrement=True`, CHECKs, and partial unique indexes.

#### Backend Schemas, Services & Routers
- **[NEW] `backend/app/schemas/block.py`**
  Pydantic v2 request/response schemas for `DurationPreset*`, `BlockStep*`, `BlockTemplate*`, `BlockTemplateItem*`, `BlockSchedule*`, `BlockPause*`, plus `BlockDayRead` (expanded read model for Slice 2).
- **[NEW] `backend/app/services/blocks.py`**
  CRUD, reorder, archive/restore, 1-level nesting validation, live duration calculation (`effective_duration_minutes(item)` resolves `duration_override -> duration_preset.minutes -> block_step.default_minutes -> block_step.duration_preset.minutes`), schedule RRULE validation via `app/rrules.py`, pause/resume logic, and `status_changes` undo recording.
- **[NEW] `backend/app/routers/blocks.py`**
  Endpoints under `/api/blocks/...`:
  - `/api/blocks/durations` (CRUD + reorder)
  - `/api/blocks/steps` (CRUD + reorder)
  - `/api/blocks/templates` (CRUD + reorder + item CRUD/reorder)
  - `/api/blocks/schedules` (CRUD + pause/resume)
- **[MODIFY] `backend/app/main.py`**
  Register `blocks.router`.

#### Frontend (Slice 1)
- Run `just api` to regenerate `frontend/src/client/`.
- **[MODIFY] `frontend/src/App.tsx` & `frontend/src/features/life-areas/AreasLayout.tsx`**
  Add **BLOCKS** section under the Plan sidebar (`/areas/blocks` and `/areas/blocks/:blockId`) right below **ROUTINES** (with `+` New Block button).
- **[NEW] `frontend/src/features/blocks/`**
  - `BlocksOverviewPage.tsx`: Tabbed library view (**Block Templates**, **Block Steps**, **Named Durations**, **Schedules**) with create/edit/archive/reorder controls matching Life OS design tokens.
  - `BlockTemplatePage.tsx`: Dedicated editor for a Block Template (`/areas/blocks/:blockId`) — drag-to-reorder steps (`dnd-kit`), insert Reusable Block Step, insert Child Block (filtered to templates that are not already parents, showing child steps inline), insert Task/Event Slot with Named Duration preset, or bind a recurring `TaskTemplate` / `Event`, plus a Schedules panel to schedule one-off or recurring runs with `TimeRangeChip` (start time only; end time auto-computed from total duration) and `RepeatPicker`.
  - `NewBlockModal.tsx`: Quick creation modal.

---

### Slice 2 — Block Instances, Slot Filling, Time Sync & Day/Calendar Views (`feat/blocks-day-views`)

#### Backend Services & Existing Endpoint Integration
- **[NEW] `backend/app/services/block_instances.py`**
  - `blocks_for_days(session, days)`: Expands active, non-paused `BlockSchedule`s across `days`. For each `(schedule, day)`:
    - If a `BlockInstance` row exists, return its materialized items (reflecting live task status/title and live event times).
    - Otherwise, compute a virtual expansion from the live `BlockTemplate` (flattening 1-level `child_block`s with group headers) and auto-slot bound recurring `TaskTemplate` / `Event` occurrences that fall on `day` (omitting them if not due on `day`).
  - `materialize_instance(session, schedule_id, occurrence_date)`: Lazily creates `BlockInstance` + `BlockInstanceItem` rows on first mutation (slot fill, time adjust, check-off, cancel, or timer start) so historical days never change when templates are edited later.
  - `attach_item_to_block(...)` / `detach_item_from_block(...)`:
    - Validates same-day rule: rejects (`422`) tasks/events scheduled on a different date than `occurrence_date`.
    - Enforces single-membership (`409` with `current_block_id` unless `move=True`).
    - Syncs attached Task's `scheduled_date = occurrence_date` and computes sequential `scheduled_time` / `scheduled_end_time` from block `start_time` + step durations.
    - Leaves attached Event's `start_time` / `end_time` untouched; recomputes block display span to anchor around fixed-time events.
  - `shift_instance_time(session, schedule_id, occurrence_date, new_start_time)`:
    - Updates `start_time_override` (same day only; never changes `occurrence_date`).
    - Recalculates sequential `scheduled_time` / `scheduled_end_time` on attached tasks (for recurring tasks, updates only that specific `Task` occurrence row).
    - Keeps attached fixed-time events untouched and computes anchored block span.
  - `toggle_instance_item(session, item_id, status)`: If `kind == 'task'`, delegates to `tasks.update_task` so Task completion/undo stays unified; otherwise updates `BlockInstanceItem.status`.
  - `list_eligible_attachments(session, occurrence_date)`: Returns only unscheduled open tasks + open tasks/events already on `occurrence_date` (excluding items already in another block, or flagging them for move).
- **[MODIFY] `backend/app/services/rollover.py`**
  When an unfinished one-off task rolls over to `today`, find any `BlockInstanceItem` pointing to `task.id` on a past date, set `task_id = None`, `rolled_out = True`, and clear block-synced `scheduled_time` / `scheduled_end_time`.
- **[MODIFY] `backend/app/services/week.py` & `backend/app/services/home.py`**
  Include `blocks: list[BlockDay]` in `Day` (`GET /api/week`, `GET /api/days`) and `Home` (`GET /api/home`).
- **[MODIFY] `backend/app/routers/blocks.py`**
  Add instance endpoints: `GET /api/blocks/instances`, `PATCH /api/blocks/instances/{schedule_id}/{day}/time`, `POST /api/blocks/instances/{schedule_id}/{day}/attach`, `DELETE /api/blocks/instances/items/{item_id}/detach`, `PATCH /api/blocks/instances/items/{item_id}`, `GET /api/blocks/eligible?day=YYYY-MM-DD`.

#### Frontend (Slice 2)
- **[NEW] `frontend/src/features/blocks/BlockContainerCard.tsx`**
  Reusable collapsible container card for list/board views:
  - Header: Block icon, title, computed time range (`09:00–09:35`), step progress (`1/3`), Play button, collapse chevron.
  - Body: Renders child block sub-headers (1-level), reusable steps (with duration pill), attached tasks/events (rendered with their standard interactive rows & area color dots, **deduplicated** from the outer list), and unfilled slots with an inline **`+ Pick task` / `+ Pick event`** quick-slot popover backed by `GET /api/blocks/eligible?day=...`.
- **[MODIFY] `frontend/src/stores/detailPanelStore.ts` & `frontend/src/features/detail-panel/entities.tsx`**
  Add `{ kind: "block"; scheduleId: number; day: string }` to `PanelTarget` and render `BlockDetailPanel` (start-time chip, read-only derived end time, full step/child tree, quick-slot pickers, pause/cancel occurrence, Play button, and `"Edit template →"` link to `/areas/blocks/:id`).
- **[MODIFY] Home, Today, Next 7 days & Calendar views**
  - `HomePage.tsx` / `TodayCard.tsx`, `TasksPage.tsx` (Today), `Next7Page.tsx`: Render `BlockContainerCard`s and exclude tasks/events that are inside a block on that day from the top-level flat list so they appear **only inside their block**.
  - `CalendarPage.tsx`, `CalendarGrid.tsx`, `calendar.ts`, `GridEntry.tsx`:
    - Render each top-level Block as a single unified calendar entry (`durationEditable: false`).
    - Allow vertical same-day drag on Time Grid to call `shift_instance_time`; revert cross-day drag with a toast explaining same-day shifting.
    - Exclude tasks/events attached to a block on that day from rendering as duplicate standalone calendar entries on the time/day grid (and group them inside the block in the Calendar Agenda panel).

---

### Slice 3 — All-Views Container Projection (`feat/blocks-all-views`)

- **[MODIFY] `backend/app/schemas/task.py` & `backend/app/services/tasks.py`**
  Attach lightweight `block_ref: { schedule_id, occurrence_date, block_title, start_time, end_time } | None` metadata to `TaskRead` (via a single batched join on `block_instance_items` + `block_instances`) so non-day views (`Tasks → All`, `Project Board`, `Area Page`) know which tasks belong to a block without N+1 queries.
- **[NEW] `frontend/src/features/blocks/groupByBlock.ts`**
  Pure grouping helper that takes a filtered list of tasks (for a column, section, or area) and groups tasks sharing the same `(schedule_id, occurrence_date)` into a **context-filtered Block container** (showing matching tasks inside the block card + a subtle `+N other steps` badge that opens the full Block in the Detail Panel).
- **[MODIFY] `TasksPage.tsx`, `ProjectBoard.tsx`, `AreaPage.tsx`, `ProjectPage.tsx`**
  Apply `groupByBlock` so tasks inside a block render inside their Block container card across **Tasks → All**, **Project Boards**, **Project Agenda**, and **Area Agenda**.

---

### Slice 4 — Block Timer, Alarms & Always-on-Top PiP Widget (`feat/blocks-timer`)

- **[NEW] `frontend/src/stores/blockTimerStore.ts`**
  Zustand store (persisted to `localStorage` so page refreshes don't lose a running Pomodoro):
  - Tracks `activeInstance: { scheduleId, day }`, `currentItemIndex`, `remainingSeconds`, `elapsedSeconds`, `isRunning`, `isWaitingForAdvance`, `autoAdvance: boolean`.
  - Uses wall-clock target timestamp (`endsAtMs`) so background tab throttling never drifts the countdown.
  - Persists `actual_seconds_spent` to the backend via `PATCH /api/blocks/instances/items/{item_id}` on pause, `+5m` extend, skip, or completion.
- **[NEW] `frontend/src/features/blocks/blockAlarms.ts`**
  - Web Audio API chime synthesizer (no external audio files needed; respects mute toggle).
  - Browser `Notification` API trigger on step completion and on upcoming scheduled `start_time` (for today's blocks with `alarm_enabled = true`).
- **[NEW] `frontend/src/features/blocks/BlockRunnerBar.tsx`**
  Docked bottom bar in `AppLayout.tsx` (visible whenever a block timer is active):
  - Displays Block title, active step + duration label (e.g. `Learn about python · Learning focus mode`), large countdown `24:12`, next step preview, **Pause/Resume**, **Mark Done & Next**, **`+5m`**, **Auto-advance toggle**, and **"Pop out always-on-top"** button.
- **[NEW] `frontend/src/features/blocks/useDocumentPiP.ts`**
  - Detects `'documentPictureInPicture' in window` (Chrome/Edge 116+, which `just launch` uses).
  - Opens a compact `340×180` always-on-top floating window, copies active theme CSS tokens (`data-theme` + stylesheets), and renders the live React timer controls via `createPortal`.
  - Gracefully hides the pop-out button (keeping the in-app `BlockRunnerBar`) on unsupported browsers.

---

## Verification Plan

### Automated Tests
Run all commands unsandboxed (`BypassSandbox: true`) on Windows per workspace rules:
1. **Backend unit & integration tests:**
   - `just test` (including new `backend/tests/test_blocks.py` covering: 1-level nesting enforcement & multi-child parent blocks, duration preset/step resolution, RRULE expansion & pauses, same-day time shift & recurring-task single-instance shift, fixed-time event anchoring, single-membership enforcement, rollover detachment, and undo batches).
   - Verify `backend/tests/test_db.py` passes (checks `AUTOINCREMENT` and FK integrity across every table).
2. **Type-checking, linting & OpenAPI client sync:**
   - `just api` (regenerate Hey API client and confirm zero drift).
   - `just fmt` (`ruff` + `biome`) and `just typecheck` (`pyright` + `tsc -b`).
3. **Frontend unit tests:**
   - `pnpm test` in `frontend/` — unit tests for `groupByBlock.ts`, `blockTimerStore.ts` (wall-clock drift, `+5m`, auto-advance), and `BlockContainerCard.tsx`.
4. **Playwright E2E tests:**
   - `just e2e` — new `frontend/e2e/blocks.spec.ts` testing: creating named durations & reusable steps, building a Parent Block with 2 Child Blocks, scheduling a recurring block, filling a task slot on Today, verifying deduplicated container rendering on Today/Calendar/Project Board, shifting time within a day, and starting/completing a step timer.

### Manual Verification
1. Launch the standalone desktop window with `just launch` (Chrome/Edge `--app` mode).
2. Create `Learning Block` (task slot `25m` "Learning focus mode" + `Recall` `5m` + `Diffuse mode` `5m`) and a `Morning Deep Work` parent block containing two `Learning Block` child blocks.
3. Schedule `Morning Deep Work` on Today, fill one slot with an unscheduled task and verify tasks from other days are **not** shown in the slot picker.
4. Drag the block vertically on Calendar Week time grid to shift its time (verify attached task time shifts, resizing handle is disabled, and dragging to another day is blocked).
5. Click **Play** on the block, verify the countdown bar, test **Pop out always-on-top** (Document PiP) over another application window, let a short 1-minute test step finish, and confirm chime + notification + wait-to-advance / `+5m` behavior.
