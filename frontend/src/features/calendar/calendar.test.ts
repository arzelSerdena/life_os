import { expect, test } from "vitest";
import type {
  BlockDayRead,
  DayRead,
  OccurrenceRead,
  ProjectRead,
  RoutineStepDay,
} from "../../client/types.gen";
import { externalEvent, taskRead as task } from "../../test-utils";
import {
  agendaDays,
  agendaTitle,
  applyMove,
  buildEntries,
  type CalendarFilters,
  canMove,
  DEFAULT_FILTERS,
  type Entry,
  eventSpan,
  inboxPanelTasks,
  isFiltered,
  rangeLabel,
  routineTotals,
  shiftEvent,
  shiftTime,
  showsToday,
  spanLabel,
  stepAnchor,
  viewRange,
} from "./calendar";

const TODAY = "2026-11-14"; // a Saturday

function day(date: string, overrides: Partial<DayRead> = {}): DayRead {
  return { day: date, tasks: [], events: [], routine_steps: [], ...overrides };
}

function event(overrides: Partial<OccurrenceRead>): OccurrenceRead {
  return {
    event_id: "1",
    occurrence_date: TODAY,
    life_area_id: "1",
    project_id: null,
    title: "Brunch",
    notes: null,
    start_date: TODAY,
    end_date: TODAY,
    start_time: "11:00:00",
    end_time: "12:30:00",
    location: null,
    is_repeating: false,
    is_cancelled: false,
    is_changed: false,
    is_past: false,
    ...overrides,
  };
}

function step(overrides: Partial<RoutineStepDay>): RoutineStepDay {
  return {
    step_id: "1",
    routine_id: "1",
    routine_title: "Evening routine",
    title: "Read",
    life_area_id: "1",
    project_id: null,
    day: TODAY,
    status: "todo",
    ...overrides,
  };
}

const project = (overrides: Partial<ProjectRead>) =>
  ({
    id: "1",
    title: "Hackathon prep",
    life_area_id: "1",
    due_date: TODAY,
    ...overrides,
  }) as ProjectRead;

const filters = (change: Partial<CalendarFilters> = {}, show = {}): CalendarFilters => ({
  ...DEFAULT_FILTERS,
  ...change,
  show: { ...DEFAULT_FILTERS.show, ...show },
});

// ---------------------------------------------------------------- Quarter and Year

test("a quarter runs from its first day to its last, and a year from Jan 1 to Dec 31", () => {
  expect(viewRange("quarter", "2026-11-14")).toEqual({
    start: "2026-10-01",
    end: "2026-12-31",
    count: 92,
  });
  expect(viewRange("quarter", "2027-02-10")).toEqual({
    start: "2027-01-01",
    end: "2027-03-31",
    count: 90,
  });
  expect(viewRange("year", "2028-06-01")).toEqual({
    start: "2028-01-01",
    end: "2028-12-31",
    count: 366,
  });
});

test("Quarter and Year step by three months and by a year, crossing years", () => {
  expect(stepAnchor("quarter", "2026-11-14", 1)).toBe("2027-01-01");
  expect(stepAnchor("quarter", "2026-11-14", -1)).toBe("2026-07-01");
  expect(stepAnchor("year", "2026-11-14", 1)).toBe("2027-01-01");
  expect(stepAnchor("year", "2026-11-14", -2)).toBe("2024-01-01");
});

test("the header names the quarter and the year", () => {
  expect(rangeLabel("quarter", "2026-11-14", TODAY)).toBe("Q4 2026");
  expect(rangeLabel("quarter", "2027-04-01", TODAY)).toBe("Q2 2027");
  expect(rangeLabel("year", "2026-03-01", TODAY)).toBe("2026");
});

test("Today shows once today is out of the quarter or year", () => {
  expect(showsToday("quarter", "2026-10-01", TODAY)).toBe(true);
  expect(showsToday("quarter", "2027-01-01", TODAY)).toBe(false);
  expect(showsToday("year", "2026-01-01", TODAY)).toBe(true);
  expect(showsToday("year", "2025-01-01", TODAY)).toBe(false);
});

