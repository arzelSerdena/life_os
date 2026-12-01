"""Import tasks from a CSV file: Evern's own tasks CSV, or an export from Todoist, TickTick,
Notion or any spreadsheet with a title column.

The headers are mapped to task fields automatically (the person can change the mapping),
a preview shows the first rows as they'll be read, and the import adds every task in one
transaction. A task's project or area column files it under the project or life area of
that name; anything else lands in the Inbox.
"""

import csv
import io
import re
from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import date, datetime
from typing import Literal
from uuid import UUID

from dateutil import parser as date_parser
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import clock
from app.errors import UnprocessableError
from app.models import LifeArea, Project, Tag, Task, TaskTag
from app.models.base import new_id, utc_now
from app.services.task_rules import next_position
from app.services.visibility import in_live_area

Source = Literal["evern", "todoist", "ticktick", "generic"]
Field = Literal[
    "title",
    "notes",
    "status",
    "priority",
    "scheduled_date",
    "due_date",
    "tags",
    "project",
    "area",
    "estimate_minutes",
]
FIELDS: tuple[Field, ...] = (
    "title",
    "notes",
    "status",
    "priority",
    "scheduled_date",
    "due_date",
    "tags",
    "project",
    "area",
    "estimate_minutes",
)
Mapping = dict[Field, str | None]

# Header names (lowercased, letters and digits only) each field is found under, best
# first. The title goes first, so a file with both Title and Content reads Content as notes.
ALIASES: dict[Field, tuple[str, ...]] = {
    "title": ("title", "name", "taskname", "tasktitle", "task", "content", "subject"),
    "notes": ("notes", "note", "description", "content", "details", "body"),
    "status": ("status", "done", "completed", "iscompleted", "complete", "state", "checked"),
    "priority": ("priority", "prio", "importance"),
    "scheduled_date": (
        "scheduled",
        "scheduleddate",
        "scheduledon",
        "startdate",
        "start",
        "dodate",
        "when",
    ),
    "due_date": ("due", "duedate", "dueon", "deadline", "date"),
    "tags": ("tags", "tag", "labels", "label"),
    "project": ("project", "projectname", "list", "listname"),
    "area": ("area", "lifearea", "foldername", "folder"),
    "estimate_minutes": (
        "estimatemin",
        "estimate",
        "estimateminutes",
        "timeestimate",
        "duration",
    ),
}

MAX_ROWS = 10_000
PREVIEW_ROWS = 5
_HEADER_SCAN = 10  # TickTick puts a few lines of metadata above its header


@dataclass
class ParsedRow:
    title: str
    notes: str | None = None
    status: Literal["todo", "done", "cancelled"] = "todo"
    priority: Literal["high", "medium", "low", "none"] = "none"
    scheduled_date: date | None = None
    due_date: date | None = None
    tags: list[str] = field(default_factory=list)
    project_id: object | None = None
    life_area_id: object | None = None
    owner: str = "Inbox"
    estimate_minutes: int | None = None
    warnings: list[str] = field(default_factory=list)


@dataclass
class CsvPreview:
    source: Source
    headers: list[str]
    mapping: Mapping
    total: int
    skipped: int
    rows: list[ParsedRow]
    tag: str


@dataclass
class CsvImportResult:
    created: int
    skipped: int
    tag: str | None


def import_tag_name() -> str:
    return f"import-{clock.today().isoformat()}"


def preview(session: Session, content: str, mapping: Mapping | None = None) -> CsvPreview:
    table = _read(content, mapping)
    owners = _Owners(session)
    rows: list[ParsedRow] = []
    total = 0
    for raw in table.rows:
        row = _parse(raw, table, owners)
        if row is None:
            continue
        total += 1
        if len(rows) < PREVIEW_ROWS:
            rows.append(row)
    return CsvPreview(
        source=table.source,
        headers=table.headers,
        mapping=table.mapping,
        total=total,
        skipped=len(table.rows) - total,
        rows=rows,
        tag=import_tag_name(),
    )


def import_tasks(
    session: Session, content: str, mapping: Mapping | None = None, *, tag_imported: bool = False
) -> CsvImportResult:
    """Add every row with a title as a task, all in one transaction."""
    table = _read(content, mapping)
    if not table.mapping.get("title"):
        raise UnprocessableError("Choose the column that holds the task titles.")
    owners = _Owners(session)
    parsed = [row for raw in table.rows if (row := _parse(raw, table, owners)) is not None]
    if not parsed:
        raise UnprocessableError("No rows with a title to import.")
    import_tag = import_tag_name() if tag_imported else None
    tags = _Tags(session)
    positions: dict[date | None, int] = {}
    links: list[tuple[UUID, UUID]] = []
    now = utc_now()
    for row in parsed:
        day = row.scheduled_date or row.due_date
        if day not in positions:
            positions[day] = next_position(session, day)
        task = Task(
            id=new_id(),
            title=row.title,
            notes=row.notes,
            status=row.status,
            priority=row.priority,
            scheduled_date=row.scheduled_date,
            due_date=row.due_date,
            estimate_minutes=row.estimate_minutes,
            life_area_id=row.life_area_id,
            project_id=row.project_id,
            completed_at=now if row.status == "done" else None,
            cancelled_at=now if row.status == "cancelled" else None,
            sort_order=positions[day],
        )
        positions[day] += 1
        session.add(task)
        names = [*row.tags, *([import_tag] if import_tag else [])]
        links.extend((task.id, tag.id) for tag in tags.resolve(names))
    session.flush()  # tasks and tags before the links that point at them
    session.add_all(TaskTag(task_id=task_id, tag_id=tag_id) for task_id, tag_id in links)
    session.commit()
    return CsvImportResult(
        created=len(parsed), skipped=len(table.rows) - len(parsed), tag=import_tag
    )


