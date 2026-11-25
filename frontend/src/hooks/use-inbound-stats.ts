import { useQuery } from "@tanstack/react-query";
import { graphql } from "@/gql";
import { gqlClient } from "@/lib/graphql";
import { queryClient } from "@/lib/query-client";
import { APM_CATALOG, type DistributionSection } from "@/lib/apm-catalog";
import { summarizeRequests, type RequestSummary } from "@/lib/apm-stats";
import {
  eventWindowBounds,
  eventWindowKey,
  eventWindowWidthMs,
  type EventTimeWindow,
} from "@/lib/event-time-window";

const InboundStatsQuery = graphql(`
  query InboundStats(
    $serviceName: String!
    $name: String!
    $errorGroupBy: [String!]
    $from: Time
    $to: Time
    $search: String
  ) {
    byStatus: metricDistributionStats(
      serviceName: $serviceName
      name: $name
      groupBy: $errorGroupBy
      from: $from
      to: $to
      search: $search
    ) {
      groupValues
      count
    }
    overall: metricDistributionStats(
      serviceName: $serviceName
      name: $name
      groupBy: []
      from: $from
      to: $to
      search: $search
    ) {
      count
      p50
      p95
      p99
    }
  }
`);

export interface InboundStats extends RequestSummary {
  p50: number | null;
  p95: number | null;
  p99: number | null;
}

// Window-wide request, error, and latency figures for one distribution
// section (inbound requests by default). null data means the service does not
// report the metric in this window.
export function useInboundStats(
  serviceName: string,
  window: EventTimeWindow,
  search = "",
  section: DistributionSection = APM_CATALOG.inbound,
) {
  const { data, isPending } = useQuery(
    {
      queryKey: ["inbound-stats", serviceName, section.metric, eventWindowKey(window), search],
      queryFn: async (): Promise<InboundStats | null> => {
        const result = await gqlClient.request(InboundStatsQuery, {
          serviceName,
          name: section.metric,
          errorGroupBy: [...section.errors.groupBy],
          search: search || undefined,
          ...eventWindowBounds(window),
        });
        if (result.byStatus.length === 0) return null;
        const overall = result.overall[0];
        return {
          ...summarizeRequests(result.byStatus, section.errors, eventWindowWidthMs(window) / 1000),
          p50: overall?.p50 ?? null,
          p95: overall?.p95 ?? null,
          p99: overall?.p99 ?? null,
        };
      },
      // Polled, not refetched on metric arrival: see use-service-summary.ts.
      refetchInterval: window.mode === "live" ? 30_000 : false,
    },
    queryClient,
  );
  return { stats: data ?? null, loading: isPending };
}
