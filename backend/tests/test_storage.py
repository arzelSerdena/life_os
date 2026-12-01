"""File storage: the local backend and its signed URLs, R2's signing, and account deletion."""

from collections.abc import Iterator
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, cast
from urllib.parse import parse_qs, urlsplit

import pytest
from fastapi.testclient import TestClient

from app.config import Settings, get_settings
from app.s3 import S3Client
from app.services import account
from app.storage import (
    MAX_FILE_BYTES,
    LocalStorage,
    R2Storage,
    StorageError,
    content_disposition,
    get_storage,
    object_key,
    safe_filename,
    user_prefix,
)


def _local() -> LocalStorage:
    storage = get_storage()
    assert isinstance(storage, LocalStorage)
    return storage


def _upload(client: TestClient, key: str, content: bytes, content_type: str = "text/plain") -> Any:
    signed = _local().sign_upload(key, content_type=content_type, size=len(content))
    return client.put(signed.url, content=content, headers=signed.headers)


# ---------- keys


@pytest.mark.parametrize(
    ("name", "safe"),
    [
        ("report.pdf", "report.pdf"),
        ("../../etc/passwd", "passwd"),
        ("C:\\Users\\me\\notes.txt", "notes.txt"),
        ('bad"name<>.png', "bad_name_.png"),
        ("..", "file"),
        ("", "file"),
    ],
)
def test_file_names_cant_escape_or_break_headers(name: str, safe: str) -> None:
    assert safe_filename(name) == safe


def test_long_names_keep_their_extension() -> None:
    name = safe_filename("a" * 400 + ".jpeg")

    assert len(name) <= 150
    assert name.endswith(".jpeg")


def test_every_key_sits_under_its_users_folder() -> None:
    key = object_key("user_2abc", "0190-id", "../photo.png")

    assert key == "users/user_2abc/0190-id/photo.png"
    assert key.startswith(user_prefix("user_2abc"))


def test_downloads_are_always_attachments() -> None:
    header = content_disposition("résumé.html")

    assert header.startswith("attachment; ")
    assert "filename*=UTF-8''r%C3%A9sum%C3%A9.html" in header


# ---------- the local backend


def test_a_signed_upload_and_download_round_trip(client: TestClient) -> None:
    key = object_key("dev_user_1", "a1", "hello.html")

    assert _upload(client, key, b"<script>alert(1)</script>").status_code == 200
    url = _local().sign_download(key, filename="hello.html")
    response = client.get(url)

    assert response.status_code == 200
    assert response.content == b"<script>alert(1)</script>"
    assert response.headers["content-disposition"].startswith("attachment;")
    assert response.headers["content-type"] == "application/octet-stream"
    assert response.headers["x-content-type-options"] == "nosniff"
    assert _local().size(key) == 25


def test_a_tampered_or_expired_link_is_refused(client: TestClient) -> None:
    key = object_key("dev_user_1", "a1", "f.txt")
    _upload(client, key, b"hi")
    url = _local().sign_download(key, filename="f.txt")
    query = parse_qs(urlsplit(url).query)

    other_key = client.get(url.replace("/a1/", "/a2/"))
    renamed = client.get(url.replace("filename=f.txt", "filename=f.html"))
    expired = client.get(
        urlsplit(url).path,
        params={"filename": "f.txt", "expires": "1", "sig": query["sig"][0]},
    )

    assert {other_key.status_code, renamed.status_code, expired.status_code} == {403}


def test_an_upload_must_match_what_was_signed(client: TestClient) -> None:
    key = object_key("dev_user_1", "a1", "f.txt")
    signed = _local().sign_upload(key, content_type="text/plain", size=3)

    bigger = client.put(signed.url, content=b"four", headers=signed.headers)
    smaller = client.put(signed.url, content=b"tw", headers=signed.headers)
    other_type = client.put(signed.url, content=b"one", headers={"Content-Type": "text/html"})

    assert bigger.status_code == 413
    assert smaller.status_code == 400
    assert other_type.status_code == 400
    assert _local().size(key) is None


def test_files_over_10_mb_cant_be_signed() -> None:
    with pytest.raises(ValueError, match="10 MB"):
        _local().sign_upload("users/u/a/big.bin", content_type="x/y", size=MAX_FILE_BYTES + 1)


def test_keys_cant_leave_the_storage_folder(tmp_path: Path) -> None:
    storage = LocalStorage(tmp_path, b"k")

    with pytest.raises(ValueError, match="outside"):
        storage.path("../outside.txt")


