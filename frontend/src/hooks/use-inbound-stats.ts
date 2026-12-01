import { useQueries, useQuery } from "@tanstack/react-query";
import { graphql } from "@/gql";
import { gqlClient } from "@/lib/graphql";
import { queryClient } from "@/lib/query-client";
import {
  inboundSections,
  type DistributionSection,
  type ReportedMetrics,
  type Resolved,
} from "@/lib/apm-catalog";
import { scaled } from "@/lib/apm-series";
import {
  busiest,
  rateWindowSeconds,
  summarizeRequests,
  type RequestSummary,
} from "@/lib/apm-stats";
import { eventWindowBounds, eventWindowKey, type EventTimeWindow } from "@/lib/event-time-window";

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

function inboundStatsOptions(
  serviceName: string,
  window: EventTimeWindow,
  search: string,
  section: Resolved<DistributionSection>,
) {
  return {
    queryKey: ["inbound-stats", serviceName, section.metric, eventWindowKey(window), search],
    queryFn: async (): Promise<InboundStats | null> => {
      const result = await gqlClient.request(InboundStatsQuery, {
        serviceName,
        name: section.metric,
        errorGroupBy: [...section.errorGroupBy],
        search: search || undefined,
        ...eventWindowBounds(window),
      });
      if (result.byStatus.length === 0) return null;
      const overall = result.overall[0];
      return {
        ...summarizeRequests(result.byStatus, rateWindowSeconds(window), section.isError),
        p50: scaled(overall?.p50, section.secondsPerUnit),
        p95: scaled(overall?.p95, section.secondsPerUnit),
        p99: scaled(overall?.p99, section.secondsPerUnit),
      };
    },
    // Polled, not refetched on metric arrival: see use-service-summary.ts.
    refetchInterval: window.mode === "live" ? 30_000 : (false as const),
  };
}

// Window-wide request, error, and latency figures for one distribution
// section, with durations in seconds. null data means the service does not
// report the metric in this window.
export function useInboundStats(
  serviceName: string,
  window: EventTimeWindow,
  search: string,
  section: Resolved<DistributionSection>,
) {
  const { data, isPending, isError, refetch } = useQuery(
    inboundStatsOptions(serviceName, window, search, section),
    queryClient,
  );
  return { stats: data ?? null, loading: isPending, error: isError, retry: () => void refetch() };
}

// One line of figures for a whole service: those of the inbound section that
// received the most requests in the window. Sections are not added together,
// since one request can be recorded by two of them (HTTP carrying RPC) and
// percentiles of different histograms cannot be merged.
// reported is null until the service's metric names are known.
export function useBusiestInboundStats(
  serviceName: string,
  window: EventTimeWindow,
  reported: ReportedMetrics | null,
) {
  return useQueries(
    {
      queries: (reported ? inboundSections(reported) : []).map((section) =>
        inboundStatsOptions(serviceName, window, "", section),
      ),
      // Held back until every section answered, so the row never shows one
      // section's figures and then switches to another's.
      combine: (results) => ({
        stats:
          !reported || results.some((result) => result.isPending)
            ? null
            : busiest(results.map((result) => result.data ?? null)),
      }),
    },
    queryClient,
  );
}
