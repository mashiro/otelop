import { metricKeyToString } from "@/lib/metric-key";
import { atom } from "jotai";
import { replaceEqualDeep } from "@tanstack/react-query";
import type { Atom, PrimitiveAtom } from "jotai";
import type {
  TraceData,
  TraceRootSpan,
  MetricData,
  LogData,
  SpanData,
  DataPoint,
} from "@/types/telemetry";
import { DEFAULT_EVENT_TIME_WINDOW, type EventTimeWindow } from "@/lib/event-time-window";
import { createTraceSearchMatcher } from "@/lib/trace-search";
import { createLogSearchMatcher } from "@/lib/log-search";

// Client-side live-buffer bounds. These are NOT derived from the server: the
// DuckDB backend (docs/design/duckdb-storage.md) has no per-signal caps —
// retention is time-based. These constants exist purely to bound the
// in-memory buffer this tab holds so a long-running session doesn't grow
// without limit; historical data beyond them stays queryable from the server
// (see hooks/use-metric-range-points.ts).
export interface BufferCaps {
  traceCap: number;
  metricCap: number;
  logCap: number;
  maxDataPoints: number;
}

const DEFAULT_CONFIG: BufferCaps = {
  traceCap: 1000,
  metricCap: 3000,
  logCap: 5000,
  maxDataPoints: 1000,
};

export const bufferCapsAtom = atom<BufferCaps>(DEFAULT_CONFIG);

// Same rationale as BufferCaps above, but bounds how many rows of a
// *filtered* list actually mount as <tr> elements (hooks/use-render-window.ts)
// rather than how many rows the live buffer retains — no virtualization
// library is in play (see CLAUDE.md), so this is what keeps a huge match set
// from mounting thousands of rows at once. A plain atom, like bufferCapsAtom,
// with no settings UI backing it yet; tests override it the same way
// (`store.set(renderWindowMaxAtom, …)`).
//
// The 500 below is only a bootstrap fallback: rendering starts as soon as
// this module loads, before hooks/use-initial-load.ts's Config fetch can
// reach the server, so the atom can't start unset. Once that fetch resolves,
// it overwrites this with the operator-configured value (backend
// --ui-render-window-max/OTELOP_UI_RENDER_WINDOW_MAX/config.toml [ui], whose own
// default is internal/config/config.go's DefaultRenderWindowMax) — that is
// the actual source of truth.
export const renderWindowMaxAtom = atom<number>(500);

// WebSocket connection status
export type WsStatus = "connecting" | "connected" | "disconnected";
export const wsStatusAtom = atom<WsStatus>("disconnected");

// Signal data
export const tracesAtom = atom<TraceData[]>([]);
export const metricsAtom = atom<MetricData[]>([]);
// Once a page or a live eviction leaves gaps, the buffer alone cannot serve the catalog.
export const metricCatalogIncompleteAtom = atom(false);
export const logsAtom = atom<LogData[]>([]);
// The window represented by the current server-backed list. It advances only
// when a replacement request succeeds, so selecting another window does not
// hide the previous result while its request is still in flight.
export const traceListWindowAtom = atom<EventTimeWindow>(DEFAULT_EVENT_TIME_WINDOW);
export const logListWindowAtom = atom<EventTimeWindow>(DEFAULT_EVENT_TIME_WINDOW);

// mergeSpans unions two span lists by their stable spanId, keeping the first
// occurrence. WebSocket trace deliveries are summary-only; full spans enter
// through the lazy trace-detail GraphQL fetch.
export function mergeSpans(existing: SpanData[], incoming: SpanData[]): SpanData[] {
  const seen = new Set(existing.map((s) => s.spanId));
  const deduped = incoming.filter((s) => !seen.has(s.spanId));
  return deduped.length === 0 ? existing : [...existing, ...deduped];
}

