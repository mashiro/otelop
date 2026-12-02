import { combineSearch } from "@/lib/scope";
import { useCallback } from "react";
import { useSetAtom, useStore } from "jotai";
import { graphql } from "@/gql";
import { gqlClient } from "@/lib/graphql";
import {
  replaceLogPageAtom,
  appendLogsAtom,
  appendLogSearchResultsAtom,
  logsAtom,
} from "@/stores/telemetry";
import type { LogData } from "@/types/telemetry";
import type { EventTimeWindow } from "@/lib/event-time-window";
import { normalizeLog } from "@/lib/normalize";
import {
  useSignalListPage,
  prepareSignalPage,
  type PreparedSignalPage,
  type FetchPageArgs,
  type ReplacementPage,
  type SignalListPage,
} from "./use-signal-list-page";

// Same field selection as use-initial-load.ts's old logs query. This query
// replaces it as the logs tab's data source now that the list is paginated
// by range instead of fetched unbounded (issue #160).
const LogsPageQuery = graphql(`
  query LogsPage(
    $from: Time
    $to: Time
    $after: String
    $limit: Int!
    $search: String
    $traceId: String
  ) {
    logs(from: $from, to: $to, after: $after, limit: $limit, search: $search, traceId: $traceId) {
      items {
        id
        timestamp
        observedTimestamp
        traceId
        spanId
        severityNumber
        severityText
        body
        serviceName
        attributes
        resource
      }
      hasNextPage
      endCursor
    }
  }
`);

async function fetchLogPage(args: FetchPageArgs, traceId: string | null = null) {
  const data = await gqlClient.request(LogsPageQuery, { ...args, traceId });
  return {
    items: data.logs.items.map(normalizeLog),
    hasNextPage: data.logs.hasNextPage,
    endCursor: data.logs.endCursor ?? null,
  };
}

async function hasLogsBefore(before: string, scope: string) {
  const data = await gqlClient.request(LogsPageQuery, {
    from: undefined,
    to: before,
    after: null,
    limit: 1,
    search: scope,
    traceId: null,
  });
  return data.logs.items.length > 0;
}

export function prepareLogList(
  store: ReturnType<typeof useStore>,
  window: EventTimeWindow,
  search: string,
  scope: string,
) {
  return prepareSignalPage(
    window,
    combineSearch(scope, search),
    new Set(store.get(logsAtom).map((item) => item.id)),
    fetchLogPage,
    search ? undefined : (before) => hasLogsBefore(before, scope),
  );
}

// Fetches the logs tab page-by-page: browsing starts within `range`, then
// Load more can continue into older retained history. Search stays inside
// the selected window, including subsequent pages. Trace correlation without
// search spans retained history. Mount this once from
// components/logs/log-list.tsx; base-ui's Tabs unmounts an inactive tab's
// panel (see App.tsx), so switching tabs and back naturally resets pagination
// the same way a range change does.
// `scope` (the service scope) is sent with every request, but only the user's
// own `search` switches the list out of browsing mode.
export function useLogListPage(
  window: EventTimeWindow,
  search: string,
  {
    scope = "",
    traceId = null,
    prepared,
  }: { scope?: string; traceId?: string | null; prepared?: PreparedSignalPage<LogData> } = {},
): SignalListPage {
  const replaceLogPage = useSetAtom(replaceLogPageAtom);
  const appendLogs = useSetAtom(appendLogsAtom);
  const appendSearchResults = useSetAtom(appendLogSearchResultsAtom);
  const store = useStore();

  const fetchPage = useCallback((args: FetchPageArgs) => fetchLogPage(args, traceId), [traceId]);
  const getCurrentIds = useCallback(
    () => new Set(store.get(logsAtom).map((log) => log.id)),
    [store],
  );
  const replacePage = useCallback(
    (page: ReplacementPage<LogData>) => replaceLogPage({ ...page, scope }),
    [replaceLogPage, scope],
  );
  const appendPage = useCallback(
    (items: LogData[]) => {
      if (search.trim() || traceId) appendSearchResults(items);
      else appendLogs(items);
    },
    [appendLogs, appendSearchResults, search, traceId],
  );

  return useSignalListPage({
    prepared,
    queryScope: ["logs", traceId],
    window,
    search: combineSearch(scope, search),
    fetchPage,
    getCurrentIds,
    replacePage,
    onAppend: appendPage,
    loadOlderBeyondWindow: !traceId && !search.trim(),
    hasItemsBefore: traceId ? undefined : (before) => hasLogsBefore(before, scope),
    retainedHistory: Boolean(traceId) && !search.trim(),
    searchWithinWindow: true,
  });
}
