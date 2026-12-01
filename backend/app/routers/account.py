from typing import Any

from fastapi import APIRouter, HTTPException, Response, status

from app.db import SessionDep
from app.schemas.common import ErrorResponse
from app.services import account as service

router = APIRouter(prefix="/api/account", tags=["account"])

FAILED: dict[int | str, dict[str, Any]] = {502: {"model": ErrorResponse}}


@router.delete("", status_code=status.HTTP_204_NO_CONTENT, responses=FAILED)
def delete_account(session: SessionDep) -> Response:
    """Delete the signed-in user's account: all their data, Trash included, for good, and
    their sign-in. Answers 502 when the data is gone but the sign-in couldn't be removed;
    sending the request again finishes the job."""
    try:
        service.delete_account(session)
    except service.SignInAccountError as error:
        raise HTTPException(
            status.HTTP_502_BAD_GATEWAY,
            "Your data is deleted, but your sign-in couldn't be removed. Try again.",
        ) from error
    return Response(status_code=status.HTTP_204_NO_CONTENT)
