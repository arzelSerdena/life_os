"""Subscribed calendars: fetching other calendars' `.ics` addresses and caching their events.

**Fetching is guarded against SSRF.** Only `https://` addresses (`webcal://` is read as
https) are fetched. The host name is resolved first and every address it resolves to must
be public: loopback, private, link-local (the cloud metadata service at 169.254.169.254),
shared, multicast and reserved ranges are refused. The connection then goes to the address
that was checked, never to a fresh lookup, so DNS can't be swapped in between. Redirects
are followed by hand (5 at most) and each new address is checked the same way, so a public
address can't redirect to a private one. A fetch has 10 seconds in all and stops past 5 MB.

**Events are cached as occurrences.** Repeating events are expanded from 3 months back to
12 months ahead (RRULE, RDATE, EXDATE, and RECURRENCE-ID overrides) and stored with times
in the user's local time, as events are. A refresh replaces the whole cache; a failed one
keeps the last good cache and records why in `last_error`. dateutil does the expanding
(recurring-ical-events 3 needs python-dateutil < 3, as boto3 does).
"""

import hashlib
import http.client
import ipaddress
import logging
import socket
import ssl
import time as monotonic_time
from collections import defaultdict
from collections.abc import Callable, Iterator
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta, tzinfo
from typing import cast
from urllib.parse import urljoin, urlsplit, urlunsplit
from uuid import UUID

from dateutil.relativedelta import relativedelta
from dateutil.rrule import rrule, rruleset, rrulestr
from icalendar import Calendar
from icalendar import Event as VEvent
from icalendar.prop import vDDDTypes, vRecur
from sqlalchemy import delete, func, insert, or_, select
from sqlalchemy.orm import Session

from app import clock
from app.errors import ConflictError, NotFoundError, UnprocessableError
from app.models import AppSettings, ExternalCalendarEvent, ExternalCalendarFeed
from app.models.base import new_id, utc_now
from app.tenancy import ALL_TENANTS

logger = logging.getLogger(__name__)

MAX_BYTES = 5 * 1024 * 1024
TIMEOUT_SECONDS = 10.0
MAX_REDIRECTS = 5
MAX_URL_LENGTH = 2000
MAX_FEEDS = 20
MAX_OCCURRENCES = 5000
MONTHS_BACK = 3
MONTHS_AHEAD = 12
# The cron job refreshes a calendar once this long has passed since the last try.
REFRESH_EVERY = timedelta(minutes=15)
CRON_BATCH = 50
CRON_WORKERS = 8
USER_AGENT = "Evern-Calendar/1.0"
NO_TITLE = "(No title)"
_REDIRECTS = {301, 302, 303, 307, 308}
# Rules that would take too long to walk from an old start.
_TOO_FREQUENT = {"SECONDLY", "MINUTELY"}


class FeedError(Exception):
    """Why a calendar couldn't be fetched or read, in words the user sees."""


# ---------------------------------------------------------------- the address


def normalize_url(url: str) -> str:
    """The address to fetch: https only (`webcal://` becomes https), with a host and no
    user name or password in it. Raises FeedError otherwise."""
    text = url.strip()
    if len(text) > MAX_URL_LENGTH:
        raise FeedError("That address is too long.")
    try:
        parts = urlsplit(text)
        port = parts.port
    except ValueError as error:
        raise FeedError("That isn't a valid address.") from error
    scheme = parts.scheme.lower()
    if scheme == "webcal":
        scheme = "https"
    if scheme != "https":
        raise FeedError("Only https:// (or webcal://) calendar addresses can be subscribed to.")
    if not parts.hostname:
        raise FeedError("That isn't a valid address.")
    if parts.username is not None or parts.password is not None:
        raise FeedError("Addresses with a user name or password aren't supported.")
    netloc = parts.hostname if ":" not in parts.hostname else f"[{parts.hostname}]"
    if port is not None:
        netloc = f"{netloc}:{port}"
    return urlunsplit((scheme, netloc, parts.path or "/", parts.query, ""))


def is_public_address(address: str) -> bool:
    """Whether an IP address is on the public internet (an IPv4-mapped IPv6 address is
    judged as the IPv4 address it carries)."""
    try:
        ip = ipaddress.ip_address(address.split("%", 1)[0])
    except ValueError:
        return False
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    return ip.is_global and not (ip.is_multicast or ip.is_reserved or ip.is_link_local)


Resolver = Callable[[str, int], list[str]]


