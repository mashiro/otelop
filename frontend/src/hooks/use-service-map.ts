import { useQuery } from "@tanstack/react-query";
import { graphql } from "@/gql";
import type { ServiceMapEdgeFieldsFragment } from "@/gql/graphql";
import { gqlClient } from "@/lib/graphql";
import { queryClient } from "@/lib/query-client";
import { traceMapRefetchMs } from "@/lib/service-map";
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
export function useTraceServiceMap(
  traceId: string,
  spanCount: number,
  traceEndMs: number,
  live: boolean,
) {
  const { data, isPending, isError, refetch } = useQuery(
    {
      queryKey: [TRACE_MAP_KEY, traceId, spanCount],
      queryFn: async () =>
        (await gqlClient.request(TraceServiceMapQuery, { traceId })).trace?.serviceMap ?? [],
      placeholderData: (previous) => previous,
      refetchInterval: (query) =>
        traceMapRefetchMs({ fetchedAt: query.state.dataUpdatedAt, traceEndMs, live }),
    },
    queryClient,
  );
  // A placeholder lasts only while a request is pending. When the request
  // for a new span count fails, the map of the count before is still the
  // last result, and showing it keeps the view the user had.
  const edges = data ?? (isError ? lastTraceMap(traceId) : undefined);
  return { edges, loading: isPending, error: isError, retry: () => void refetch() };
}

const TRACE_MAP_KEY = "trace-service-map";

function lastTraceMap(traceId: string): ServiceMapEdgeFieldsFragment[] | undefined {
  return queryClient
    .getQueryCache()
    .findAll({ queryKey: [TRACE_MAP_KEY, traceId] })
    .filter((query) => query.state.data !== undefined)
    .toSorted((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt)[0]?.state.data as
    | ServiceMapEdgeFieldsFragment[]
    | undefined;
}