// Each WS batch's searchValues (see internal/broadcast/broadcast.go's
// traceSearchValues) covers only the spans delivered in that one batch, while
// mergeSpans above unions the spans themselves — so a later batch's
// searchValues must be unioned with, not replace, values already learned from
// an earlier delivery, or a value only present in an earlier batch stops
// matching the search.
function mergeSearchValues(
  existing: string[] | undefined,
  incoming: string[] | undefined,
): string[] | undefined {
  if (!existing || existing.length === 0) return incoming;
  if (!incoming || incoming.length === 0) return existing;
  return [...new Set([...existing, ...incoming])];
}

// Compares pre-parsed epoch-ns fields (see lib/normalize.ts) instead of
// re-parsing startTime on every sort — this runs on every WS delivery over
// the whole capped trace buffer, so the parse cost used to matter.
function newestTraceStartFirst(traces: TraceData[]): TraceData[] {
  return traces.toSorted((a, b) => {
    if (b.startEpochNs > a.startEpochNs) return 1;
    if (b.startEpochNs < a.startEpochNs) return -1;
    return 0;
  });
}

// Write-only: apply a whole WebSocket flush window's worth of trace
// deliveries in a single store update (hooks/use-websocket.ts batches
// messages that arrive within its flush window instead of writing one at a
// time — see that file's doc comment). Processing the batch against one
// working array and re-sorting/slicing once, instead of once per item,
// avoids an O(n log n) re-sort of the whole capped buffer per message during
// a burst.
export const liveTraceBatchAtom = atom<TraceData[]>([]);

// The service scope of the traces/logs page session (see ReplacementPage). The
// buffers are shared by every service, so a busy out-of-scope service would
// otherwise push a quiet scoped one out of the cap while the list shows only
// the scoped rows. Eviction drops out-of-scope rows first, oldest first.
export const traceListScopeAtom = atom("");
export const logListScopeAtom = atom("");

type Getter = <V>(anAtom: Atom<V>) => V;

function traceRetention(get: Getter): ((trace: TraceData) => boolean) | null {
  const scope = get(traceListScopeAtom);
  if (!scope) return null;
  const matches = createTraceSearchMatcher(scope);
  const vouched = get(serverMatchedTraceIdsAtom);
  return (trace) => vouched.has(trace.traceId) || matches(trace);
}

function logRetention(get: Getter): ((log: LogData) => boolean) | null {
  const scope = get(logListScopeAtom);
  if (!scope) return null;
  const matches = createLogSearchMatcher(scope);
  const vouched = get(serverMatchedLogIdsAtom);
  return (log) => vouched.has(log.id) || matches(log);
}

// rows are newest-first, so the tail holds the oldest candidates.
function trimToCap<T>(rows: T[], cap: number, retain: ((row: T) => boolean) | null): T[] {
  if (rows.length <= cap) return rows;
  if (!retain) return rows.slice(0, cap);
  let excess = rows.length - cap;
  const dropped = new Set<number>();
  for (let i = rows.length - 1; i >= 0 && excess > 0; i--) {
    if (!retain(rows[i])) {
      dropped.add(i);
      excess--;
    }
  }
  const kept = rows.filter((_, index) => !dropped.has(index));
  return kept.length > cap ? kept.slice(0, cap) : kept;
}

export const addTracesAtom = atom(null, (get, set, newTraces: TraceData[]) => {
  if (newTraces.length === 0) return;
  set(liveTraceBatchAtom, newTraces);
  const current = get(tracesAtom);
  const maxTraces = get(bufferCapsAtom).traceCap;
  const indexById = new Map(current.map((t, i) => [t.traceId, i]));
  const working = current.slice();
  let addedCount = 0;
  let changed = false;
  for (const newTrace of newTraces) {
    const idx = indexById.get(newTrace.traceId);
    if (idx !== undefined) {
      const merged = mergeTrace(working[idx], newTrace);
      if (!merged) continue;
      working[idx] = merged;
      changed = true;
    } else {
      // A brand-new trace, never merged into an existing one — the header
      // badge's "genuinely new" signal (see totalTraceCountAtom).
      addedCount++;
      indexById.set(newTrace.traceId, working.length);
      working.push(newTrace);
      changed = true;
    }
  }
  if (!changed) return;
  if (addedCount > 0) set(newTraceCountAtom, (n) => n + addedCount);
  const next = newestTraceStartFirst(working);
  set(tracesAtom, trimToCap(next, maxTraces, traceRetention(get)));
});