def resolve(host: str, port: int) -> list[str]:
    """Every address the host name resolves to."""
    try:
        found = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except (socket.gaierror, UnicodeError) as error:
        raise FeedError("Couldn't find that calendar's server.") from error
    return list(dict.fromkeys(str(info[4][0]) for info in found))


def safe_addresses(host: str, port: int, resolver: Resolver = resolve) -> list[str]:
    """The host's addresses, all public. Any private one refuses the whole host."""
    addresses = resolver(host, port)
    if not addresses:
        raise FeedError("Couldn't find that calendar's server.")
    if not all(is_public_address(address) for address in addresses):
        raise FeedError("That address points to a private network, so it can't be fetched.")
    return addresses


# ---------------------------------------------------------------- fetching


@dataclass(frozen=True)
class Response:
    status: int
    # Lower-case names.
    headers: dict[str, str]
    body: bytes = b""


Requester = Callable[[str, str, int, str, dict[str, str], float], Response]


class _PinnedHTTPSConnection(http.client.HTTPSConnection):
    """HTTPS to an address already checked, with the host name kept for TLS and Host."""

    def __init__(self, host: str, port: int, *, address: str, context: ssl.SSLContext) -> None:
        super().__init__(host, port, timeout=TIMEOUT_SECONDS, context=context)
        self._address = address
        self._tls = context

    def connect(self) -> None:
        raw = socket.create_connection((self._address, self.port), self.timeout)
        self.sock = self._tls.wrap_socket(raw, server_hostname=self.host)


def request(
    address: str, host: str, port: int, target: str, headers: dict[str, str], deadline: float
) -> Response:
    """One GET to `address`, reading at most MAX_BYTES of a 200's body before `deadline`."""
    connection = _PinnedHTTPSConnection(
        host, port, address=address, context=ssl.create_default_context()
    )
    try:
        connection.request("GET", target, headers=headers)
        response = connection.getresponse()
        found = {name.lower(): value for name, value in response.getheaders()}
        if response.status != 200:
            return Response(response.status, found)
        return Response(
            200, found, read_capped(response.read, found.get("content-length"), deadline)
        )
    except TimeoutError as error:
        raise FeedError("The calendar's server took too long to answer.") from error
    except ssl.SSLError as error:
        raise FeedError("Couldn't make a secure connection to the calendar's server.") from error
    except (OSError, http.client.HTTPException) as error:
        raise FeedError("Couldn't reach the calendar's server.") from error
    finally:
        connection.close()


def read_capped(read: Callable[[int], bytes], declared: str | None, deadline: float) -> bytes:
    """A body of at most MAX_BYTES, read before `deadline`. A Content-Length over the cap
    stops it before reading; a body that runs past it (or has no length) stops at the cap."""
    too_big = "That calendar is over 5 MB, so it can't be subscribed to."
    if declared and declared.strip().isdigit() and int(declared) > MAX_BYTES:
        raise FeedError(too_big)
    chunks: list[bytes] = []
    total = 0
    while chunk := read(64 * 1024):
        total += len(chunk)
        if total > MAX_BYTES:
            raise FeedError(too_big)
        if monotonic_time.monotonic() > deadline:
            raise FeedError("The calendar's server took too long to answer.")
        chunks.append(chunk)
    return b"".join(chunks)


@dataclass(frozen=True)
class Download:
    body: bytes
    etag: str | None


def download(
    url: str,
    etag: str | None = None,
    *,
    resolver: Resolver | None = None,
    requester: Requester | None = None,
) -> Download | None:
    """The calendar at `url`, or None when it hasn't changed since `etag` (a 304).

    Each hop, the first and every redirect, must pass `normalize_url` and
    `safe_addresses`; the request goes to the first checked address."""
    resolver = resolver or resolve
    requester = requester or request
    deadline = monotonic_time.monotonic() + TIMEOUT_SECONDS
    current = normalize_url(url)
    for _ in range(MAX_REDIRECTS + 1):
        parts = urlsplit(current)
        host = cast(str, parts.hostname)
        port = parts.port or 443
        target = urlunsplit(("", "", parts.path or "/", parts.query, ""))
        addresses = safe_addresses(host, port, resolver)
        headers = {
            "User-Agent": USER_AGENT,
            "Accept": "text/calendar, */*;q=0.5",
            "Accept-Encoding": "identity",
        }
        if etag:
            headers["If-None-Match"] = etag
        if monotonic_time.monotonic() > deadline:
            raise FeedError("The calendar's server took too long to answer.")
        response = requester(addresses[0], host, port, target, headers, deadline)
        if response.status in _REDIRECTS:
            location = response.headers.get("location")
            if not location:
                raise FeedError("The calendar's server sent a redirect with no address.")
            current = normalize_url(urljoin(current, location))
            continue
        if response.status == 304:
            return None
        if response.status != 200:
            raise FeedError(_status_message(response.status))
        return Download(response.body, response.headers.get("etag"))
    raise FeedError("The calendar's address redirects too many times.")


