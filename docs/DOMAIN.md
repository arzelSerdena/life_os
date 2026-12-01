# Life OS — Domain

The business rules of Life OS: what each thing is, who owns it, how its status changes, and what must always be true. Column-level detail is in `schema.sql`; once a table has a SQLAlchemy model, the model is the source of truth for its structure.

---

## 1. Vocabulary

| Term               | Meaning                                                                                                   |
| ------------------ | --------------------------------------------------------------------------------------------------------- |
| **Life area**      | The top-level container. It shows what it owns and records no progress.                                  |
| **Project**        | A body of work, inside a life area or standalone (no life area).                                         |
| **Section**        | A plain grouping of tasks inside a project. No status or dates.                                          |
| **Task**           | A single to-do with a priority. Can be placed on a day with `scheduled_date`.                            |
| **Priority**       | A task's importance: high, medium, low or none (the default). Not an entity.                             |
| **Subtask**        | A checklist item on a task: to do or done. One level deep and never scheduled.                           |
| **Task template**  | Reusable task content (title, notes, priority, owner, subtasks), as in Notion.                           |
| **Recurring task** | A task template with a repeat rule. It generates tasks.                                                   |
| **Occurrence**     | One generated instance of a repeating item: a task row, or a calculated event date.                      |
| **Event**          | Something happening on a date or date range. All-day when it has no start time. Can repeat.              |
| **Event exception**| A change to, or cancellation of, one occurrence of a repeating event.                                    |
| **Metric**         | Something measured over time, such as distance run or hours slept.                                       |
| **Entry**          | One value for a metric on a date: typed in, or derived from a routine step's days.                       |
| **Target**         | What a metric aims for: reach a value by a date, or hit a value every period.                            |
| **Routine**        | A set of steps due on the days its schedule says (daily by default). Has no owner.                       |
| **Routine step**   | One action in a routine.                                                                                  |
| **Routine log**    | The record of a step on a given day: done or skipped.                                                     |
| **Full day**       | A day on which every due step of a routine was done (section 6).                                          |
| **Run**            | A routine's full days in a row: current run, best run, longest run.                                       |
| **Streak**         | One routine step's done days in a row. Never used for a whole routine.                                    |
| **Block**          | A reusable, time-boxed container of steps, child blocks and task or event slots. No owner, no metrics.   |
| **Block step**     | A reusable step with a length, such as Recall · 5m, linked live into blocks.                             |
| **Named duration** | A reusable length with a name, such as Deep focus · 50m.                                                  |
| **Child block**    | A block placed inside another. One level only: a parent's children have no children.                     |
| **Inbox**          | What still needs sorting: tasks and task templates with no owner (no life area and no project), plus one-off tasks with no scheduled date or no priority (Nov 19). The Inbox screen has two tabs (Dec 1, 2B.2): **Unfiled**, the open tasks and the events with no owner, and **Needs details**, the filed one-off tasks still missing a scheduled date or a priority. |
| **Tag**            | A label on tasks and events (`#deep-work`): 1–40 characters, no spaces, commas or `#`, unique per user whatever the case, with an optional palette colour. Merging moves one tag's items onto another; deleting takes it off every item. Neither is undone. Recurring tasks' series don't carry tags yet. |
| **Unscheduled**    | The Tasks view of open tasks that have a life area and neither a scheduled nor a due date.                |
| **Overdue**        | An open task whose due date is before today. Listed in Today.                                             |
| **Today**          | The local date, shifted by the `day_ends_at` setting (section 8).                                        |
| **Unlink**         | Clear an item's project link so it falls back to its life area.                                           |
| **Cascade**        | A change to one item that also changes the items it owns.                                                 |
| **Batch**          | The set of `status_changes` rows from one operation, sharing a `batch_id`. It is the unit of undo.        |
| **Trash**          | Deleted items, kept 30 days (`deleted_at`) and then purged. Items deleted together share one `deleted_at`: one Trash entry. |
| **On hold**        | A project paused without finishing it: its items stay as they are and it still takes new ones.           |

---

## 2. Ownership

```
Life area
├── Project
│   ├── Section ── groups ──> Tasks, Task templates
│   ├── Task ──< Subtask
│   ├── Task template ──< Template subtask; creates ──> Tasks
│   ├── Event ──< Event exception
│   ├── Metric ──< Entry, Target
│   └── Routine step
└── Task, Task template, Event, Metric, Routine step   (owned directly)

Standalone project (no life area) ──> the same items, with no life area
Inbox: Tasks, Task templates and Events with no owner, plus one-off tasks with no scheduled date or no priority
Routine (no owner) ──< Schedule, Pause, Routine step ──< Routine log, Pause
Block (no owner) ──< Item (step, child block, slot, recurring task, repeating event), Schedule ──< Pause, Day
```

### One rule for every owned item

Tasks, task templates, events, metrics and routine steps are each owned by **a project or a life area, never both**. Tasks, task templates, events and routine steps may have neither; metrics always have an owner. Unowned tasks, templates and events are in the Inbox. (The Inbox also lists owned one-off tasks that have no scheduled date or no priority; see the glossary.) A project may itself have no life area: a **standalone project** (Dec 1, Slice 4.2).

- The item stores `life_area_id`, plus `project_id` when a project owns it.
- A project-owned item **inherits** its project's life area. `life_area_id` is a copy kept for fast filtering, not a second owner, and it always equals the project's (NULL for a standalone project).
- The **direct owner** is the project if one is set, otherwise the life area, otherwise the Inbox.
- **Unlinking** an item from its project leaves it owned by the project's life area.

| Item            | Must have                           | May have                    |
| --------------- | ----------------------------------- | --------------------------- |
| projects        | —                                   | life area, parent project   |
| project_sections| project (moves never)               | —                           |
| tasks           | —                                   | life area or project, section, template |
| task_templates  | —                                   | life area or project, section |
| events          | —                                   | life area or project        |
| metrics         | life area or project                | —                           |
| routine_steps   | routine                             | life area or project        |

These belong to their parent outright and are deleted with it: subtasks, template subtasks, event exceptions, metric entries and targets, routine schedules, pauses and logs. Section 4 has the full delete rules.

