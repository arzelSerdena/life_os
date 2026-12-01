"""Where uploaded files live: Cloudflare R2 in production, a local folder in development.

Files never pass through the API. The API hands the browser a short-lived signed URL, and
the browser uploads to it and downloads from it directly. Every object a user owns sits
under `users/{user_id}/`, so deleting an account can clear them all by prefix:

    users/{user_id}/{attachment_id}/{filename}

Downloads always carry `Content-Disposition: attachment`, so an uploaded HTML or SVG file
is saved, never run on the app's origin. They are served as `application/octet-stream`,
except raster images (`INLINE_IMAGE_TYPES`), which keep their type so an `<img>` can show
them as a thumbnail.

- `R2Storage` signs S3 URLs for the R2 bucket (`app.s3`, signature v4).
- `LocalStorage` writes under `local_storage_dir` and signs its own URLs with an HMAC; the
  routes in `app.routers.local_storage` check them. It needs no network, so tests and
  offline development work the same way.
"""

import hashlib
import hmac
import re
import secrets
import time
from collections.abc import Iterable
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path
from typing import Literal, Protocol
from urllib.parse import quote, urlencode

from app.config import Settings, get_settings
from app.s3 import S3Client, S3Error

MAX_FILE_BYTES = 10 * 1024 * 1024
UPLOAD_URL_SECONDS = 15 * 60
DOWNLOAD_URL_SECONDS = 60 * 60
MAX_FILENAME_LENGTH = 150
LOCAL_ROUTE = "/api/storage/local"

Operation = Literal["put", "get"]
# Image types safe to serve as themselves: none of them can run script. SVG is left out.
INLINE_IMAGE_TYPES = frozenset({"image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"})
DOWNLOAD_TYPE = "application/octet-stream"


class StorageError(RuntimeError):
    """The storage backend refused or couldn't be reached."""


@dataclass(frozen=True)
class SignedUpload:
    """How the browser uploads one file: send `method` to `url` with these headers."""

    url: str
    method: Literal["PUT"] = "PUT"
    headers: dict[str, str] = field(default_factory=dict)
    expires_in: int = UPLOAD_URL_SECONDS


class Storage(Protocol):
    def sign_upload(self, key: str, *, content_type: str, size: int) -> SignedUpload: ...

    def sign_download(self, key: str, *, filename: str, content_type: str | None = None) -> str:
        """A URL that downloads the object. `content_type` is served only when it is one
        of `INLINE_IMAGE_TYPES`; anything else is `application/octet-stream`."""
        ...

    def size(self, key: str) -> int | None:
        """The stored object's size in bytes, or None when nothing is there."""
        ...

    def delete(self, keys: Iterable[str]) -> None: ...

    def delete_prefix(self, prefix: str) -> int:
        """Delete every object under `prefix`; returns how many went."""
        ...


# ---------- keys


_UNSAFE = re.compile(r"[^A-Za-z0-9._ -]+")


def safe_filename(filename: str) -> str:
    """A file name that can't climb out of its folder or break a header."""
    name = filename.replace("\\", "/").rsplit("/", 1)[-1]
    name = _UNSAFE.sub("_", name).strip(" .")
    if not name:
        return "file"
    if len(name) > MAX_FILENAME_LENGTH:
        stem, dot, ext = name.rpartition(".")
        ext = ext[:20] if dot else ""
        name = (stem or name)[: MAX_FILENAME_LENGTH - len(ext) - 1] + (f".{ext}" if ext else "")
    return name


def user_prefix(user_id: str) -> str:
    return f"users/{quote(user_id, safe='')}/"


def object_key(user_id: str, attachment_id: str, filename: str) -> str:
    return f"{user_prefix(user_id)}{attachment_id}/{safe_filename(filename)}"


def check_size(size: int) -> None:
    if size < 0 or size > MAX_FILE_BYTES:
        raise ValueError(f"Files can be at most {MAX_FILE_BYTES // (1024 * 1024)} MB")


def served_type(content_type: str | None) -> str:
    """The Content-Type a download is served with (see `INLINE_IMAGE_TYPES`)."""
    return content_type if content_type in INLINE_IMAGE_TYPES else DOWNLOAD_TYPE


def content_disposition(filename: str) -> str:
    """`attachment`, with the name both ASCII-safe and in full (RFC 6266)."""
    ascii_name = safe_filename(filename).encode("ascii", "replace").decode().replace('"', "_")
    return f"attachment; filename=\"{ascii_name}\"; filename*=UTF-8''{quote(filename, safe='')}"


# ---------- local folder