def _status_message(status: int) -> str:
    if status in {401, 403}:
        return f"The calendar's server refused access (HTTP {status})."
    if status in {404, 410}:
        return f"There's no calendar at that address any more (HTTP {status})."
    return f"The calendar's server answered with an error (HTTP {status})."


# ---------------------------------------------------------------- reading


@dataclass(frozen=True)
class Occurrence:
    uid: str
    title: str
    location: str | None
    notes: str | None
    start_date: date
    end_date: date
    start_time: time | None
    end_time: time | None


@dataclass(frozen=True)
class Window:
    start: date
    end: date

    @classmethod
    def around(cls, today: date) -> Window:
        return cls(
            today - relativedelta(months=MONTHS_BACK), today + relativedelta(months=MONTHS_AHEAD)
        )


def read_occurrences(content: bytes, zone: tzinfo, window: Window) -> list[Occurrence]:
    """Every occurrence in the window, by start. Events that can't be read are skipped."""
    text = content.decode("utf-8", errors="replace").lstrip("﻿")
    if "BEGIN:VCALENDAR" not in text[:2000].upper():
        raise FeedError("That address doesn't hold an .ics calendar.")
    try:
        calendars = Calendar.from_ical(text, multiple=True)
    except ValueError as error:
        raise FeedError("That calendar couldn't be read.") from error

    masters: list[VEvent] = []
    overrides: dict[str, list[VEvent]] = defaultdict(list)
    for calendar in calendars:
        for component in calendar.walk("VEVENT"):
            event = cast(VEvent, component)
            if event.get("RECURRENCE-ID") is not None:
                overrides[_uid(event)].append(event)
            else:
                masters.append(event)

    found: list[Occurrence] = []
    for master in masters:
        uid = _uid(master)
        try:
            found.extend(_expand(master, overrides.pop(uid, []), zone, window))
        except Exception:  # one broken event never stops the rest
            logger.info("Skipped an unreadable event in a subscribed calendar")
        if len(found) >= MAX_OCCURRENCES:
            break
    # Changed occurrences whose series isn't in the file stand on their own.
    for changed in overrides.values():
        for override in changed:
            try:
                found.extend(_single(override, zone, window))
            except Exception:
                continue
    found.sort(key=lambda o: (o.start_date, o.start_time or time.min, o.title))
    return found[:MAX_OCCURRENCES]


def _uid(component: VEvent) -> str:
    uid = str(component.get("UID") or "").strip()[:500]
    if uid:
        return uid
    raw = component.to_ical()
    return "evern-" + hashlib.sha256(raw).hexdigest()[:32]


def _cancelled(component: VEvent) -> bool:
    return str(component.get("STATUS") or "").upper() == "CANCELLED"


def _text(component: VEvent, name: str, limit: int) -> str | None:
    value = component.get(name)
    if isinstance(value, list):
        value = value[0] if value else None
    return str(value or "").strip()[:limit].strip() or None


def _single(component: VEvent, zone: tzinfo, window: Window) -> Iterator[Occurrence]:
    if _cancelled(component):
        return
    found = _occurrence(component, component.start, component.end, zone)
    if found.end_date >= window.start and found.start_date <= window.end:
        yield found