# ---------- reading the file


@dataclass
class _Table:
    source: Source
    headers: list[str]
    mapping: Mapping
    rows: list[dict[str, str]]


def _key(header: str) -> str:
    return re.sub(r"[^a-z0-9]", "", header.lower())


def _read(content: str, mapping: Mapping | None) -> _Table:
    text = content.removeprefix("\ufeff")
    try:
        dialect = csv.Sniffer().sniff(text[:4096], delimiters=",;\t")
    except csv.Error:
        dialect = csv.excel
    lines = [line for line in csv.reader(io.StringIO(text, newline=""), dialect) if any(line)]
    if not lines:
        raise UnprocessableError("The file is empty.")
    chosen = mapping.get("title") if mapping else None
    header_at = _find_header(lines, chosen)
    headers = [header.strip() for header in lines[header_at]]
    source = _source({_key(header) for header in headers})
    if mapping is None:
        mapping = auto_map(headers)
    else:
        for name in FIELDS:
            mapping.setdefault(name, None)
        unknown = [header for header in mapping.values() if header and header not in headers]
        if unknown:
            raise UnprocessableError(f"The file has no column {unknown[0]!r}.")
    pairs = list(enumerate(headers))
    rows = [
        {header: line[index].strip() if index < len(line) else "" for index, header in pairs}
        for line in lines[header_at + 1 :]
        if any(cell.strip() for cell in line)
    ]
    if len(rows) > MAX_ROWS:
        raise UnprocessableError(f"The file has more than {MAX_ROWS:,} rows.")
    return _Table(source=source, headers=headers, mapping=mapping, rows=rows)


def _find_header(lines: Sequence[Sequence[str]], chosen: str | None) -> int:
    """The header line: the first with a title column (TickTick puts a few lines of
    metadata above it), else the first with the chosen title column, else the first."""
    titles = set(ALIASES["title"])
    for index, line in enumerate(lines[:_HEADER_SCAN]):
        if any(_key(cell) in titles for cell in line):
            return index
    for index, line in enumerate(lines[:_HEADER_SCAN]):
        if chosen and chosen in (cell.strip() for cell in line):
            return index
    return 0


def _source(keys: set[str]) -> Source:
    if {"type", "content", "priority"} <= keys:
        return "todoist"
    if "taskid" in keys or {"kind", "listname"} <= keys:
        return "ticktick"
    if {"title", "status", "area", "project", "section"} <= keys:
        return "evern"
    return "generic"


def auto_map(headers: Sequence[str]) -> Mapping:
    """Each field's column, by the aliases; each column is used once."""
    by_key: dict[str, str] = {}
    for header in headers:
        by_key.setdefault(_key(header), header)
    used: set[str] = set()
    mapping: Mapping = {}
    for name in FIELDS:
        mapping[name] = None
        for alias in ALIASES[name]:
            header = by_key.get(alias)
            if header is not None and header not in used:
                mapping[name] = header
                used.add(header)
                break
    return mapping


# ---------- reading a row


def _parse(raw: dict[str, str], table: _Table, owners: _Owners) -> ParsedRow | None:
    def cell(name: Field) -> str:
        header = table.mapping.get(name)
        return raw.get(header, "").strip() if header else ""

    if table.source == "todoist" and _key(raw.get(_header(table, "type"), "task")) != "task":
        return None  # sections and comments
    if table.source == "ticktick" and _key(raw.get(_header(table, "kind"), "")) == "note":
        return None
    title = cell("title")[:200].strip()
    if not title:
        return None
    row = ParsedRow(title=title)
    row.notes = cell("notes")[:50_000] or None
    row.status = _status(cell("status"), table.source)
    row.priority = _priority(cell("priority"), table.source, row.warnings)
    row.scheduled_date = _date(cell("scheduled_date"), "scheduled date", row.warnings)
    row.due_date = _date(cell("due_date"), "due date", row.warnings)
    row.tags = _tags(cell("tags"))
    row.estimate_minutes = _minutes(cell("estimate_minutes"), row.warnings)
    owners.file(row, project=cell("project"), area=cell("area"))
    return row


def _header(table: _Table, key: str) -> str:
    return next((header for header in table.headers if _key(header) == key), "")


_DONE = {"done", "completed", "complete", "x", "true", "yes", "checked", "closed", "finished"}
_CANCELLED = {"cancelled", "canceled", "wontdo", "abandoned", "dropped"}


