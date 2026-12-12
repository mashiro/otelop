import { useEffect } from "react";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { queryClient } from "@/lib/query-client";
import { atom, useSetAtom, useStore } from "jotai";
import { graphql } from "@/gql";
import { gqlClient } from "@/lib/graphql";
import {
  metricCatalogIncompleteAtom,
  setMetricsAtom,
  setTotalCountsAtom,
  renderWindowMaxAtom,
} from "@/stores/telemetry";
import { normalizeMetric } from "@/lib/normalize";
import type { MetricData } from "@/types/telemetry";

// Ring-buffer capacity config (traceCap/metricCap/logCap/maxDataPoints) was
// removed from the backend's Config type when storage moved to DuckDB with
// time-based retention (docs/design/duckdb-storage.md). The client-side caps
// that used to come from that query stay as fixed defaults in
// stores/telemetry.ts (DEFAULT_CONFIG) bounding this tab's live buffer;
// history beyond them is queryable from the server (see
// hooks/use-metric-range-points.ts).
//
// Seed only the first page of summaries. The Metrics tab fetches the full
// catalog on demand when this page is incomplete. Detail charts fetch their
// own points, so bootstrapping never needs to resolve dataPoints.
//
// config { traceCount metricCount logCount } feeds the header badges (see
// stores/telemetry.ts's totalTraceCountAtom/totalMetricCountAtom/
// totalLogCountAtom) — the server-side row/group totals, since the
// traces/logs tabs' own paginated fetch only ever loads a page at a time.
//
// config { renderWindowMax } is the backend's --ui-render-window-max/
// OTELOP_UI_RENDER_WINDOW_MAX/config.toml [ui] setting (internal/config/config.go),
// seeded into stores/telemetry.ts's renderWindowMaxAtom below so the
// traces/metrics/logs tables' mounted-row cap (hooks/use-render-window.ts) is
// operator-configurable instead of a frontend-only constant.
const InitialLoadQuery = graphql(`
  query InitialLoad {
    config {
      traceCount
      metricCount
      logCount
      renderWindowMax
    }
    metrics(limit: 1000) {
      hasNextPage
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

export const initialLoadOptions = queryOptions({
  queryKey: ["initial-load"],
  queryFn: () => gqlClient.request(InitialLoadQuery),
  staleTime: Infinity,
});

const initializedAtom = atom(false);

export function useInitialLoad() {
  const markInitialized = useSetAtom(initializedAtom);
  const store = useStore();
  const setMetrics = useSetAtom(setMetricsAtom);
  const setTotalCounts = useSetAtom(setTotalCountsAtom);
  const setRenderWindowMax = useSetAtom(renderWindowMaxAtom);
  const { data } = useQuery(initialLoadOptions, queryClient);

  useEffect(() => {
    // Cached bootstrap data must not overwrite a newer live buffer on remount.
    if (!data || store.get(initializedAtom)) return;
    markInitialized(true);
    setTotalCounts(data.config);
    setRenderWindowMax(data.config.renderWindowMax);
    const metrics: MetricData[] = data.metrics.items.map((m) =>
      normalizeMetric({ ...m, dataPoints: [] }),
    );
    if (data.metrics.hasNextPage) store.set(metricCatalogIncompleteAtom, true);
    setMetrics(metrics);
  }, [data, store, markInitialized, setMetrics, setTotalCounts, setRenderWindowMax]);
}
