"""Moving data in and out: the JSON workspace backup and the tasks CSV."""

from dataclasses import asdict
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Body, Query, Response
from fastapi.responses import JSONResponse

from app.db import SessionDep
from app.rate_limit import rate_limit
from app.schemas.portability import (
    CsvImportRequest,
    CsvImportResult,
    CsvMapping,
    CsvPreview,
    CsvPreviewRow,
    JsonImportResult,
)
from app.services import csv_import, export, json_import

router = APIRouter(prefix="/api", tags=["data"])


@router.get(
    "/export/json",
    dependencies=[rate_limit("export", 6)],
    responses={200: {"description": "Every row the user owns, by table"}},
)
def export_json(session: SessionDep) -> JSONResponse:
    name, backup = export.export_json(session)
    return JSONResponse(
        backup,
        headers={
            "Content-Disposition": f'attachment; filename="{name}"',
            "X-Schema-Version": str(export.SCHEMA_VERSION),
        },
    )


@router.post("/import/json", dependencies=[rate_limit("import", 4)])
def import_json(
    session: SessionDep,
    backup: Annotated[dict[str, Any], Body()],
    mode: Annotated[Literal["merge", "replace"], Query()] = "merge",
) -> JsonImportResult:
    """Merge adds what isn't there yet; Replace deletes all of the user's data first."""
    result = json_import.import_json(session, backup, mode)
    return JsonImportResult(**asdict(result))


@router.get(
    "/export/tasks.csv",
    dependencies=[rate_limit("export", 6)],
    response_class=Response,
    responses={200: {"content": {"text/csv": {"schema": {"type": "string"}}}}},
)
def export_tasks_csv(session: SessionDep) -> Response:
    name, content = export.export_tasks_csv(session)
    return Response(
        content=content.encode("utf-8"),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{name}"'},
    )


def _mapping(data: CsvImportRequest) -> csv_import.Mapping | None:
    return data.mapping.model_dump() if data.mapping else None  # type: ignore[return-value]


@router.post("/import/tasks.csv/preview", dependencies=[rate_limit("import-preview", 30)])
def preview_tasks_csv(session: SessionDep, data: CsvImportRequest) -> CsvPreview:
    preview = csv_import.preview(session, data.content, _mapping(data))
    return CsvPreview(
        source=preview.source,
        headers=preview.headers,
        mapping=CsvMapping(**preview.mapping),
        total=preview.total,
        skipped=preview.skipped,
        rows=[
            CsvPreviewRow(
                title=row.title,
                notes=row.notes,
                status=row.status,
                priority=row.priority,
                scheduled_date=row.scheduled_date,
                due_date=row.due_date,
                tags=row.tags,
                owner=row.owner,
                estimate_minutes=row.estimate_minutes,
                warnings=row.warnings,
            )
            for row in preview.rows
        ],
        tag=preview.tag,
    )


@router.post("/import/tasks.csv", dependencies=[rate_limit("import", 4)])
def import_tasks_csv(session: SessionDep, data: CsvImportRequest) -> CsvImportResult:
    result = csv_import.import_tasks(
        session, data.content, _mapping(data), tag_imported=data.tag_imported
    )
    return CsvImportResult(**asdict(result))
