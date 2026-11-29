---
name: feedback-triage
description: Read and triage feedback (bugs, frictions, UI, features, and modules) and their attached task notes logged under the "Life OS App" project in the local SQLite database. Guides running /plan or /grill-me on selected items.
---

# Feedback Triage Skill (Life OS App)

This skill provides an automated workflow to fetch, review, and plan implementation for feedback items recorded directly inside the user's Life OS application under **Career → Life OS App** (Project ID `7`).

## Project Context & Location
- **Life Area**: Career (or matching active area for "Career")
- **Project Name**: `Life OS App` (ID `7`)
- **Sections**:
  - `Bugs`: Defects, unintended behaviors, edge-case crashes, functional regressions.
  - `Frictions`: Pain points, sluggish interactions, confusing UX patterns.
  - `UI`: Visual design, layout, theming, styling, and component polish.
  - `Features`: Concrete functional additions, new capabilities, new screens.
  - `Modules`: Larger standalone modules, major subsystems, or cross-cutting capabilities.
- **Database Path**: `backend/data/life_os.db` (SQLite)

---

## Workflow

### 1. Fetch Feedback Items & Attached Notes
Query the database using Python or PowerShell to inspect the current active sections, open tasks (`archived_at IS NULL` and `status != 'done'` / `status != 'cancelled'`), their attached Markdown notes (`t.notes`), and any subtasks:

```powershell
@'
import sqlite3, json

conn = sqlite3.connect(r'backend/data/life_os.db')
conn.row_factory = sqlite3.Row
cur = conn.cursor()

sections = {
    r['id']: r['title']
    for r in cur.execute("SELECT id, title FROM project_sections WHERE project_id = 7 ORDER BY sort_order, id")
}

tasks = cur.execute("""
    SELECT t.id, t.title, t.section_id, t.notes, t.status, t.priority
    FROM tasks t
    WHERE t.project_id = 7 AND t.archived_at IS NULL AND t.status NOT IN ('done', 'cancelled')
    ORDER BY COALESCE(t.section_id, 999999), t.sort_order, t.id
""").fetchall()

subtasks_by_task = {}
for s in cur.execute("""
    SELECT s.task_id, s.id, s.title, s.status
    FROM subtasks s
    JOIN tasks t ON s.task_id = t.id
    WHERE t.project_id = 7 AND t.archived_at IS NULL AND t.status NOT IN ('done', 'cancelled')
    ORDER BY s.sort_order, s.id
"""):
    subtasks_by_task.setdefault(s['task_id'], []).append(dict(s))

grouped = {}
for t in tasks:
    item = dict(t)
    if t['id'] in subtasks_by_task:
        item['subtasks'] = subtasks_by_task[t['id']]
    sec = sections.get(t['section_id'], "Unsectioned")
    grouped.setdefault(sec, []).append(item)

print(json.dumps(grouped, indent=2))
'@ | python -
```

Always read `t.notes` (and any `subtasks`) in full for every fetched task—do not rely on `t.title` alone, as the user frequently attaches implementation details, reproduction steps, or design context in task notes.

---

### 2. Group & Present to the User
When the user asks for feedback, backlog items, or what to work on next:
1. List each section (`Bugs`, `Frictions`, `UI`, `Features`, `Modules`, plus any other/unsectioned items if present).
2. Display task IDs and titles with clickable link anchors or badges.
3. Read and surface any attached Markdown notes (`t.notes`) and subtasks—summarize key context or quote details directly so nothing in the notes is overlooked.

---

### 3. Integrated `/plan` & `/grill-me` Workflow

Whenever the user selects an item (or asks to work on one):
- First, read the full `t.notes` (and `subtasks`) for the selected task(s) so you incorporate all existing context and avoid re-asking questions already answered in the notes.

#### Mode A: Interactive Alignment via `/grill-me`
When the feedback item is a **Friction**, **Module**, **UI** change with open design choices, or an underspecified **Feature**:
1. Recommend and initiate an interactive `/grill-me` session.
2. Ask 2–4 targeted clarifying questions (not already answered in `t.notes`) covering:
   - UX/Interaction details (shortcuts, modals, layout, placement).
   - Backend/Data impact (does this require schema migration, DB indexes, cascade rules?).
   - Scope constraints (what is non-negotiable vs what can be deferred?).
3. Refine the specification based on the user's answers.

#### Mode B: Structured Planning via `/plan`
Once requirements are crisp (or for well-defined **Bugs** / straightforward **UI** or **Features**):
1. Recommend and execute a structured `/plan`, using both the task title and `t.notes` as specification input.
2. Produce an actionable implementation artifact with:
   - Affected files and models (e.g. `CLAUDE.md`, schemas, routers, frontend components).
   - Verification checklist (`just check`, `just test`, `just e2e`, Playwright locator checks).
   - Domain rule safeguards (per `docs/DOMAIN.md` and `docs/project_details.md`).

---

### 4. Updating Item Status After Completion
Once an item is successfully built, verified, and merged:
- Update `docs/LOG.md` under the current date with the resolution.
- Mark the task done or update its status in `life_os.db`:
```python
cur.execute(
    "UPDATE tasks SET status = 'done', completed_at = CURRENT_TIMESTAMP WHERE id = ?",
    (task_id,),
)
conn.commit()
```
