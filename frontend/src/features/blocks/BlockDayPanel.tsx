import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  Ban,
  Blocks,
  CalendarDays,
  CalendarPlus,
  ListPlus,
  Pencil,
  Repeat,
  RotateCcw,
} from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";
import {
  getBlockDayOptions,
  getBlockTemplateOptions,
  getBlockTemplateQueryKey,
  listLifeAreasOptions,
  updateBlockDayMutation,
} from "../../client/@tanstack/react-query.gen";
import { updateBlockTemplate } from "../../client/sdk.gen";
import { QueryError } from "../../components/QueryError";
import { useChangeToast } from "../../stores/changeToastStore";
import { useDetailPanel } from "../../stores/detailPanelStore";
import { Chip, Marker, type PanelAction, PanelView } from "../detail-panel/PanelParts";
import { dayDate } from "../pickers/dates";
import { formatTime, useTimeFormat } from "../tasks/format";
import { StartTimeChip } from "./BlockChips";
import { AttachPicker, BlockDayItems } from "./BlockDayItems";
import { BlockTimerChip } from "./BlockPlayButton";
import { formatMinutes } from "./blocks";

/**
 * One block on one day: its start (shifted within the day only; its tasks follow), the
 * derived end, the items to check off and fill, and cancelling the day. Notes and items
 * of every day are edited on the block's own page.
 */
export function BlockDayPanel({ scheduleId, day }: { scheduleId: number; day: string }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const close = useDetailPanel((state) => state.close);
  const showToast = useChangeToast((state) => state.show);
  const timeFormat = useTimeFormat();
  const query = useQuery(getBlockDayOptions({ path: { schedule_id: scheduleId, day } }));
  const block = query.data;
  const template = useQuery({
    ...getBlockTemplateOptions({ path: { template_id: block?.block_template_id ?? 0 } }),
    enabled: block !== undefined,
  });
  const lifeAreas = useQuery(listLifeAreasOptions()).data ?? [];
  const update = useMutation(updateBlockDayMutation());
  const [adding, setAdding] = useState<{ kind: "task" | "event"; anchor: HTMLElement } | null>(
    null,
  );

  if (!block) {
    return (
      <div className="px-6 pt-14">
        {query.error ? (
          <QueryError error={query.error} />
        ) : (
          <span className="sr-only">Loading…</span>
        )}
      </div>
    );
  }
  const path = { schedule_id: scheduleId, day };
  const colorOf = (lifeAreaId: number | null) =>
    lifeAreas.find((area) => area.id === lifeAreaId)?.color ?? null;
  const start = block.start_time_override ?? block.schedule_start_time;
  const shifted = block.start_time_override !== null;
  const editPage = () => {
    close();
    navigate(`/areas/blocks/${block.block_template_id}`);
  };
  const actions: PanelAction[] = [
    { id: "edit", label: "Edit block", icon: Pencil, onAction: editPage },
    block.is_cancelled
      ? {
          id: "restore",
          label: "Restore this day",
          icon: RotateCcw,
          onAction: () => update.mutate({ path, body: { is_cancelled: false } }),
        }
      : {
          id: "cancel",
          label: "Cancel this day",
          icon: Ban,
          onAction: () =>
            update.mutate(
              { path, body: { is_cancelled: true } },
              { onSuccess: () => showToast(`Cancelled ${block.title} · ${dayDate(day)}`, null) },
            ),
        },
  ];

  return (
    <div className="contents">
      <PanelView
        crumbs={["Blocks", dayDate(day)]}
        marker={<Marker icon={Blocks} />}
        title={block.title}
        chips={
          <>
            <Chip icon={CalendarDays}>{dayDate(day)}</Chip>
            <StartTimeChip
              value={start}
              endTime={block.end_time}
              onChange={(value) => update.mutate({ path, body: { start_time: value } })}
            />
            {shifted && block.schedule_start_time && (
              <Chip
                icon={RotateCcw}
                tone="ghost"
                label="Back to the schedule's time"
                onPress={() => update.mutate({ path, body: { start_time: null } })}
              >
                Back to {formatTime(block.schedule_start_time, timeFormat)}
              </Chip>
            )}
            {block.total_minutes > 0 && <Chip>{formatMinutes(block.total_minutes)}</Chip>}
            <BlockTimerChip block={block} />
            {block.is_repeating && <Chip icon={Repeat}>Repeats</Chip>}
            {block.is_cancelled && <Chip tone="danger">Cancelled</Chip>}
          </>
        }
        content={
          <section aria-label="Items" className="-mx-2 flex flex-col gap-2">
            <div className="flex h-6 items-center gap-2 px-2 type-label text-(--text-tertiary)">
              Items
              {block.total > 0 && (
                <span className="tabular-nums">
                  · {block.done}/{block.total} done
                </span>
              )}
            </div>
            <BlockDayItems block={block} colorOf={colorOf} />
            <div className="flex flex-wrap items-center gap-1.5 px-2">
              <Chip
                icon={ListPlus}
                tone="ghost"
                onPress={() => setAdding({ kind: "task", anchor: activeAnchor() })}
                label="Add a task to this block"
              >
                Add task
              </Chip>
              <Chip
                icon={CalendarPlus}
                tone="ghost"
                onPress={() => setAdding({ kind: "event", anchor: activeAnchor() })}
                label="Add an event to this block"
              >
                Add event
              </Chip>
              <button
                type="button"
                onClick={editPage}
                className="ml-auto inline-flex items-center gap-1 rounded-(--radius-4) px-1 text-xs font-medium text-brand-700 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-(--focus-ring)"
              >
                Edit template
                <ArrowRight aria-hidden className="size-3" />
              </button>
            </div>
            {adding && (
              <AttachPicker
                anchor={adding.anchor}
                block={block}
                kind={adding.kind}
                onClose={() => setAdding(null)}
              />
            )}
          </section>
        }
        notes={{
          key: `block-${block.block_template_id}`,
          markdown: template.data?.notes ?? null,
          readOnly: !template.data || template.data.archived_at !== null,
          header: (
            <p className="type-meta text-(--text-tertiary)">The block's notes, for every day.</p>
          ),
          save: async (notes) => {
            await updateBlockTemplate({
              path: { template_id: block.block_template_id },
              body: { notes },
              throwOnError: true,
            });
            await queryClient.invalidateQueries({
              queryKey: getBlockTemplateQueryKey({
                path: { template_id: block.block_template_id },
              }),
            });
          },
        }}
        actions={actions}
        error={update.error}
      />
    </div>
  );
}

/** The chip that was just pressed, to anchor its picker (HeroUI's onPress has no event). */
function activeAnchor(): HTMLElement {
  return (document.activeElement as HTMLElement | null) ?? document.body;
}
