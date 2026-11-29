import { Button } from "@heroui/react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  Archive,
  ArchiveRestore,
  Bell,
  BellOff,
  Blocks,
  CalendarClock,
  CalendarDays,
  CircleDot,
  Pause,
  Play,
  Plus,
  Repeat,
  SquareDashed,
  Trash2,
  X,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import {
  addBlockTemplateItemMutation,
  archiveBlockTemplateMutation,
  createBlockScheduleMutation,
  deleteBlockScheduleMutation,
  deleteBlockTemplateItemMutation,
  deleteBlockTemplateMutation,
  getBlockTemplateOptions,
  listBlockStepsOptions,
  listBlockTemplatesOptions,
  listDurationPresetsOptions,
  listEventsOptions,
  listTaskTemplatesOptions,
  pauseBlockScheduleMutation,
  reorderBlockTemplateItemsMutation,
  resumeBlockScheduleMutation,
  unarchiveBlockTemplateMutation,
  updateBlockScheduleMutation,
  updateBlockTemplateItemMutation,
  updateBlockTemplateMutation,
} from "../../client/@tanstack/react-query.gen";
import type {
  BlockScheduleRead,
  BlockTemplateItemCreate,
  BlockTemplateItemRead,
  BlockTemplateRead,
  DurationPresetRead,
} from "../../client/types.gen";
import { IconButton } from "../../components/IconButton";
import { QueryError } from "../../components/QueryError";
import { Scroll } from "../../components/Scroll";
import { CardEmpty, SectionCard } from "../../components/SectionCard";
import { errorMessage } from "../../errors";
import { useChangeToast } from "../../stores/changeToastStore";
import { ConfirmDialog } from "../confirming/ConfirmDialog";
import { PanelMenu } from "../detail-panel/PanelParts";
import { Chip, PickerRow, PopoverChip } from "../pickers/chips";
import { DateChip } from "../pickers/DatePicker";
import { dayDate } from "../pickers/dates";
import { RepeatChip } from "../pickers/RepeatPicker";
import { endsOn, type RepeatRule, toRRule } from "../pickers/repeat";
import { useTimeFormat } from "../tasks/format";
import { DurationChip, StartTimeChip } from "./BlockChips";
import { askForNotifications } from "./blockAlarms";
import {
  childBlockedReason,
  childCandidates,
  endTimeOf,
  formatMinutes,
  formatTimeRange,
  ITEM_KIND_LABELS,
  lengthLabel,
  scheduleDays,
  type TemplateItemKind,
  takesLength,
} from "./blocks";
import { InlineText, SortableRows } from "./rows";
import { useBlocksRefresh } from "./useBlocksRefresh";
import { useToday } from "./useToday";

const KIND_ICONS: Record<TemplateItemKind, typeof Blocks> = {
  block_step: CircleDot,
  child_block: Blocks,
  task_slot: SquareDashed,
  event_slot: CalendarDays,
  task_template: Repeat,
  event_series: CalendarClock,
};

/**
 * A block's own page (/areas/blocks/:blockId): its items in order (steps, child blocks shown
 * inline, task and event slots, a recurring task or a repeating event), each with its
 * length; the total; and its schedules. An archived block reads the same, without editing.
 */