// Write-only: add a single item from WebSocket. A thin wrapper over the
// batch path above so single-item callers (and tests) keep a simple API.
export const addTraceAtom = atom(null, (_get, set, newTrace: TraceData) => {
  set(addTracesAtom, [newTrace]);
});

// Inserts a trace fetched explicitly by ID without treating an already-retained
// row as newly received. This is used when navigating from a log whose trace is
// outside the current time-window/page buffer.
export const cacheTraceAtom = atom(null, (get, set, trace: TraceData) => {
  const current = get(tracesAtom);
  const idx = current.findIndex((item) => item.traceId === trace.traceId);
  if (idx >= 0) {
    const merged = mergeTrace(current[idx], trace);
    if (!merged) return;
    const updated = [...current];
    updated[idx] = merged;
    set(tracesAtom, newestTraceStartFirst(updated));
    return;
  }

  const next = newestTraceStartFirst([...current, trace]);
  const cap = get(bufferCapsAtom).traceCap;
  if (next.length <= cap) {
    set(tracesAtom, next);
    return;
  }
  // A focused lookup may deliberately fetch a trace older than every row in
  // a full newest-first buffer. Keep that requested row and evict the oldest
  // other row; slicing blindly would immediately discard the lookup result.
  const withoutTrace = next.filter((item) => item.traceId !== trace.traceId);
  set(tracesAtom, newestTraceStartFirst([...withoutTrace.slice(0, cap - 1), trace]));
});

interface TraceSpansPayload {
  traceId: string;
  spans: SpanData[];
}

// Detail queries return the complete retained span set. Replace it so retention
// removes old spans even when new arrivals leave the summary count unchanged.
// Summary fields have their own refresh lifecycle and are not derived here.
export const replaceTraceSpansAtom = atom(null, (get, set, payload: TraceSpansPayload) => {
  const current = get(tracesAtom);
  const index = current.findIndex((trace) => trace.traceId === payload.traceId);
  if (index < 0) return;
  const trace = current[index];
  const spans = replaceEqualDeep(trace.spans, payload.spans);
  if (spans === trace.spans) return;
  const updated = [...current];
  updated[index] = { ...trace, spans };
  set(tracesAtom, updated);
});

// Picks the longest parentless span as the representative root for display.
function isBetterRoot(
  current: TraceRootSpan | undefined,
  candidate: TraceRootSpan | undefined,
): boolean {
  if (!candidate) return false;
  if (!current) return true;
  return candidate.duration > current.duration;
}

function mergeTrace(existing: TraceData, incoming: TraceData): TraceData | null {
  const spans = mergeSpans(existing.spans, incoming.spans);
  const rootChanged = isBetterRoot(existing.rootSpan, incoming.rootSpan);
  // Both sides are already-normalized view models (see lib/normalize.ts), so
  // this reads their pre-parsed startEpochNs instead of re-parsing startTime.
  const incomingStart = incoming.startEpochNs;
  const existingStart = existing.startEpochNs;
  if (
    spans.length === existing.spans.length &&
    !rootChanged &&
    incoming.spanCount <= existing.spanCount &&
    incoming.linkCount <= existing.linkCount &&
    incoming.duration <= existing.duration &&
    incomingStart >= existingStart
  ) {
    return null;
  }

  // Multi-root traces can grow past the originally-reported root span
  // duration. Always retain the complete observed time range — and keep
  // startEpochNs in lockstep with startTime so a stale epoch can never
  // survive a merge (the bug this derived field's staleness risk is about).
  const startsEarlier = incomingStart < existingStart;

  return {
    ...existing,
    spans,
    searchValues: mergeSearchValues(existing.searchValues, incoming.searchValues),
    // WebSocket payloads carry an authoritative persisted summary with an
    // empty spans array. Detail revalidation handles the corresponding
    // notification independently of this summary merge.
    spanCount: Math.max(existing.spanCount, incoming.spanCount),
    linkCount: Math.max(existing.linkCount, incoming.linkCount),
    rootSpan: rootChanged ? incoming.rootSpan : existing.rootSpan,
    serviceName: rootChanged ? incoming.serviceName : existing.serviceName,
    startTime: startsEarlier ? incoming.startTime : existing.startTime,
    startEpochNs: startsEarlier ? incoming.startEpochNs : existing.startEpochNs,
    duration: Math.max(existing.duration, incoming.duration),
  };
}