def _expand(
    master: VEvent, overrides: list[VEvent], zone: tzinfo, window: Window
) -> Iterator[Occurrence]:
    if _cancelled(master):
        return
    start: date | datetime = master.start
    rules = master.rrules
    rdates = master.get("RDATE")
    if not rules and not rdates:
        yield from _single(master, zone, window)
        for override in overrides:
            yield from _single(override, zone, window)
        return

    length = cast(timedelta, master.end - start)  # type: ignore[operator]
    all_day = not isinstance(start, datetime)
    series_zone = start.tzinfo if isinstance(start, datetime) else None
    first = _wall(start, series_zone, None)
    series = rruleset()
    series.rdate(first)  # DTSTART is always the first occurrence
    for rule in rules:
        if str(rule.get("FREQ", [""])[0]).upper() in _TOO_FREQUENT:
            return
        series.rrule(_rule(rule, first, series_zone))
    for moment in _dates(master, "RDATE"):
        series.rdate(_wall(moment, series_zone, first))
    for moment in master.exdates:
        series.exdate(_wall(moment, series_zone, first))

    changed = {}
    for override in overrides:
        original = cast(vDDDTypes, override["RECURRENCE-ID"]).dt
        if isinstance(original, date):
            changed[_wall(original, series_zone, first)] = override

    # A margin of two days each side covers the zone change and events already under way.
    margin = abs(length) + timedelta(days=2)
    low = datetime.combine(window.start, time()) - margin
    high = datetime.combine(window.end, time()) + timedelta(days=2)
    count = 0
    for moment in series.between(low, high, inc=True):
        if moment in changed:
            continue
        begins: date | datetime = moment.date() if all_day else moment.replace(tzinfo=series_zone)
        found = _occurrence(master, begins, begins + length, zone)
        if found.end_date >= window.start and found.start_date <= window.end:
            yield found
            count += 1
            if count >= MAX_OCCURRENCES:
                return
    for override in changed.values():
        yield from _single(override, zone, window)


def _wall(value: date | datetime, series_zone: tzinfo | None, first: datetime | None) -> datetime:
    """A moment as the series' own naive wall-clock time, which is what it repeats in. A bare
    date (an all-day EXDATE on a timed series) takes the series' time of day."""
    if isinstance(value, datetime):
        if value.tzinfo is not None and series_zone is not None:
            return value.astimezone(series_zone).replace(tzinfo=None)
        return value.replace(tzinfo=None)
    return datetime.combine(value, first.time() if first is not None else time())


def _rule(rule: vRecur, first: datetime, series_zone: tzinfo | None) -> rrule:
    """The RRULE for dateutil, with UNTIL in the series' wall-clock time like DTSTART."""
    parts = dict(rule)
    until = parts.get("UNTIL")
    if until:
        value = until[0]
        parts["UNTIL"] = [
            _wall(value, series_zone, None)
            if isinstance(value, datetime)
            else datetime.combine(value, time(23, 59, 59))
        ]
    text = vRecur(parts).to_ical().decode()
    return cast(rrule, rrulestr(text, dtstart=first))


def _dates(component: VEvent, name: str) -> Iterator[date | datetime]:
    values = component.get(name)
    if values is None:
        return
    for value in values if isinstance(values, list) else [values]:
        for item in getattr(value, "dts", []):
            moment = item.dt
            if isinstance(moment, tuple):  # a PERIOD: its start
                moment = moment[0]
            if isinstance(moment, date):
                yield moment


def _occurrence(
    component: VEvent, start: date | datetime, end: date | datetime, zone: tzinfo
) -> Occurrence:
    title = _text(component, "SUMMARY", 200) or NO_TITLE
    common = {
        "uid": _uid(component),
        "title": title,
        "location": _text(component, "LOCATION", 300),
        "notes": _text(component, "DESCRIPTION", 5000),
    }
    if not isinstance(start, datetime):
        last = (end if not isinstance(end, datetime) else end.date()) - timedelta(days=1)
        return Occurrence(
            **common, start_date=start, end_date=max(start, last), start_time=None, end_time=None
        )

    begins = _local(start, zone)
    ends = _local(end, zone) if isinstance(end, datetime) else begins
    start_time = begins.time().replace(second=0, microsecond=0)
    day = begins.date()
    if ends <= begins:
        return Occurrence(
            **common, start_date=day, end_date=day, start_time=start_time, end_time=None
        )
    end_time = ends.time().replace(second=0, microsecond=0)
    if ends.date() == day:
        return Occurrence(
            **common,
            start_date=day,
            end_date=day,
            start_time=start_time,
            end_time=max(end_time, start_time),
        )
    if ends.date() == day + timedelta(days=1) and ends.time() == time():
        # Ends at midnight: the same evening, not the next day.
        return Occurrence(
            **common, start_date=day, end_date=day, start_time=start_time, end_time=time(23, 59)
        )
    return Occurrence(
        **common, start_date=day, end_date=ends.date(), start_time=start_time, end_time=end_time
    )


def _local(moment: datetime, zone: tzinfo) -> datetime:
    """A time as the user's floating local time. Floating times stay as they are."""
    if moment.tzinfo is None:
        return moment
    return moment.astimezone(zone).replace(tzinfo=None)


