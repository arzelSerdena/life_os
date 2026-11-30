import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pause } from "lucide-react";
import {
  getRoutinesHistoryOptions,
  getRoutinesHistoryQueryKey,
  listLifeAreasOptions,
  reorderRoutinesMutation,
} from "../client/@tanstack/react-query.gen";
import type { RoutineHistoryRead, RoutinesHistoryRead } from "../client/types.gen";
import { ProgressRing } from "../features/tasks/RoutinesPage";
import { routineColumn } from "../features/tasks/routines";
import { SIDEBAR_ROW, SidebarLink } from "./Sidebar";
import { SortableSidebarList } from "./SortableSidebarList";

/** The routines under the Routines module row, each with today's ring; drag to reorder. */
export function SidebarRoutines() {
  const queryClient = useQueryClient();
  const history = useQuery(getRoutinesHistoryOptions());
  const lifeAreas = useQuery(listLifeAreasOptions());
  const routines = history.data?.routines ?? [];
  const today = history.data?.today ?? "";
  const reorder = useMutation(reorderRoutinesMutation());
  const colorOf = (lifeAreaId: string | null) =>
    lifeAreas.data?.find((a) => a.id === lifeAreaId)?.color ?? null;

  const onReorder = (order: string[]) => {
    if (!history.data) return;
    const byId = new Map(routines.map((routine) => [routine.id, routine]));
    const key = getRoutinesHistoryQueryKey();
    queryClient.setQueryData<RoutinesHistoryRead>(key, {
      ...history.data,
      routines: order.flatMap((id) => byId.get(id) ?? []),
    });
    reorder.mutate(
      { body: { routine_ids: order } },
      { onError: () => queryClient.invalidateQueries({ queryKey: key }) },
    );
  };

  const label = (routine: RoutineHistoryRead) => (
    <>
      <RoutineMark routine={routine} today={today} colorOf={colorOf} />
      <span className="truncate">{routine.title}</span>
    </>
  );

  return (
    <nav
      aria-label="Routines"
      className="ml-3 flex flex-col gap-0.5 border-l border-(--border-default)/70 pl-1.5"
    >
      {history.isSuccess && routines.length === 0 && (
        <p className="px-2 py-1 type-meta text-(--text-tertiary)">No routines yet.</p>
      )}
      <SortableSidebarList
        items={routines}
        dropSpotTestId="routine-drop-spot"
        onReorder={onReorder}
        renderOverlay={(routine) => (
          <div className={`${SIDEBAR_ROW} text-(--sidebar-item-text)`}>{label(routine)}</div>
        )}
        renderItem={(routine, handle) => (
          <div {...handle}>
            <SidebarLink
              to={`/areas/routines/${routine.id}`}
              item={{ kind: "routine", id: routine.id }}
            >
              {label(routine)}
            </SidebarLink>
          </div>
        )}
      />
    </nav>
  );
}

function RoutineMark({
  routine,
  today,
  colorOf,
}: {
  routine: RoutineHistoryRead;
  today: string;
  colorOf: (lifeAreaId: string | null) => string | null;
}) {
  if (routine.paused_since) {
    return (
      <Pause
        role="img"
        aria-label="Paused"
        className="size-4 shrink-0 fill-(--color-neutral-500) stroke-none"
      />
    );
  }
  const column = routineColumn(routine, today);
  return (
    <ProgressRing
      done={column.done}
      total={column.total}
      segments={column.steps
        .filter((s) => s.dueToday)
        .map((s) => ({ done: s.done, color: colorOf(s.step.life_area_id) }))}
      className="size-4"
    />
  );
}