// mergeDataPoints unions two data-point lists by their stable id, keeping the
// first occurrence. A metric update from the WebSocket carries the metric's
// full accumulated points, which overlap the ones already loaded; merging by id
// makes the update idempotent so re-delivered points aren't duplicated.
// Exported so hooks/use-metric-range-points.ts can union a server-fetched
// range snapshot with the live buffer using the same de-dup rule.
export function mergeDataPoints(existing: DataPoint[], incoming: DataPoint[]): DataPoint[] {
  const seen = new Set<string>();
  const merged: DataPoint[] = [];
  for (const dp of existing) {
    if (seen.has(dp.id)) continue;
    seen.add(dp.id);
    merged.push(dp);
  }
  for (const dp of incoming) {
    if (seen.has(dp.id)) continue;
    seen.add(dp.id);
    merged.push(dp);
  }
  return merged;
}

// addMetricAtom merges a WS delivery's dataPoints into the matching
// (serviceName, name) group, or creates a new group entry. pointCount/
// latestValue (the metrics list's summary columns — see MetricData's doc
// comment) are never read off the wire payload, which never carries them
// (internal/broadcast/wire.go's MetricData has no such fields, only
// dataPoints) — they're derived here from the merge itself: pointCount
// widens by exactly the genuinely-new-point delta (a re-delivered point
// mergeDataPoints already dedupes must not double count), and latestValue
// only moves when that delta is nonzero, to the newest point's value.
// Write-only: apply a whole WebSocket flush window's worth of metric
// deliveries in a single store update (see addTracesAtom's doc comment for
// why hooks/use-websocket.ts batches before writing). Existing groups are
// updated in place against one working array; brand-new groups are
// collected separately and prepended in the same reverse-arrival order a
// sequence of single addMetricAtom calls would produce (each single call
// prepends to the front), so batching this doesn't change the resulting
// order.
interface MetricLocation {
  arr: "working" | "new";
  idx: number;
}

export const addMetricsAtom = atom(null, (get, set, newMetrics: MetricData[]) => {
  if (newMetrics.length === 0) return;
  const current = get(metricsAtom);
  const maxMetrics = get(bufferCapsAtom).metricCap;
  const maxDataPoints = get(bufferCapsAtom).maxDataPoints;
  const working = current.slice();
  const newGroups: MetricData[] = [];
  const locationByKey = new Map<string, MetricLocation>(
    current.map((m, i) => [metricKeyToString(m), { arr: "working", idx: i }]),
  );
  let addedGroupCount = 0;
  for (const newMetric of newMetrics) {
    const key = metricKeyToString(newMetric);
    const loc = locationByKey.get(key);
    if (loc) {
      // Also handles a metric key appearing more than once within this one
      // batch: the second occurrence merges into the first occurrence's
      // (possibly brand-new, `arr: "new"`) entry instead of being treated as
      // a second brand-new group.
      const arr = loc.arr === "working" ? working : newGroups;
      const existing = arr[loc.idx];
      const merged = mergeDataPoints(existing.dataPoints, newMetric.dataPoints);
      const addedCount = merged.length - existing.dataPoints.length;
      arr[loc.idx] = {
        ...existing,
        dataPoints: merged.slice(-maxDataPoints),
        pointCount: existing.pointCount + addedCount,
        latestValue: addedCount > 0 ? merged[merged.length - 1].value : existing.latestValue,
        receivedAt: newMetric.receivedAt,
      };
    } else {
      // A brand-new (serviceName, name) group — the header badge's
      // "genuinely new" signal (see totalMetricCountAtom); config.metricCount
      // counts groups the same way (storage.Counts), so this mirrors it.
      addedGroupCount++;
      locationByKey.set(key, { arr: "new", idx: newGroups.length });
      newGroups.push({
        ...newMetric,
        pointCount: newMetric.dataPoints.length,
        latestValue: newMetric.dataPoints.at(-1)?.value ?? null,
      });
    }
  }
  if (addedGroupCount > 0) set(newMetricCountAtom, (n) => n + addedGroupCount);
  const next = [...newGroups.reverse(), ...working];
  if (next.length > maxMetrics) set(metricCatalogIncompleteAtom, true);
  set(metricsAtom, next.length > maxMetrics ? next.slice(0, maxMetrics) : next);
});