# ---------------------------------------------------------------- refreshing


@dataclass
class Fetched:
    """What one refresh found: new occurrences, nothing new (304), or an error."""

    occurrences: list[Occurrence] | None = None
    etag: str | None = None
    error: str | None = None
    unchanged: bool = False


def fetch(url: str, etag: str | None, zone: tzinfo, today: date) -> Fetched:
    """Download and read a calendar. Never raises: a problem comes back as `error`."""
    try:
        got = download(url, etag)
        if got is None:
            return Fetched(unchanged=True, etag=etag)
        return Fetched(read_occurrences(got.body, zone, Window.around(today)), got.etag)
    except FeedError as error:
        return Fetched(error=str(error))
    except Exception:  # a calendar's problem never breaks the caller
        logger.exception("A subscribed calendar couldn't be refreshed")
        return Fetched(error="That calendar couldn't be read.")


def store(session: Session, feed: ExternalCalendarFeed, fetched: Fetched) -> None:
    """Save a refresh: replace the cache with what was found, or record the error and keep
    the cache. Commits."""
    now = utc_now()
    feed.last_attempted_at = now
    if fetched.error is not None:
        feed.last_error = fetched.error[:500]
        session.commit()
        return
    feed.last_error = None
    feed.last_fetched_at = now
    feed.etag = (fetched.etag or "")[:500] or None
    if fetched.occurrences is not None:
        session.execute(
            delete(ExternalCalendarEvent)
            .where(ExternalCalendarEvent.feed_id == feed.id)
            .execution_options(**ALL_TENANTS)
        )
        rows = [
            {
                "id": new_id(),
                "user_id": feed.user_id,
                "feed_id": feed.id,
                "uid": occurrence.uid,
                "title": occurrence.title,
                "location": occurrence.location,
                "notes": occurrence.notes,
                "start_date": occurrence.start_date,
                "end_date": occurrence.end_date,
                "start_time": occurrence.start_time,
                "end_time": occurrence.end_time,
            }
            for occurrence in fetched.occurrences
        ]
        for chunk_start in range(0, len(rows), 1000):
            session.execute(insert(ExternalCalendarEvent), rows[chunk_start : chunk_start + 1000])
    session.commit()


def refresh(session: Session, feed: ExternalCalendarFeed, *, force: bool = False) -> None:
    """Refresh one of the request's user's calendars now. `force` skips the ETag, so the
    calendar is read again even if the server says it hasn't changed."""
    url, etag = feed.url, None if force else feed.etag
    # No transaction stays open while the calendar's server is asked (up to 10 s).
    session.commit()
    fetched = fetch(url, etag, clock.timezone(), clock.today())
    store(session, feed, fetched)


def refresh_due(session: Session, *, limit: int = CRON_BATCH) -> int:
    """The cron job: refresh every user's calendars not tried for REFRESH_EVERY, oldest
    first, fetching several at once. Uses the system session. Returns how many it tried."""
    cutoff = utc_now() - REFRESH_EVERY
    feeds = session.scalars(
        select(ExternalCalendarFeed)
        .where(
            or_(
                ExternalCalendarFeed.last_attempted_at.is_(None),
                ExternalCalendarFeed.last_attempted_at < cutoff,
            )
        )
        .order_by(ExternalCalendarFeed.last_attempted_at.asc().nulls_first())
        .limit(limit)
    ).all()
    if not feeds:
        return 0
    zones = {
        settings.user_id: clock.zone(settings.timezone)
        for settings in session.scalars(
            select(AppSettings).where(AppSettings.user_id.in_({feed.user_id for feed in feeds}))
        )
    }

    # A calendar with nothing cached (a restore empties the cache) is read in full.
    cached = set(
        session.scalars(
            select(ExternalCalendarEvent.feed_id)
            .where(ExternalCalendarEvent.feed_id.in_([feed.id for feed in feeds]))
            .distinct()
        )
    )
    # The threads get plain values, never the session's objects.
    jobs = [
        (
            feed.url,
            feed.etag if feed.id in cached else None,
            zones.get(feed.user_id) or clock.zone(clock.DEFAULT_TIMEZONE),
        )
        for feed in feeds
    ]

    def work(job: tuple[str, str | None, tzinfo]) -> Fetched:
        url, etag, zone = job
        return fetch(url, etag, zone, datetime.now(zone).date())

    with ThreadPoolExecutor(max_workers=CRON_WORKERS) as pool:
        results = list(pool.map(work, jobs))
    for feed, fetched in zip(feeds, results, strict=True):
        store(session, feed, fetched)
    return len(feeds)


