import { Button } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, Blocks, Plus } from "lucide-react";
import { type FormEvent, type ReactNode, useState } from "react";
import { Link, useSearchParams } from "react-router";
import {
  archiveBlockStepMutation,
  archiveDurationPresetMutation,
  createBlockStepMutation,
  createDurationPresetMutation,
  deleteBlockStepMutation,
  deleteDurationPresetMutation,
  listBlockStepsOptions,
  listBlockTemplatesOptions,
  listBlockTemplatesQueryKey,
  listDurationPresetsOptions,
  reorderBlockStepsMutation,
  reorderBlockTemplatesMutation,
  reorderDurationPresetsMutation,
  unarchiveBlockStepMutation,
  unarchiveDurationPresetMutation,
  updateBlockStepMutation,
  updateDurationPresetMutation,
} from "../../client/@tanstack/react-query.gen";
import type { BlockStepRead, BlockTemplateRead, DurationPresetRead } from "../../client/types.gen";
import { IconButton } from "../../components/IconButton";
import { QueryError } from "../../components/QueryError";
import { Scroll } from "../../components/Scroll";
import { SegmentSwitch } from "../../components/SegmentSwitch";
import { errorMessage } from "../../errors";
import { useChangeToast } from "../../stores/changeToastStore";
import { ConfirmDialog } from "../confirming/ConfirmDialog";
import { useAreasContext } from "../life-areas/AreasLayout";
import { DurationChip } from "./BlockChips";
import { BlockTemplateEditor, blockPath } from "./BlockTemplateEditor";
import { formatMinutes } from "./blocks";
import { InlineText, RowAction, RowsEmpty, RowsHeading, SortableRows } from "./rows";
import { useBlocksRefresh } from "./useBlocksRefresh";

type Tab = "blocks" | "steps" | "durations";

const TABS: { key: Tab; label: string }[] = [
  { key: "blocks", label: "Blocks" },
  { key: "steps", label: "Steps" },
  { key: "durations", label: "Durations" },
];

function tabOf(value: string | null): Tab {
  return TABS.some((tab) => tab.key === value) ? (value as Tab) : "blocks";
}

const ROW = "flex h-10 items-center gap-2 px-3 hover:bg-(--bg-hover)";

type Deleting = { title: string; action: string; run: () => Promise<unknown> };

/**
 * The blocks library (Plan › Blocks): Blocks | Steps | Durations. Blocks is a split view:
 * the blocks on the left, dragged into order, and the one in `?block=` (else the first)
 * edited on the right. Steps and durations are lists edited in place and dragged into order.
 */
