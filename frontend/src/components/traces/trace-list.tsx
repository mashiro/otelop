import { useMatch } from "@tanstack/react-router";
import { Card } from "@/components/ui/card";
import { Empty, EmptyHeader, EmptyTitle, EmptyContent } from "@/components/ui/empty";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import { TraceAddFilter, TraceFilterBar } from "./trace-filter-bar";
import {
  useScope,
  useSignalQuery,
  useTimeWindow,
  useTraceSelection,
} from "@/hooks/use-signal-route";
import { atom, useAtomValue, useStore } from "jotai";
import { useMemo } from "react";
import { traceCountAtom, tracesAtom, renderWindowMaxAtom } from "@/stores/telemetry";
import { createFilteredTracesAtom } from "@/stores/filters";
import { ScrollableTable } from "@/components/common/scrollable-table";
import {
  EventListToolbar,
  EVENT_LIST_TOOLBAR_CLASSNAME,
} from "@/components/filters/event-list-toolbar";
import { ListPanel } from "@/components/common/list-panel";
import { LoadMoreRow } from "@/components/common/load-more-row";
import { BackToLatestRow } from "@/components/common/back-to-latest-row";
import { useTraceListPage } from "@/hooks/use-trace-list-page";
import { SIGNAL_PAGE_SIZE } from "@/hooks/use-signal-list-page";
import { useRenderWindow } from "@/hooks/use-render-window";
import { useLoadOlderRows } from "@/hooks/use-load-older-rows";
import { useTraceById, type TraceByIdStatus } from "@/hooks/use-trace-by-id";
import { Button } from "@/components/ui/button";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDuration, formatTimestamp, shortId } from "@/lib/format";
import { TraceDetail } from "./trace-detail";
import { EmptyState } from "@/components/common/empty-state";
import { Badge, BadgeDot } from "@/components/ui/badge";
import { SIGNALS } from "@/lib/signals";
import { traceStatusTone } from "@/lib/tones";
import type { TraceData } from "@/types/telemetry";

const hasTracesAtom = atom((get) => get(traceCountAtom) > 0 || get(tracesAtom).length > 0);
const hiddenPresenceAtom = atom(true);

export function TraceList() {
  const { state, search, setText } = useSignalQuery("traces");
  const { query: scope } = useScope();
  const {
    traceId: selectedTraceId,
    trace: selectedTrace,
    selectTrace: setSelectedTrace,
  } = useTraceSelection();
  const store = useStore();
  const filteredRowsAtom = useMemo(() => createFilteredTracesAtom(search, scope), [search, scope]);
  // Keep the browsing anchor and page session mounted, but stop subscribing
  // to list arrivals while detail is visible. Returning resumes current rows.
  const displayedRowsAtom = useMemo(
    () => (selectedTraceId ? atom(store.get(filteredRowsAtom)) : filteredRowsAtom),
    [selectedTraceId, filteredRowsAtom, store],
  );
  const traces = useAtomValue(displayedRowsAtom);
  const hasTraces = useAtomValue(selectedTraceId ? hiddenPresenceAtom : hasTracesAtom);
  const [window] = useTimeWindow();
  const prepared = useMatch({
    from: "/traces",
    shouldThrow: false,
    select: (match) => match.loaderData,
  });
  const page = useTraceListPage(window, search, scope, prepared);
  const traceById = useTraceById(selectedTraceId, selectedTrace);
  const renderWindowMax = useAtomValue(renderWindowMaxAtom);
  const renderWindow = useRenderWindow({
    items: traces,
    getId: (trace) => trace.traceId,
    max: renderWindowMax,
    pageSize: SIGNAL_PAGE_SIZE,
    resetKey: page.requestKey,
  });
  const { loadMore: handleLoadMore, canLoadMore } = useLoadOlderRows({
    renderWindow,
    page,
    items: traces,
  });

  if (selectedTrace) {
    return <TraceDetail />;
  }

  if (selectedTraceId) {
    return (
      <TraceLoadState
        status={traceById.status}
        onRetry={traceById.retry}
        onBack={() => setSelectedTrace(null)}
      />
    );
  }

  return (
    <ListPanel
      toolbarClassName={EVENT_LIST_TOOLBAR_CLASSNAME}
      toolbarSecondary={state.filters.length > 0 ? <TraceFilterBar /> : null}
      toolbar={
        <EventListToolbar
          searchValue={state.text}
          onSearchSubmit={setText}
          searchPlaceholder="Search traces…"
          addFilter={<TraceAddFilter />}
        />
      }
    >
      {traces.length === 0 ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <EmptyState signal={SIGNALS.traces} filtered={hasTraces || Boolean(search)} />
          <LoadMoreRow
            visible={canLoadMore}
            loadingMore={page.loadingMore}
            onClick={handleLoadMore}
          />
        </div>
      ) : (
        <ScrollableTable
          before={
            <BackToLatestRow
              count={renderWindow.newerCount}
              label="newer — back to latest"
              onClick={renderWindow.backToLatest}
            />
          }
          header={
            <TableHeader>
              <TableRow>
                <TableHead tone="trace">Service</TableHead>
                <TableHead tone="trace">Name</TableHead>
                <TableHead tone="trace">Trace ID</TableHead>
                <TableHead tone="trace" className="text-right">
                  Spans
                </TableHead>
                <TableHead tone="trace" className="text-right">
                  Duration
                </TableHead>
                <TableHead tone="trace" className="w-27.5">
                  Started
                </TableHead>
                <TableHead tone="trace">Status</TableHead>
              </TableRow>
            </TableHeader>
          }
          after={
            <LoadMoreRow
              visible={canLoadMore}
              loadingMore={page.loadingMore}
              onClick={handleLoadMore}
            />
          }
        >
          <TableBody>
            {renderWindow.visible.map((trace) => (
              <TraceRow key={trace.traceId} trace={trace} onSelect={setSelectedTrace} />
            ))}
          </TableBody>
        </ScrollableTable>
      )}
    </ListPanel>
  );
}

