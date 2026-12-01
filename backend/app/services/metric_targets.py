"""Target state, calculated from entries and never stored.

Entries come from entries_of, so a derived metric is judged on its derived entries.

Periods are calendar periods: a day, a Monday-to-Sunday week, a calendar month, a
calendar quarter or a calendar year.
"""

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, timedelta
from statistics import fmean

from app import clock
from app.models import Metric, MetricTarget
from app.services.metric_entries import Entry, entries_of

RECENT_PERIODS = 12
# Aggregations where a period with no entries is worth zero, not unknown.
ZERO_WHEN_EMPTY = ("sum", "count")


@dataclass(frozen=True)
class PeriodResult:
    start: date
    end: date
    value: float | None
    status: str  # met, missed or in_progress


@dataclass(frozen=True)
class TargetState:
    """state: upcoming, in_progress, met, missed, paused, or ended (a finished per-period
    target)."""

    state: str
    value: float | None
    current_period: PeriodResult | None
    recent_periods: list[PeriodResult]
    met_periods: int
    missed_periods: int


def period_start(day: date, period: str) -> date:
    if period == "week":
        return day - timedelta(days=day.weekday())
    if period == "month":
        return day.replace(day=1)
    if period == "quarter":
        return day.replace(month=(day.month - 1) // 3 * 3 + 1, day=1)
    if period == "year":
        return day.replace(month=1, day=1)
    return day


def period_end(start: date, period: str) -> date:
    if period == "week":
        return start + timedelta(days=6)
    if period in ("month", "quarter"):
        months = 1 if period == "month" else 3
        month = start.month - 1 + months
        following = date(start.year + month // 12, month % 12 + 1, 1)
        return following - timedelta(days=1)
    if period == "year":
        return start.replace(month=12, day=31)
    return start


def combine(metric: Metric, entries: Sequence[Entry]) -> float | None:
    """The entries combined the metric's way. None when there are none."""
    if not entries:
        return None
    if metric.aggregation == "sum":
        return sum(entry.value for entry in entries)
    if metric.aggregation == "average":
        return fmean(entry.value for entry in entries)
    if metric.aggregation == "count":
        return float(sum(entry.value != 0 for entry in entries))
    return entries[-1].value  # latest: entries are in date, then logging, order


def period_value(metric: Metric, entries: Sequence[Entry]) -> float | None:
    """A period's value: nothing logged is zero for a sum or a count, so a lower-is-better
    limit is met by an empty period."""
    value = combine(metric, entries)
    if value is None and metric.aggregation in ZERO_WHEN_EMPTY:
        return 0.0
    return value


def reaches(metric: Metric, value: float | None, target: float) -> bool:
    if value is None:
        return False
    return value >= target if metric.direction == "higher" else value <= target


def meets(metric: Metric, value: float | None, target: MetricTarget) -> bool:
    """Whether the value meets the target: within its range, or past its value in the
    metric's direction."""
    if target.target_max is None:
        return reaches(metric, value, target.target_value)
    return value is not None and target.target_value <= value <= target.target_max


def last_judged(target: MetricTarget) -> date | None:
    """The last day the target is judged on: its end date, or the day before its pause."""
    paused_end = None if target.paused_on is None else target.paused_on - timedelta(days=1)
    if target.end_date is None:
        return paused_end
    if paused_end is None:
        return target.end_date
    return min(target.end_date, paused_end)


def evaluate(metric: Metric, target: MetricTarget) -> TargetState:
    today = clock.today()
    if target.start_date > today:
        return TargetState("upcoming", None, None, [], 0, 0)
    if target.kind == "reach_by":
        return _reach_by(metric, target, today)
    return _per_period(metric, target, today)


def _between(metric: Metric, first: date, last: date) -> list[Entry]:
    return [entry for entry in entries_of(metric) if first <= entry.date <= last]


def _reach_by(metric: Metric, target: MetricTarget, today: date) -> TargetState:
    """Met once the value counted from the start date reaches the target; missed when
    the deadline passes without it. After the deadline only entries up to it count.
    While paused it is neither in progress nor missed."""
    assert target.end_date is not None
    last = min(today, target.end_date)
    value = combine(metric, _between(metric, target.start_date, last))
    if meets(metric, value, target):
        state = "met"
    elif target.paused_on is not None and target.paused_on <= today:
        state = "paused"
    elif today > target.end_date:
        state = "missed"
    else:
        state = "in_progress"
    return TargetState(state, value, None, [], 0, 0)


def _per_period(metric: Metric, target: MetricTarget, today: date) -> TargetState:
    """Each period is met or missed once over; the current one is met or in progress.
    Periods from the pause on aren't judged."""
    assert target.period is not None
    paused = target.paused_on is not None and target.paused_on <= today
    judged_until = last_judged(target)
    last_day = today if judged_until is None else min(today, judged_until)
    results: list[PeriodResult] = []
    start = period_start(target.start_date, target.period)
    while start <= last_day:
        end = period_end(start, target.period)
        first = max(start, target.start_date)
        last = end if judged_until is None else min(end, judged_until)
        value = period_value(metric, _between(metric, first, min(last, today)))
        if meets(metric, value, target) and (end < today or metric.direction == "higher"):
            status = "met"
        elif end < today or (paused and last < end):
            status = "met" if meets(metric, value, target) else "missed"
        else:
            status = "in_progress"
        results.append(PeriodResult(start, end, value, status))
        start = end + timedelta(days=1)

    current = None if paused else (results[-1] if results and results[-1].end >= today else None)
    finished = [result for result in results if result is not current]
    ended = target.end_date is not None and target.end_date < today
    if ended:
        state = "ended"
    elif paused:
        state = "paused"
    else:
        state = current.status if current else "in_progress"
    return TargetState(
        state=state,
        value=current.value if current else None,
        current_period=current,
        recent_periods=list(reversed(finished))[:RECENT_PERIODS],
        met_periods=sum(result.status == "met" for result in finished),
        missed_periods=sum(result.status == "missed" for result in finished),
    )
