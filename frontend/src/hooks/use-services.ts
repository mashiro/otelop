import { useQuery } from "@tanstack/react-query";
import { graphql } from "@/gql";
import { gqlClient } from "@/lib/graphql";
import { queryClient } from "@/lib/query-client";
import { eventWindowBounds, eventWindowKey, type EventTimeWindow } from "@/lib/event-time-window";

const ServicesQuery = graphql(`
  query Services($from: Time, $to: Time) {
    services(from: $from, to: $to) {
      name
      sdkLanguage
      traceCount
      logCount
      metricCount
      lastSeen
    }
  }
`);

const ALL_RETAINED: EventTimeWindow = { mode: "live", range: "all" };

// New services appear as telemetry arrives, so every consumer mount refetches.
export function useServices(window: EventTimeWindow = ALL_RETAINED) {
  const { data, isPending, isError, refetch } = useQuery(
    {
      queryKey: ["services", eventWindowKey(window)],
      queryFn: async () =>
        (await gqlClient.request(ServicesQuery, eventWindowBounds(window))).services,
      staleTime: 0,
      refetchOnMount: "always",
      // Polled like the summary: these queries are recorded by self-telemetry.
      refetchInterval: window.mode === "live" ? 30_000 : false,
    },
    queryClient,
  );
  return { services: data ?? [], loading: isPending, error: isError, refetch };
}