test("Routine steps doesn't count as a filter in Quarter and Year, which show no routines", () => {
  const noRoutines = filters({}, { routines: false });
  expect(isFiltered(noRoutines, "month")).toBe(true);
  expect(isFiltered(noRoutines, "quarter")).toBe(false);
  expect(isFiltered(noRoutines, "year")).toBe(false);
});

const time = (value: string) => value.slice(0, 5);
const keys = (entries: Entry[]) => entries.map((entry) => entry.key);

// ---------------------------------------------------------------- the shown range

test("a week runs Monday to Sunday around any of its days", () => {
  expect(viewRange("week", TODAY)).toEqual({ start: "2026-11-09", end: "2026-11-15", count: 7 });
  expect(viewRange("week", "2026-11-16")).toEqual({
    start: "2026-11-16",
    end: "2026-11-22",
    count: 7,
  });
});

test("a month takes the whole weeks that hold its days", () => {
  // November 2026 starts on a Sunday and ends on a Monday: six rows.
  expect(viewRange("month", TODAY)).toEqual({ start: "2026-10-26", end: "2026-12-06", count: 42 });
  // February 2027 starts on a Monday and ends on a Sunday: four rows.
  expect(viewRange("month", "2027-02-10")).toEqual({
    start: "2027-02-01",
    end: "2027-02-28",
    count: 28,
  });
});

test("stepping moves a whole week or month, across years", () => {
  expect(stepAnchor("week", TODAY, 1)).toBe("2026-11-16");
  expect(stepAnchor("week", TODAY, -1)).toBe("2026-11-02");
  expect(stepAnchor("month", TODAY, 2)).toBe("2027-01-01");
  expect(stepAnchor("month", "2026-01-31", -1)).toBe("2025-12-01");
});

test("the header names the range, with the year only when it isn't this year's", () => {
  expect(rangeLabel("week", TODAY, TODAY)).toBe("Nov 9 – 15");
  expect(rangeLabel("week", "2026-12-01", TODAY)).toBe("Nov 30 – Dec 6");
  expect(rangeLabel("week", "2026-12-30", TODAY)).toBe("Dec 28, 2026 – Jan 3, 2027");
  expect(rangeLabel("week", "2027-01-06", TODAY)).toBe("Jan 4 – 10, 2027");
  expect(rangeLabel("month", TODAY, TODAY)).toBe("November 2026");
});

test("Today shows only when today is out of view", () => {
  expect(showsToday("week", "2026-11-10", TODAY)).toBe(true);
  expect(showsToday("week", "2026-11-16", TODAY)).toBe(false);
  expect(showsToday("month", "2026-11-30", TODAY)).toBe(true);
  expect(showsToday("month", "2026-12-01", TODAY)).toBe(false);
});

// ---------------------------------------------------------------- entries

test("a day lists timed events by time, then routines, project due dates and tasks", () => {
  const days = [
    day(TODAY, {
      events: [
        event({ event_id: "2", title: "Dinner", start_time: "18:00:00" }),
        event({ event_id: "1", title: "Brunch", start_time: "11:00:00" }),
      ],
      routine_steps: [step({})],
      tasks: [
        task({ id: "3", title: "Done", status: "done", scheduled_date: TODAY }),
        task({ id: "2", title: "Second", sort_order: 1, scheduled_date: TODAY }),
        task({ id: "1", title: "First", sort_order: 0, scheduled_date: TODAY }),
      ],
    }),
  ];

  const entries = buildEntries(days, [project({})], filters());

  expect(keys([...entries].sort((a, b) => a.order - b.order))).toEqual([
    `event:1:${TODAY}`,
    `event:2:${TODAY}`,
    `routine:1:${TODAY}`,
    "project:1",
    "task:1",
    "task:2",
    "task:3",
  ]);
});

