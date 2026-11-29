import { Button } from "@heroui/react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Archive, Blocks, Pause, Plus } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import {
  archiveBlockScheduleMutation,
  archiveBlockStepMutation,
  archiveBlockTemplateMutation,
  archiveDurationPresetMutation,
  createBlockStepMutation,
  createDurationPresetMutation,
  deleteBlockScheduleMutation,
  deleteBlockStepMutation,
  deleteBlockTemplateMutation,
  deleteDurationPresetMutation,
  listBlockSchedulesOptions,
  listBlockStepsOptions,
  listBlockTemplatesOptions,
  listDurationPresetsOptions,
  pauseBlockScheduleMutation,
  reorderBlockStepsMutation,
  reorderDurationPresetsMutation,
  resumeBlockScheduleMutation,
  unarchiveBlockStepMutation,
  unarchiveBlockTemplateMutation,
  unarchiveDurationPresetMutation,
  updateBlockStepMutation,
  updateDurationPresetMutation,
} from "../../client/@tanstack/react-query.gen";
import type {
  BlockScheduleRead,
  BlockStepRead,
  BlockTemplateRead,
  DurationPresetRead,
} from "../../client/types.gen";
import { IconButton } from "../../components/IconButton";
import { QueryError } from "../../components/QueryError";
import { Scroll } from "../../components/Scroll";
import { SegmentSwitch } from "../../components/SegmentSwitch";
import { errorMessage } from "../../errors";
import { useChangeToast } from "../../stores/changeToastStore";
import { ConfirmDialog } from "../confirming/ConfirmDialog";
import { useAreasContext } from "../life-areas/AreasLayout";
import { dayDate } from "../pickers/dates";
import { useTimeFormat } from "../tasks/format";
import { DurationChip } from "./BlockChips";
import { formatMinutes, scheduleDays, scheduleTime } from "./blocks";
import { InlineText, RowAction, RowsEmpty, RowsHeading, SortableRows } from "./rows";
import { useBlocksRefresh } from "./useBlocksRefresh";
import { useToday } from "./useToday";

type Tab = "blocks" | "steps" | "durations" | "schedules";

const TABS: { key: Tab; label: string }[] = [
  { key: "blocks", label: "Blocks" },
  { key: "steps", label: "Steps" },
  { key: "durations", label: "Durations" },
  { key: "schedules", label: "Schedules" },
];

function tabOf(value: string | null): Tab {
  return TABS.some((tab) => tab.key === value) ? (value as Tab) : "blocks";
}

const ROW = "flex h-10 items-center gap-2 px-3 hover:bg-(--bg-hover)";

type Deleting = { title: string; action: string; run: () => Promise<unknown> };

/**
 * The blocks library (Plan › Blocks): Blocks | Steps | Durations | Schedules, each one list,
 * archived ones after the active ones. Blocks open their own page; steps and durations are
 * edited in place and dragged into order.
 */