A metric can also be fed by a routine step (section 7). That is a link, not ownership: the metric keeps its own owner, which may differ from the step's.

### Ownership invariants

1. An item's `life_area_id` equals its project's life area. The database enforces this with a composite foreign key to `projects(id, life_area_id)` while the project has a life area; a plain key on `project_id` checks the project exists either way. For a standalone project's items (`life_area_id` NULL) the composite key isn't checked, so the service copies the project's life area onto its items.
2. Moving a project to another life area moves all its items with it, through that key's `ON UPDATE CASCADE`. Moving a standalone project into an area isn't covered by the key (its items' area is NULL), so the service moves the items and sub-projects itself; both are one undoable change.
3. (Retired Dec 1) A project-owned task no longer needs a life area: its project may be standalone.
4. A section belongs to its item's project, and a section requires a project. Sections never move between projects. Moving a task to another project clears its section.
5. Deleting a section first moves its tasks and task templates to the project's unsectioned list. The service does this, because SQLite's `ON DELETE SET NULL` on a composite key would also clear `project_id`.
6. Nothing can be created in, moved into, or restored into an archived life area or a finished (done or cancelled) project. A project on hold still takes items. Restore or reopen the parent first. The API answers 409.
7. Moving a project to another life area (or out of one) is one undoable change; every item in it goes along, and undo carries them back.
8. Deleting a life area or project with contents asks what happens to them: they go to the Trash too (cascade) or stay without it (unlink). See "Deleting" in section 4.

---

## 3. Status

Archiving is separate from status: an item is archived when `archived_at` is set. Tasks and projects have no archive (Dec 1, Slice 4.2): their lifecycle is their status, and they are hidden while their life area is archived. Whenever a status is set, its timestamp is set with it (`completed_at`, `cancelled_at`), and clearing the status clears the timestamp.

### Lifecycle and effect on owned items

| Item            | States                                       | Done or cancelled →                                                                 | Archived or paused →                          |
| --------------- | -------------------------------------------- | ----------------------------------------------------------------------------------- | --------------------------------------------- |
| Life area       | active, archived                             | —                                                                                   | archives its templates, events, metrics and routine steps; hides its projects and tasks (with confirmation) |
| Project         | active, on hold, done, cancelled             | cancels open tasks and upcoming events; archives task templates, routine steps and metrics (with confirmation) | on hold: nothing changes                      |
| Section         | none                                         | —                                                                                   | —                                             |
| Task            | todo, done, cancelled                        | its checklist stays as it is                                                        | —                                             |
| Subtask         | todo, done                                   | —                                                                                   | —                                             |
| Task template   | active, paused (repeating), archived         | —                                                                                   | stops generating; existing occurrences stay   |
| Event           | upcoming, past (calculated), cancelled       | —                                                                                   | —                                             |
| Metric          | active, archived                             | —                                                                                   | entries and targets are kept                  |
| Routine         | active, paused, archived                     | —                                                                                   | pausing pauses every step                     |
| Routine step    | active, paused, archived                     | —                                                                                   | —                                             |

### Applying the effects

- **Items with no cancelled state** are archived when a cascade would cancel them: task templates, routine steps and metrics.
- **Repeating events in a cascade** end from today, as "this and following" does. Past occurrences stay as history, and one-off upcoming events are cancelled.
- **Finishing a task** leaves its checklist as it is: subtasks are only to do or done.
- **Putting a project on hold** changes nothing else; Reopen (Resume) makes it active again. A project on hold can be completed or cancelled with the usual cascade.
- **Resuming a routine** resumes every step, including steps paused individually before the routine was. Archived steps stay archived.

### Visibility

- Archived items are hidden (`WHERE archived_at IS NULL`); tasks and projects are hidden while their life area is archived (`in_live_area` in `services/visibility.py`).
- Items in the Trash are hidden from every query (`app/models/soft_delete.py`); only the Trash and undo see them.
- Cancelled tasks are hidden by default, with a toggle to show them.

---

## 4. Cascades and undo

Every cascade follows the same steps:

1. **Preview** all affected items.
2. **Confirm** with the user.
3. **Apply** everything in one transaction.
4. **Record** each field change in `status_changes` under one `batch_id`.
5. **Undo** restores the whole batch.

**Exception: tasks.** When the user checks off, cancels or archives a task, it applies immediately with no preview or confirmation. The task and its subtask cascade are still applied in one transaction and recorded under one `batch_id`, so the change can be undone. This exception covers only the user's own actions.

**Routine check-offs and skips** apply immediately too and are recorded for undo: marking a step done or skipped on a day (`PUT /api/routine-steps/{id}/days/{day}`) and skipping a routine's day (`POST /api/routines/{id}/days/{day}/skip`) return a `batch_id`. Undo removes a log the change created (if unchanged since) or puts back the status it replaced; a skipped day's undo removes only the skips it added. Unchecking (back to to-do or missed) isn't recorded: checking again is its undo.

**Logging a metric value** (`POST /api/metrics/{id}/entries`, Home's Log today) applies at once and returns a `batch_id`; undo removes the entry if it is unchanged since.

Previews come from `GET /api/life-areas/{id}/archive/preview` and `GET /api/projects/{id}/preview?action=complete|cancel|archive`, which return every affected item grouped by what happens to it (archived, cancelled, or ends from today). An area's archive lists each project as one row with its contents as counts, then the items the area owns directly. Archiving and status changes return the `batch_id` to undo.

**Confirming.** One confirm dialog serves every cascade and every delete with contents. Previews (cascade and delete) return per-item rows grouped by effect, not only counts: each group is one of cancelled, ends from today, archived, deleted, kept or stops updating, and each row carries the item's name, kind, owner colour and a date or meta line. An archive or status change with nothing going with it applies at once with the undo toast; Delete always asks. Archiving a life area shows the undo toast after the confirmation too.

**Restoring** an archived life area, project or routine restores it and the items its last archive took with it (a routine's steps); items archived on their own before that stay archived, and so does a step whose owning area or project is still inactive. Restore is refused (409) while the parent is archived. Reopening a finished project only makes it active again; undo is how its cancelled items come back.

Undo groups the batch's rows by entity and restores all fields of one entity in a **single UPDATE**. Status and timestamp must change together or the CHECK constraint fails.

`status_changes` records field changes, plus tasks and event exceptions a change created: finishing a "repeat from completion" task creates the next occurrence in the same batch, and undo removes it again if it is unchanged since. Its scope is status changes, cascades, unlinks, series cancellations, task edits other than notes (so filing a task by date or priority can be undone), and changes to one occurrence of a repeating event other than its notes. Series edits, which split series and regenerate occurrences, ask for confirmation instead and can't be undone.

AI agents may call the same service-layer operations, but cascades always require the user's confirmation.

### Deleting

Deleting moves an item to the **Trash** (Dec 1, Slice 4.2): `deleted_at` is set on it and on everything that goes with it, all with the same value, so one delete is one Trash entry. The Trash keeps it for 30 days, then it is purged (deleted for good) by the clean-up job; Delete forever and Empty trash purge at once. Every delete is recorded under a batch, so the toast's Undo (or `POST /api/undo/{batch_id}`) brings it back straight away; the frontend's 6-second delayed `DELETE` still applies to tasks, subtasks, entries and targets.

| Item | Delete rule | Confirmation |
| --- | --- | --- |
| Life area | With contents, two options: **cascade** sends its projects and every item to the Trash with it; **unlink** keeps them: its projects become standalone, its items lose the area (its own metrics, which need an owner, go to the Trash). Without a `mode` the API answers 409. | Two-option dialog with counts |
| Project | With contents: **cascade** sends its sub-projects and items to the Trash; **unlink** moves sub-projects up a level and its items back to its life area (or the Inbox; its metrics go to the area, or to the Trash for a standalone project). Its sections go with it either way. | Two-option dialog with counts |
| Section | Its tasks and templates move to unsectioned first. Deleted at once (no Trash). | Red confirmation |
| One-off task | To the Trash with its subtasks. | Undo toast |
| Recurring occurrence | Can't be deleted, only cancelled, or it would be generated again. | — |
| Task template, recurring task | To the Trash with its open (to-do) occurrences; it leaves the block templates it was in. Done and cancelled occurrences stay; once the template is purged they become plain tasks (`template_id` and `occurrence_date` cleared), as do tasks made from it by hand. | Confirmation with counts |
| Event, one-off | To the Trash with its exceptions; it leaves the block templates it was in. | Confirmation |
| Event, repeating | This one: cancels the occurrence (an exception). This and following: ends the series the day before and deletes later exceptions; from the first occurrence it trashes the series. All: trashes the event. | Series dialog |
| Metric | To the Trash with its entries and targets. | Confirmation with counts |
| Metric entry, metric target, subtask | Deleted for good. | Undo toast |
| Routine | To the Trash with its steps. Refused (409) while any of its steps feeds a metric. | Confirmation with counts |
| Routine step | To the Trash. Refused (409) while it feeds a metric; the message names the metric. | Confirmation with counts |
| Blocks, block steps, durations | Deleted for good (not in the Trash yet). | Red confirmation |
| Attachment (a file on a task) | Deleted for good, row and stored file (Dec 1, Slice 2B.3). A task in the Trash keeps its files, out of reach until it is restored; purging the task deletes them from storage. Uploads never confirmed are cleared after 24 hours. | Undo toast (delayed `DELETE`) |

**Restoring** an entry brings back the item and everything deleted with it. If its parent (owner, routine or parent project) is in the Trash too, the user chooses **Restore with parent** (the parent's entry comes back as well) or **Restore to Inbox** (it comes back alone, with no life area or project). A routine step always comes back with its routine, and a metric with its owner. If the parent was purged, purging already unlinked the item, so it comes back without it: never a 409. A restored item takes its project's current life area.

**Purging** an entry hard-deletes its rows, children first. Anything that points at them and stays (an item deleted on its own earlier, a task made from a template) is unlinked first; a metric left with no owner is purged too.

The rows come from `GET .../delete-preview` on life areas and projects (counts of what they hold), and on task templates, metrics, routines, routine steps and events (an event takes the occurrence's `day` and the `scope`; it also returns how many occurrences are past and whether any are to come). A routine's or step's preview also lists the metrics that block the delete.

--- | --- | --- |
| Life area, project | Only when nothing belongs to it; otherwise 409. A project's sections go with it. | Red confirmation |
| Section | Its tasks and templates move to unsectioned first. | Red confirmation |
| One-off task | Deletes it and its subtasks. | Undo toast |
| Recurring occurrence | Can't be deleted, only cancelled, or it would be generated again. | — |
| Task template, recurring task | Deletes the template, its checklist and its open (to-do) occurrences. Done and cancelled occurrences stay as plain tasks: `template_id` and `occurrence_date` are cleared. Tasks made from it by hand stay, without the link. | Red confirmation with counts |
| Event, one-off | Deletes it and its exceptions. | Red confirmation |
| Event, repeating | This one: cancels the occurrence (an exception). This and following: ends the series the day before and deletes later exceptions; from the first occurrence it deletes the series. All: deletes the event and its exceptions. | Series dialog |
| Metric | Deletes it with its entries and targets. | Red confirmation with counts |
| Metric entry, metric target, subtask | Deletes it. | Undo toast |
| Routine | Deletes it with its schedules, pauses, steps and logs. Refused (409) while any of its steps feeds a metric. | Red confirmation with counts |
| Routine step | Deletes it with its logs and pauses. Refused (409) while it feeds a metric; the message names the metric. | Red confirmation with counts |

The rows come from `GET .../delete-preview` on task templates, metrics, routines, routine steps and events (an event takes the occurrence's `day` and the `scope`; it also returns how many occurrences are past and whether any are to come). A routine's or step's preview also lists the metrics that block the delete. Areas and projects need no preview: only empty ones can be deleted, and a project's sections are on the project.

---

## 5. Repeating items

Repeat rules use the iCalendar `RRULE` format (python-dateutil in the backend, rrule.js in the frontend).

### Editing or cancelling: three choices

As in Google Calendar, changing or cancelling one occurrence of a repeating item offers **This one**, **This and following** or **All**.

| | This one | This and following | All |
| --- | --- | --- | --- |
| **Event** | An exception: change or cancel just that occurrence | End the series the day before (`UNTIL`) and start a new series from this date with the changes. Cancelling only ends the series. | Change or cancel the series |
| **Recurring task** | Change or cancel that one task row | End the template the day before and start a new template from this date with the changes; cancelling only ends the series | Change the template and its unfinished occurrences; cancelling archives it |
| **Routine** | Skip the day: a skipped log for every step | A new schedule row from this date | Replace all schedule rows |

### Events

- A repeating event is one row with an `rrule`, running from `start_date` until `repeat_ends_on` if set. The rule follows the same limits as task templates: no `DTSTART`, `UNTIL` or `COUNT`. Occurrences are calculated when a range is viewed, never stored. A range covers at most 366 days, and includes multi-day occurrences that started earlier and single occurrences moved into it.
- An exception is keyed by the date the occurrence would normally fall on. It either cancels the occurrence or replaces some of its values. There is at most one exception per occurrence.
- Each occurrence keeps the series' length in days.
- **This one** can change any of an occurrence's values, including moving it to other dates. Its changes (all but notes) are recorded, so Undo brings back the values before them, and removes the exception when the change created it. Cancelling it is recorded the same way, so Undo brings it back with any earlier one-off changes kept. Restoring the occurrence instead removes its exception, and with it every one-off change.
- **This and following** and **All** change the series' title, notes, location, times or rule. They can't move dates; edit the event itself to move a whole series. Splitting moves later exceptions to the new series. Cancelling the series ("following" ends it, "all" cancels it) is one undoable batch.
- Cancelling a whole event, or every occurrence of a series, sets `cancelled_at`; uncancelling clears it.
- Changing **All**: changing the timing or the rule removes one-off changes, with a warning first, because their dates no longer line up. Cancelled occurrences stay cancelled. Changing other values (title, notes, location) keeps one-off changes. Removing the rule turns the series into a one-off event.
- **Calendar files:** an event imported from an `.ics` file keeps its UID (`ical_uid`, unique per user); importing a UID that is already here, even in the Trash, skips it. Zoned times become floating times in the user's time zone; all-day dates stay as they are. Exports and the outbound feed write events in the user's zone, with repeating events as one series. The feed is off until the user turns it on, and Regenerate replaces its secret link.
- **Subscribed calendars** (Dec 1, Slice 3.3) are other calendars' `.ics` addresses (https or webcal only). The server fetches each every 15 to 30 minutes, or on Refresh, and caches its occurrences from 3 months back to 12 months ahead in the user's local time. Their events are read-only: they never open the detail panel, never move, and aren't events of the user's (no owner, not in the Inbox, search, exports or the outbound feed). They show on the Calendar and Home while their calendar is visible. A failed refresh keeps the last events and records why. Unsubscribing deletes the calendar and its events at once (no Trash).

### Task templates and recurring tasks

A **task template** holds reusable task content, as in Notion: title, notes, priority, default owner, a checklist of subtasks, and an optional due-date offset. A template with a repeat rule is a **recurring task**; one without is applied by hand.

- **Creating a task from a template** copies everything onto a new task, including the subtasks. The task keeps `template_id` for reference. Later template edits don't change tasks already created, except through "This and following" or "All" on a recurring task.
- **Due dates**: with `due_offset_days`, a created task is due that many days after its occurrence date (recurring) or its creation date (by hand), at `due_time` if set.
- Occurrences of a recurring task are ordinary rows in `tasks`, identified by `(template_id, occurrence_date)`. Only occurrences have an `occurrence_date`.
- **Repeat from schedule** (the default): generate missing occurrences for the viewed week, from today forward.
- **Repeat from completion**: the template has one open occurrence at a time. Finishing or cancelling it creates the next one, counted from that day. Week generation skips these templates, and "This and following" means the same as "All".
- Never recreate an existing occurrence, even if it was moved or cancelled. For that reason an occurrence can't be deleted, only cancelled.
- Paused and archived templates create nothing. Only repeating templates can be paused.
- Done and cancelled occurrences never change. With "This and following" or "All", only the fields actually changed are copied to unfinished occurrences in range.
- When the rule or timing changes, unfinished occurrences that weren't moved are removed and generated again. Moved, done and cancelled occurrences stay.
- Recurring occurrences don't roll over.
- **Repeat rules** use `FREQ` of DAILY, WEEKLY, MONTHLY or YEARLY, without `DTSTART`, `UNTIL` or `COUNT`: the series runs from `starts_on` to `ends_on`. A picker's "ends after N times" is turned into an end date before saving.
- **Editing a template directly** changes only tasks created from then on, as in Notion. Editing the series from one of its occurrences ("This and following" or "All") also updates unfinished occurrences: their title, notes, priority and due date (unless the due date was changed by hand). Checklist changes apply to occurrences created afterwards.
- Removing the repeat rule turns a recurring task into a plain template and clears its schedule.
- **Deleting a template** deletes its checklist and its open occurrences. Done and cancelled occurrences and tasks made from it by hand stay as plain tasks, without the link. See "Deleting" in section 4.

---

## 6. Routines

- A routine's steps are due on the days given by its schedule. Each schedule row applies from its `starts_on` until the next row starts, so changing the schedule never rewrites which past days were due. Every routine has at least one schedule row.
- A step is to-do on a due date until a log row marks it done or skipped, and missed once the day is over. There is at most one log per step per date.
- Pausing records a pause row for the routine or a single step. Paused days are not due, so they never count as missed. Resuming closes the open pause.
- Routines have no life area of their own; each step has one, so one routine can span several life areas.
- A step is due from its own `starts_on` (the day it was added, by default), so a step added to an existing routine has no missed days before it existed.
- **Changing the schedule**: "following" uses the new rule from a date (today by default) and keeps earlier rows; changing it again on the same date replaces that row. "All" replaces every row, so it also changes which past days were due.
- **Checking off**: a step can be marked done on a due day up to today, or skipped on any due day, future ones included. Unchecking returns it to to-do, or missed for a day that's over. Skipping a whole day skips every due step not already checked.
- **Pausing** starts today and resuming ends the pause today, so a day is either paused or due. Resuming a routine also resumes its steps; a step resumed on its own stays not due while its routine is paused.
- A step can feed a metric (section 7). While it does, neither the step nor its routine can be deleted.
- **Streaks** belong to one step and are calculated, never stored: the step's done due days in a row. A missed day resets the count; skipped days, paused days and today (still to do) neither count nor break it.
- **Full days and runs** belong to the routine. A full day is a due day on which every due step was done. Skipped steps are left out of the day; a day with every step skipped, a paused day and today while a step is still to do are neutral (they neither count nor break a run). Today counts as a full day once every due step is done or skipped. A day with a missed step breaks the run. A **run** is full days in a row: the current run, the best run (with its dates) and, across routines, the longest run. When the current run is 0, the best run is shown first. "Streak" is never used for a routine.
- **Restoring** a routine brings back the steps its archive took (section 4).
- Routines are ordered by `routines.sort_order`, set by dragging in the Plan sidebar.

---

## 6a. Blocks

Blocks are reusable, time-boxed execution containers (`docs/BLOCKS_PLAN.md`): the library, scheduling, a block's days, every view and the timer.

- A block has **no owner, no metrics and no notes**. It lives in Plan › Blocks (`/areas/blocks`): the Blocks tab lists the blocks on the left, ordered by dragging there, and edits the selected one (`?block=<id>`, else the first active block) on the right, with its items and schedules. The old `/areas/blocks/:id` address redirects there. The Plan sidebar has only the BLOCKS heading and New block.
- **Items**, in order: a reusable block step, a child block, a task slot, an event slot, a recurring task (a task template with a repeat rule) or a repeating event. A slot may have a label.
- **Nesting** is one level: a block can hold several child blocks, the same one more than once, but a block that holds children can't be a child, and a child can't hold children (422). A block can't hold itself (CHECK).
- **Lengths** resolve live: the item's minutes, else its named duration, else the step's minutes, else the step's named duration. A child block's length is the total of its items. A step or item takes a named duration or minutes, not both. A block's total, and a schedule's end time (start + total, same day only), are derived, never stored.
- **Schedules** put a block on one day (no rule) or on repeating days from `starts_on` to `ends_on`, with an optional start time and an alarm (which needs the start time). A block can have several schedules. Only repeating schedules pause; pausing starts today and resuming ends it today, as for routines.
- **Archiving** a named duration, step, block or schedule hides it and is recorded for undo. Archived steps and child blocks stay in the blocks that use them, marked. Nothing can be added to an archived block, and an archived block can't be scheduled (409).
- **Deleting**: a step in use, or a block used as a child, can't be deleted (409); deleting a named duration clears it where it was used; deleting a block deletes its items, schedules and stored days; deleting the recurring task or event a block points at removes that item.
- **A block's day** follows the live template until something about it changes (a slot filled, the start shifted, a step checked off, the day cancelled); then it is stored (`block_instances`) and later template edits leave it alone. Child blocks are flattened under their title. A recurring task or repeating event in the template is slotted in on the days it occurs.
- **What goes in:** open tasks that are unscheduled or placed on the block's day (an unscheduled one is scheduled on it), and event occurrences covering that day; anything else is 422. A task, or an event occurrence, belongs to at most one block's day (409 unless moved).
- **Time:** items run one after another from the block's start; an event with its own times keeps them and the block runs on after it, spanning it. A block shifts within its own day only, and its open tasks follow (for a recurring task, only that occurrence). Without a start time the block is untimed and leaves its tasks' times alone.
- **Leaving:** a task moved to another day leaves its block and drops the block's times. Blocks never roll over: when rollover moves an unfinished task off a past block, the block keeps a dimmed ghost of it.
- **Checking off:** steps are checked off on the day; a task in a block is completed, cancelled or reopened as a task (and can be undone).
- **Views:** a block's tasks and events show inside it and nowhere else on Home, Tasks › Today, Next 7 days and the Calendar. Views that list tasks (Tasks › All, project boards, area and project agendas) gather each block's tasks into a card for that block's day, showing only the view's own tasks plus "+N other steps" for the rest; a block whose tasks fall in two columns or sections gets a card in each. Boards filtered to an area or project show the blocks holding one of their tasks or events, with only those inside.
- **Timer:** Play on today's block runs its steps and tasks still to do, one at a time (empty slots, events and ghosts are passed over; a step without a length counts up). When a step's time is up it chimes and notifies, then waits, counting the overtime, for Done (check off, next), Skip (next) or +5m, unless auto-advance is on. The time spent on each item is added to its `actual_seconds_spent`; empty slots and ghosts take none. Only one block runs at a time. A block with its alarm on chimes and notifies at its start time today.

---

## 7. Metrics

- A metric belongs to a life area or a project. Its **aggregation** says how a period's entries combine: `sum` (distance), `average` (sleep), `latest` (body weight) or `count` (how many entries have a value other than 0: workouts logged; a manual count is a number, unit `times` by default). Its **direction** says whether higher or lower is better.
- Entries are typed in, for today or an earlier day, never a future one. Several per day are allowed.
- **Format** says how values are shown: `number` (the default), `currency`, `percent` or `duration`. What `unit` means depends on it:
  - number: an optional suffix of 1–20 characters ("km", "pages", "times");
  - currency: an ISO 4217 code, required, `PHP` by default;
  - percent and duration: no unit. A duration is stored in minutes, a percent from 0 to 100.
- The API returns raw numbers with the format and unit; the screen formats them (`Intl.NumberFormat`): ₱1,500, ₱100K on tiles, 35%, 1 h 30 m.
- The New metric form offers presets that only fill in format and unit: Number, Money (any ISO 4217 currency), Percentage, Time, Distance (km/mi/m), Weight (kg/lb/g), Pages, Chapters, Times, Steps, Calories (kcal), Volume (ml/L), Rating (/10). Presets aren't stored.
- A duration is typed with its unit (`30m`, `1.5h`, `1 h 30 m`, `1:30`): a bare number is refused, never read as hours (only `0` needs none).
- Format and unit can change later. Changing the format without a unit resets the unit to that format's default. Stored values are converted only when asked (`convert_values`), and only between units that convert: km and mi, kg and lb, g and kg, ml and L, m and km. Every typed entry and every target's value, range top and start value is multiplied in the same transaction. The Edit metric form offers it (on by default) whenever the units convert.
- **Show in Log today** (`show_in_log_today`, manual metrics) lists the metric in Home's Log today until it has an entry today, even without a per-day or per-week target.
- **Current value**: a new manual metric may come with its current value, which becomes its first entry, dated today, in the same transaction.

### Sources

- A metric's **source** is `manual` (typed entries) or one that derives its entries on read and stores none: `routine_step`, `routine` (a whole routine), `block_time` (minutes spent in one block, or in every block when no block is named), `task_count` (tasks completed in the metric's owner; an area counts its projects' tasks) or `event_time` (minutes of timed events in the metric's owner, up to today, two years back; all-day events don't count). Typing an entry for a derived metric is refused (409).
- A derived metric's format and unit follow from its source and aggregation: `count` is days with a value (number, `days`); the routine sources are days done (`sum`) or a completion rate (`average`, percent); block and event time are durations; tasks done are a number of `tasks`.
- The source can change later (Dec 1, Slice 2B.4), with what it needs. Typed entries are kept while a derived source is in use and come back on switching to manual, which starts again from a plain number unless a format is given.
- A whole-routine metric makes one entry per day any step was due: the share of due steps done (skipped ones left out) for an average, or 1 when every one was done for a sum. Today counts only once every due step is done.
- A block, a routine or a routine step can't be deleted while a metric uses it (409, naming the metric). Purging a routine from the Trash turns its metrics manual.

### Routine-step metrics

- A routine-step metric stores no entries. They are derived on read from the step's logs, one per due day: done counts, a missed day counts as nothing, and skipped days, paused days and days that aren't due are left out. Today counts only once it's done. Typing an entry for it is refused (409).
- Its aggregation is `sum` (days done; format number, unit `days`) or `average` (completion rate; format percent, 0–100). `latest` isn't allowed. A done day is worth 1 for a sum and 100 for an average.
- Targets work as for any metric: "5 days per week", or "80% per month".
- The metric has its own owner, which may differ from the step's.
- Archiving the step (or its routine) keeps the metric's history but adds no new days. The archive day counts only if it was done.
- Deleting the step, or its routine, is refused (409) while the metric uses it.
- A habit like "run 3 times a week" is still a metric with a weekly target; it can now be fed by a routine step instead of typed entries.
### Targets

- A **reach-by** target has a deadline: "70 kg by June 1". It is in progress, met or missed. The value compared is the metric's entries from the target's start date, combined by its aggregation. It may have a **start value**, the baseline its progress is measured from (else zero for a sum or count, the first entry otherwise).
- A **per-period** target repeats: "20 km per week". It shows progress for the current period and met or missed for past ones. An empty end date means it is ongoing.
- A target can be a **range** (`target_max`): met while the value is between its two numbers, whatever the direction ("7–9 h of sleep a night").
- Periods are calendar periods: day, week, month, quarter or year. Weeks start on Monday.
- A period with no entries is worth zero for a sum or a count, so it meets a lower-is-better limit ("at most 2 per day") instead of being missed. An average or latest of nothing stays unknown.
- A current period is met early only for higher-is-better targets; a lower-is-better one stays in progress until the period is over.
- A target can be **paused** (`paused_on`): from that day nothing is judged, its state is **paused**, and it leaves Home's Log today and Needs a push. Resuming a per-period target that was paused after it started ends it the day before the pause and starts a copy today, so the paused periods are never judged; otherwise resuming just clears the pause.
- Changing a target ends the old one yesterday and starts a new one today, so history is kept. A target that starts today or later is simply edited instead. A metric can't have two overlapping targets of the same kind, but it can have one of each.
- A target's state is **upcoming** before its start date. A reach-by target is then **in progress**, **met**, **missed** or **paused**. A per-period target reports its current period (met or in progress), its recent periods (met or missed), counts of each, **paused** while paused and **ended** once its end date has passed.
- Changing a metric's aggregation or direction changes how all its targets are judged, past ones included.

---

## 8. Scheduling and derived values

- **Placement rule**, everywhere (Tasks boards, Calendar, agendas, Home): a task sits on its scheduled date; if it has none, on its due date; if neither, it is Unscheduled. **Overdue** = an open task whose due date is before today; it is listed in Today. Tasks have no start time or duration.
- **Calendar**: Week and Month are FullCalendar day grids (untimed); Quarter and Year are a linear calendar (one row per month). Projects show as bars from `start_date` (or the day they were created) to `due_date` in Quarter and Year; a project with no due date has no bar. Active projects always show; done and cancelled ones follow the Completed and Cancelled filters; archived ones never show. Quarter and Year load `GET /api/days` for their own days (up to 371, with `include_routines=false`, since they show no routines), so viewing them also creates the range's recurring tasks from today on, as Week and Month do.
- Day columns load from one call:
  - `GET /api/week` returns Unscheduled plus seven day columns, Monday to Sunday, optionally for one life area or project.
  - **Unscheduled** holds every to-do task with neither a scheduled nor a due date, from every life area and the Inbox.
  - Each day holds the tasks the placement rule puts on it (done ones included, cancelled ones only on request), its event occurrences, and its due routine steps with their status (to-do, done, skipped or missed). A multi-day event appears on every day it covers, with its real start and end dates.
  - Loading a week first runs rollover and creates the week's missing recurring tasks. Both are safe to repeat.
  - Reordering sets a day's (or Unscheduled's) whole order in one step; tasks not listed keep their order after the listed ones. A day's order covers every task the placement rule puts on it, so a task with only a due date is ordered with that day's scheduled tasks; a task whose edit moves it to another day (or to Unscheduled) goes to the end of it.
- Due dates are a date plus an optional time, and a due time requires a due date.
- Events are all-day when they have no start time. An end time requires a start time, and the end date (the last day, inclusive) can't be before the start date. Upcoming/past is calculated from dates.
- Dragging a one-off event on the Calendar, or its bar's end, gives it new dates through `POST /api/events/{id}/reschedule` (start date, end date): its times stay, a one-day event stores no end date, the timing rules above apply, and the change is recorded so it can be undone. A repeating event is refused (422); dragging or resizing one of its occurrences moves only that occurrence ("this one", `POST /api/events/{id}/occurrences/{day}/edit`), also recorded for undo.
- Unfinished one-off tasks roll over. A task qualifies if it is `todo`, not archived, not a recurring occurrence, and its `scheduled_date` is before today.
  - Rollover runs whenever the board loads a week, which happens on app launch and when the local date changes while the app is open.
  - Rolled-over tasks go to the end of today's list, keeping their order.
  - The task's `scheduled_date` moves to today, however many days it missed, and `rollover_count` goes up by 1 per move.
  - `due_date` doesn't change, and rollovers aren't recorded for undo.
- Derived values are never stored:
  - **Project progress**: done one-off tasks out of those that aren't cancelled or archived. Recurring occurrences don't count.
  - **Project pace** (the project page, `GET /api/projects/{id}/page`): the share of the project's time, from its start date (or creation) to its due date, that has passed; none without a due date. Progress within 5 points of it is on pace, else ahead or behind.
  - **Target state**: in progress, met or missed (see section 7).
  - **Life areas** have no progress.
- The **life areas overview** (`GET /api/life-areas/overview?period=&date=`) compares the active areas over one calendar week, month, quarter or year, all derived on read:
  - **Effort**: done tasks per area by the local date they were completed, in the period and the one before. Archived tasks and Inbox tasks don't count.
  - **Outcomes**: area-owned, active metrics only (a project's metrics belong to its page), each charted by the latest target covering the period:
    - **Every period**: one point per target period that has started; the current one is in progress until it ends. Status is met; on track or behind against the time passed for higher-is-better sums; on track while under a lower-is-better limit; behind otherwise. A past view shows how its last period went.
    - **Reach by a date**: the value counted from the target's start at the end of each step (days in a week, weeks in a month, months in a quarter or year). Status is met, missed, or on track or behind: progress from the start (zero for a sum, the first entry otherwise) against the share of time passed.
    - **No target**: the value of each step, and improving, worsening or steady against the step before.
  - **Projects**: tasks done across each area's active projects (as project progress counts them) against pace, the share of those projects' time that has passed. A project's time runs from its start date (or its creation, if it has none) to its due date; without a due date it counts toward progress but not pace. Within 5 points of pace counts as on pace.
  - **Routine steps done**: per area, each Monday-to-Sunday week's done steps out of those due up to today. Skipped days aren't due; paused days never are.
  - **Wins**: projects finished in the period, per-period targets met in periods that ended in it (grouped per target), and reach-by targets reached in it, newest first.

- An **area page** (`GET /api/life-areas/{id}/page?period=&date=`) shows one area over a calendar period, including its projects' tasks and events:
  - **Metrics**: the area's own metrics, as in the overview's Outcomes. **Projects**: active ones and those finished in the period.
  - **Routines**: each routine with steps in the area, and each such step's status for every day: done, skipped, missed, paused, to-do (today), upcoming or not due.
  - **Task lists**: needs attention (overdue, or rolled over 3 or more times), unscheduled, recurring (templates with a repeat rule), and completed in the period (the newest 100).
  - **Agenda**: from today, or the period's start if later, to its end (nothing for a past period): open tasks scheduled or due in it, events, project due dates, and reach-by target deadlines not yet met.
  - **Contents**: the counts an archive would affect, and whether anything still belongs to the area. Deleting is only offered when nothing does.

- A **routine page** (`GET /api/routines/{id}/page?period=&date=`) shows one routine over a calendar period:
  - **Totals**: completion rate (done ÷ (done + missed)), full days out of due days (days with a step done, missed or still to do), the current run and the best run reached in the period with their dates (a run can start before the period), missed and skipped, each compared with the previous period (none for a year, or before the routine started), plus one point per day (week), week (month, quarter) or month (year) for the tiles' lines.
  - **Step days**: each step's status for every day: done, skipped, missed, paused, to do (today), upcoming, not due, or not started (before the step's `starts_on`).
  - **History**: the schedules and pauses that touch the period, and each step's completion (done of done + missed).
  - An archived routine reads the same way, read-only, opened on the period that holds its archive date; its current run is the final run.
- The **Routines overview** (`GET /api/routines/overview?period=&date=`) shows the same totals across all active routines (the longest run names its routine), each routine's daily share of due steps done and today's done and due steps (skipped ones left out; routines with steps left are **Open today**), the 3 most-missed steps in the period, and **Pick up**: steps whose run of 4 or more done days ended with a miss this week (skipped, paused and not-due days don't break a run; each step once, for its latest such miss).
- The **Projects overview** (`GET /api/projects/overview?period=&date=`) compares projects in active areas over one calendar period, all derived on read:
  - **Stats**: one-off project tasks that aren't archived, as project progress counts them: done in the period (and the one before), on time (done by their due date, of those with one), rollovers per task done, projects finished (on time: by their due date, or with none); open and overdue tasks now, with how many projects they are in. Each has one point per day (week), week (month, quarter) or month (year) up to today; open and overdue points count at the step's end.
  - **Projects**: active ones and those finished in the period, with progress, open and overdue counts, and pace status (as on the project page).
  - **Due next**: active projects due by the end of the period, overdue ones included, soonest first.
  - **Stalled**: active projects with open tasks and nothing done for 14 or more days (counting from the last task done, or the project's start), longest first.
  - **No next step**: active projects that aren't stalled and have no open task, recurring ones included, placed (scheduled, else due) within the next 7 days; overdue tasks count as placed. A project without tasks is listed here as "No tasks yet".
- **Home** (`GET /api/home`) covers today only, with no period:
  - **Today**: open tasks the placement rule puts on today, plus overdue tasks; events that cover today; project due dates and reach-by target deadlines that fall today; tasks completed today.
  - **Routines today**: routine steps due today with their status and step streak.
  - **Log today**: manual metrics, from any owner, with no entry today and a running per-day or per-week target (not paused), or shown there by choice (`show_in_log_today`), with the period's progress and the last 14 days' values for the row's hover sparkline.
  - **Needs a push**: the Inbox count; projects due within 7 days, stalled (nothing done in 14 or more days) or with no next step (nothing scheduled in the next 7 days); metrics behind target.
  - **Coming up**: the next 7 days' events, project due dates and target deadlines.
  - **Header done count**: today's tasks (overdue included) plus today's due routine steps, with skipped steps left out of both counts.
  - **First run**: the setup message shows until there is a life area and at least one task or routine.
  - Quick add on Home creates a task scheduled today with no owner (so it is also in the Inbox).
  - A metric shows once on Home: one in Log today isn't repeated under Needs a push. Per-day targets are never "behind" there (the day isn't over); a project is listed once, as due soon before stalled or no next step.
- **Finished & archived** lists archived life areas, done, cancelled or archived projects, and archived routines. Areas and projects are deleted only when empty; a routine is deleted through the confirm dialog unless one of its steps feeds a metric.
  - Each list is newest first (`GET /api/archive`). Projects are grouped Done, Cancelled and Archived; an archived project is listed under Archived whatever its status, with the day it was archived; the others with the day they were done or cancelled.
  - **Area counts** are what Restore brings back: the projects, tasks and metrics its last archive took that are still archived. "Empty" means nothing belongs to the area, archived items included, so it can be deleted.
  - **Project tasks**: done one-off tasks out of all of them, cancelled and archived ones included (finishing a project cancels its open tasks and archiving it archives them, so progress's own rule would show 0/0). Recurring occurrences don't count.
  - **Routines**: the schedule in force on the archive day, the steps not archived on their own, and the best run: the longest run of full days up to the archive day.
  - Restore and Reopen apply at once with the undo toast; so does Archive for a done or cancelled project. A project can't be restored while its area is archived (409).

### Today and settings

- Settings live in a single-row `settings` table: `open_on_start` (home, tasks or calendar), `time_format` (12h or 24h), `day_ends_at` (an hour from 0 to 4), `auto_backup`, `keep_backups` (7, 14 or 30) and `backup_folder`. Window layout (sidebar width, card sizes) stays in the browser's `localStorage`.
- **Day ends at** shifts "today": until that hour, the previous date is still today. It applies to Home, rollover, routine logs (which day a check-off counts for), completed dates and streaks and runs. The backend reads today from `app.clock.today()`, which applies the setting.
- **Back up everything** downloads a JSON file of all the user's data (Trash included, undo history left out). **Restore from backup** reads one back in one transaction: *Add what's missing* (merge, the default) skips rows already there; *Replace everything* deletes the user's data first. Rows pointing at data the user doesn't own are skipped; a file that breaks a rule imports nothing.
- **Import tasks** reads a CSV (Todoist, TickTick, Notion, Evern's own or any spreadsheet), maps its columns to task fields by their headers (changeable), previews the first five rows and adds every row with a title in one transaction, optionally tagged `import-YYYY-MM-DD`.

### Time and text

- `scheduled_date`, `due_date` and similar are local calendar dates. Event times are local "floating" times with no time zone.
- `_at` datetimes are UTC.
- Times are 12-hour by default (`time_format`); a 12-hour time on the hour drops ":00" (10 AM, 7 – 9 PM). A multi-day event says "Until 3 PM" on its last day.
- Titles are 1–200 characters.
- Notes are Markdown, up to 50,000 characters.
- Search (Ctrl K) matches titles anywhere, ignoring case and accents, and full-text (every word of the query as the start of a word) in project and task notes, subtasks and tag names. `#name` finds tasks by tag.

---

## 9. Where each rule is enforced

The service validates rules the database also enforces, so the API returns a clear 4xx instead of a database error.

| Rule                                                  | Database                                                       | Service                                  |
| ----------------------------------------------------- | -------------------------------------------------------------- | ---------------------------------------- |
| Allowed values, text lengths                          | CHECK                                                          | validates first                          |
| Status matches its timestamp                          | CHECK                                                          | sets both in the same UPDATE             |
| Item's life area equals its project's                 | composite FK to `projects(id, life_area_id)`                   | validates first                          |
| Moving a project moves its items                      | `ON UPDATE CASCADE` on that key                                | —                                        |
| A project link points at a project                    | plain FK on `project_id` (and `parent_project_id`)             | validates first; copies its life area    |
| Rows in the Trash are hidden                          | —                                                              | `soft_delete.py` filters every ORM SELECT |
| Section belongs to the item's project                 | composite FK to `project_sections(id, project_id)`             | validates first                          |
| Deleting a section keeps its tasks                    | blocks the delete while tasks use it                           | moves them to unsectioned first          |
| Occurrence date requires a template                   | CHECK                                                          | —                                        |
| Schedule columns only on repeating templates          | CHECK                                                          | validates first                          |
| One occurrence per template per date                  | unique index                                                   | never recreates or deletes occurrences   |
| One exception per event occurrence                    | unique index                                                   | —                                        |
| Target kind matches period and deadline               | CHECK                                                          | validates first                          |
| No overlapping targets of one kind                    | —                                                              | enforced here only                       |
| A metric's unit fits its format                       | CHECK                                                          | validates first, fills defaults          |
| Routine-step metric: has a step, sum or average, fixed format | CHECK                                                  | validates first                          |
| No typed entries on a routine-step metric             | —                                                              | enforced here only                       |
| A step feeding a metric isn't deleted                 | foreign key from `metrics.routine_step_id`                     | refuses first, naming the metric         |
| One open pause per routine or step                    | partial unique index                                           | validates first                          |
| One routine log per step per date                     | unique index                                                   | —                                        |
| Blocks nest one level, never inside themselves        | CHECK (`no_self_child`)                                        | refuses grandchildren (422)              |
| A block item's target matches its kind                | CHECK                                                          | validates first                          |
| One open pause per block schedule                     | partial unique index                                           | pausing twice changes nothing            |
| A task or event occurrence is in at most one block    | partial unique indexes                                         | slice 2                                  |
| Ids are never reused                                  | UUIDv7 made in Python                                          | —                                        |
| One settings row                                      | CHECK (`id = 1`)                                               | creates it with defaults on first read   |
| No new items under an inactive parent                 | —                                                              | enforced here only                       |
| Cascades, unlinks, undo                               | —                                                              | enforced here only                       |
| Repeat generation and series edits                    | —                                                              | enforced here only                       |

---

## 10. Open questions

None at the moment. When the spec leaves a question unsettled, add it here, then move the answer into the sections above and the decision log once it's decided.