test("an event over several days is one entry, though every day it covers lists it", () => {
  const trip = event({
    title: "Trip",
    start_date: "2026-11-13",
    end_date: "2026-11-15",
    start_time: null,
  });
  const days = ["2026-11-13", TODAY, "2026-11-15"].map((date) => day(date, { events: [trip] }));

  const entries = buildEntries(days, [], filters());

  expect(entries).toHaveLength(1);
  expect(entries[0]).toMatchObject({ start: "2026-11-13", end: "2026-11-15" });
});

test("the sidebar's filters hide areas, priorities and kinds", () => {
  const days = [
    day(TODAY, {
      events: [event({ life_area_id: "2" })],
      routine_steps: [step({ life_area_id: "1" })],
      tasks: [
        task({ id: "1", life_area_id: "1", priority: "high", scheduled_date: TODAY }),
        task({ id: "2", life_area_id: null, priority: "none", scheduled_date: TODAY }),
        task({ id: "3", life_area_id: "1", status: "cancelled", scheduled_date: TODAY }),
      ],
    }),
  ];

  expect(keys(buildEntries(days, [], filters({ hiddenAreas: ["2", "none"] })))).toEqual([
    `routine:1:${TODAY}`,
    "task:1",
  ]);
  expect(
    keys(
      buildEntries(
        days,
        [],
        filters({ hiddenPriorities: ["high"] }, { events: false, routines: false }),
      ),
    ),
  ).toEqual(["task:2"]);
  expect(keys(buildEntries(days, [], filters({}, { cancelled: true, tasks: true })))).toContain(
    "task:3",
  );
});

test("weekends off hide weekend days' entries, but not a bar that crosses them", () => {
  const sunday = "2026-11-15";
  const bar = event({
    event_id: "2",
    start_date: "2026-11-13",
    end_date: sunday,
    start_time: null,
  });
  const days = [
    day(sunday, {
      events: [bar, event({ start_date: sunday, end_date: sunday })],
      tasks: [task({ scheduled_date: sunday })],
    }),
  ];

  expect(keys(buildEntries(days, [], filters({}, { weekends: false })))).toEqual([
    `event:2:${TODAY}`,
  ]);
});

test("Month's routine ring counts every step due that day", () => {
  const days = [
    day(TODAY, {
      routine_steps: [step({ status: "done" }), step({ step_id: "2", routine_id: "2" })],
    }),
  ];

  const ring = routineTotals(days, filters()).get(TODAY);

  expect(ring).toMatchObject({ done: 1, total: 2 });
  expect(ring?.routines.map((routine) => routine.routineId)).toEqual(["1", "2"]);
  expect(routineTotals(days, filters({}, { routines: false })).size).toBe(0);
});

test("an event's span: one day, several days with times, or all day", () => {
  expect(eventSpan(event({}), time)).toBe("11:00 – 12:30");
  expect(eventSpan(event({ start_time: null, end_time: null }), time)).toBe("All day");
  expect(
    eventSpan(
      event({
        start_date: "2026-11-13",
        end_date: "2026-11-15",
        start_time: "18:00",
        end_time: "15:00",
      }),
      time,
    ),
  ).toBe("Fri 18:00 – Sun 15:00");
  expect(eventSpan(event({ end_date: "2026-11-15", start_time: null, end_time: null }), time)).toBe(
    "All day · until Nov 15",
  );
});

// ---------------------------------------------------------------- the agenda

test("the agenda lists each day's entries, bars first, a bar from before on the first day", () => {
  const range = viewRange("week", TODAY);
  const days = [
    day("2026-11-13", {
      events: [
        event({
          event_id: "9",
          start_date: "2026-11-05",
          end_date: "2026-11-13",
          start_time: null,
        }),
      ],
    }),
    day(TODAY, {
      tasks: [task({ id: "1", scheduled_date: TODAY })],
      events: [event({ event_id: "2", start_time: null })],
    }),
  ];

  const agenda = agendaDays(buildEntries(days, [], filters()), range);

  expect(agenda.map((item) => [item.day, keys(item.entries)])).toEqual([
    ["2026-11-09", [`event:9:${TODAY}`]],
    [TODAY, [`event:2:${TODAY}`, "task:1"]],
  ]);
});