# ---------------------------------------------------------------- managing subscriptions


@dataclass
class FeedSummary:
    feed: ExternalCalendarFeed
    event_count: int = 0


def list_feeds(session: Session) -> list[FeedSummary]:
    counts = {
        feed_id: count
        for feed_id, count in session.execute(
            select(ExternalCalendarEvent.feed_id, func.count()).group_by(
                ExternalCalendarEvent.feed_id
            )
        )
    }
    feeds = session.scalars(
        select(ExternalCalendarFeed).order_by(
            ExternalCalendarFeed.created_at, ExternalCalendarFeed.id
        )
    ).all()
    return [FeedSummary(feed, counts.get(feed.id, 0)) for feed in feeds]


def summary(session: Session, feed: ExternalCalendarFeed) -> FeedSummary:
    count = session.scalar(select(func.count()).where(ExternalCalendarEvent.feed_id == feed.id))
    return FeedSummary(feed, count or 0)


def get_feed(session: Session, feed_id: UUID) -> ExternalCalendarFeed:
    feed = session.get(ExternalCalendarFeed, feed_id)
    if feed is None:
        raise NotFoundError("Calendar not found")
    return feed


def _checked_url(url: str) -> str:
    try:
        return normalize_url(url)
    except FeedError as error:
        raise UnprocessableError(str(error)) from error


def create_feed(session: Session, *, name: str, url: str, color: str) -> ExternalCalendarFeed:
    """Subscribe, then fetch at once; a failed fetch is kept as `last_error`."""
    checked = _checked_url(url)
    count = session.scalar(select(func.count()).select_from(ExternalCalendarFeed)) or 0
    if count >= MAX_FEEDS:
        raise ConflictError(f"You can subscribe to at most {MAX_FEEDS} calendars.")
    feed = ExternalCalendarFeed(name=name.strip(), url=checked, color=color)
    session.add(feed)
    session.flush()
    refresh(session, feed, force=True)
    return feed


@dataclass
class FeedChanges:
    name: str | None = None
    url: str | None = None
    color: str | None = None
    visible: bool | None = None


def update_feed(session: Session, feed_id: UUID, changes: FeedChanges) -> ExternalCalendarFeed:
    feed = get_feed(session, feed_id)
    if changes.name is not None:
        feed.name = changes.name.strip()
    if changes.color is not None:
        feed.color = changes.color
    if changes.visible is not None:
        feed.visible = changes.visible
    if changes.url is not None:
        checked = _checked_url(changes.url)
        if checked != feed.url:
            feed.url = checked
            feed.etag = None
            session.execute(
                delete(ExternalCalendarEvent).where(ExternalCalendarEvent.feed_id == feed.id)
            )
            session.flush()
            refresh(session, feed, force=True)
            return feed
    session.commit()
    return feed


def delete_feed(session: Session, feed_id: UUID) -> None:
    """Unsubscribe: the calendar and its cached events go at once (no Trash)."""
    feed = get_feed(session, feed_id)
    session.delete(feed)
    session.commit()


def forget_etags(session: Session) -> None:
    """After the user's time zone changes: the next refresh reads every calendar again,
    so cached times move to the new zone."""
    for feed in session.scalars(select(ExternalCalendarFeed)):
        feed.etag = None
        feed.last_attempted_at = None


# ---------------------------------------------------------------- reading the cache


@dataclass(frozen=True)
class ExternalOccurrence:
    event: ExternalCalendarEvent
    feed: ExternalCalendarFeed


def events_between(session: Session, start: date, end: date) -> list[ExternalOccurrence]:
    """Visible calendars' cached occurrences that touch the days from `start` to `end`."""
    rows = session.execute(
        select(ExternalCalendarEvent, ExternalCalendarFeed)
        .join(ExternalCalendarFeed, ExternalCalendarEvent.feed_id == ExternalCalendarFeed.id)
        .where(
            ExternalCalendarFeed.visible,
            ExternalCalendarEvent.start_date <= end,
            ExternalCalendarEvent.end_date >= start,
        )
        .order_by(
            ExternalCalendarEvent.start_date,
            ExternalCalendarEvent.start_time.asc().nulls_first(),
            ExternalCalendarEvent.title,
            ExternalCalendarEvent.id,
        )
    )
    return [ExternalOccurrence(event, feed) for event, feed in rows]