export function BlocksOverviewPage() {
  const [params, setParams] = useSearchParams();
  const tab = tabOf(params.get("tab"));
  const { openNewBlock } = useAreasContext();
  const [deleting, setDeleting] = useState<Deleting | null>(null);
  const templates = useQuery(listBlockTemplatesOptions({ query: { include_archived: true } }));
  const steps = useQuery(listBlockStepsOptions({ query: { include_archived: true } }));
  const presets = useQuery(listDurationPresetsOptions({ query: { include_archived: true } }));
  const schedules = useQuery(listBlockSchedulesOptions());

  const active = <T extends { archived_at: string | null }>(rows: readonly T[] | undefined) =>
    (rows ?? []).filter((row) => row.archived_at === null).length;
  const counts: Record<Tab, number> = {
    blocks: active(templates.data),
    steps: active(steps.data),
    durations: active(presets.data),
    schedules: schedules.data?.length ?? 0,
  };
  const failed = [templates, steps, presets, schedules].find((query) => query.isError);

  return (
    <>
      <header className="box-content flex h-(--page-header-height) shrink-0 items-center gap-3 px-(--page-gutter) pt-(--page-gutter)">
        <h1 className="truncate type-page-title text-(--page-title)">Blocks</h1>
        <span aria-hidden className="h-5 w-px bg-(--border-default)" />
        <SegmentSwitch
          label="Show"
          value={tab}
          options={TABS.map((option) => ({ ...option, count: counts[option.key] }))}
          onChange={(next) => setParams(next === "blocks" ? {} : { tab: next }, { replace: true })}
        />
        <div className="ml-auto flex items-center gap-2">
          {tab === "blocks" && (
            <Button onPress={openNewBlock}>
              <Plus aria-hidden strokeWidth={2} />
              New block
            </Button>
          )}
        </div>
      </header>
      <Scroll
        direction="both"
        className="flex min-h-0 flex-1 flex-col px-(--page-gutter) pt-4 pb-(--page-gutter)"
      >
        {failed ? (
          <QueryError error={failed.error} onRetry={failed.refetch} />
        ) : !templates.data || !steps.data || !presets.data || !schedules.data ? (
          <p className="type-meta text-(--text-tertiary)">Loading…</p>
        ) : (
          <section
            aria-label={TABS.find((option) => option.key === tab)?.label}
            className="w-full max-w-[960px] rounded-(--radius-12) border border-(--card-border) bg-(--bg-surface) py-1"
          >
            {tab === "blocks" && <TemplateRows templates={templates.data} onDelete={setDeleting} />}
            {tab === "steps" && (
              <StepRows steps={steps.data} presets={presets.data} onDelete={setDeleting} />
            )}
            {tab === "durations" && <PresetRows presets={presets.data} onDelete={setDeleting} />}
            {tab === "schedules" && (
              <ScheduleRows schedules={schedules.data} onDelete={setDeleting} />
            )}
          </section>
        )}
      </Scroll>
      {deleting && (
        <ConfirmDialog
          title={deleting.title}
          action={deleting.action}
          tone="delete"
          groups={[]}
          onConfirm={deleting.run}
          onClose={() => setDeleting(null)}
        />
      )}
    </>
  );
}

/** Archive and Restore apply at once, with the undo toast. */
function useArchiveToast() {
  const show = useChangeToast((state) => state.show);
  const refresh = useBlocksRefresh();
  return (message: string) => (change: { batch_id: string | null }) => {
    refresh();
    show(message, change.batch_id);
  };
}

// ---------- Blocks ----------

