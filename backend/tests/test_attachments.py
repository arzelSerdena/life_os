"""Files on tasks: presign → upload → confirm, the limits, listing, download, delete and the
clean-up when a task is purged or an upload is abandoned."""

from datetime import timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models import Attachment, Task
from app.models.base import utc_now
from app.models.soft_delete import INCLUDE_DELETED
from app.storage import MAX_FILE_BYTES, LocalStorage, get_storage

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 24
SECRET = "s3cret-for-cron"
CRON = {"Authorization": f"Bearer {SECRET}"}


def _local() -> LocalStorage:
    storage = get_storage()
    assert isinstance(storage, LocalStorage)
    return storage


def _task(client: TestClient, title: str = "Taxes", **fields: Any) -> str:
    response = client.post("/api/tasks", json={"title": title, **fields})
    assert response.status_code == 201, response.text
    return str(response.json()["id"])


def _presign(
    client: TestClient,
    task_id: str,
    content: bytes,
    name: str = "scan.png",
    kind: str = "image/png",
) -> Any:
    return client.post(
        "/api/attachments/presign",
        json={"task_id": task_id, "filename": name, "content_type": kind, "size": len(content)},
    )


def _attach(
    client: TestClient, task_id: str, content: bytes = PNG, name: str = "scan.png", **kw: Any
) -> dict[str, Any]:
    """The whole flow a browser runs: presign, upload, confirm."""
    started = _presign(client, task_id, content, name, **kw)
    assert started.status_code == 201, started.text
    upload = started.json()["upload"]
    sent = client.request(
        upload["method"], upload["url"], content=content, headers=upload["headers"]
    )
    assert sent.status_code == 200, sent.text
    confirmed = client.post(f"/api/attachments/{started.json()['attachment']['id']}/confirm")
    assert confirmed.status_code == 200, confirmed.text
    return confirmed.json()


def test_a_file_is_uploaded_confirmed_and_listed_with_a_link(client: TestClient) -> None:
    task = _task(client)

    started = _presign(client, task, PNG).json()
    assert started["attachment"]["status"] == "pending"
    assert started["attachment"]["url"] is None
    # A pending upload isn't listed yet.
    assert client.get(f"/api/tasks/{task}/attachments").json() == []

    _attach(client, task, name="receipt.pdf", kind="application/pdf", content=b"%PDF-1.7")
    listed = client.get(f"/api/tasks/{task}/attachments").json()

    assert [(item["filename"], item["status"], item["is_image"]) for item in listed] == [
        ("receipt.pdf", "confirmed", False)
    ]
    download = client.get(listed[0]["url"])
    assert download.content == b"%PDF-1.7"
    assert download.headers["content-type"] == "application/octet-stream"
    assert download.headers["content-disposition"].startswith("attachment;")
    assert client.get(f"/api/tasks/{task}").json()["attachment_count"] == 1


def test_an_image_is_served_as_an_image_for_its_thumbnail(client: TestClient) -> None:
    task = _task(client)
    image = _attach(client, task)
    svg = _attach(client, task, b"<svg onload=alert(1)/>", "x.svg", kind="image/svg+xml")

    assert image["is_image"] is True
    assert client.get(image["url"]).headers["content-type"] == "image/png"
    # SVG can run script: it's always a plain download.
    assert svg["is_image"] is False
    assert client.get(svg["url"]).headers["content-type"] == "application/octet-stream"


def test_a_served_type_cant_be_swapped_in_the_link(client: TestClient) -> None:
    task = _task(client)
    pdf = _attach(client, task, b"%PDF", "a.pdf", kind="application/pdf")

    swapped = pdf["url"].replace("type=application%2Foctet-stream", "type=image%2Fpng")

    assert swapped != pdf["url"]
    assert client.get(swapped).status_code == 403


def test_the_download_endpoint_signs_a_fresh_link(client: TestClient) -> None:
    task = _task(client)
    file = _attach(client, task)

    url = client.get(f"/api/attachments/{file['id']}/download").json()["url"]

    assert client.get(url).content == PNG


def test_files_over_10_mb_are_refused_before_anything_is_signed(
    client: TestClient, session: Session
) -> None:
    task = _task(client)

    response = client.post(
        "/api/attachments/presign",
        json={"task_id": task, "filename": "big.mov", "size": MAX_FILE_BYTES + 1},
    )

    assert response.status_code == 413
    assert response.json()["detail"] == "Files can be at most 10 MB."
    assert session.scalars(select(Attachment)).all() == []


def test_the_storage_quota_counts_pending_uploads(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "storage_quota_bytes", 100)
    task = _task(client)
    assert _presign(client, task, b"x" * 60).status_code == 201

    response = _presign(client, task, b"x" * 41)

    assert response.status_code == 413
    assert "storage" in response.json()["detail"]
    assert _presign(client, task, b"x" * 40).status_code == 201


def test_confirming_before_the_upload_arrives_is_a_conflict(client: TestClient) -> None:
    task = _task(client)
    started = _presign(client, task, PNG).json()

    response = client.post(f"/api/attachments/{started['attachment']['id']}/confirm")

    assert response.status_code == 409
    assert client.get(f"/api/attachments/{started['attachment']['id']}/download").status_code == 409