export function BlockTemplatePage() {
  const { blockId } = useParams();
  const id = Number(blockId);
  const navigate = useNavigate();
  const refresh = useBlocksRefresh();
  const show = useChangeToast((state) => state.show);
  const [deleting, setDeleting] = useState(false);
  const template = useQuery(getBlockTemplateOptions({ path: { template_id: id } }));
  const update = useMutation(updateBlockTemplateMutation());
  const archive = useMutation(archiveBlockTemplateMutation());
  const restore = useMutation(unarchiveBlockTemplateMutation());
  const remove = useMutation(deleteBlockTemplateMutation());

  if (template.isError) {
    return (
      <div className="p-(--page-gutter)">
        <QueryError error={template.error} onRetry={template.refetch} />
      </div>
    );
  }
  const data = template.data;
  if (!data) return <p className="p-(--page-gutter) type-meta text-(--text-tertiary)">Loading…</p>;
  const readOnly = data.archived_at !== null;

  return (
    <>
      <header className="box-content flex h-(--page-header-height) shrink-0 items-center gap-2.5 px-(--page-gutter) pt-(--page-gutter)">
        <Blocks aria-hidden className="size-5 shrink-0 text-(--text-tertiary)" strokeWidth={2} />
        {readOnly ? (
          <h1 className="truncate type-page-title text-(--page-title)">{data.title}</h1>
        ) : (
          <h1 className="min-w-0 flex-1">
            <InlineText
              label="Block name"
              value={data.title}
              className="w-full type-page-title"
              onSave={(title) =>
                update.mutate(
                  { path: { template_id: id }, body: { title } },
                  { onSuccess: refresh },
                )
              }
            />
          </h1>
        )}
        <span
          data-testid="block-total"
          className="shrink-0 rounded-full bg-(--counter-bg) px-2 py-0.5 type-meta font-medium text-(--text-secondary) tabular-nums"
        >
          <span className="sr-only">Total length </span>
          {formatMinutes(data.total_minutes) || "0m"}
        </span>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {readOnly ? (
            <>
              <span className="type-meta text-(--text-tertiary)">Archived</span>
              <Button
                variant="secondary"
                onPress={() =>
                  restore.mutate(
                    { path: { template_id: id } },
                    {
                      onSuccess: (change) => {
                        refresh();
                        show(`Restored “${data.title}”`, change.batch_id);
                      },
                    },
                  )
                }
              >
                <ArchiveRestore aria-hidden strokeWidth={2} />
                Restore
              </Button>
            </>
          ) : null}
          <PanelMenu
            label="Block actions"
            actions={[
              ...(readOnly
                ? []
                : [
                    {
                      id: "archive",
                      label: "Archive",
                      icon: Archive,
                      onAction: () =>
                        archive.mutate(
                          { path: { template_id: id } },
                          {
                            onSuccess: (change) => {
                              refresh();
                              show(`Archived “${data.title}”`, change.batch_id);
                            },
                          },
                        ),
                    },
                  ]),
              {
                id: "delete",
                label: "Delete",
                icon: Trash2,
                isDanger: true,
                isDisabled: data.used_in.length > 0,
                hint: data.used_in.length > 0 ? "Used as a child block" : undefined,
                onAction: () => setDeleting(true),
              },
            ]}
          />
        </div>
      </header>
      <Relations template={data} />
      <Scroll
        direction="both"
        className="flex min-h-0 flex-1 items-start gap-4 px-(--page-gutter) pt-4 pb-(--page-gutter)"
      >
        <div className="flex min-w-[480px] max-w-[720px] flex-1 flex-col gap-4">
          <ItemsCard template={data} readOnly={readOnly} />
        </div>
        <div className="flex w-[360px] shrink-0 flex-col gap-4">
          <SchedulesCard template={data} readOnly={readOnly} />
          <NotesCard template={data} readOnly={readOnly} />
        </div>
      </Scroll>
      {deleting && (
        <ConfirmDialog
          title={`Delete “${data.title}”?`}
          action="Delete block"
          tone="delete"
          groups={[]}
          onConfirm={() => remove.mutateAsync({ path: { template_id: id } })}
          onClose={() => setDeleting(false)}
          onDone={() => {
            refresh();
            navigate("/areas/blocks");
          }}
        />
      )}
    </>
  );
}

/** Where the block sits among the others: the blocks it is a child of, or that it contains. */
function Relations({ template }: { template: BlockTemplateRead }) {
  if (template.used_in.length === 0) return null;
  return (
    <p className="px-(--page-gutter) pl-[54px] type-meta text-(--text-tertiary)">
      Child block in{" "}
      {template.used_in.map((ref, index) => (
        <span key={ref.id}>
          {index > 0 && ", "}
          <Link
            to={`/areas/blocks/${ref.id}`}
            className="text-(--text-secondary) underline-offset-2 hover:underline"
          >
            {ref.title}
          </Link>
        </span>
      ))}
    </p>
  );
}

// ---------- Items ----------