export const addMetricAtom = atom(null, (_get, set, newMetric: MetricData) => {
  set(addMetricsAtom, [newMetric]);
});

// Write-only: apply a whole WebSocket flush window's worth of log deliveries
// in a single store update (see addTracesAtom's doc comment). Reversing the
// batch before prepending mirrors what a sequence of single addLogAtom calls
// would produce (each prepends to the front, so the last-arriving log of the
// batch ends up first) while only writing logsAtom/newLogCountAtom once.
export const addLogsAtom = atom(null, (get, set, newLogs: LogData[]) => {
  if (newLogs.length === 0) return;
  const maxLogs = get(bufferCapsAtom).logCap;
  // Every log is a genuinely new row — there's no merge-into-existing
  // concept for logs (unlike traces/metrics), so this always increments.
  set(newLogCountAtom, (n) => n + newLogs.length);
  const retain = logRetention(get);
  set(logsAtom, (prev) => trimToCap([...newLogs.toReversed(), ...prev], maxLogs, retain));
});

export const addLogAtom = atom(null, (_get, set, newLog: LogData) => {
  set(addLogsAtom, [newLog]);
});

// Server-reported totals as of the initial load (config.traceCount/
// metricCount/logCount — see hooks/use-initial-load.ts), seeded once via
// setTotalCountsAtom and never re-fetched afterward.
export const totalTraceCountAtom = atom(0);
export const totalMetricCountAtom = atom(0);
export const totalLogCountAtom = atom(0);

// Genuinely new items observed since the initial load: incremented only by
// addTraceAtom's/addMetricAtom's create branch (never their merge branch) and
// always by addLogAtom. A "Load more" page (appendTracesAtom/appendLogsAtom)
// or a lazy detail fetch re-fetches rows the total above already counted, so
// neither of those — nor setTracesAtom/setMetricsAtom/setLogsAtom's initial
// page-1 replace — touches these.
export const newTraceCountAtom = atom(0);
export const removedTraceCountAtom = atom(0);
export const newMetricCountAtom = atom(0);
export const newLogCountAtom = atom(0);

export interface SignalTotals {
  traceCount: number;
  metricCount: number;
  logCount: number;
}

// Write-only: seeds the server-reported totals once at initial load (see
// hooks/use-initial-load.ts).
export const setTotalCountsAtom = atom(null, (_get, set, totals: SignalTotals) => {
  set(totalTraceCountAtom, totals.traceCount);
  set(totalMetricCountAtom, totals.metricCount);
  set(totalLogCountAtom, totals.logCount);
  set(removedTraceCountAtom, 0);
});

// A trace that crosses the ingestion span limit is deleted server-side. The
// matching WebSocket event removes its stale live summary immediately so the
// UI cannot navigate to a trace that no longer exists.
export const removeTraceAtom = atom(null, (_get, set, traceId: string) => {
  set(tracesAtom, (traces) => traces.filter((trace) => trace.traceId !== traceId));
  set(removedTraceCountAtom, (count) => count + 1);
});

// Header badge totals: server-reported total (as of load) plus every
// genuinely new item observed since. A server-side retention sweep can
// shrink the true total after load; since the total is never re-fetched,
// that drift is accepted rather than reconciled — a live tab badge running
// slightly high until the next full reload re-seeds it is preferable to
// re-querying config on every tick just to catch a rare sweep.
export const traceCountAtom = atom((get) =>
  Math.max(0, get(totalTraceCountAtom) + get(newTraceCountAtom) - get(removedTraceCountAtom)),
);
export const metricCountAtom = atom((get) => get(totalMetricCountAtom) + get(newMetricCountAtom));
export const logCountAtom = atom((get) => get(totalLogCountAtom) + get(newLogCountAtom));

