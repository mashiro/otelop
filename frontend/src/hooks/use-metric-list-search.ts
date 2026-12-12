import { queryOptions, useQuery } from "@tanstack/react-query";
import { queryClient } from "@/lib/query-client";
import { useLayoutEffect } from "react";
import { useAtomValue, useSetAtom } from "jotai";
import type { MetricsListQuery } from "@/gql/graphql";
import { graphql } from "@/gql";
import { gqlClient } from "@/lib/graphql";
import { metricCatalogIncompleteAtom, metricSearchResultAtom } from "@/stores/telemetry";
import { normalizeMetric } from "@/lib/normalize";
import { metricKeyToString } from "@/lib/metric-key";
import type { MetricData } from "@/types/telemetry";

const metricsListDocument = graphql(`
  query MetricsList($search: String, $after: String) {
    metrics(limit: 1000, search: $search, after: $after) {
      hasNextPage
      endCursor
      items {
        name
        description
        unit
        type
        temporality
        isMonotonic
        serviceName
        resource
        receivedAt
        pointCount
        latestValue
      }
    }
  }
`);

export function metricSearchOptions(search: string) {
  return queryOptions({
    queryKey: ["metric-search", search],
    queryFn: async ({ signal }) => {
      // The server pages by recency, but the table sorts the entire result by name.
      const items = new Map<string, MetricData>();
      let after: string | null = null;
      do {
        signal.throwIfAborted();
        const { metrics }: MetricsListQuery = await gqlClient.request(metricsListDocument, {
          search,
          after,
        });
        for (const metric of metrics.items) {
          items.set(metricKeyToString(metric), normalizeMetric({ ...metric, dataPoints: [] }));
        }
        after = metrics.hasNextPage ? metrics.endCursor : null;
      } while (after);
      return [...items.values()];
    },
    refetchOnMount: false,
    retryOnMount: false,
  });
}

// Keep server matches separate so a search never replaces the live buffer.
export function useMetricListSearch(search: string) {
  const incomplete = useAtomValue(metricCatalogIncompleteAtom);
  const enabled = Boolean(search) || incomplete;
  const setSearchResult = useSetAtom(metricSearchResultAtom);

  const { data, isFetching, isError, refetch } = useQuery(
    {
      ...metricSearchOptions(search),
      enabled,
    },
    queryClient,
  );
  useLayoutEffect(() => {
    if (enabled && data) setSearchResult({ search, items: data });
  }, [data, enabled, search, setSearchResult]);
  return {
    isSearching: enabled && isFetching,
    isError: enabled && isError,
    retry: () => void refetch(),
  };
}
