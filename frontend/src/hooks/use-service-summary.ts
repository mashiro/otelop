import { useQuery } from "@tanstack/react-query";
import { graphql } from "@/gql";
import { gqlClient } from "@/lib/graphql";
import { queryClient } from "@/lib/query-client";
import { ERROR_GROUP_BY, type DistributionSection } from "@/lib/apm-catalog";
import {
  bucketSecondsForEventWindow,
  eventWindowBounds,
  eventWindowKey,
  type EventTimeWindow,
} from "@/lib/event-time-window";

const ReportedMetricsQuery = graphql(`
  query ReportedMetrics($search: String, $from: Time, $to: Time) {
    metrics(limit: 0, search: $search, from: $from, to: $to) {
      items {
        name
      }
    }
  }
`);

const SummaryAggregateQuery = graphql(`
  query SummaryAggregate(
    $serviceName: String!
    $name: String!
    $groupBy: [String!]!
    $bucketSeconds: Int
    $from: Time
    $to: Time
    $search: String
  ) {
    metricAggregate(
      serviceName: $serviceName
      name: $name
      groupBy: $groupBy
      bucketSeconds: $bucketSeconds
      from: $from
      to: $to
      search: $search
    ) {
      groupValues
      points {
        timestamp
        value
        count
        p50
        p95
        p99
      }
    }
  }
`);

const SummaryBreakdownQuery = graphql(`
  query SummaryBreakdown(
    $serviceName: String!
    $name: String!
    $groupBy: [String!]
    $errorGroupBy: [String!]
    $from: Time
    $to: Time
    $search: String
  ) {
    latency: metricDistributionStats(
      serviceName: $serviceName
      name: $name
      groupBy: $groupBy
      from: $from
      to: $to
      search: $search
    ) {
      groupValues
      count
      p50
      p95
      p99
    }
    errors: metricDistributionStats(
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
  }
`);

// Polled rather than refetched on metric arrival: these queries are
// themselves recorded by otelop's self-telemetry, so arrival-driven refetches
// would feed back into each other.
const LIVE_REFRESH_MS = 30_000;
// "All retained" has no fixed width; hourly buckets keep it readable.
const ALL_RETAINED_BUCKET_SECONDS = 3600;

function refetchInterval(window: EventTimeWindow) {
  return window.mode === "live" ? LIVE_REFRESH_MS : false;
}

// The OpenTelemetry SDK's periodic metric reader exports every 60s by default.
// A narrower bucket holds an export only now and then: lines break into
// isolated points, and a count landing in one bucket reads as a multiple of
// its real rate.
const DEFAULT_EXPORT_INTERVAL_SECONDS = 60;

export function summaryBucketSeconds(window: EventTimeWindow): number {
  const seconds = bucketSecondsForEventWindow(window);
  return seconds === null
    ? ALL_RETAINED_BUCKET_SECONDS
    : Math.max(DEFAULT_EXPORT_INTERVAL_SECONDS, seconds);
}

// Metric names the scope reports in the window; null while loading.
export function useReportedMetrics(scope: string, window: EventTimeWindow) {
  const { data, isError, refetch } = useQuery(
    {
      queryKey: ["summary-reported", scope, eventWindowKey(window)],
      queryFn: async () => {
        const result = await gqlClient.request(ReportedMetricsQuery, {
          search: scope,
          ...eventWindowBounds(window),
        });
        return new Set(result.metrics.items.map((metric) => metric.name));
      },
      enabled: Boolean(scope),
      refetchInterval: refetchInterval(window),
    },
    queryClient,
  );
  return { reported: data ?? null, error: isError, retry: () => void refetch() };
}

export function useSummaryAggregate(
  serviceName: string,
  metric: string,
  groupBy: readonly string[],
  window: EventTimeWindow,
  scope: string,
  enabled = true,
) {
  const bucketSeconds = summaryBucketSeconds(window);
  const { data } = useQuery(
    {
      queryKey: ["summary-aggregate", serviceName, metric, groupBy, eventWindowKey(window), scope],
      queryFn: async () =>
        (
          await gqlClient.request(SummaryAggregateQuery, {
            serviceName,
            name: metric,
            groupBy: [...groupBy],
            bucketSeconds,
            search: scope,
            ...eventWindowBounds(window),
          })
        ).metricAggregate,
      enabled,
      refetchInterval: refetchInterval(window),
    },
    queryClient,
  );
  return { series: data ?? null, bucketSeconds };
}

export function useSummaryBreakdown(
  serviceName: string,
  section: DistributionSection,
  window: EventTimeWindow,
  scope: string,
) {
  const { data } = useQuery(
    {
      queryKey: ["summary-breakdown", serviceName, section.metric, eventWindowKey(window), scope],
      queryFn: () =>
        gqlClient.request(SummaryBreakdownQuery, {
          serviceName,
          name: section.metric,
          groupBy: [...section.groupBy],
          errorGroupBy: [...section.groupBy, ...ERROR_GROUP_BY],
          search: scope,
          ...eventWindowBounds(window),
        }),
      refetchInterval: refetchInterval(window),
    },
    queryClient,
  );
  return data ?? null;
}