// The ids the server returned for the traces/logs tab's CURRENT paginated
// fetch session — every id from the replacement page plus each "Load more"
// page (issue #161). Replacing the page starts a fresh session, so ids matched under a
// previous search never linger); appendTracesAtom/appendLogsAtom union into
// it. filters.ts's search display-filter treats membership as "the server
// already vouched this row matches the active search" and only applies its
// client-side predicate to rows OUTSIDE the set (live WS prepends) — a
// server-paginated trace summary carries spans: [], so it cannot re-prove a
// non-root span-name/status match client-side.
export const serverMatchedTraceIdsAtom = atom<ReadonlySet<string>>(new Set<string>());
export const serverMatchedLogIdsAtom = atom<ReadonlySet<string>>(new Set<string>());
// IDs appended after the initial time-window page. Unlike the server-matched
// sets (which also vouch for search matches), these only exempt explicitly
// loaded browsing history from the rolling range filters.
export const loadedOlderTraceIdsAtom = atom<ReadonlySet<string>>(new Set<string>());
export const loadedOlderLogIdsAtom = atom<ReadonlySet<string>>(new Set<string>());

export interface MetricSearchResult {
  search: string;
  items: MetricData[];
}

// Full summary rows are kept separately from metricsAtom so a search can
// surface retained groups that have fallen out of the bounded live buffer
// without replacing that canonical initial-load + WebSocket state.
export const metricSearchResultAtom = atom<MetricSearchResult>({ search: "", items: [] });

export const setMetricsAtom = atom(null, (_get, set, metrics: MetricData[]) => {
  set(metricsAtom, metrics);
});

// createListSessionAtoms builds the write atoms for a server-paginated
// list session (traces/logs), mirroring createSelectionAtom's factory idiom.
// Every page write updates its companion serverMatched*IdsAtom in the same
// transaction so list contents and server-vouched IDs cannot drift apart.
interface ReplacementPage<T> {
  items: T[];
  idsBeforeRequest: ReadonlySet<string>;
  window: EventTimeWindow;
  scope?: string;
}

function createPaginatedListAtoms<T>(
  listAtom: PrimitiveAtom<T[]>,
  matchedIdsAtom: PrimitiveAtom<ReadonlySet<string>>,
  listWindowAtom: PrimitiveAtom<EventTimeWindow>,
  getId: (item: T) => string,
  getCap: (caps: BufferCaps) => number,
  scopeAtom: PrimitiveAtom<string>,
  getRetention: (get: Getter) => ((item: T) => boolean) | null,
  orderItems: (items: T[]) => T[] = (items) => items,
) {
  const set = atom(null, (_get, set, items: T[]) => {
    set(listAtom, orderItems(items));
    set(matchedIdsAtom, new Set(items.map(getId)));
  });

  // A new request session replaces the server-backed rows while preserving rows delivered
  // live after its request started. A live row also wins an ID collision
  // because it may carry richer data than the paginated summary.
  const replacePage = atom(
    null,
    (get, set, { items, idsBeforeRequest, window, scope = "" }: ReplacementPage<T>) => {
      const liveItems = get(listAtom).filter((item) => !idsBeforeRequest.has(getId(item)));
      const liveIds = new Set(liveItems.map(getId));
      const merged = [...liveItems, ...items.filter((item) => !liveIds.has(getId(item)))];
      const cap = getCap(get(bufferCapsAtom));
      set(matchedIdsAtom, new Set(items.map(getId)));
      set(scopeAtom, scope);
      set(listAtom, trimToCap(orderItems(merged), cap, getRetention(get)));
      set(listWindowAtom, window);
    },
  );

  // Write-only: append an older page fetched via "Load more" to the tail of
  // the buffer, deduping against whatever's already there — an item can
  // appear in both a freshly-paged response and the live WS buffer (e.g. a
  // page boundary race), and de-dup by id keeps the existing (possibly
  // WS-merged) entry rather than overwriting it with the paged summary.
  const append = atom(null, (get, set, olderItems: T[]) => {
    // Every returned id joins the server-matched set — including ones
    // deduped out of the buffer below: a WS-delivered item the server ALSO
    // returned for the active search is server-vouched even though the
    // buffer keeps the WS entry.
    set(matchedIdsAtom, (prev) => new Set([...prev, ...olderItems.map(getId)]));
    const current = get(listAtom);
    const seen = new Set(current.map(getId));
    const deduped = olderItems.filter((item) => !seen.has(getId(item)));
    if (deduped.length === 0) return;
    const merged = orderItems([...current, ...deduped]);
    const cap = getCap(get(bufferCapsAtom));
    // Paging in more history than the live-buffer cap allows evicts the same
    // way a WS burst would (oldest-first slice, appended rows are at the
    // tail) — an accepted trade-off (see issue #160): the cap bounds this
    // tab's memory, it doesn't guarantee every manually paged-in row stays
    // resident.
    set(listAtom, trimToCap(merged, cap, getRetention(get)));
  });

  return { set, replacePage, append };
}

