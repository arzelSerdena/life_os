import { useQueryClient } from "@tanstack/react-query";

/** Every query that reads blocks, durations, steps or schedules. */
const BLOCK_QUERIES = new Set([
  "listBlockTemplates",
  "getBlockTemplate",
  "listBlockSteps",
  "listDurationPresets",
  "listBlockSchedules",
]);

/**
 * Refreshes every blocks query. A change to one part shows in the others (a step's length
 * in each block, a block's length in its schedules' end times), so they reload together.
 */
export function useBlocksRefresh() {
  const queryClient = useQueryClient();
  return () =>
    queryClient.invalidateQueries({
      predicate: (query) => {
        const [key] = query.queryKey as [{ _id?: string } | undefined];
        return BLOCK_QUERIES.has(key?._id ?? "");
      },
    });
}