function ItemsCard({ template, readOnly }: { template: BlockTemplateRead; readOnly: boolean }) {
  const refresh = useBlocksRefresh();
  const fail = useChangeToast((state) => state.fail);
  const presets = useQuery(listDurationPresetsOptions());
  const reorder = useMutation(reorderBlockTemplateItemsMutation());
  const update = useMutation(updateBlockTemplateItemMutation());
  const remove = useMutation(deleteBlockTemplateItemMutation());
  const onError = (error: unknown) => fail(errorMessage(error), error);
  const choices = presets.data ?? [];

  const row = (item: BlockTemplateItemRead, grip: ReactNode) => (
    <ItemRow
      item={item}
      grip={grip}
      presets={choices}
      readOnly={readOnly}
      onUpdate={(body) =>
        update.mutate({ path: { item_id: item.id }, body }, { onSuccess: refresh, onError })
      }
      onRemove={() =>
        remove.mutate({ path: { item_id: item.id } }, { onSuccess: refresh, onError })
      }
    />
  );

  return (
    <SectionCard
      title="Items"
      description={`${template.items.length} item${template.items.length === 1 ? "" : "s"} · ${formatMinutes(template.total_minutes) || "0m"}`}
    >
      {template.items.length === 0 && <CardEmpty>No items yet.</CardEmpty>}
      {readOnly ? (
        <ul aria-label="Items" className="flex flex-col">
          {template.items.map((item) => (
            <li key={item.id}>{row(item, null)}</li>
          ))}
        </ul>
      ) : (
        <SortableRows
          label="Items"
          items={template.items}
          onReorder={(ids) =>
            reorder.mutate(
              { path: { template_id: template.id }, body: { item_ids: ids } },
              { onSettled: refresh, onError },
            )
          }
          renderRow={row}
        />
      )}
      {!readOnly && <AddBar template={template} presets={choices} />}
    </SectionCard>
  );
}

