"""The upload and download URLs `LocalStorage` signs, for development and tests.

R2 serves these in production. A request needs no sign-in, only a valid, unexpired
signature, as with R2's own URLs. Left out of the OpenAPI schema: browsers reach these
through the URLs the API hands out, never through the generated client.
"""

from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, Request, status
from fastapi.responses import FileResponse, Response

from app.rate_limit import rate_limit_by_ip
from app.storage import (
    DOWNLOAD_TYPE,
    MAX_FILE_BYTES,
    LocalStorage,
    content_disposition,
    get_storage,
    served_type,
)

router = APIRouter(prefix="/api/storage/local", include_in_schema=False)


def _local() -> LocalStorage:
    storage = get_storage()
    if not isinstance(storage, LocalStorage):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Not Found")
    return storage


def _refused() -> HTTPException:
    return HTTPException(status.HTTP_403_FORBIDDEN, "That link is invalid or has expired")


@router.put("/{key:path}", dependencies=[rate_limit_by_ip("upload", 60)])
async def upload_local_file(
    key: str,
    request: Request,
    content_type: str,
    size: int,
    expires: int,
    sig: Annotated[str, Query(max_length=128)],
) -> Response:
    storage = _local()
    if not storage.verify("put", key, expires, sig, f"{content_type}\n{size}"):
        raise _refused()
    if request.headers.get("content-type", "") != content_type:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Content-Type doesn't match the link")
    body = bytearray()
    async for chunk in request.stream():
        body.extend(chunk)
        if len(body) > min(size, MAX_FILE_BYTES):
            raise HTTPException(status.HTTP_413_CONTENT_TOO_LARGE, "The file is too large")
    if len(body) != size:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "The file isn't the declared size")
    storage.write(key, bytes(body))
    return Response(status_code=status.HTTP_200_OK)


@router.get("/{key:path}")
def download_local_file(
    key: str,
    filename: str,
    expires: int,
    sig: Annotated[str, Query(max_length=128)],
    type: str = DOWNLOAD_TYPE,
) -> FileResponse:
    storage = _local()
    if type != served_type(type) or not storage.verify(
        "get", key, expires, sig, f"{filename}\n{type}"
    ):
        raise _refused()
    path = storage.path(key)
    if not path.is_file():
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Not Found")
    return FileResponse(
        path,
        media_type=type,
        headers={"Content-Disposition": content_disposition(filename)},
    )
