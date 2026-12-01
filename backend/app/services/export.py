"""Export all of the user's data: a zip with one CSV per table."""

import csv
import io
import zipfile

from sqlalchemy import select
from sqlalchemy.orm import Session

from app import clock
from app.models import Base
from app.tenancy import current_user_id


def export_zip(session: Session) -> tuple[str, bytes]:
    """The file name (life-os-2026-11-18.zip) and the zip. Empty cells are NULLs.

    Reads plain tables, which the tenancy filter doesn't cover, so it filters on `user_id`
    itself (every table has it). Rows in the Trash are included.
    """
    user_id = current_user_id(session)
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for table in Base.metadata.sorted_tables:
            # Generated columns (the search vectors) are derived, so they stay out.
            columns = [column for column in table.columns if column.computed is None]
            query = (
                select(*columns)
                .where(table.c.user_id == user_id)
                .order_by(*table.primary_key.columns)
            )
            rows = session.execute(query).all()
            text = io.StringIO(newline="")
            writer = csv.writer(text)
            writer.writerow(column.name for column in columns)
            writer.writerows(rows)
            archive.writestr(f"{table.name}.csv", text.getvalue())
    return f"life-os-{clock.today().isoformat()}.zip", buffer.getvalue()