const traceList = createPaginatedListAtoms(
  tracesAtom,
  serverMatchedTraceIdsAtom,
  traceListWindowAtom,
  (t: TraceData) => t.traceId,
  (caps) => caps.traceCap,
  traceListScopeAtom,
  traceRetention,
  newestTraceStartFirst,
);
export const setTracesAtom = atom(null, (_get, set, traces: TraceData[]) => {
  set(loadedOlderTraceIdsAtom, new Set());
  set(traceList.set, traces);
});
export const replaceTracePageAtom = atom(null, (get, set, page: ReplacementPage<TraceData>) => {
  const current = new Map(get(tracesAtom).map((trace) => [trace.traceId, trace]));
  const items = page.items.map((incoming) => {
    const existing = current.get(incoming.traceId);
    if (!existing) return incoming;
    // Keep the last detail snapshot while useTraceSpans independently revalidates
    // the retained span set. Summary counts cannot establish detail freshness.
    const spans = incoming.spans.length === 0 ? existing.spans : incoming.spans;
    return replaceEqualDeep(existing, { ...incoming, spans, searchValues: existing.searchValues });
  });
  set(loadedOlderTraceIdsAtom, new Set());
  set(traceList.replacePage, { ...page, items });
});
export const appendTracesAtom = atom(null, (_get, set, traces: TraceData[]) => {
  set(
    loadedOlderTraceIdsAtom,
    (previous) => new Set([...previous, ...traces.map((trace) => trace.traceId)]),
  );
  set(traceList.append, traces);
});
// Search pages already span retained history. Appending them must not mark
// their rows as manually paged browsing history, or clearing the search could
// leak out-of-window traces into the list.
export const appendTraceSearchResultsAtom = traceList.append;

const logList = createPaginatedListAtoms(
  logsAtom,
  serverMatchedLogIdsAtom,
  logListWindowAtom,
  (l: LogData) => l.id,
  (caps) => caps.logCap,
  logListScopeAtom,
  logRetention,
);
export const setLogsAtom = atom(null, (_get, set, logs: LogData[]) => {
  set(loadedOlderLogIdsAtom, new Set());
  set(logList.set, logs);
});
export const replaceLogPageAtom = atom(null, (_get, set, page: ReplacementPage<LogData>) => {
  set(loadedOlderLogIdsAtom, new Set());
  set(logList.replacePage, page);
});
export const appendLogsAtom = atom(null, (_get, set, logs: LogData[]) => {
  set(loadedOlderLogIdsAtom, (previous) => new Set([...previous, ...logs.map((log) => log.id)]));
  set(logList.append, logs);
});
// Search and trace-correlation pages are already global retained-history
// modes. Appending them must not mark their rows as manually paged browsing
// history, or clearing the mode could leak out-of-window rows into the list.
export const appendLogSearchResultsAtom = logList.append;