function TemplateRows({
  templates,
  onDelete,
}: {
  templates: readonly BlockTemplateRead[];
  onDelete: (deleting: Deleting) => void;
}) {
  const navigate = useNavigate();
  const toast = useArchiveToast();
  const refresh = useBlocksRefresh();
  const archive = useMutation(archiveBlockTemplateMutation());
  const restore = useMutation(unarchiveBlockTemplateMutation());
  const remove = useMutation(deleteBlockTemplateMutation());
  const current = templates.filter((t) => t.archived_at === null);
  const archived = templates.filter((t) => t.archived_at !== null);

  return (
    <>
      {current.length === 0 && <RowsEmpty>No blocks yet.</RowsEmpty>}
      <ul aria-label="Active blocks">
        {current.map((template) => (
          <li key={template.id} className={`${ROW} group`}>
            <Blocks
              aria-hidden
              className="size-4 shrink-0 text-(--text-tertiary)"
              strokeWidth={2}
            />
            <Link
              to={`/areas/blocks/${template.id}`}
              className="min-w-0 flex-1 truncate type-body font-medium text-(--text-primary) outline-none hover:underline focus-visible:ring-2 focus-visible:ring-(--focus-ring)"
            >
              {template.title}
            </Link>
            <span className="shrink-0 type-meta text-(--text-tertiary) tabular-nums">
              {templateMeta(template)}
            </span>
            <span className="w-14 shrink-0 text-right type-meta text-(--text-secondary) tabular-nums">
              {formatMinutes(template.total_minutes)}
            </span>
            <span className="opacity-0 group-hover:opacity-100 focus-within:opacity-100">
              <IconButton
                label={`Archive ${template.title}`}
                onPress={() =>
                  archive.mutate(
                    { path: { template_id: template.id } },
                    { onSuccess: toast(`Archived “${template.title}”`) },
                  )
                }
              >
                <Archive />
              </IconButton>
            </span>
          </li>
        ))}
      </ul>
      {archived.length > 0 && (
        <>
          <RowsHeading>Archived</RowsHeading>
          <ul aria-label="Archived blocks">
            {archived.map((template) => (
              <li key={template.id} className={ROW}>
                <Blocks
                  aria-hidden
                  className="size-4 shrink-0 text-(--text-disabled)"
                  strokeWidth={2}
                />
                <button
                  type="button"
                  onClick={() => navigate(`/areas/blocks/${template.id}`)}
                  className="min-w-0 flex-1 truncate text-left type-body text-(--text-secondary) outline-none hover:underline"
                >
                  {template.title}
                </button>
                <RowAction
                  onPress={() =>
                    restore.mutate(
                      { path: { template_id: template.id } },
                      { onSuccess: toast(`Restored “${template.title}”`) },
                    )
                  }
                >
                  Restore
                </RowAction>
                <RowAction
                  tone="danger"
                  onPress={() =>
                    onDelete({
                      title: `Delete “${template.title}”?`,
                      action: "Delete block",
                      run: () =>
                        remove.mutateAsync({ path: { template_id: template.id } }).then(refresh),
                    })
                  }
                >
                  Delete
                </RowAction>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

/** "3 items · in Morning deep work" or "2 child blocks", as data. */
function templateMeta(template: BlockTemplateRead): string {
  const children = template.items.filter((item) => item.kind === "child_block").length;
  const parts = [
    children
      ? `${children} child block${children === 1 ? "" : "s"}`
      : `${template.items.length} item${template.items.length === 1 ? "" : "s"}`,
  ];
  if (template.used_in.length) {
    parts.push(`in ${template.used_in.map((ref) => ref.title).join(", ")}`);
  }
  return parts.join(" · ");
}

// ---------- Steps ----------

function StepRows({
  steps,
  presets,
  onDelete,
}: {
  steps: readonly BlockStepRead[];
  presets: readonly DurationPresetRead[];
  onDelete: (deleting: Deleting) => void;
}) {
  const refresh = useBlocksRefresh();
  const toast = useArchiveToast();
  const fail = useChangeToast((state) => state.fail);
  const create = useMutation(createBlockStepMutation());
  const update = useMutation(updateBlockStepMutation());
  const reorder = useMutation(reorderBlockStepsMutation());
  const archive = useMutation(archiveBlockStepMutation());
  const restore = useMutation(unarchiveBlockStepMutation());
  const remove = useMutation(deleteBlockStepMutation());
  const current = steps.filter((s) => s.archived_at === null);
  const archived = steps.filter((s) => s.archived_at !== null);
  const choices = presets.filter((p) => p.archived_at === null);
  const onError = (error: unknown) => fail(errorMessage(error), error);

  return (
    <>
      {current.length === 0 && <RowsEmpty>No steps yet.</RowsEmpty>}
      <SortableRows
        label="Steps"
        items={current}
        onReorder={(ids) => reorder.mutate({ body: { ids } }, { onSettled: refresh })}
        renderRow={(step, grip) => (
          <div className={`${ROW} group pl-1.5`}>
            {grip}
            <InlineText
              label={`Rename ${step.title}`}
              value={step.title}
              className="flex-1"
              onSave={(title) =>
                update.mutate(
                  { path: { step_id: step.id }, body: { title } },
                  { onSuccess: refresh, onError },
                )
              }
            />
            {step.template_count > 0 && (
              <span className="shrink-0 type-meta text-(--text-tertiary)">
                in {step.template_count} block{step.template_count === 1 ? "" : "s"}
              </span>
            )}
            <DurationChip
              label={`Length of ${step.title}`}
              value={{
                duration_preset_id: step.duration_preset_id,
                duration_minutes: step.default_minutes,
              }}
              presets={choices}
              onChange={(next) =>
                update.mutate(
                  {
                    path: { step_id: step.id },
                    body: {
                      duration_preset_id: next.duration_preset_id,
                      default_minutes: next.duration_minutes,
                    },
                  },
                  { onSuccess: refresh, onError },
                )
              }
            />
            <span className="opacity-0 group-hover:opacity-100 focus-within:opacity-100">
              <IconButton
                label={`Archive ${step.title}`}
                onPress={() =>
                  archive.mutate(
                    { path: { step_id: step.id } },
                    { onSuccess: toast(`Archived “${step.title}”`) },
                  )
                }
              >
                <Archive />
              </IconButton>
            </span>
          </div>
        )}
      />
      <AddRow
        label="Add step"
        onAdd={(title) =>
          create.mutateAsync({ body: { title } }).then(refresh, (error) => {
            onError(error);
            throw error;
          })
        }
      />
      {archived.length > 0 && (
        <>
          <RowsHeading>Archived</RowsHeading>
          <ul aria-label="Archived steps">
            {archived.map((step) => (
              <li key={step.id} className={ROW}>
                <span className="min-w-0 flex-1 truncate type-body text-(--text-secondary)">
                  {step.title}
                </span>
                <RowAction
                  onPress={() =>
                    restore.mutate(
                      { path: { step_id: step.id } },
                      { onSuccess: toast(`Restored “${step.title}”`) },
                    )
                  }
                >
                  Restore
                </RowAction>
                <RowAction
                  tone="danger"
                  onPress={() =>
                    onDelete({
                      title: `Delete “${step.title}”?`,
                      action: "Delete step",
                      run: () => remove.mutateAsync({ path: { step_id: step.id } }).then(refresh),
                    })
                  }
                >
                  Delete
                </RowAction>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

// ---------- Named durations ----------

function PresetRows({
  presets,
  onDelete,
}: {
  presets: readonly DurationPresetRead[];
  onDelete: (deleting: Deleting) => void;
}) {
  const refresh = useBlocksRefresh();
  const toast = useArchiveToast();
  const fail = useChangeToast((state) => state.fail);
  const create = useMutation(createDurationPresetMutation());
  const update = useMutation(updateDurationPresetMutation());
  const reorder = useMutation(reorderDurationPresetsMutation());
  const archive = useMutation(archiveDurationPresetMutation());
  const restore = useMutation(unarchiveDurationPresetMutation());
  const remove = useMutation(deleteDurationPresetMutation());
  const current = presets.filter((p) => p.archived_at === null);
  const archived = presets.filter((p) => p.archived_at !== null);
  const onError = (error: unknown) => fail(errorMessage(error), error);

  return (
    <>
      {current.length === 0 && <RowsEmpty>No named durations yet.</RowsEmpty>}
      <SortableRows
        label="Named durations"
        items={current}
        onReorder={(ids) => reorder.mutate({ body: { ids } }, { onSettled: refresh })}
        renderRow={(preset, grip) => (
          <div className={`${ROW} group pl-1.5`}>
            {grip}
            <InlineText
              label={`Rename ${preset.name}`}
              value={preset.name}
              maxLength={100}
              className="flex-1"
              onSave={(name) =>
                update.mutate(
                  { path: { preset_id: preset.id }, body: { name } },
                  { onSuccess: refresh, onError },
                )
              }
            />
            <MinutesInput
              label={`Minutes for ${preset.name}`}
              value={preset.minutes}
              onSave={(minutes) =>
                update.mutate(
                  { path: { preset_id: preset.id }, body: { minutes } },
                  { onSuccess: refresh, onError },
                )
              }
            />
            <span className="opacity-0 group-hover:opacity-100 focus-within:opacity-100">
              <IconButton
                label={`Archive ${preset.name}`}
                onPress={() =>
                  archive.mutate(
                    { path: { preset_id: preset.id } },
                    { onSuccess: toast(`Archived “${preset.name}”`) },
                  )
                }
              >
                <Archive />
              </IconButton>
            </span>
          </div>
        )}
      />
      <NewPresetRow
        onAdd={(name, minutes) =>
          create.mutateAsync({ body: { name, minutes } }).then(refresh, (error) => {
            onError(error);
            throw error;
          })
        }
      />
      {archived.length > 0 && (
        <>
          <RowsHeading>Archived</RowsHeading>
          <ul aria-label="Archived durations">
            {archived.map((preset) => (
              <li key={preset.id} className={ROW}>
                <span className="min-w-0 flex-1 truncate type-body text-(--text-secondary)">
                  {preset.name}
                </span>
                <span className="type-meta text-(--text-tertiary)">
                  {formatMinutes(preset.minutes)}
                </span>
                <RowAction
                  onPress={() =>
                    restore.mutate(
                      { path: { preset_id: preset.id } },
                      { onSuccess: toast(`Restored “${preset.name}”`) },
                    )
                  }
                >
                  Restore
                </RowAction>
                <RowAction
                  tone="danger"
                  onPress={() =>
                    onDelete({
                      title: `Delete “${preset.name}”?`,
                      action: "Delete duration",
                      run: () =>
                        remove.mutateAsync({ path: { preset_id: preset.id } }).then(refresh),
                    })
                  }
                >
                  Delete
                </RowAction>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

function MinutesInput({
  label,
  value,
  onSave,
}: {
  label: string;
  value: number;
  onSave: (minutes: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  const commit = () => {
    const minutes = Number(draft);
    if (Number.isInteger(minutes) && minutes >= 1 && minutes <= 1440 && minutes !== value) {
      onSave(minutes);
    } else {
      setDraft(String(value));
    }
  };
  return (
    <label className="flex shrink-0 items-center gap-1 type-meta text-(--text-tertiary)">
      <input
        type="number"
        min={1}
        max={1440}
        aria-label={label}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
        className="h-7 w-16 rounded-(--radius-6) border border-(--border-default) bg-(--bg-surface) px-2 text-right type-body text-(--text-primary) tabular-nums outline-none focus:border-(--color-brand-600)"
      />
      min
    </label>
  );
}

/** + Add step: type and press Enter, then keep typing the next one. */
function AddRow({ label, onAdd }: { label: string; onAdd: (title: string) => Promise<unknown> }) {
  const [draft, setDraft] = useState("");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const title = draft.trim();
    if (!title) return;
    onAdd(title).then(
      () => setDraft(""),
      () => undefined,
    );
  };
  return (
    <form onSubmit={submit} className="flex h-10 items-center gap-2 px-3">
      <Plus aria-hidden className="size-3.5 shrink-0 text-(--text-tertiary)" strokeWidth={2} />
      <input
        aria-label={label}
        placeholder={label}
        maxLength={200}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        className="min-w-0 flex-1 bg-transparent type-body text-(--text-primary) outline-none placeholder:text-(--text-tertiary)"
      />
    </form>
  );
}

function NewPresetRow({ onAdd }: { onAdd: (name: string, minutes: number) => Promise<unknown> }) {
  const [name, setName] = useState("");
  const [minutes, setMinutes] = useState("");
  const value = Number(minutes);
  const valid = name.trim() !== "" && Number.isInteger(value) && value >= 1 && value <= 1440;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!valid) return;
    onAdd(name.trim(), value).then(
      () => {
        setName("");
        setMinutes("");
      },
      () => undefined,
    );
  };
  return (
    <form onSubmit={submit} className="flex h-10 items-center gap-2 px-3">
      <Plus aria-hidden className="size-3.5 shrink-0 text-(--text-tertiary)" strokeWidth={2} />
      <input
        aria-label="Duration name"
        placeholder="Add a named duration, such as Deep focus"
        maxLength={100}
        value={name}
        onChange={(event) => setName(event.target.value)}
        className="min-w-0 flex-1 bg-transparent type-body text-(--text-primary) outline-none placeholder:text-(--text-tertiary)"
      />
      <label className="flex shrink-0 items-center gap-1 type-meta text-(--text-tertiary)">
        <input
          type="number"
          min={1}
          max={1440}
          aria-label="Duration minutes"
          placeholder="25"
          value={minutes}
          onChange={(event) => setMinutes(event.target.value)}
          className="h-7 w-16 rounded-(--radius-6) border border-(--border-default) bg-(--bg-surface) px-2 text-right type-body text-(--text-primary) tabular-nums outline-none focus:border-(--color-brand-600)"
        />
        min
      </label>
      <Button type="submit" size="sm" isDisabled={!valid}>
        Add
      </Button>
    </form>
  );
}

// ---------- Schedules ----------

function ScheduleRows({
  schedules,
  onDelete,
}: {
  schedules: readonly BlockScheduleRead[];
  onDelete: (deleting: Deleting) => void;
}) {
  const refresh = useBlocksRefresh();
  const toast = useArchiveToast();
  const timeFormat = useTimeFormat();
  const pause = useMutation(pauseBlockScheduleMutation());
  const resume = useMutation(resumeBlockScheduleMutation());
  const archive = useMutation(archiveBlockScheduleMutation());
  const remove = useMutation(deleteBlockScheduleMutation());
  const today = useToday();

  if (schedules.length === 0) return <RowsEmpty>Nothing scheduled yet.</RowsEmpty>;
  return (
    <ul aria-label="Schedules">
      {schedules.map((schedule) => (
        <li key={schedule.id} className={`${ROW} group`}>
          <Link
            to={`/areas/blocks/${schedule.block_template_id}`}
            className="w-48 shrink-0 truncate type-body font-medium text-(--text-primary) outline-none hover:underline focus-visible:ring-2 focus-visible:ring-(--focus-ring)"
          >
            {schedule.block_template_title}
          </Link>
          <span className="min-w-0 flex-1 truncate type-body text-(--text-secondary)">
            {scheduleDays(schedule, today)}
          </span>
          <span className="w-32 shrink-0 type-meta text-(--text-secondary) tabular-nums">
            {scheduleTime(schedule, timeFormat)}
          </span>
          <span className="w-28 shrink-0 type-meta text-(--text-tertiary)">
            {schedule.is_paused ? (
              <span className="inline-flex items-center gap-1">
                <Pause aria-hidden className="size-3" strokeWidth={2} />
                Paused
              </span>
            ) : schedule.next_on ? (
              nextName(schedule.next_on, today)
            ) : (
              "Ended"
            )}
          </span>
          {schedule.rrule && (
            <RowAction
              onPress={() =>
                (schedule.is_paused ? resume : pause).mutate(
                  { path: { schedule_id: schedule.id } },
                  { onSuccess: refresh },
                )
              }
            >
              {schedule.is_paused ? "Resume" : "Pause"}
            </RowAction>
          )}
          <span className="opacity-0 group-hover:opacity-100 focus-within:opacity-100">
            <IconButton
              label={`Archive schedule of ${schedule.block_template_title}`}
              onPress={() =>
                archive.mutate(
                  { path: { schedule_id: schedule.id } },
                  { onSuccess: toast(`Archived a schedule of “${schedule.block_template_title}”`) },
                )
              }
            >
              <Archive />
            </IconButton>
          </span>
          <RowAction
            tone="danger"
            onPress={() =>
              onDelete({
                title: `Delete this schedule of “${schedule.block_template_title}”?`,
                action: "Delete schedule",
                run: () => remove.mutateAsync({ path: { schedule_id: schedule.id } }).then(refresh),
              })
            }
          >
            Delete
          </RowAction>
        </li>
      ))}
    </ul>
  );
}

/** When the schedule runs next: "Today", else "Next Mon, Nov 30". */
function nextName(day: string, today: string): string {
  return day === today ? "Today" : `Next ${dayDate(day)}`;
}
