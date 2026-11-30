# Life OS — Commercial Glossary (v2)

This document is the source of truth for user-facing names, internal database table names, entity boundaries, and locked v2 SaaS domain decisions.

---

## 1. Locked Strategic & Architectural Decisions

* **Deployment:** Pure Cloud SaaS — managed PostgreSQL + shared multi-tenancy (`user_id`), retiring local SQLite/desktop codepaths and local filesystem backups.
* **Identifiers:** **UUIDv7** primary keys across all tables (time-sortable, URL-safe, no IDOR enumeration).
* **Time & Settings:** Per-user `settings` row with IANA `timezone`, `day_ends_at`, and `week_starts_on`, injected per-request (no process-global clock state).
* **Deletion & Recovery:** Two-option confirmation when deleting containers with children (**Cascade to 30-day Trash** OR **Delete container & unlink children**; no `409` dead-ends) + **30-day server-side Trash** (`deleted_at` soft delete).
* **Ownership Flexibility:** **Projects**, **Events**, and **Routine Steps** all have **optional** Life Area / Project owners (standalone Projects, quick-captured Events, and unowned Routine Steps are allowed). **Project Metrics** remain opt-in (`metrics_enabled`) on top-level Projects.
* **Inbox & Capture:** **Inbox** holds strictly unfiled items (no Life Area/Project — Tasks & Events), paired with a **Needs details** tab for drag-and-drop triage of items missing dates or priority. Supports **Smart Typing** (natural-language parsing on titles) and **Expanded Keyboard Shortcuts**.
* **Recurring Tasks (Templates Deferred):** Non-recurring Task Templates are deferred to v1.1+; v1 focuses on **Recurring Tasks** with a per-task **"Roll over if missed"** toggle.
* **Tags & Attachments:** Flat colored **Tags** (filterable across views) and **Attachments** (files/images stored on Cloudflare R2) are included in v1 Core.
* **Routines vs. Blocks:** Kept separate with clear roles (*Routines = daily habit checklists & streaks; Blocks = timed focus sessions*), with future support (v1.1+) for launching a Routine in the Block Timer.

---

## 2. Entity Glossary

| UI Name | Internal / DB Name | 1-Line Definition | Tier |
| :--- | :--- | :--- | :--- |
| **Life Area** | `life_areas` | Top-level category of life (e.g., Health, Career). Groups projects and items; tracks no progress. | **Core** |
| **Project** | `projects` | A finite body of work or outcome inside a Life Area. | **Core** |
| **Section** | `project_sections` | A plain grouping of tasks inside a Project. | **Core** |
| **Task** | `tasks` | A single to-do with optional priority, scheduled date/time, and due date. | **Core** |
| **Subtask** | `subtasks` | A 1-level checklist item inside a Task. | **Core** |
| **Task Template** | `task_templates` | Reusable task content + checklist; becomes a **Recurring Task** when given a repeat rule (with optional rollover). | **Core** |
| **Event** | `events` | Something happening on a date/time or date range; can repeat (exceptions in `event_exceptions`). Optional Life Area. | **Core** |
| **Inbox** | *(view)* | Unfiled tasks, templates, and events with no Life Area or Project yet. | **Core** |
| **Routine** | `routines` | A scheduled daily/weekly habit checklist with no single owner; tracks **Streaks** (full days in a row). | **Module** |
| **Routine Step** | `routine_steps` | One habit action inside a Routine, linked to a Life Area or Project; tracks its own **Streak**. | **Module** |
| **Block** | `block_templates` | A reusable, time-boxed focus container (steps, child blocks, task/event slots) run with the live timer. | **Module** |
| **Metrics & Goals** | `metrics` | Quantitative tracking over time (manual entries or fed by a Routine Step). | **Module** |
| **Goal / Target** | `metric_targets` | A quantitative goal on a Metric: reach a value by a date, or hit a value every period. | **Module** |
| **Trash** | *(view, `deleted_at`)* | Soft-deleted items held for 30 days before permanent purge. | **Core** |

---

## 3. Simplified Entity Status Model

All top-level and user-facing entities support **30-day soft-delete Trash** (`deleted_at`). Orthogonal `archived_at` is dropped from Tasks and Projects in favor of clear lifecycle states.

| Entity | States | Notes |
| :--- | :--- | :--- |
| **Life Area** | `active`, `archived` | Archiving hides the area and its contents. |
| **Metric** | `active`, `archived` | Entries and targets are preserved when archived. |
| **Project** | `active`, `on_hold`, `done`, `cancelled` | `done` and `cancelled` live in Finished/Archived; `on_hold` pauses without cancelling tasks. |
| **Task** | `todo`, `done`, `cancelled` | No separate `archived_at` on individual tasks. |
| **Subtask** | `todo`, `done` | Binary checklist only (no `cancelled` or `archived`). |
| **Event** | `active` (`upcoming`/`past` derived), `cancelled` | Repeating events use `event_exceptions` for single-occurrence changes/cancellations. |
| **Routine / Step** | `active`, `paused`, `archived` | Daily logs are `done` or `skipped` (+ implicit `todo`/`missed`). |
| **Task Template / Block** | `active`, `paused`, `archived` | `paused` stops schedule generation without losing history. |

---

## 4. Operational & Edge-Case Rules (v1)

* **Timed Task Rollover:** When a timed one-off task rolls over to a new day, clear `scheduled_time` / `scheduled_end_time` (keep it as an all-day task for Today) so it does not collide with the new day's schedule.
* **Trash Restore with Missing Parent:** Restoring an item whose parent Project/Area is in Trash offers **Restore to Inbox** or **Restore with parent**; if the parent was permanently purged, restore directly to **Inbox** (never fail with `409`).
* **Block Timer Multi-Tab Sync:** Keep `localStorage` for instant 0ms ticking, paired with `BroadcastChannel` / backend timestamp sync so refreshing or switching tabs never loses an active focus session.
* **External `.ics` Caching:** Cache subscribed `.ics` feeds server-side (background refresh every 15–30 min + manual Refresh button) so Calendar loads stay instant.
* **Timezone Detection:** Keep calendar dates as floating local dates; detect browser vs. saved `settings.timezone` mismatch on load and offer a non-intrusive prompt to update.
* **Attachment Limits & Cleanup:** Enforce a **10 MB per-file limit** and per-user storage cap on Cloudflare R2; the 30-day Trash purge job deletes orphaned R2 objects.
* **Import Deduplication:** Deduplicate `.ics` imports by `UID` and show a preview count before importing CSVs.
* **Browser Reminders:** Reuse the Block alarm/notification utility to fire browser reminders for upcoming Events and timed Tasks.
* **Full-Text Search:** `Ctrl K` searches across titles, notes, subtasks, and tags (using Postgres full-text search).
* **Network Resilience & Optimistic UI:** Use optimistic updates for task check-offs/reorders and an explicit "Unsaved / Retry" indicator on Notes when offline or on flaky connections.
* **Self-Serve Account Deletion & Rate Limiting:** Settings includes a full "Delete my account" flow (wipes DB rows, R2 files, and auth account); public/heavy endpoints (`.ics`, uploads, search) are rate-limited.