test("agenda days are Today, Tomorrow, then the weekday", () => {
  expect(agendaTitle(TODAY, TODAY)).toEqual({ label: "Today", date: "Sat, Nov 14" });
  expect(agendaTitle("2026-11-15", TODAY)).toEqual({ label: "Tomorrow", date: "Sun, Nov 15" });
  expect(agendaTitle("2026-11-16", TODAY)).toEqual({ label: "Mon", date: "Nov 16" });
});

test("filters count as hiding something unless only Cancelled or Weekends changed", () => {
  expect(isFiltered(DEFAULT_FILTERS)).toBe(false);
  expect(isFiltered(filters({}, { cancelled: true, weekends: false }))).toBe(false);
  expect(isFiltered(filters({ hiddenAreas: ["none"] }))).toBe(true);
  expect(isFiltered(filters({}, { completed: false }))).toBe(true);
});

// ---------------------------------------------------------------- the Inbox panel

test("the Inbox panel lists open tasks with no scheduled date, or no due date, oldest first", () => {
  const tasks = [
    task({ id: "1", created_at: "2026-11-02T00:00:00Z", due_date: TODAY }),
    task({ id: "2", created_at: "2026-11-01T00:00:00Z", scheduled_date: TODAY }),
    task({ id: "3", created_at: "2026-11-03T00:00:00Z" }),
    task({ id: "4", status: "done" }),
  ];

  expect(inboxPanelTasks(tasks, "scheduled").map((item) => item.id)).toEqual(["1", "3"]);
  expect(inboxPanelTasks(tasks, "due").map((item) => item.id)).toEqual(["2", "3"]);
});

// ---------------------------------------------------------------- moving things

test("open tasks and events can be dragged; cancelled events and routines can't", () => {
  const [taskEntry, done, oneOff, repeating, cancelled, routine] = buildEntries(
    [
      day(TODAY, {
        tasks: [
          task({ id: "1", scheduled_date: TODAY }),
          task({ id: "2", status: "done", scheduled_date: TODAY }),
        ],
        events: [
          event({ event_id: "1" }),
          event({ event_id: "2", is_repeating: true }),
          event({ event_id: "3", is_cancelled: true }),
        ],
        routine_steps: [step({})],
      }),
    ],
    [],
    filters({}, { cancelled: true }),
  ).sort(
    (a, b) => (a.kind === "task" ? -1 : 0) - (b.kind === "task" ? -1 : 0) || a.order - b.order,
  );

  expect([taskEntry, done, oneOff, repeating, cancelled, routine].map(canMove)).toEqual([
    true,
    true,
    true,
    true,
    false,
    false,
  ]);
});

test("a dragged event keeps its length; a one-day event keeps no end date", () => {
  expect(
    shiftEvent(event({ start_date: "2026-11-13", end_date: "2026-11-15" }), "2026-11-20"),
  ).toEqual({
    start_date: "2026-11-20",
    end_date: "2026-11-22",
  });
  expect(shiftEvent(event({}), "2026-11-20")).toEqual({ start_date: "2026-11-20", end_date: null });
});

test("a move shows at once: the task on its new day, the event on every day it covers", () => {
  const brunch = event({});
  const todo = task({ id: "5", scheduled_date: TODAY });
  const days = [
    day(TODAY, { tasks: [todo], events: [brunch] }),
    day("2026-11-15"),
    day("2026-11-16"),
  ];
  const [eventEntry, taskEntry] = buildEntries(days, [], filters());

  const afterTask = applyMove(days, taskEntry, "2026-11-16", "2026-11-16");
  const afterEvent = applyMove(days, eventEntry, "2026-11-15", "2026-11-16");

  expect(afterTask.map((item) => item.tasks.map((t) => t.scheduled_date))).toEqual([
    [],
    [],
    ["2026-11-16"],
  ]);
  expect(afterEvent.map((item) => item.events.length)).toEqual([0, 1, 1]);
});

test("a span in the toast: one day, a run inside a month, or across months", () => {
  expect(spanLabel("2026-11-26", "2026-11-26")).toBe("Nov 26");
  expect(spanLabel("2026-11-26", "2026-11-29")).toBe("Nov 26 – 29");
  expect(spanLabel("2026-11-30", "2026-12-02")).toBe("Nov 30 – Dec 2");
});