def test_confirming_twice_is_harmless(client: TestClient) -> None:
    task = _task(client)
    file = _attach(client, task)

    again = client.post(f"/api/attachments/{file['id']}/confirm")

    assert again.status_code == 200
    assert again.json()["status"] == "confirmed"


def test_the_upload_must_be_the_declared_size_and_type(client: TestClient) -> None:
    task = _task(client)
    upload = _presign(client, task, PNG).json()["upload"]

    longer = client.put(upload["url"], content=PNG + b"!", headers=upload["headers"])
    other_type = client.put(upload["url"], content=PNG, headers={"Content-Type": "text/html"})

    assert longer.status_code == 413
    assert other_type.status_code == 400


def test_deleting_a_file_removes_its_object(client: TestClient) -> None:
    task = _task(client)
    file = _attach(client, task)
    key = client.get(file["url"]).url.path  # reachable before
    assert key

    assert client.delete(f"/api/attachments/{file['id']}").status_code == 204

    assert client.get(f"/api/tasks/{task}/attachments").json() == []
    assert client.get(file["url"]).status_code == 404
    assert client.get(f"/api/tasks/{task}").json()["attachment_count"] == 0


def test_files_of_a_task_in_the_trash_are_out_of_reach_until_restored(
    client: TestClient,
) -> None:
    task = _task(client)
    file = _attach(client, task)
    client.delete(f"/api/tasks/{task}")

    assert client.get(f"/api/attachments/{file['id']}/download").status_code == 404
    assert client.delete(f"/api/attachments/{file['id']}").status_code == 404
    assert _presign(client, task, PNG).status_code == 404

    assert client.post(f"/api/trash/task/{task}/restore", json={}).status_code == 200
    assert client.get(f"/api/attachments/{file['id']}/download").status_code == 200


def test_purging_a_task_deletes_its_files_from_storage(
    client: TestClient, session: Session
) -> None:
    task = _task(client)
    kept_task = _task(client, "Kept")
    file = _attach(client, task)
    kept = _attach(client, kept_task)
    key = session.scalars(select(Attachment.storage_key).where(Attachment.task_id == task)).one()
    client.delete(f"/api/tasks/{task}")

    assert client.delete(f"/api/trash/task/{task}").status_code == 204

    assert _local().size(key) is None
    assert client.get(file["url"]).status_code == 404
    assert client.get(kept["url"]).status_code == 200
    assert session.scalars(select(Attachment.id)).all() == [
        session.scalars(select(Attachment.id).where(Attachment.task_id == kept_task)).one()
    ]


def test_the_cron_clears_abandoned_uploads_and_trashed_tasks_files(
    client: TestClient, session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "cron_secret", SECRET)
    task = _task(client)
    old_upload = _presign(client, task, PNG).json()
    # The browser sent the bytes, but never confirmed.
    client.put(old_upload["upload"]["url"], content=PNG, headers=old_upload["upload"]["headers"])
    fresh_upload = _presign(client, task, PNG).json()
    trashed = _task(client, "Old")
    _attach(client, trashed)
    client.delete(f"/api/tasks/{trashed}")
    old = utc_now() - timedelta(days=31)
    session.execute(
        update(Attachment)
        .where(Attachment.id == old_upload["attachment"]["id"])
        .values(created_at=utc_now() - timedelta(hours=25))
    )
    session.execute(
        update(Task)
        .where(Task.title == "Old")
        .values(deleted_at=old)
        .execution_options(**INCLUDE_DELETED)
    )
    session.commit()
    keys = {
        row[0]: row[1] for row in session.execute(select(Attachment.id, Attachment.storage_key))
    }

    response = client.post("/api/internal/cron/purge-trash", headers=CRON)

    assert response.json() == {"purged": 1, "uploads": 1}
    remaining = set(session.scalars(select(Attachment.id)).all())
    assert remaining == {fresh_upload["attachment"]["id"]}
    gone = [key for attachment_id, key in keys.items() if attachment_id not in remaining]
    assert len(gone) == 2
    assert all(_local().size(key) is None for key in gone)


def test_promoting_a_task_keeps_its_files_with_it_in_the_trash(client: TestClient) -> None:
    task = _task(client)
    _attach(client, task)

    assert client.post(f"/api/tasks/{task}/promote-to-project").status_code == 200

    trash = client.get("/api/trash").json()["entries"]
    assert [entry["title"] for entry in trash] == ["Taxes"]


def test_names_are_kept_but_keys_are_safe(client: TestClient, session: Session) -> None:
    task = _task(client)
    file = _attach(client, task, b"hi", "../../etc/résumé final.txt", kind="text/plain")

    key = session.scalars(select(Attachment.storage_key)).one()

    assert file["filename"] == "../../etc/résumé final.txt"
    assert key.startswith("users/dev_user_1/")
    assert key.endswith("/r_sum_ final.txt")
    assert ".." not in key
