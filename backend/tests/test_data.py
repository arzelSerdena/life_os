import csv
import io
import zipfile
from datetime import date

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app import clock
from tests.factories import make_life_area


def test_export_is_a_zip_with_one_csv_per_table(
    client: TestClient, session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(clock, "today", lambda: date(2026, 11, 18))
    area = make_life_area(session, "Health")

    response = client.get("/api/export")

    assert response.status_code == 200
    assert response.headers["content-type"] == "application/zip"
    assert 'filename="life-os-2026-11-18.zip"' in response.headers["content-disposition"]
    with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
        assert "tasks.csv" in archive.namelist()
        rows = list(csv.DictReader(io.StringIO(archive.read("life_areas.csv").decode())))
    assert [(row["id"], row["title"]) for row in rows] == [(str(area.id), "Health")]


def test_about_names_the_version_and_the_database_without_secrets(client: TestClient) -> None:
    body = client.get("/api/about").json()

    assert body["version"]
    assert " on " in body["database"]
    assert "@" not in body["database"]