function blockDay(overrides: Partial<BlockDayRead> = {}): BlockDayRead {
  return {
    schedule_id: "3",
    block_template_id: "2",
    title: "Deep work",
    day: TODAY,
    instance_id: null,
    start_time: "09:00:00",
    end_time: "10:00:00",
    schedule_start_time: "09:00:00",
    start_time_override: null,
    total_minutes: 60,
    is_cancelled: false,
    is_repeating: true,
    alarm_enabled: false,
    done: 0,
    total: 1,
    items: [],
    ...overrides,
  };
}

test("a block is one entry, and its tasks show inside it rather than on their own", () => {
  const inside = task({ id: "5", scheduled_date: TODAY });
  const outside = task({ id: "6", scheduled_date: TODAY });
  const block = blockDay({
    items: [
      {
        position: 0,
        id: "1",
        template_item_id: null,
        group: null,
        kind: "task_slot",
        title: inside.title,
        minutes: 25,
        duration_label: null,
        start_time: "09:00:00",
        end_time: "09:25:00",
        fixed_time: false,
        status: "todo",
        task: inside,
        event: null,
        rolled_out: false,
        actual_seconds: 0,
      },
    ],
  });
  const entries = buildEntries(
    [day(TODAY, { tasks: [inside, outside], blocks: [block] })],
    [],
    DEFAULT_FILTERS,
  );

  expect(entries.map((entry) => entry.key)).toEqual([`block:3:${TODAY}`, "task:6"]);
});

test("hiding blocks shows their tasks on their own again", () => {
  const filters = { ...DEFAULT_FILTERS, show: { ...DEFAULT_FILTERS.show, blocks: false } };
  const entries = buildEntries([day(TODAY, { blocks: [blockDay()] })], [], filters);
  expect(entries).toEqual([]);
});

test("cancelled block days show only with Cancelled on", () => {
  const days = [day(TODAY, { blocks: [blockDay({ is_cancelled: true })] })];
  expect(buildEntries(days, [], DEFAULT_FILTERS)).toEqual([]);
  const withCancelled = { ...DEFAULT_FILTERS, show: { ...DEFAULT_FILTERS.show, cancelled: true } };
  expect(buildEntries(days, [], withCancelled)).toHaveLength(1);
});

test("a dragged block moves its own start by as much as its span moved", () => {
  expect(shiftTime("09:00:00", "09:00:00", "10:30:00")).toBe("10:30:00");
  // The span starts at 08:30 because a fixed-time event comes first.
  expect(shiftTime("09:00:00", "08:30:00", "09:00:00")).toBe("09:30:00");
  expect(shiftTime("23:00:00", "23:00:00", "23:30:00")).toBe("23:30:00");
  expect(shiftTime("01:00:00", "02:00:00", "00:30:00")).toBeNull();
});

// ---------------------------------------------------------------- subscribed calendars

test("subscribed calendars' events are read-only entries that follow the Events filter", () => {
  const lunch = externalEvent({ start_time: "12:00:00", end_time: "13:00:00" });
  const trip = externalEvent({ id: "x2", start_date: TODAY, end_date: "2026-11-16" });
  const days = [
    day(TODAY, { external_events: [lunch, trip] }),
    day("2026-11-15", { external_events: [trip] }),
  ];

  const entries = buildEntries(days, [], filters());

  expect(keys(entries)).toEqual(["external:x1", "external:x2"]);
  const [timed, bar] = entries;
  expect(canMove(timed)).toBe(false);
  expect(canMove(bar)).toBe(false);
  expect(bar).toMatchObject({ start: TODAY, end: "2026-11-16" });
  // Hidden areas don't hide them (they have none); hiding events does.
  expect(buildEntries(days, [], filters({ hiddenAreas: ["none"] }))).toHaveLength(2);
  expect(buildEntries(days, [], filters({}, { events: false }))).toEqual([]);
});
