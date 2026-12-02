import { useLiveTraceSearch } from "./use-live-trace-search";
import { useCallback } from "react";
import { combineSearch } from "@/lib/scope";
import { useSetAtom, useStore } from "jotai";
import { graphql } from "@/gql";
import type { TracesPageQuery as TracesPageQueryType } from "@/gql/graphql";
import { gqlClient } from "@/lib/graphql";
import {
  replaceTracePageAtom,
  appendTracesAtom,
  appendTraceSearchResultsAtom,
  tracesAtom,
} from "@/stores/telemetry";
import type { EventTimeWindow } from "@/lib/event-time-window";
import type { TraceData, SpanStatus } from "@/types/telemetry";
import { MS_TO_NS } from "@/lib/span-mapping";
import { normalizeTrace } from "@/lib/normalize";
import {
  useSignalListPage,
  prepareSignalPage,
  type PreparedSignalPage,
  type FetchPageArgs,
  type ReplacementPage,
  type SignalListPage,
} from "./use-signal-list-page";

// Same summary-only field selection as use-initial-load.ts's old traces
// query (no `spans` — see that file's N+1 comment); this query replaces it
// as the traces tab's data source now that the list is paginated by range
// instead of fetched unbounded.
const TracesPageQuery = graphql(`
  query TracesPage($from: Time, $to: Time, $after: String, $limit: Int!, $search: String) {
    traces(from: $from, to: $to, after: $after, limit: $limit, search: $search) {
      items {
        traceId
        serviceName
        linkCount
        spanCount
        startTime
        durationMs
        rootSpan {
          name
          kind
          statusCode
          durationMs
        }
      }
      hasNextPage
      endCursor
    }
  }
`);

function toTraceData({
  durationMs,
  rootSpan,
  ...rest
}: TracesPageQueryType["traces"]["items"][number]): TraceData {
  return normalizeTrace({
    ...rest,
    duration: durationMs * MS_TO_NS,
    rootSpan: rootSpan
      ? {
          name: rootSpan.name,
          kind: rootSpan.kind,
          statusCode: rootSpan.statusCode as SpanStatus,
          duration: rootSpan.durationMs * MS_TO_NS,
        }
      : undefined,
    // Full span data is fetched lazily once a trace's detail view needs it —
    // see hooks/use-trace-spans.ts.
    spans: [],
  });
}

async function fetchTracePage(args: FetchPageArgs) {
  const { from, to, after, limit, search } = args;
  const data = await gqlClient.request(TracesPageQuery, { from, to, after, limit, search });
  return {
    items: data.traces.items.map(toTraceData),
    hasNextPage: data.traces.hasNextPage,
    endCursor: data.traces.endCursor ?? null,
  };
}

async function hasTracesBefore(before: string, scope: string) {
  const data = await gqlClient.request(TracesPageQuery, {
    from: undefined,
    to: before,
    after: null,
    limit: 1,
    search: scope,
  });
  return data.traces.items.length > 0;
}

export function prepareTraceList(
  store: ReturnType<typeof useStore>,
  window: EventTimeWindow,
  search: string,
  scope: string,
) {
  return prepareSignalPage(
    window,
    combineSearch(scope, search),
    new Set(store.get(tracesAtom).map((item) => item.traceId)),
    fetchTracePage,
    search ? undefined : (before) => hasTracesBefore(before, scope),
  );
}

// Fetches the traces tab page-by-page: browsing starts within `range`, then
// Load more can continue into older retained history. Search stays within
// the selected time window. Mount this once from
// components/traces/trace-list.tsx; base-ui's Tabs unmounts an inactive tab's
// panel (see App.tsx), so switching tabs and back naturally resets pagination
// the same way a range change does.
// `scope` (the service scope) is sent with every request, but only the user's
// own `search` switches the list out of browsing mode.
export function useTraceListPage(
  window: EventTimeWindow,
  search: string,
  scope = "",
  prepared?: PreparedSignalPage<TraceData>,
): SignalListPage {
  const query = combineSearch(scope, search);
  useLiveTraceSearch(window, query);
  const replaceTracePage = useSetAtom(replaceTracePageAtom);
  const appendTraces = useSetAtom(appendTracesAtom);
  const appendSearchResults = useSetAtom(appendTraceSearchResultsAtom);
  const store = useStore();

  const getCurrentIds = useCallback(
    () => new Set(store.get(tracesAtom).map((trace) => trace.traceId)),
    [store],
  );
  const replacePage = useCallback(
    (page: ReplacementPage<TraceData>) => replaceTracePage({ ...page, scope }),
    [replaceTracePage, scope],
  );
  const appendPage = useCallback(
    (items: TraceData[]) => {
      if (search.trim()) appendSearchResults(items);
      else appendTraces(items);
    },
    [appendTraces, appendSearchResults, search],
  );

  return useSignalListPage({
    prepared,
    queryScope: ["traces"],
    window,
    search: query,
    fetchPage: fetchTracePage,
    getCurrentIds,
    replacePage,
    onAppend: appendPage,
    loadOlderBeyondWindow: !search.trim(),
    searchWithinWindow: true,
    hasItemsBefore: (before) => hasTracesBefore(before, scope),
  });
}
