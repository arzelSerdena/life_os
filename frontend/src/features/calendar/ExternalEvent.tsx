import { CalendarDays, CalendarSync, MapPin, X } from "lucide-react";
import type { ExternalEventRead } from "../../client/types.gen";
import { IconButton } from "../../components/IconButton";
import { shortDate } from "../life-areas/overview/format";
import { areaDataAttribute } from "../life-areas/palette";
import { dayDate } from "../pickers/dates";
import { formatTime, useTimeFormat } from "../tasks/format";
import { eventSpan } from "./calendar";
import type { Segment } from "./GridEntry";

/**
 * Events from subscribed calendars are read-only: never dragged, never opened in the detail
 * panel. They take their calendar's colour as an outline (not a fill), muted, with the
 * sync icon, so they read as "someone else's" next to the user's own events.
 */

/** Whether it is over, by date: today's still counts as upcoming. */
export function externalPast(external: ExternalEventRead, today: string): boolean {
  return external.end_date < today;
}

function useSpan() {
  const timeFormat = useTimeFormat();
  return (external: ExternalEventRead) =>
    eventSpan(external, (value) => formatTime(value, timeFormat));
}

/** On the day grid: a 24 px row (or a time-grid box), dashed in the calendar's colour. */
export function ExternalGridEntry({
  external,
  past,
  timed,
  segment,
  onInspect,
}: {
  external: ExternalEventRead;
  past: boolean;
  timed: boolean;
  segment: Segment;
  onInspect?: (anchor: HTMLElement) => void;
}) {
  const timeFormat = useTimeFormat();
  const bar = external.start_date !== external.end_date || external.start_time === null;
  const meta =
    bar && !segment.isStart && segment.firstOfRange
      ? `since ${shortDate(external.start_date)}`
      : null;
  const muted = past ? "text-(--text-tertiary)" : "text-(--text-secondary)";
  return (
    <div
      data-area={areaDataAttribute(external.color)}
      data-external="true"
      className={`relative flex w-full min-w-0 gap-1.5 border border-dashed border-(--area-border) bg-(--bg-surface) pr-1.5 pl-1.5 text-xs ${
        timed ? "h-full items-start py-1" : "h-6 items-center"
      } ${segment.isStart ? "rounded-l-[5px]" : "border-l-0"} ${
        segment.isEnd ? "rounded-r-[5px]" : "border-r-0"
      }`}
    >
      <CalendarSync
        role="img"
        aria-label={`From ${external.calendar_name}`}
        className={`size-[11px] shrink-0 ${timed ? "mt-px" : ""} ${past ? "text-(--area-border)" : "text-(--area-solid)"}`}
        strokeWidth={2}
      />
      {!bar && external.start_time && (
        <span className={`shrink-0 type-tag font-normal ${muted}`}>
          {formatTime(external.start_time, timeFormat)}
        </span>
      )}
      {onInspect ? (
        <button
          type="button"
          onClick={(event) => onInspect(event.currentTarget)}
          className={`min-w-0 flex-1 cursor-pointer truncate text-left outline-none after:absolute after:inset-0 focus-visible:underline ${muted}`}
        >
          {external.title}
        </button>
      ) : (
        <span className={`min-w-0 flex-1 truncate ${muted}`}>{external.title}</span>
      )}
      {meta && (
        <span className={`min-w-0 shrink truncate type-tag font-normal ${muted}`}>{meta}</span>
      )}
    </div>
  );
}

/** In the agenda and on Home: like an event row, with an outline instead of a fill. */
export function ExternalAgendaRow({
  external,
  past,
  when,
}: {
  external: ExternalEventRead;
  past: boolean;
  /** Home says when as seen on one day; the span by default. */
  when?: string;
}) {
  const span = useSpan();
  return (
    <li
      data-area={areaDataAttribute(external.color)}
      data-external="true"
      className="relative mb-1.5 flex items-start gap-2 rounded-(--radius-8) border border-dashed border-(--area-border) bg-(--bg-surface) px-3 py-2"
    >
      <span
        className={`mt-0.5 grid size-4 shrink-0 place-items-center ${past ? "text-(--area-border)" : "text-(--area-solid)"}`}
      >
        <CalendarSync aria-hidden className="size-3.5" strokeWidth={2} />
      </span>
      <span className="flex min-w-0 flex-col">
        <span
          className={`truncate text-sm font-medium ${past ? "text-(--text-tertiary)" : "text-(--text-secondary)"}`}
        >
          {external.title}
        </span>
        <span className="flex min-w-0 items-center gap-1.5 type-meta text-(--text-tertiary) [&_svg]:size-3 [&_svg]:shrink-0">
          {external.location && (
            <MapPin role="img" aria-label={external.location} strokeWidth={2} />
          )}
          <span className="truncate">
            {when ?? span(external)} · {external.calendar_name}
          </span>
        </span>
      </span>
    </li>
  );
}

/** The card a click on the grid opens: the details, and no way to edit them here. */
export function ExternalPreview({
  external,
  onClose,
}: {
  external: ExternalEventRead;
  onClose: () => void;
}) {
  const span = useSpan();
  const days =
    external.start_date === external.end_date
      ? dayDate(external.start_date)
      : `${dayDate(external.start_date)} – ${dayDate(external.end_date)}`;
  return (
    <div data-area={areaDataAttribute(external.color)} className="flex flex-col gap-2 p-1">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <CalendarSync
            aria-hidden
            className="size-3.5 shrink-0 text-(--area-solid)"
            strokeWidth={2}
          />
          <span className="truncate type-body font-semibold text-(--text-primary)">
            {external.title}
          </span>
        </div>
        <IconButton label="Close" onPress={onClose}>
          <X />
        </IconButton>
      </div>
      <div className="flex flex-col gap-1 pl-5.5 type-meta text-(--text-secondary)">
        <span className="flex items-center gap-1.5">
          <CalendarDays aria-hidden className="size-3.5 text-(--text-tertiary)" />
          {days}
          {external.start_time ? ` · ${span(external)}` : ""}
        </span>
        {external.location && (
          <span className="flex items-center gap-1.5">
            <MapPin aria-hidden className="size-3.5 text-(--text-tertiary)" />
            {external.location}
          </span>
        )}
        {external.notes && (
          <p className="line-clamp-4 whitespace-pre-line text-(--text-secondary)">
            {external.notes}
          </p>
        )}
        <span className="text-(--text-tertiary)">
          From {external.calendar_name} · read-only (edit it in its own calendar)
        </span>
      </div>
    </div>
  );
}