def test_local_routes_are_off_when_r2_is_the_storage(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    url = _local().sign_download("users/u/a/f.txt", filename="f.txt")
    monkeypatch.setattr("app.routers.local_storage.get_storage", lambda: _r2([])[0])

    assert client.get(url).status_code == 404


# ---------- R2


def test_presigned_urls_match_the_aws_sigv4_example() -> None:
    """AWS's published example: "Authenticating Requests: Using Query Parameters"."""
    client = S3Client(
        "https://examplebucket.s3.amazonaws.com",
        "AKIAIOSFODNN7EXAMPLE",
        "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
        region="us-east-1",
    )

    url = client.presign(
        "GET",
        "examplebucket",
        "test.txt",
        expires_in=86400,
        now=datetime(2013, 5, 24, tzinfo=UTC),
    )

    assert url.startswith("https://examplebucket.s3.amazonaws.com/test.txt?")
    query = parse_qs(urlsplit(url).query)
    assert query["X-Amz-Credential"] == ["AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request"]
    assert query["X-Amz-Signature"] == [
        "aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404"
    ]


class FakeS3:
    def __init__(self, keys: list[str]) -> None:
        self.keys = keys
        self.signed: list[tuple[str, str, dict[str, Any]]] = []

    def presign(self, method: str, bucket: str, key: str, **options: Any) -> str:
        self.signed.append((method, key, options))
        return f"https://r2.example/{bucket}/{key}?X-Amz-Signature=sig"

    def list_keys(self, bucket: str, prefix: str) -> Iterator[str]:
        yield from (key for key in list(self.keys) if key.startswith(prefix))

    def delete_keys(self, bucket: str, keys: list[str]) -> None:
        self.keys[:] = [key for key in self.keys if key not in set(keys)]

    def head_size(self, bucket: str, key: str) -> int | None:
        return 3 if key in self.keys else None


def _r2(keys: list[str]) -> tuple[R2Storage, FakeS3]:
    fake = FakeS3(keys)
    return R2Storage(cast(S3Client, fake), "evern"), fake


def test_r2_signs_uploads_with_their_size_and_downloads_as_attachments() -> None:
    storage, fake = _r2([])

    upload = storage.sign_upload("users/u/a/f.png", content_type="image/png", size=10)
    storage.sign_download("users/u/a/f.png", filename="f.png")

    (put, _, put_options), (get, _, get_options) = fake.signed
    assert put == "PUT"
    assert put_options["headers"] == {"Content-Type": "image/png", "Content-Length": "10"}
    assert upload.headers == {"Content-Type": "image/png"}
    assert get == "GET"
    assert get_options["params"]["response-content-disposition"].startswith("attachment;")


def test_a_signed_r2_upload_names_its_size_among_the_signed_headers() -> None:
    client = S3Client("https://acc.r2.cloudflarestorage.com", "id", "secret")
    url = client.presign(
        "PUT",
        "evern",
        "users/u/a/f b.png",
        expires_in=60,
        headers={"Content-Type": "image/png", "Content-Length": "10"},
    )

    assert url.startswith("https://acc.r2.cloudflarestorage.com/evern/users/u/a/f%20b.png?")
    assert parse_qs(urlsplit(url).query)["X-Amz-SignedHeaders"] == [
        "content-length;content-type;host"
    ]


def test_r2_deletes_a_users_folder_and_nothing_else() -> None:
    keys = ["users/u1/a/1", "users/u1/a/2", "users/u1/b/3", "users/u10/a/4", "users/u2/a/5"]
    storage, fake = _r2(keys)

    assert storage.delete_prefix(user_prefix("u1")) == 3
    assert fake.keys == ["users/u10/a/4", "users/u2/a/5"]
    assert storage.size("users/u2/a/5") == 3


def test_r2_needs_its_settings() -> None:
    with pytest.raises(StorageError, match="r2_account_id"):
        R2Storage.from_settings(Settings(storage_backend="r2"))


# ---------- account deletion


def test_deleting_an_account_deletes_the_users_files(client: TestClient) -> None:
    mine = object_key("dev_user_1", "a1", "mine.txt")
    theirs = object_key("user_b", "a1", "theirs.txt")
    _upload(client, mine, b"mine")
    _upload(client, theirs, b"theirs")

    assert client.delete("/api/account").status_code == 204

    assert _local().size(mine) is None
    assert _local().size(theirs) == 6
    assert not (get_settings().local_storage_dir / "users" / "dev_user_1").exists()


def test_a_storage_failure_is_a_502_that_can_be_retried(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    def fail(_user_id: str) -> int:
        raise StorageError("down")

    monkeypatch.setattr(account, "delete_user_files", fail)

    response = client.delete("/api/account")

    assert response.status_code == 502
    assert "files" in response.json()["detail"]
