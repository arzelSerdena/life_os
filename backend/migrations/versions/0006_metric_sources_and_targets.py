"""Metric sources, count aggregation, Log today opt-in; range, baseline, paused targets.

Metrics gain derived sources (`routine`, `block_time`, `task_count`, `event_time`), the
`count` aggregation and `show_in_log_today`. Targets gain quarter and year periods, a
range (`target_max`), a reach-by baseline (`start_value`) and pausing (`paused_on`).

Revision ID: 0006
Revises: 0005
Create Date: 2026-12-01
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0006"
down_revision: str | Sequence[str] | None = "0005"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OLD_SOURCES = "source IN ('manual', 'routine_step')"
NEW_SOURCES = (
    "source IN ('manual', 'routine_step', 'routine', 'block_time', 'task_count', 'event_time')"
)
OLD_AGGREGATIONS = "aggregation IN ('sum', 'average', 'latest')"
NEW_AGGREGATIONS = "aggregation IN ('sum', 'average', 'latest', 'count')"
OLD_DISPLAY = (
    "source = 'manual'"
    " OR (aggregation = 'sum' AND format = 'number' AND unit = 'days')"
    " OR (aggregation = 'average' AND format = 'percent')"
)
NEW_DISPLAY = (
    "source = 'manual'"
    " OR (aggregation = 'count' AND format = 'number' AND unit = 'days')"
    " OR (source IN ('routine_step', 'routine') AND ("
    "(aggregation = 'sum' AND format = 'number' AND unit = 'days')"
    " OR (aggregation = 'average' AND format = 'percent')))"
    " OR (source IN ('block_time', 'event_time') AND aggregation <> 'count'"
    " AND format = 'duration')"
    " OR (source = 'task_count' AND aggregation <> 'count' AND format = 'number'"
    " AND unit = 'tasks')"
)
OLD_PERIODS = "period IN ('day', 'week', 'month')"
NEW_PERIODS = "period IN ('day', 'week', 'month', 'quarter', 'year')"


def _replace_check(table: str, name: str, condition: str) -> None:
    op.drop_constraint(op.f(f"ck_{table}_{name}"), table, type_="check")
    op.create_check_constraint(op.f(f"ck_{table}_{name}"), table, condition)


def upgrade() -> None:
    op.add_column("metrics", sa.Column("routine_id", sa.Uuid(), nullable=True))
    op.add_column("metrics", sa.Column("block_template_id", sa.Uuid(), nullable=True))
    op.add_column(
        "metrics",
        sa.Column("show_in_log_today", sa.Boolean(), server_default=sa.false(), nullable=False),
    )
    op.create_foreign_key(
        op.f("fk_metrics_routine_id_routines"), "metrics", "routines", ["routine_id"], ["id"]
    )
    op.create_foreign_key(
        op.f("fk_metrics_block_template_id_block_templates"),
        "metrics",
        "block_templates",
        ["block_template_id"],
        ["id"],
    )
    op.create_index("idx_metrics_routine", "metrics", ["routine_id"], unique=False)
    op.create_index("idx_metrics_block_template", "metrics", ["block_template_id"], unique=False)
    _replace_check("metrics", "source_values", NEW_SOURCES)
    _replace_check("metrics", "aggregation_values", NEW_AGGREGATIONS)
    op.drop_constraint(op.f("ck_metrics_routine_step_display"), "metrics", type_="check")
    op.create_check_constraint(op.f("ck_metrics_derived_display"), "metrics", NEW_DISPLAY)
    op.create_check_constraint(
        op.f("ck_metrics_routine_for_source"),
        "metrics",
        "(source = 'routine') = (routine_id IS NOT NULL)",
    )
    op.create_check_constraint(
        op.f("ck_metrics_block_for_source"),
        "metrics",
        "source = 'block_time' OR block_template_id IS NULL",
    )

    op.add_column("metric_targets", sa.Column("target_max", sa.Float(), nullable=True))
    op.add_column("metric_targets", sa.Column("start_value", sa.Float(), nullable=True))
    op.add_column("metric_targets", sa.Column("paused_on", sa.Date(), nullable=True))
    _replace_check("metric_targets", "period_values", NEW_PERIODS)
    op.create_check_constraint(
        op.f("ck_metric_targets_range_in_order"),
        "metric_targets",
        "target_max IS NULL OR target_max >= target_value",
    )
    op.create_check_constraint(
        op.f("ck_metric_targets_start_value_for_kind"),
        "metric_targets",
        "kind = 'reach_by' OR start_value IS NULL",
    )
    op.create_check_constraint(
        op.f("ck_metric_targets_paused_after_start"),
        "metric_targets",
        "paused_on IS NULL OR paused_on >= start_date",
    )


def downgrade() -> None:
    # Rows using the new values can't be kept under the old checks.
    op.execute("DELETE FROM metric_targets WHERE period IN ('quarter', 'year')")
    op.execute(
        "UPDATE metrics SET source = 'manual', routine_id = NULL, block_template_id = NULL,"
        " format = 'number', unit = NULL"
        " WHERE source IN ('routine', 'block_time', 'task_count', 'event_time')"
    )
    op.execute(
        "UPDATE metrics SET aggregation = 'sum', format = 'number',"
        " unit = CASE WHEN source = 'routine_step' THEN 'days' ELSE unit END"
        " WHERE aggregation = 'count'"
    )
    for name in ("paused_after_start", "start_value_for_kind", "range_in_order"):
        op.drop_constraint(op.f(f"ck_metric_targets_{name}"), "metric_targets", type_="check")
    _replace_check("metric_targets", "period_values", OLD_PERIODS)
    op.drop_column("metric_targets", "paused_on")
    op.drop_column("metric_targets", "start_value")
    op.drop_column("metric_targets", "target_max")

    for name in ("block_for_source", "routine_for_source", "derived_display"):
        op.drop_constraint(op.f(f"ck_metrics_{name}"), "metrics", type_="check")
    op.create_check_constraint(op.f("ck_metrics_routine_step_display"), "metrics", OLD_DISPLAY)
    _replace_check("metrics", "aggregation_values", OLD_AGGREGATIONS)
    _replace_check("metrics", "source_values", OLD_SOURCES)
    op.drop_index("idx_metrics_block_template", table_name="metrics")
    op.drop_index("idx_metrics_routine", table_name="metrics")
    op.drop_constraint(
        op.f("fk_metrics_block_template_id_block_templates"), "metrics", type_="foreignkey"
    )
    op.drop_constraint(op.f("fk_metrics_routine_id_routines"), "metrics", type_="foreignkey")
    op.drop_column("metrics", "show_in_log_today")
    op.drop_column("metrics", "block_template_id")
    op.drop_column("metrics", "routine_id")
