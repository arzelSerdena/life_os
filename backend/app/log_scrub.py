"""Keeps secrets and private writing out of the server logs.

Every log record is scrubbed as it is made (a record factory, so it covers uvicorn's access
log and every library, whatever handlers are configured):

- session tokens (JWTs) and anything after `Bearer`;
- calendar feed tokens in `.../feed/<token>.ics` paths;
- the signatures in signed storage URLs (ours and R2's);
- notes, in JSON-ish `"notes": "..."` pairs, and SQL parameters in database errors.

In production the database engine also hides SQL parameters (`app.db.get_engine`).
"""

import logging
import re
from typing import Any

REDACTED = "[redacted]"

_PATTERNS: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*"), REDACTED),
    (re.compile(r"(?i)(bearer\s+)[^\s,;'\"]+"), rf"\1{REDACTED}"),
    (re.compile(r"(/feed/)[^/\s?#'\"]+?(\.ics)"), rf"\1{REDACTED}\2"),
    (
        re.compile(
            r"(?i)([?&](?:sig|X-Amz-Signature|X-Amz-Credential|X-Amz-Security-Token)=)[^&\s'\"]+"
        ),
        rf"\1{REDACTED}",
    ),
    (re.compile(r"""(["']notes["']\s*:\s*)(["'])(?:\\.|(?!\2).)*\2""", re.S), rf"\1\2{REDACTED}\2"),
    (re.compile(r"\[parameters: .*?\]\n?(?=\(Background|$)", re.S), f"[parameters: {REDACTED}]"),
]


def scrub(text: str) -> str:
    for pattern, replacement in _PATTERNS:
        text = pattern.sub(replacement, text)
    return text


def _scrub_value(value: Any) -> Any:
    return scrub(value) if isinstance(value, str) else value


def scrub_record(record: logging.LogRecord) -> None:
    if isinstance(record.msg, str):
        record.msg = scrub(record.msg)
    if isinstance(record.args, tuple):
        record.args = tuple(_scrub_value(arg) for arg in record.args)
    elif isinstance(record.args, dict):
        record.args = {key: _scrub_value(value) for key, value in record.args.items()}
    if record.exc_info and record.exc_info[0] is not None and not record.exc_text:
        # Formatters reuse exc_text, so the traceback they print is this scrubbed one.
        record.exc_text = scrub(_FORMATTER.formatException(record.exc_info))


_FORMATTER = logging.Formatter()


_installed = False


def install() -> None:
    """Scrub every record from now on. Safe to call more than once."""
    global _installed
    if _installed:
        return
    make_record = logging.getLogRecordFactory()

    def scrubbed_record(*args: Any, **kwargs: Any) -> logging.LogRecord:
        record = make_record(*args, **kwargs)
        scrub_record(record)
        return record

    logging.setLogRecordFactory(scrubbed_record)
    _installed = True
