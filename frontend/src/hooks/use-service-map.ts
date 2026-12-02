import { useQuery } from "@tanstack/react-query";
import { graphql } from "@/gql";
import { gqlClient } from "@/lib/graphql";
import { queryClient } from "@/lib/query-client";
import { eventWindowBounds, eventWindowKey, type EventTimeWindow } from "@/lib/event-time-window";

export const ServiceMapEdgeFields = graphql(`
  fragment ServiceMapEdgeFields on ServiceMapEdge {
    source
    target {
      kind
      name
      attributes
    }
    async
    calls
    errors
    p95Ms
    operationCount
    operations(first: 10) {
      name
      spanService
      spanKind
      calls
      errors
      p95Ms
    }
  }
`);

const ServiceMapQuery = graphql(`
  query ServiceMap($from: Time, $to: Time) {
    serviceMap(from: $from, to: $to) {
      ...ServiceMapEdgeFields
    }
  }
`);

const TraceServiceMapQuery = graphql(`
  query TraceServiceMap($traceId: ID!) {
    trace(traceId: $traceId) {
      serviceMap {
        ...ServiceMapEdgeFields
      }
    }
  }
`);

export function useServiceMap(window: EventTimeWindow) {
  const { data, isPending, isError, refetch } = useQuery(
    {
      queryKey: ["service-map", eventWindowKey(window)],
      queryFn: async () =>
        (await gqlClient.request(ServiceMapQuery, eventWindowBounds(window))).serviceMap,
      staleTime: 0,
      // Polled like the services list: these queries are recorded by self-telemetry.
      refetchInterval: window.mode === "live" ? 30_000 : false,
    },
    queryClient,
  );
  return { edges: data, loading: isPending, error: isError, retry: () => void refetch() };
}

// spanCount keys the query so a trace that is still receiving spans redraws.
export function useTraceServiceMap(traceId: string, spanCount: number, live: boolean) {
  const { data, isPending, isError, refetch } = useQuery(
    {
      queryKey: ["trace-service-map", traceId, spanCount],
      queryFn: async () =>
        (await gqlClient.request(TraceServiceMapQuery, { traceId })).trace?.serviceMap ?? [],
      placeholderData: (previous) => previous,
      // Spans of other traces that link into this one arrive without
      // changing its span count; outside a live window nothing arrives.
      refetchInterval: live ? 30_000 : false,
    },
    queryClient,
  );
  return { edges: data, loading: isPending, error: isError, retry: () => void refetch() };
}
