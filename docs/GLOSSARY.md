# Life OS — Commercial Glossary (v2)

This document is the source of truth for user-facing names, internal database table names, entity boundaries, and locked v2 SaaS domain decisions.

---

## 1. Locked Strategic & Architectural Decisions

* **Deployment:** Pure Cloud SaaS — managed PostgreSQL + shared multi-tenancy (`user_id`), retiring local SQLite/desktop codepaths and local filesystem backups.
* **Identifiers:** **UUIDv7** primary keys across all tables (time-sortable, URL-safe, no IDOR enumeration).
* **Time & Settings:** Per-user `settings` row with IANA `timezone`, `day_ends_at`, and `week_starts_on`, injected per-request (no process-global clock state).
* **Deletion & Recovery:** Cascade-delete with clear confirmation (no `409` dead-ends) + **30-day server-side Trash** (`deleted_at` soft delete).
* **Inbox & Capture:** Inbox holds strictly unfiled items (no Life Area/Project). Events can be captured without a Life Area.
* **Recurring Rollover:** Per-recurring-task **"Roll over if missed"** toggle.
* **Routines vs. Blocks:** Kept separate with clear roles (*Routines = daily habit checklists & streaks; Blocks = timed focus sessions*), with future support for launching a Routine in the Block Timer.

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
