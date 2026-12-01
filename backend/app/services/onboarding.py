"""The welcome dialog: a new user's first settings and, once, a starter workspace.

The starter workspace gives a new account something to look at and to learn from: three
life areas, a "Get started" project whose tasks point at the main features, and (with
Routines on) a short morning routine. Every row is ordinary data the user can edit or delete.
"""

from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app import clock
from app.models import (
    AppSettings,
    LifeArea,
    Project,
    Routine,
    RoutineSchedule,
    RoutineStep,
    Task,
)
from app.models.base import new_id, utc_now
from app.schemas.app_settings import OnboardingComplete
from app.services import app_settings, ics_inbound
from app.services.task_rules import next_position
from app.tenancy import current_user_id

STARTER_AREAS = (("Personal", "blue"), ("Work", "teal"), ("Health", "rose"))
STARTER_PROJECT = "Get started with Evern"
# (title, notes, days from today to schedule it on, or None for Unscheduled)
STARTER_TASKS: tuple[tuple[str, str | None, int | None], ...] = (
    ("Check off this task", "Click the circle to finish a task.", 0),
    (
        "Add a task of your own",
        "Press **N**, or use **New task** at the top. In the title, `@tomorrow` sets a date, "
        "`#tag` adds a tag and `!high` sets the priority.",
        0,
    ),
    (
        "Press Ctrl K to find anything",
        "Search every task, project and area, or type `>` for commands.",
        1,
    ),
    (
        "Plan your week on the Calendar",
        "Drag tasks onto a day, or switch to Month, Quarter or Year.",
        1,
    ),
    (
        "Make this space yours",
        "Rename or recolour the starter areas, and delete these examples when you're done. "
        "Deleted items wait 30 days in the Trash.",
        None,
    ),
)
STARTER_ROUTINE = "Morning routine"
# (step, the starter area it belongs to)
STARTER_STEPS = (
    ("Drink a glass of water", "Health"),
    ("Look over today's plan", "Personal"),
    ("Stretch for five minutes", "Health"),
)


def complete_onboarding(session: Session, data: OnboardingComplete) -> AppSettings:
    """Save the welcome dialog's answers and mark it done; add the starter workspace if
    asked and never before. The settings row is locked first, so two tabs finishing the
    dialog at once can't both add it."""
    app_settings.ensure_settings(session)
    settings = session.scalars(
        select(AppSettings)
        .where(AppSettings.user_id == current_user_id(session))
        .with_for_update()
        .execution_options(populate_existing=True)
    ).one()
    if data.timezone is not None and data.timezone != settings.timezone:
        settings.timezone = data.timezone
        ics_inbound.forget_etags(session)
        clock.use_settings(
            timezone=settings.timezone,
            day_ends_at=settings.day_ends_at,
            week_starts_on=settings.week_starts_on,
        )
    if data.enabled_modules is not None:
        settings.enabled_modules = {**settings.enabled_modules, **data.enabled_modules}
    if data.starter_workspace and not settings.onboarding_seeded:
        # An account that already has areas (made before finishing the dialog) keeps its own.
        if session.scalar(select(LifeArea.id).limit(1)) is None:
            _add_starter_workspace(
                session, with_routine=settings.enabled_modules.get("routines", True)
            )
        settings.onboarding_seeded = True
    if settings.onboarded_at is None:
        settings.onboarded_at = utc_now()
    session.commit()
    session.refresh(settings)
    return settings


def _add_starter_workspace(session: Session, *, with_routine: bool) -> None:
    today = clock.today()
    areas = {
        title: LifeArea(id=new_id(), title=title, color=color, sort_order=position)
        for position, (title, color) in enumerate(STARTER_AREAS)
    }
    session.add_all(areas.values())
    personal = areas["Personal"]
    project = Project(
        id=new_id(),
        title=STARTER_PROJECT,
        life_area_id=personal.id,
        notes="A few tasks to show you around. Delete the project when you're done.",
        sort_order=0,
    )
    session.add(project)
    session.flush()
    for title, notes, offset in STARTER_TASKS:
        day = None if offset is None else today + timedelta(days=offset)
        session.add(
            Task(
                title=title,
                notes=notes,
                project_id=project.id,
                life_area_id=personal.id,
                scheduled_date=day,
                sort_order=next_position(session, day),
            )
        )
        session.flush()
    if with_routine:
        session.add(
            Routine(
                title=STARTER_ROUTINE,
                sort_order=0,
                schedules=[RoutineSchedule(rrule="FREQ=DAILY", starts_on=today)],
                steps=[
                    RoutineStep(
                        title=title,
                        life_area_id=areas[area].id,
                        starts_on=today,
                        sort_order=position,
                    )
                    for position, (title, area) in enumerate(STARTER_STEPS)
                ],
            )
        )