function ItemRow({
  item,
  grip,
  presets,
  readOnly,
  onUpdate,
  onRemove,
}: {
  item: BlockTemplateItemRead;
  grip: ReactNode;
  presets: readonly DurationPresetRead[];
  readOnly: boolean;
  onUpdate: (body: {
    slot_label?: string | null;
    duration_preset_id?: number | null;
    duration_minutes?: number | null;
  }) => void;
  onRemove: () => void;
}) {
  const timeFormat = useTimeFormat();
  const Icon = KIND_ICONS[item.kind];
  const children = item.children ?? [];
  const isSlot = item.kind === "task_slot" || item.kind === "event_slot";
  const ownLength = item.duration_minutes !== null || item.duration_preset_id !== null;
  const fixed = formatTimeRange(
    item.fixed_start_time ?? null,
    item.fixed_end_time ?? null,
    timeFormat,
  );

  return (
    <div className="group flex flex-col">
      <div className="flex min-h-10 items-center gap-2 rounded-(--radius-6) pr-1 hover:bg-(--bg-hover)">
        {grip ?? <span className="w-5" />}
        <Icon
          aria-hidden
          className={`size-4 shrink-0 ${item.target_archived ? "text-(--text-disabled)" : "text-(--text-tertiary)"}`}
          strokeWidth={2}
        />
        {isSlot && !readOnly ? (
          <InlineText
            label={`Rename ${item.title}`}
            value={item.title}
            className="min-w-0 flex-1"
            onSave={(slot_label) => onUpdate({ slot_label })}
          />
        ) : item.kind === "child_block" && item.child_block_template_id ? (
          <Link
            to={`/areas/blocks/${item.child_block_template_id}`}
            className="min-w-0 flex-1 truncate px-1.5 type-body font-medium text-(--text-primary) hover:underline"
          >
            {item.title}
          </Link>
        ) : (
          <span
            className={`min-w-0 flex-1 truncate px-1.5 type-body ${item.target_archived ? "text-(--text-tertiary) line-through" : "text-(--text-primary)"}`}
          >
            {item.title}
          </span>
        )}
        <span className="shrink-0 type-meta text-(--text-tertiary)">
          {ITEM_KIND_LABELS[item.kind]}
          {fixed && ` · ${fixed}`}
        </span>
        {takesLength(item.kind) && !readOnly ? (
          <DurationChip
            label={`Length of ${item.title}`}
            value={{
              duration_preset_id: item.duration_preset_id,
              duration_minutes: item.duration_minutes,
            }}
            presets={presets}
            inherited={ownLength ? undefined : lengthLabel(item) || undefined}
            defaultLabel={
              item.kind === "block_step"
                ? "Step's own length"
                : item.kind === "event_series"
                  ? "Event's own length"
                  : "No length"
            }
            onChange={(next) => onUpdate(next)}
          />
        ) : (
          <Chip>{lengthLabel(item) || "No length"}</Chip>
        )}
        {!readOnly && (
          <span className="opacity-0 group-hover:opacity-100 focus-within:opacity-100">
            <IconButton label={`Remove ${item.title}`} onPress={onRemove}>
              <X />
            </IconButton>
          </span>
        )}
      </div>
      {children.length > 0 && (
        <ul
          aria-label={`Inside ${item.title}`}
          className="mb-1 ml-[38px] flex flex-col border-l border-(--border-default) pl-3"
        >
          {children.map((child) => {
            const ChildIcon = KIND_ICONS[child.kind];
            return (
              <li key={child.id} className="flex h-8 items-center gap-2">
                <ChildIcon aria-hidden className="size-3.5 shrink-0 text-(--text-tertiary)" />
                <span className="min-w-0 flex-1 truncate type-body text-(--text-secondary)">
                  {child.title}
                </span>
                <span className="shrink-0 type-meta text-(--text-tertiary) tabular-nums">
                  {lengthLabel(child)}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** Adds an item at the end: a step, a child block, a slot, a recurring task or a repeating
 * event. Each picker lists only what can be added. */
function AddBar({
  template,
  presets,
}: {
  template: BlockTemplateRead;
  presets: readonly DurationPresetRead[];
}) {
  const refresh = useBlocksRefresh();
  const fail = useChangeToast((state) => state.fail);
  const add = useMutation(addBlockTemplateItemMutation());
  const steps = useQuery(listBlockStepsOptions());
  const templates = useQuery(listBlockTemplatesOptions());
  const recurring = useQuery(listTaskTemplatesOptions({ query: { repeating: true } }));
  const events = useQuery(listEventsOptions());
  const addItem = (body: BlockTemplateItemCreate) =>
    add.mutate(
      { path: { template_id: template.id }, body },
      { onSuccess: refresh, onError: (error) => fail(errorMessage(error), error) },
    );
  const blocked = childBlockedReason(template);
  const children = childCandidates(template, templates.data ?? []);
  const repeatingEvents = (events.data ?? []).filter(
    (event) => event.rrule && !event.cancelled_at && !event.archived_at,
  );

  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-(--border-default) pt-3">
      <PickChip
        label="Add step"
        icon={CircleDot}
        empty="No steps yet. Add them under Blocks › Steps."
        options={(steps.data ?? []).map((step) => ({
          id: step.id,
          label: step.title,
          note: formatMinutes(step.minutes),
        }))}
        onPick={(stepId) => addItem({ kind: "block_step", block_step_id: stepId })}
      />
      <PickChip
        label="Add child block"
        icon={Blocks}
        empty={blocked ?? "No other blocks can be added: blocks nest one level."}
        options={
          blocked
            ? []
            : children.map((child) => ({
                id: child.id,
                label: child.title,
                note: formatMinutes(child.total_minutes),
              }))
        }
        onPick={(childId) => addItem({ kind: "child_block", child_block_template_id: childId })}
      />
      <Chip icon={SquareDashed} onPress={() => addItem({ kind: "task_slot" })}>
        Task slot
      </Chip>
      <Chip icon={CalendarDays} onPress={() => addItem({ kind: "event_slot" })}>
        Event slot
      </Chip>
      <PickChip
        label="Add recurring task"
        icon={Repeat}
        empty="No recurring tasks."
        options={(recurring.data ?? [])
          .filter((task) => !task.archived_at)
          .map((task) => ({ id: task.id, label: task.title }))}
        onPick={(taskTemplateId) =>
          addItem({ kind: "task_template", task_template_id: taskTemplateId })
        }
      />
      <PickChip
        label="Add repeating event"
        icon={CalendarClock}
        empty="No repeating events."
        options={repeatingEvents.map((event) => ({ id: event.id, label: event.title }))}
        onPick={(eventId) => addItem({ kind: "event_series", event_id: eventId })}
      />
      {presets.length === 0 && (
        <Link
          to="/areas/blocks?tab=durations"
          className="ml-auto type-meta text-(--text-tertiary) hover:underline"
        >
          Named durations
        </Link>
      )}
    </div>
  );
}

/** "+ Step" and the like: a chip opening a list to pick one from. */
function PickChip({
  label,
  icon,
  options,
  empty,
  onPick,
}: {
  label: string;
  icon: typeof Plus;
  options: { id: number; label: string; note?: string }[];
  empty: string;
  onPick: (id: number) => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <PopoverChip
      icon={icon}
      label={label}
      width={280}
      isOpen={isOpen}
      onOpenChange={setIsOpen}
      chip={label.replace(/^Add /, "").replace(/^./, (first) => first.toUpperCase())}
    >
      {options.length === 0 ? (
        <p className="px-2 py-1.5 type-meta text-(--text-tertiary)">{empty}</p>
      ) : (
        <div className="flex max-h-72 flex-col overflow-y-auto">
          {options.map((option) => (
            <PickerRow
              key={option.id}
              note={option.note || undefined}
              onPress={() => {
                setIsOpen(false);
                onPick(option.id);
              }}
            >
              {option.label}
            </PickerRow>
          ))}
        </div>
      )}
    </PopoverChip>
  );
}

// ---------- Schedules ----------

function SchedulesCard({ template, readOnly }: { template: BlockTemplateRead; readOnly: boolean }) {
  const today = useToday();
  return (
    <SectionCard title="Schedules">
      {template.schedules.length === 0 && <CardEmpty>Not scheduled.</CardEmpty>}
      <ul aria-label="Schedules" className="flex flex-col gap-2">
        {template.schedules
          .filter((schedule) => schedule.archived_at === null)
          .map((schedule) => (
            <ScheduleRow key={schedule.id} schedule={schedule} today={today} readOnly={readOnly} />
          ))}
      </ul>
      {!readOnly && <NewSchedule template={template} today={today} />}
    </SectionCard>
  );
}

function ScheduleRow({
  schedule,
  today,
  readOnly,
}: {
  schedule: BlockScheduleRead;
  today: string;
  readOnly: boolean;
}) {
  const refresh = useBlocksRefresh();
  const fail = useChangeToast((state) => state.fail);
  const timeFormat = useTimeFormat();
  const [deleting, setDeleting] = useState(false);
  const update = useMutation(updateBlockScheduleMutation());
  const pause = useMutation(pauseBlockScheduleMutation());
  const resume = useMutation(resumeBlockScheduleMutation());
  const remove = useMutation(deleteBlockScheduleMutation());
  const onError = (error: unknown) => fail(errorMessage(error), error);
  const path = { schedule_id: schedule.id };

  return (
    <li className="flex flex-col gap-1.5 rounded-(--radius-8) border border-(--border-default) px-3 py-2">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 type-body text-(--text-primary)">
          {scheduleDays(schedule, today)}
        </span>
        {schedule.is_paused && (
          <span className="inline-flex shrink-0 items-center gap-1 type-meta text-(--text-tertiary)">
            <Pause aria-hidden className="size-3" strokeWidth={2} />
            Paused
          </span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {readOnly ? (
          <Chip>
            {formatTimeRange(schedule.start_time, schedule.end_time, timeFormat) || "No time"}
          </Chip>
        ) : (
          <>
            <StartTimeChip
              value={schedule.start_time}
              endTime={schedule.end_time}
              onChange={(start_time) =>
                update.mutate({ path, body: { start_time } }, { onSuccess: refresh, onError })
              }
            />
            <Chip
              icon={schedule.alarm_enabled ? Bell : BellOff}
              tone={schedule.alarm_enabled ? "default" : "ghost"}
              label={schedule.alarm_enabled ? "Turn the alarm off" : "Turn the alarm on"}
              onPress={() => {
                if (!schedule.alarm_enabled) askForNotifications();
                return schedule.start_time
                  ? update.mutate(
                      { path, body: { alarm_enabled: !schedule.alarm_enabled } },
                      { onSuccess: refresh, onError },
                    )
                  : fail("The alarm needs a start time.", null);
              }}
            >
              {schedule.alarm_enabled ? "Alarm" : "No alarm"}
            </Chip>
            {schedule.rrule && (
              <Chip
                icon={schedule.is_paused ? Play : Pause}
                onPress={() =>
                  (schedule.is_paused ? resume : pause).mutate(
                    { path },
                    { onSuccess: refresh, onError },
                  )
                }
              >
                {schedule.is_paused ? "Resume" : "Pause"}
              </Chip>
            )}
            <span className="ml-auto">
              <IconButton label="Delete schedule" onPress={() => setDeleting(true)}>
                <Trash2 />
              </IconButton>
            </span>
          </>
        )}
      </div>
      {deleting && (
        <ConfirmDialog
          title="Delete this schedule?"
          action="Delete schedule"
          tone="delete"
          groups={[]}
          onConfirm={() => remove.mutateAsync({ path })}
          onClose={() => setDeleting(false)}
          onDone={refresh}
        />
      )}
    </li>
  );
}

/** Schedule the block: one day (Does not repeat) or repeating, from a date, at a start time;
 * the end follows from the block's length. */
function NewSchedule({ template, today }: { template: BlockTemplateRead; today: string }) {
  const refresh = useBlocksRefresh();
  const create = useMutation(createBlockScheduleMutation());
  const [startsOn, setStartsOn] = useState(today);
  const [rule, setRule] = useState<RepeatRule | null>(null);
  const [startTime, setStartTime] = useState<string | null>(null);
  const [alarm, setAlarm] = useState(false);
  useEffect(() => setStartsOn(today), [today]);

  const submit = () =>
    create.mutate(
      {
        body: {
          block_template_id: template.id,
          starts_on: startsOn,
          rrule: rule ? toRRule(rule, startsOn) : null,
          ends_on: rule ? endsOn(rule, startsOn) : null,
          start_time: startTime,
          alarm_enabled: alarm && startTime !== null,
        },
      },
      {
        onSuccess: () => {
          refresh();
          setRule(null);
          setStartTime(null);
          setAlarm(false);
        },
      },
    );

  return (
    <form
      aria-label="New schedule"
      className="mt-3 flex flex-col gap-2 border-t border-(--border-default) pt-3"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="flex flex-wrap gap-1.5">
        <DateChip
          icon={CalendarDays}
          label={rule ? "Starts" : "Day"}
          value={startsOn}
          today={today}
          onChange={(day) => day && setStartsOn(day)}
        >
          {startsOn === today ? (rule ? "Starts today" : "Today") : dayDate(startsOn)}
        </DateChip>
        <RepeatChip value={rule} anchor={startsOn} allowCompletion={false} onChange={setRule} />
        <StartTimeChip
          value={startTime}
          endTime={endTimeOf(startTime, template.total_minutes)}
          onChange={setStartTime}
        />
        {startTime && (
          <Chip
            icon={alarm ? Bell : BellOff}
            tone={alarm ? "default" : "ghost"}
            label={alarm ? "Turn the alarm off" : "Turn the alarm on"}
            onPress={() => {
              if (!alarm) askForNotifications();
              setAlarm(!alarm);
            }}
          >
            {alarm ? "Alarm" : "No alarm"}
          </Chip>
        )}
      </div>
      {create.error && (
        <p className="type-meta text-(--text-danger)">{errorMessage(create.error)}</p>
      )}
      <div className="flex justify-end">
        <Button type="submit" size="sm" isPending={create.isPending}>
          <Plus aria-hidden strokeWidth={2} />
          Schedule
        </Button>
      </div>
    </form>
  );
}

// ---------- Notes ----------

function NotesCard({ template, readOnly }: { template: BlockTemplateRead; readOnly: boolean }) {
  const refresh = useBlocksRefresh();
  const update = useMutation(updateBlockTemplateMutation());
  const [draft, setDraft] = useState(template.notes ?? "");
  useEffect(() => setDraft(template.notes ?? ""), [template.notes]);
  const save = () => {
    const notes = draft.trim() ? draft : null;
    if (notes === template.notes) return;
    update.mutate({ path: { template_id: template.id }, body: { notes } }, { onSuccess: refresh });
  };
  return (
    <SectionCard title="Notes">
      <textarea
        aria-label="Notes"
        value={draft}
        readOnly={readOnly}
        maxLength={50_000}
        rows={5}
        placeholder={readOnly ? "" : "Notes"}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={save}
        className="w-full resize-y rounded-(--radius-6) border border-(--border-default) bg-(--bg-surface) px-2 py-1.5 type-body text-(--text-primary) outline-none placeholder:text-(--text-tertiary) focus:border-(--color-brand-600)"
      />
    </SectionCard>
  );
}