_TICKTICK_STATUS: dict[str, Literal["todo", "done", "cancelled"]] = {
    "1": "done",
    "2": "done",
    "-1": "cancelled",
}


def _status(value: str, source: Source) -> Literal["todo", "done", "cancelled"]:
    key = _key(value) if value != "-1" else "-1"
    if source == "ticktick":
        return _TICKTICK_STATUS.get(key, "todo")
    if key in _DONE or key == "1" or value == "✓":
        return "done"
    if key in _CANCELLED:
        return "cancelled"
    return "todo"


_PRIORITY_WORDS: dict[str, Literal["high", "medium", "low", "none"]] = {
    "high": "high",
    "highest": "high",
    "urgent": "high",
    "critical": "high",
    "p1": "high",
    "medium": "medium",
    "med": "medium",
    "normal": "medium",
    "p2": "medium",
    "low": "low",
    "lowest": "low",
    "p3": "low",
    "none": "none",
    "p4": "none",
    "": "none",
}
_PRIORITY_NUMBERS: dict[Source, dict[str, Literal["high", "medium", "low", "none"]]] = {
    # Todoist's API numbers: 4 is its p1.
    "todoist": {"4": "high", "3": "medium", "2": "low", "1": "none"},
    "ticktick": {"5": "high", "3": "medium", "1": "low", "0": "none"},
    "evern": {"1": "high", "2": "medium", "3": "low", "4": "none", "0": "none"},
    "generic": {"1": "high", "2": "medium", "3": "low", "4": "none", "0": "none"},
}


def _priority(
    value: str, source: Source, warnings: list[str]
) -> Literal["high", "medium", "low", "none"]:
    key = _key(value)
    if key in _PRIORITY_NUMBERS[source]:
        return _PRIORITY_NUMBERS[source][key]
    if key in _PRIORITY_WORDS:
        return _PRIORITY_WORDS[key]
    warnings.append(f"Unknown priority {value!r}")
    return "none"


def _date(value: str, label: str, warnings: list[str]) -> date | None:
    # Notion writes a range as "November 18, 2026 → November 20, 2026"; take the start.
    text = value.split("→")[0].strip()
    if not text:
        return None
    try:
        return date.fromisoformat(text)
    except ValueError:
        pass
    try:
        moment = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        today = clock.today()
        try:
            moment = date_parser.parse(text, default=datetime(today.year, today.month, today.day))
        except ValueError, OverflowError:
            warnings.append(f"Couldn't read the {label} {value!r}")
            return None
    if moment.tzinfo is not None:
        return moment.astimezone(clock.timezone()).date()
    return moment.date()


def _tags(value: str) -> list[str]:
    """Tag names: split on commas and semicolons, spaces inside one become dashes."""
    names: list[str] = []
    for part in re.split(r"[,;]", value):
        name = re.sub(r"\s+", "-", part.strip().lstrip("#").replace("#", ""))[:40]
        if name and name.lower() not in {existing.lower() for existing in names}:
            names.append(name)
    return names[:19]  # one is left for the import tag


def _minutes(value: str, warnings: list[str]) -> int | None:
    if not value:
        return None
    try:
        minutes = round(float(value))
    except ValueError:
        warnings.append(f"Couldn't read the estimate {value!r}")
        return None
    return minutes if 1 <= minutes <= 1440 else None


# ---------- where the tasks go


class _Owners:
    """Open projects and live life areas by name, matched whatever the case."""

    def __init__(self, session: Session) -> None:
        self.projects: dict[str, tuple[object, object | None, str]] = {}
        for project_id, area_id, title in session.execute(
            select(Project.id, Project.life_area_id, Project.title).where(
                Project.status.in_(("active", "on_hold")), in_live_area(Project.life_area_id)
            )
        ):
            self.projects.setdefault(title.strip().lower(), (project_id, area_id, title))
        self.areas: dict[str, tuple[object, str]] = {}
        for area_id, title in session.execute(
            select(LifeArea.id, LifeArea.title).where(LifeArea.archived_at.is_(None))
        ):
            self.areas.setdefault(title.strip().lower(), (area_id, title))

    def file(self, row: ParsedRow, *, project: str, area: str) -> None:
        """A project of that name first, then a life area (TickTick's lists may be either)."""
        for name in (project, area):
            key = name.strip().lower()
            if not key:
                continue
            if key in self.projects:
                row.project_id, row.life_area_id, row.owner = self.projects[key]
                return
            if key in self.areas:
                row.life_area_id, row.owner = self.areas[key]
                return
        if project or area:
            row.warnings.append(f"No open project or area named {project or area!r}: Inbox")


class _Tags:
    """Tags by name, made when missing."""

    def __init__(self, session: Session) -> None:
        self.session = session
        self.by_name = {tag.name.lower(): tag for tag in session.scalars(select(Tag))}

    def resolve(self, names: Sequence[str]) -> list[Tag]:
        found: list[Tag] = []
        for name in names:
            tag = self.by_name.get(name.lower())
            if tag is None:
                tag = Tag(id=new_id(), name=name)
                self.session.add(tag)
                self.by_name[name.lower()] = tag
            if tag not in found:
                found.append(tag)
        return found
