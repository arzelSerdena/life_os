"""Constraints shared by every item that a project or a life area can own."""

from sqlalchemy import CheckConstraint, ForeignKeyConstraint


def project_owner_keys(
    table: str, *, with_section: bool = False
) -> tuple[ForeignKeyConstraint, ...]:
    """Keep the item in its project's life area, and its section inside its project.

    ON UPDATE CASCADE means moving a project to another life area moves its items too.
    """
    keys = [
        # A plain key too: the composite one isn't checked while life_area_id is NULL,
        # which it is for the items of a standalone project.
        ForeignKeyConstraint(["project_id"], ["projects.id"], name=f"fk_{table}_project_exists"),
        ForeignKeyConstraint(
            ["project_id", "life_area_id"],
            ["projects.id", "projects.life_area_id"],
            onupdate="CASCADE",
        ),
    ]
    if with_section:
        keys.append(
            ForeignKeyConstraint(
                ["section_id", "project_id"],
                ["project_sections.id", "project_sections.project_id"],
            )
        )
    return tuple(keys)


def optional_owner_checks() -> tuple[CheckConstraint, ...]:
    """For items that may sit in the Inbox with no owner at all.

    A standalone project has no life area, so its items have a project and no life area.
    The plain key on project_id still checks the project exists, and the service copies the
    project's life area onto its items.
    """
    return (
        CheckConstraint(
            "section_id IS NULL OR project_id IS NOT NULL", name="section_needs_project"
        ),
    )


PRIORITY_CHECK = "priority IN ('high', 'medium', 'low', 'none')"
