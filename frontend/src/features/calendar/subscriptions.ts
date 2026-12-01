import { useQueryClient } from "@tanstack/react-query";
import {
  getDaysQueryKey,
  getHomeQueryKey,
  listCalendarSubscriptionsQueryKey,
} from "../../client/@tanstack/react-query.gen";

/** After a subscribed calendar changes: its list, and every Calendar range and Home. */
export function useRefreshExternal() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: listCalendarSubscriptionsQueryKey() }),
      queryClient.invalidateQueries({ queryKey: getDaysQueryKey() }),
      queryClient.invalidateQueries({ queryKey: getHomeQueryKey() }),
    ]);
}