export function BlocksOverviewPage() {
  const [params, setParams] = useSearchParams();
  const tab = tabOf(params.get("tab"));
  const { openNewBlock } = useAreasContext();
  const [deleting, setDeleting] = useState<Deleting | null>(null);
  const templates = useQuery(listBlockTemplatesOptions({ query: { include_archived: true } }));
  const steps = useQuery(listBlockStepsOptions({ query: { include_archived: true } }));
  const presets = useQuery(listDurationPresetsOptions({ query: { include_archived: true } }));

  const active = <T extends { archived_at: string | null }>(rows: readonly T[] | undefined) =>
    (rows ?? []).filter((row) => row.archived_at === null).length;
  const counts: Record<Tab, number> = {
    blocks: active(templates.data),
    steps: active(steps.data),
    durations: active(presets.data),
  };
  const failed = [templates, steps, presets].find((query) => query.isError);
  const selected = selectedBlock(templates.data, params.get("block"));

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
      {failed ? (
        <div className="px-(--page-gutter) pt-4">
          <QueryError error={failed.error} onRetry={failed.refetch} />
        </div>
      ) : !templates.data || !steps.data || !presets.data ? (
        <p className="px-(--page-gutter) pt-4 type-meta text-(--text-tertiary)">Loading…</p>
      ) : tab === "blocks" ? (
        <BlocksSplit templates={templates.data} selected={selected} />
      ) : (
        <Scroll
          direction="both"
          className="flex min-h-0 flex-1 flex-col px-(--page-gutter) pt-4 pb-(--page-gutter)"
        >
          <section
            aria-label={TABS.find((option) => option.key === tab)?.label}
            className="w-full max-w-[960px] rounded-(--radius-12) border border-(--card-border) bg-(--bg-surface) py-1"
          >
            {tab === "steps" && (
              <StepRows steps={steps.data} presets={presets.data} onDelete={setDeleting} />
            )}
            {tab === "durations" && <PresetRows presets={presets.data} onDelete={setDeleting} />}
          </section>
        </Scroll>
      )}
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

/** The block in `?block=`, else the first active one; null when there is none. */
function selectedBlock(
  templates: readonly BlockTemplateRead[] | undefined,
  wanted: string | null,
): string | null {
  if (!templates) return null;
  if (wanted && templates.some((t) => t.id === wanted)) return wanted;
  return templates.find((t) => t.archived_at === null)?.id ?? null;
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

function BlocksSplit({
  templates,
  selected,
}: {
  templates: readonly BlockTemplateRead[];
  selected: string | null;
}) {
  const queryClient = useQueryClient();
  const refresh = useBlocksRefresh();
  const fail = useChangeToast((state) => state.fail);
  const reorder = useMutation(reorderBlockTemplatesMutation());
  const current = templates.filter((t) => t.archived_at === null);
  const archived = templates.filter((t) => t.archived_at !== null);

  const onReorder = (ids: string[]) => {
    const key = listBlockTemplatesQueryKey({ query: { include_archived: true } });
    const byId = new Map(templates.map((t) => [t.id, t]));
    queryClient.setQueryData<BlockTemplateRead[]>(key, [
      ...ids.flatMap((id) => byId.get(id) ?? []),
      ...archived,
    ]);
    reorder.mutate(
      { body: { ids } },
      { onSettled: refresh, onError: (error) => fail(errorMessage(error), error) },
    );
  };

  return (
    <div className="flex min-h-0 flex-1 gap-4 px-(--page-gutter) pt-4 pb-(--page-gutter)">
      <Scroll
        as="nav"
        aria-label="Blocks"
        className="w-[272px] shrink-0 self-stretch rounded-(--radius-12) border border-(--card-border) bg-(--bg-surface) p-1"
      >
        {current.length === 0 && <RowsEmpty>No blocks yet.</RowsEmpty>}
        <SortableRows
          label="Active blocks"
          items={current}
          onReorder={onReorder}
          renderRow={(template, grip) => (
            <BlockListRow template={template} grip={grip} isSelected={template.id === selected} />
          )}
        />
        {archived.length > 0 && (
          <>
            <RowsHeading>Archived</RowsHeading>
            <ul aria-label="Archived blocks" className="flex flex-col">
              {archived.map((template) => (
                <li key={template.id}>
                  <BlockListRow template={template} isSelected={template.id === selected} />
                </li>
              ))}
            </ul>
          </>
        )}
      </Scroll>
      <Scroll direction="both" className="min-w-0 flex-1">
        {selected === null ? (
          <p className="pt-2 type-meta text-(--text-tertiary)">
            Make a block with New block, then pick it here to fill it and schedule it.
          </p>
        ) : (
          <BlockTemplateEditor key={selected} id={selected} />
        )}
      </Scroll>
    </div>
  );
}

/** One block in the left pane: its name and length; selecting it opens it on the right. */
function BlockListRow({
  template,
  grip,
  isSelected,
}: {
  template: BlockTemplateRead;
  grip?: ReactNode;
  isSelected: boolean;
}) {
  const archived = template.archived_at !== null;
  return (
    <div
      className={`flex h-9 items-center gap-2 rounded-(--radius-6) pr-2 ${grip ? "pl-1" : "pl-2"} ${
        isSelected
          ? "bg-(--bg-hover) shadow-[inset_2px_0_0_var(--color-brand-600)]"
          : "hover:bg-(--bg-hover)"
      }`}
    >
      {grip}
      <Blocks
        aria-hidden
        className={`size-4 shrink-0 ${archived ? "text-(--text-disabled)" : "text-(--text-tertiary)"}`}
        strokeWidth={2}
      />
      <Link
        to={blockPath(template.id)}
        replace
        aria-current={isSelected ? "page" : undefined}
        className={`min-w-0 flex-1 truncate type-body outline-none focus-visible:ring-2 focus-visible:ring-(--focus-ring) ${
          archived ? "text-(--text-secondary)" : "font-medium text-(--text-primary)"
        }`}
      >
        {template.title}
      </Link>
      {template.total_minutes > 0 && (
        <span className="shrink-0 type-meta text-(--text-tertiary) tabular-nums">
          {formatMinutes(template.total_minutes)}
        </span>
      )}
    </div>
  );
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