class LocalStorage:
    def __init__(self, root: Path, secret: bytes, base_url: str = LOCAL_ROUTE) -> None:
        self.root = root.resolve()
        self.secret = secret
        self.base_url = base_url

    def path(self, key: str) -> Path:
        """The file for `key`, never outside the storage folder."""
        candidate = (self.root / key).resolve()
        if not candidate.is_relative_to(self.root) or candidate == self.root:
            raise ValueError("That key is outside the storage folder")
        return candidate

    def signature(self, op: Operation, key: str, expires: int, extra: str = "") -> str:
        message = f"{op}\n{key}\n{expires}\n{extra}".encode()
        return hmac.new(self.secret, message, hashlib.sha256).hexdigest()

    def verify(self, op: Operation, key: str, expires: int, sig: str, extra: str = "") -> bool:
        if expires < time.time():
            return False
        return hmac.compare_digest(self.signature(op, key, expires, extra), sig)

    def _url(self, op: Operation, key: str, seconds: int, extra: str, **params: str) -> str:
        expires = int(time.time()) + seconds
        query = urlencode(
            {**params, "expires": expires, "sig": self.signature(op, key, expires, extra)}
        )
        return f"{self.base_url}/{quote(key)}?{query}"

    def sign_upload(self, key: str, *, content_type: str, size: int) -> SignedUpload:
        check_size(size)
        self.path(key)
        extra = f"{content_type}\n{size}"
        url = self._url(
            "put", key, UPLOAD_URL_SECONDS, extra, content_type=content_type, size=str(size)
        )
        return SignedUpload(url=url, headers={"Content-Type": content_type})

    def sign_download(self, key: str, *, filename: str, content_type: str | None = None) -> str:
        served = served_type(content_type)
        return self._url(
            "get",
            key,
            DOWNLOAD_URL_SECONDS,
            f"{filename}\n{served}",
            filename=filename,
            type=served,
        )

    def size(self, key: str) -> int | None:
        path = self.path(key)
        return path.stat().st_size if path.is_file() else None

    def write(self, key: str, content: bytes) -> None:
        check_size(len(content))
        path = self.path(key)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content)

    def delete(self, keys: Iterable[str]) -> None:
        for key in keys:
            self.path(key).unlink(missing_ok=True)

    def delete_prefix(self, prefix: str) -> int:
        folder = self.path(prefix.rstrip("/"))
        if not folder.is_dir():
            return 0
        files = [path for path in folder.rglob("*") if path.is_file()]
        for path in files:
            path.unlink()
        for path in sorted(folder.rglob("*"), reverse=True):
            path.rmdir()
        folder.rmdir()
        return len(files)


# ---------- Cloudflare R2


class R2Storage:
    def __init__(self, client: S3Client, bucket: str) -> None:
        self.client = client
        self.bucket = bucket

    @classmethod
    def from_settings(cls, settings: Settings) -> R2Storage:
        missing = [
            name
            for name in ("r2_account_id", "r2_access_key_id", "r2_secret_access_key", "r2_bucket")
            if not getattr(settings, name)
        ]
        if missing:
            raise StorageError(f"R2 storage needs {', '.join(missing)}")
        client = S3Client(
            r2_endpoint(settings.r2_account_id or ""),
            settings.r2_access_key_id or "",
            settings.r2_secret_access_key or "",
        )
        return cls(client, settings.r2_bucket or "")

    def sign_upload(self, key: str, *, content_type: str, size: int) -> SignedUpload:
        check_size(size)
        # Content-Length is signed, so the browser can't send more than it declared.
        headers = {"Content-Type": content_type, "Content-Length": str(size)}
        url = self.client.presign(
            "PUT", self.bucket, key, expires_in=UPLOAD_URL_SECONDS, headers=headers
        )
        # Browsers set Content-Length themselves (and refuse to be told it).
        return SignedUpload(url=url, headers={"Content-Type": content_type})

    def sign_download(self, key: str, *, filename: str, content_type: str | None = None) -> str:
        return self.client.presign(
            "GET",
            self.bucket,
            key,
            expires_in=DOWNLOAD_URL_SECONDS,
            params={
                "response-content-disposition": content_disposition(filename),
                "response-content-type": served_type(content_type),
            },
        )

    def size(self, key: str) -> int | None:
        try:
            return self.client.head_size(self.bucket, key)
        except S3Error as error:
            raise StorageError("R2 refused a size check") from error

    def delete(self, keys: Iterable[str]) -> None:
        try:
            self.client.delete_keys(self.bucket, list(keys))
        except S3Error as error:
            raise StorageError("R2 refused to delete files") from error

    def delete_prefix(self, prefix: str) -> int:
        if not prefix.endswith("/") or prefix == "/":
            raise ValueError("A prefix must name a folder")
        try:
            keys = list(self.client.list_keys(self.bucket, prefix))
        except S3Error as error:
            raise StorageError("R2 refused to list files") from error
        self.delete(keys)
        return len(keys)


def r2_endpoint(account_id: str) -> str:
    return f"https://{account_id}.r2.cloudflarestorage.com"


# ---------- choosing one


@lru_cache
def _local_secret() -> bytes:
    """Signs local URLs. New each run: a restart only expires the URLs already handed out."""
    return secrets.token_bytes(32)


@lru_cache
def get_storage() -> Storage:
    settings = get_settings()
    if settings.storage_backend == "r2":
        return R2Storage.from_settings(settings)
    return LocalStorage(settings.local_storage_dir, _local_secret())
