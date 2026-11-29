import { useQuery } from "@tanstack/react-query";
import { getRoutinesHistoryOptions } from "../../client/@tanstack/react-query.gen";
import { today as localToday } from "../../period";

/** Today as the server counts it (Settings › Day ends at), from the routines history the
 * Plan sidebar already loads; the device's date until it arrives. */
export function useToday(): string {
  return useQuery(getRoutinesHistoryOptions()).data?.today ?? localToday();
}