interface TraceRowProps {
  trace: TraceData;
  onSelect: (trace: TraceData) => void;
}

// Row bail-out is provided by React Compiler.
function TraceRow({ trace, onSelect }: TraceRowProps) {
  const status = trace.rootSpan?.statusCode ?? "Unset";
  return (
    <TableRow tone="trace" interactive onClick={() => onSelect(trace)}>
      <TableCell emphasis="strong">{trace.serviceName || "-"}</TableCell>
      <TableCell emphasis="secondary">
        {trace.rootSpan?.name ?? trace.spans[0]?.name ?? "-"}
      </TableCell>
      <TableCell variant="mono" emphasis="muted">
        {shortId(trace.traceId)}
      </TableCell>
      <TableCell variant="mono" align="right">
        {trace.spanCount}
      </TableCell>
      <TableCell variant="mono" tone="trace" align="right">
        {formatDuration(trace.duration)}
      </TableCell>
      <TableCell variant="mono" emphasis="muted">
        {formatTimestamp(trace.startTime)}
      </TableCell>
      <TableCell>
        <Badge variant="soft" size="sm" tone={traceStatusTone(status)}>
          <BadgeDot />
          {status === "Unset" ? "Unset" : status}
        </Badge>
      </TableCell>
    </TableRow>
  );
}

function TraceLoadState({
  status,
  onRetry,
  onBack,
}: {
  status: TraceByIdStatus;
  onRetry: () => void;
  onBack: () => void;
}) {
  const unavailable = status === "not-found";
  return (
    <Card size="flush" className="h-full">
      <Empty>
        {status === "loading" ? (
          <EmptyContent role="status">
            <EmptyTitle>Loading trace…</EmptyTitle>
            <Skeleton className="h-4 w-48" />
            <Skeleton className="h-4 w-32" />
          </EmptyContent>
        ) : (
          <>
            <EmptyHeader>
              {unavailable ? (
                <EmptyTitle>Trace is no longer retained</EmptyTitle>
              ) : (
                <Alert variant="destructive">
                  <AlertDescription>Unable to load trace</AlertDescription>
                </Alert>
              )}
            </EmptyHeader>
            <EmptyContent>
              <div className="flex gap-2">
                {!unavailable && (
                  <Button variant="outline" size="sm" onClick={onRetry}>
                    Retry
                  </Button>
                )}
                <Button variant="ghost" size="sm" onClick={onBack}>
                  Back to traces
                </Button>
              </div>
            </EmptyContent>
          </>
        )}
      </Empty>
    </Card>
  );
}
