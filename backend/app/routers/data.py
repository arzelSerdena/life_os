from fastapi import APIRouter, Response
from sqlalchemy.engine import make_url

from app.config import app_version
from app.db import SessionDep
from app.rate_limit import rate_limit
from app.schemas.data import AboutRead
from app.services import export

router = APIRouter(prefix="/api", tags=["data"])


@router.get(
    "/export",
    dependencies=[rate_limit("export", 6)],
    response_class=Response,
    responses={
        200: {
            "content": {"application/zip": {"schema": {"type": "string", "format": "binary"}}},
            "description": "A zip with one CSV per table",
        }
    },
)
def export_data(session: SessionDep) -> Response:
    name, content = export.export_zip(session)
    return Response(
        content=content,
        media_type="application/zip",
        headers={"Content-Disposition": f'attachment; filename="{name}"'},
    )


@router.get("/about")
def get_about(session: SessionDep) -> AboutRead:
    url = make_url(str(session.get_bind().engine.url))
    where = f"{url.database} on {url.host}" + (f":{url.port}" if url.port else "")
    return AboutRead(version=app_version(), database=where)
