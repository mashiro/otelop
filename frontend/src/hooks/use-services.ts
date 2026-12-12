import { useQuery } from "@tanstack/react-query";
import { graphql } from "@/gql";
import { gqlClient } from "@/lib/graphql";
import { queryClient } from "@/lib/query-client";
import { eventWindowBounds, eventWindowKey, type EventTimeWindow } from "@/lib/event-time-window";

const ServicesQuery = graphql(`
  query Services($from: Time, $to: Time, $includeCounts: Boolean!) {
    signalCounts(from: $from, to: $to) @include(if: $includeCounts) {
      traceCount
      logCount
      metricCount
    }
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
export function useServices(selectedWindow?: EventTimeWindow) {
  const window = selectedWindow ?? ALL_RETAINED;
  const includeCounts = selectedWindow !== undefined;
  const { data, isPending, isError, refetch } = useQuery(
    {
      queryKey: ["services", eventWindowKey(window), includeCounts],
      queryFn: () =>
        gqlClient.request(ServicesQuery, { ...eventWindowBounds(window), includeCounts }),
      staleTime: 0,
      refetchOnMount: "always",
      // Polled like the summary: these queries are recorded by self-telemetry.
      refetchInterval: window.mode === "live" ? 30_000 : false,
    },
    queryClient,
  );
  return {
    services: data?.services ?? [],
    counts: data?.signalCounts,
    loading: isPending,
    error: isError,
    refetch,
  };
}
