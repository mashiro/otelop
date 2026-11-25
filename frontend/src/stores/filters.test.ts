import { describe, it, expect } from "vite-plus/test";
import { atom, createStore } from "jotai";
import {
  tracesAtom,
  metricsAtom,
  logsAtom,
  setTracesAtom,
  setLogsAtom,
  appendTracesAtom,
  appendLogsAtom,
  addTraceAtom,
  addLogAtom,
  traceListWindowAtom,
  logListWindowAtom,
  metricSearchResultAtom,
  serverMatchedTraceIdsAtom,
} from "./telemetry";
import {
  createFilteredTracesAtom,
  createFilteredLogsAtom,
  createFilteredMetricsAtom,
} from "./filters";
// Query inputs belong to the caller; these test-local atoms exercise filtering
// as buffered data changes without introducing a routing dependency.
const traceSearchAtom = atom("");
const logSearchAtom = atom("");
const metricSearchAtom = atom("");
const filteredTracesAtom = atom((get) => get(createFilteredTracesAtom(get(traceSearchAtom))));
const filteredLogsAtom = atom((get) => get(createFilteredLogsAtom(get(logSearchAtom))));
const filteredMetricsAtom = atom((get) => get(createFilteredMetricsAtom(get(metricSearchAtom))));

import { makeSpan, makeTrace, makeLog, makeMetric } from "@/test/factories";

describe("filteredTracesAtom", () => {
  it("does not override a DB rejection with a missing root field", () => {
    const store = createStore();
    store.set(traceListWindowAtom, { mode: "live", range: "all" });
    store.set(traceSearchAtom, '-name:"query"');
    store.set(addTraceAtom, makeTrace({ traceId: "rootless", spans: [], rootSpan: undefined }));
    expect(store.get(filteredTracesAtom)).toEqual([]);
    store.set(serverMatchedTraceIdsAtom, new Set(["rootless"]));
    expect(store.get(filteredTracesAtom)).toHaveLength(1);
    store.set(serverMatchedTraceIdsAtom, new Set());
    expect(store.get(filteredTracesAtom)).toEqual([]);
  });

  it("returns all traces when no search is active and the range is 'all'", () => {
    const store = createStore();
    const traces = [makeTrace({ traceId: "a" }), makeTrace({ traceId: "b" })];
    store.set(tracesAtom, traces);
    store.set(traceListWindowAtom, { mode: "live", range: "all" });
    expect(store.get(filteredTracesAtom)).toBe(traces);
  });

  it("keeps the previous traces until the selected range finishes loading", () => {
    const store = createStore();
    store.set(tracesAtom, [
      makeTrace({ traceId: "old", startTime: "2024-01-01T00:00:00Z" }),
      makeTrace({ traceId: "new", startTime: "2024-01-01T00:20:00Z" }),
    ]);

    expect(store.get(filteredTracesAtom).map((t) => t.traceId)).toEqual(["old", "new"]);
    store.set(traceListWindowAtom, { mode: "live", range: "5m" });

    expect(store.get(filteredTracesAtom).map((t) => t.traceId)).toEqual(["new"]);
  });

  it("keeps explicitly loaded older traces visible beyond the selected range", () => {
    const store = createStore();
    store.set(traceListWindowAtom, { mode: "live", range: "1m" });
    store.set(setTracesAtom, [
      makeTrace({ traceId: "current", startTime: "2024-01-01T00:02:00Z" }),
    ]);

    store.set(appendTracesAtom, [
      makeTrace({ traceId: "older", startTime: "2024-01-01T00:00:00Z" }),
    ]);

    expect(store.get(filteredTracesAtom).map((trace) => trace.traceId)).toEqual([
      "current",
      "older",
    ]);
  });

  it("filters by service name", () => {
    const store = createStore();
    store.set(tracesAtom, [
      makeTrace({ traceId: "a", serviceName: "frontend" }),
      makeTrace({
        traceId: "b",
        serviceName: "backend",
        spans: [makeSpan({ serviceName: "backend" })],
      }),
    ]);
    store.set(traceSearchAtom, "front");
    expect(store.get(filteredTracesAtom)).toHaveLength(1);
    expect(store.get(filteredTracesAtom)[0].traceId).toBe("a");
  });

  it("excludes buffered traces outside the active search window", () => {
    const store = createStore();
    store.set(tracesAtom, [
      makeTrace({
        traceId: "old-match",
        serviceName: "checkout",
        startTime: "2024-01-01T00:00:00Z",
      }),
      makeTrace({
        traceId: "current-miss",
        serviceName: "billing",
        startTime: "2024-01-01T01:00:00Z",
      }),
    ]);
    store.set(traceListWindowAtom, {
      mode: "fixed",
      from: "2024-01-01T00:59:00Z",
      to: "2024-01-01T01:01:00Z",
    });
    store.set(traceSearchAtom, "checkout");

    expect(store.get(filteredTracesAtom).map((trace) => trace.traceId)).toEqual([]);
  });

  it("filters by span name", () => {
    const store = createStore();
    store.set(tracesAtom, [
      makeTrace({ traceId: "a", rootSpan: makeSpan({ name: "GET /users" }) }),
      makeTrace({ traceId: "b", rootSpan: makeSpan({ name: "POST /orders" }) }),
    ]);
    store.set(traceSearchAtom, "users");
    expect(store.get(filteredTracesAtom)).toHaveLength(1);
    expect(store.get(filteredTracesAtom)[0].traceId).toBe("a");
  });

  it("filters by trace ID", () => {
    const store = createStore();
    store.set(tracesAtom, [makeTrace({ traceId: "abc123" }), makeTrace({ traceId: "def456" })]);
    store.set(traceSearchAtom, "abc");
    expect(store.get(filteredTracesAtom)).toHaveLength(1);
  });

  // Mirrors query_trace.go's TracesPage search: a live (WS-delivered) trace
  // carries its full spans array (unlike a server-paginated summary row,
  // which starts spans: [] — see hooks/use-trace-list-page.ts), so a
  // non-root span's name is still a valid match, not just the root's.
  it("filters by a non-root span's name", () => {
    const store = createStore();
    store.set(tracesAtom, [
      makeTrace({
        traceId: "a",
        rootSpan: makeSpan({ name: "GET /orders" }),
        spans: [makeSpan({ name: "GET /orders" }), makeSpan({ spanId: "s2", name: "db.query" })],
      }),
      makeTrace({ traceId: "b", rootSpan: makeSpan({ name: "GET /orders" }) }),
    ]);
    store.set(traceSearchAtom, "db.query");
    expect(store.get(filteredTracesAtom).map((t) => t.traceId)).toEqual(["a"]);
  });

  // Mirrors query_trace.go's status_code search field: searching "error"
  // surfaces error traces via a span's status even when no name/service
  // contains the query.
  it("filters by a span's status code", () => {
    const store = createStore();
    store.set(tracesAtom, [
      makeTrace({
        traceId: "a",
        rootSpan: makeSpan({ name: "GET /orders", statusCode: "Error" }),
        spans: [makeSpan({ name: "GET /orders", statusCode: "Error" })],
      }),
      makeTrace({ traceId: "b", rootSpan: makeSpan({ name: "GET /orders" }) }),
    ]);
    store.set(traceSearchAtom, "error");
    expect(store.get(filteredTracesAtom).map((t) => t.traceId)).toEqual(["a"]);
  });

  // The server-vouched pass-through (issue #161): a server-paginated summary
  // row carries spans: [], so the client predicate can't see the non-root
  // span-name/status field the server matched — rows the server returned for
  // the active search must stay visible without re-proving the match.
  it("keeps a server-returned summary row visible even when the client predicate can't match it", () => {
    const store = createStore();
    const summary = makeTrace({
      traceId: "srv1",
      serviceName: "checkout",
      rootSpan: makeSpan({ name: "checkout.process" }),
      spans: [],
    });
    store.set(setTracesAtom, [summary]);
    store.set(traceSearchAtom, "db.query");
    expect(store.get(filteredTracesAtom).map((t) => t.traceId)).toEqual(["srv1"]);
  });

  it("hides a live-prepended non-matching trace during an active search, but shows a matching one", () => {
    const store = createStore();
    store.set(setTracesAtom, [makeTrace({ traceId: "srv1", serviceName: "checkout", spans: [] })]);
    store.set(traceSearchAtom, "checkout");

    store.set(
      addTraceAtom,
      makeTrace({
        traceId: "live-miss",
        startTime: "2024-01-01T00:01:00Z",
        serviceName: "billing",
        rootSpan: makeSpan({ name: "billing.run" }),
        spans: [makeSpan({ name: "billing.run", serviceName: "billing" })],
      }),
    );
    store.set(
      addTraceAtom,
      makeTrace({
        traceId: "live-hit",
        startTime: "2024-01-01T00:02:00Z",
        serviceName: "billing",
        rootSpan: makeSpan({ name: "billing.run" }),
        spans: [],
        searchValues: ["checkout.retry", "Error", "checkout"],
      }),
    );

    expect(store.get(filteredTracesAtom).map((t) => t.traceId)).toEqual(["live-hit", "srv1"]);
  });

  it("clearing the search restores every buffered trace, including hidden live prepends", () => {
    const store = createStore();
    store.set(setTracesAtom, [makeTrace({ traceId: "srv1", serviceName: "checkout", spans: [] })]);
    store.set(traceSearchAtom, "checkout");
    store.set(
      addTraceAtom,
      makeTrace({
        traceId: "live-miss",
        serviceName: "billing",
        startTime: "2024-01-01T00:01:00Z",
        spans: [],
      }),
    );
    expect(store.get(filteredTracesAtom).map((t) => t.traceId)).toEqual(["srv1"]);

    store.set(traceSearchAtom, "");
    expect(store.get(filteredTracesAtom).map((t) => t.traceId)).toEqual(["live-miss", "srv1"]);
  });

  // A new page-1 fetch (range/search change) replaces the server-vouched set:
  // ids from the previous search session must not keep passing the filter.
  it("drops server-vouched ids from a previous fetch session on the next page 1", () => {
    const store = createStore();
    store.set(setTracesAtom, [
      makeTrace({ traceId: "old-srv", serviceName: "checkout", spans: [] }),
    ]);
    store.set(traceSearchAtom, "db.query");
    expect(store.get(filteredTracesAtom).map((t) => t.traceId)).toEqual(["old-srv"]);

    // The next fetch session (e.g. the search changed) returns different rows;
    // if old-srv somehow re-entered the buffer as a non-matching live row, the
    // stale vouch must not resurrect it.
    store.set(setTracesAtom, [
      makeTrace({ traceId: "new-srv", serviceName: "billing", spans: [] }),
    ]);
    store.set(addTraceAtom, makeTrace({ traceId: "old-srv", serviceName: "checkout", spans: [] }));
    expect(store.get(filteredTracesAtom).map((t) => t.traceId)).toEqual(["new-srv"]);
  });
});

describe("filteredLogsAtom", () => {
  it("returns all logs when no search is active and the range is 'all'", () => {
    const store = createStore();
    const logs = [makeLog(), makeLog({ body: "other" })];
    store.set(logsAtom, logs);
    store.set(logListWindowAtom, { mode: "live", range: "all" });
    expect(store.get(filteredLogsAtom)).toBe(logs);
  });

  it("keeps the previous logs until the selected range finishes loading", () => {
    const store = createStore();
    store.set(logsAtom, [
      makeLog({ id: "old", timestamp: "2024-01-01T00:00:00Z" }),
      makeLog({ id: "new", timestamp: "2024-01-01T00:20:00Z" }),
    ]);

    expect(store.get(filteredLogsAtom).map((l) => l.id)).toEqual(["old", "new"]);
    store.set(logListWindowAtom, { mode: "live", range: "5m" });

    expect(store.get(filteredLogsAtom).map((l) => l.id)).toEqual(["new"]);
  });

  it("keeps explicitly loaded older logs visible beyond the selected range", () => {
    const store = createStore();
    store.set(logListWindowAtom, { mode: "live", range: "1m" });
    store.set(setLogsAtom, [makeLog({ id: "current", timestamp: "2024-01-01T00:02:00Z" })]);

    store.set(appendLogsAtom, [makeLog({ id: "older", timestamp: "2024-01-01T00:00:00Z" })]);

    expect(store.get(filteredLogsAtom).map((log) => log.id)).toEqual(["current", "older"]);
  });

  it("still hides an unpaged live log outside the selected range", () => {
    const store = createStore();
    store.set(logsAtom, [
      makeLog({ id: "current", timestamp: "2024-01-01T00:02:00Z" }),
      makeLog({ id: "old-live", timestamp: "2024-01-01T00:00:00Z" }),
    ]);
    store.set(logListWindowAtom, { mode: "live", range: "1m" });

    expect(store.get(filteredLogsAtom).map((log) => log.id)).toEqual(["current"]);
  });

  it("excludes a log 1ns before the fixed window's lower bound (ns precision preserved)", () => {
    const store = createStore();
    store.set(logsAtom, [
      makeLog({ id: "just-before", timestamp: "2024-01-01T00:59:59.999999999Z" }),
      makeLog({ id: "at-boundary", timestamp: "2024-01-01T01:00:00.000000000Z" }),
    ]);
    store.set(logListWindowAtom, {
      mode: "fixed",
      from: "2024-01-01T01:00:00.000000000Z",
      to: "2024-01-01T02:00:00Z",
    });

    // A millisecond-truncating comparison (e.g. Date.parse) would round
    // "just-before" up to the same millisecond as the boundary and wrongly
    // include it; the epoch-ns field must exclude it.
    expect(store.get(filteredLogsAtom).map((log) => log.id)).toEqual(["at-boundary"]);
  });

  it("filters by body text", () => {
    const store = createStore();
    store.set(logsAtom, [makeLog({ body: "error occurred" }), makeLog({ body: "all ok" })]);
    store.set(logSearchAtom, "error");
    expect(store.get(filteredLogsAtom)).toHaveLength(1);
  });

  it.each(["timeout", "attributes.http.method:GET"])(
    "keeps search %s inside the active time window",
    (search) => {
      const store = createStore();
      store.set(logsAtom, [
        makeLog({
          id: "old-match",
          body: "timeout",
          attributes: { "http.method": "GET" },
          timestamp: "2024-01-01T00:00:00Z",
        }),
        makeLog({
          id: "current-match",
          body: "timeout",
          attributes: { "http.method": "GET" },
          timestamp: "2024-01-01T01:00:00Z",
        }),
        makeLog({ id: "current-miss", body: "ok", timestamp: "2024-01-01T01:00:00Z" }),
      ]);
      store.set(logListWindowAtom, {
        mode: "fixed",
        from: "2024-01-01T00:59:00Z",
        to: "2024-01-01T01:01:00Z",
      });
      store.set(logSearchAtom, search);

      expect(store.get(filteredLogsAtom).map((log) => log.id)).toEqual(["current-match"]);
    },
  );

  it("excludes previously loaded history and server matches outside a search window", () => {
    const store = createStore();
    store.set(setLogsAtom, [makeLog({ id: "server-old", timestamp: "2024-01-01T00:00:00Z" })]);
    store.set(appendLogsAtom, [
      makeLog({ id: "loaded-old", body: "timeout", timestamp: "2024-01-01T00:00:01Z" }),
    ]);
    store.set(logListWindowAtom, {
      mode: "fixed",
      from: "2024-01-01T00:59:00Z",
      to: "2024-01-01T01:01:00Z",
    });
    store.set(logSearchAtom, "timeout");
    expect(store.get(filteredLogsAtom)).toEqual([]);
  });

  it("applies the time window to the trace ID filter", () => {
    const store = createStore();
    store.set(logsAtom, [
      makeLog({ id: "old-match", traceId: "trace-a", timestamp: "2024-01-01T00:00:00Z" }),
      makeLog({ id: "current-miss", traceId: "trace-b", timestamp: "2024-01-01T01:00:00Z" }),
    ]);
    store.set(logListWindowAtom, {
      mode: "fixed",
      from: "2024-01-01T00:59:00Z",
      to: "2024-01-01T01:01:00Z",
    });
    store.set(logSearchAtom, "trace_id:trace-a");

    expect(store.get(filteredLogsAtom).map((log) => log.id)).toEqual([]);
  });

  it("filters by severity text", () => {
    const store = createStore();
    store.set(logsAtom, [
      makeLog({ severityText: "ERROR", body: "a" }),
      makeLog({ severityText: "INFO", body: "b" }),
    ]);
    store.set(logSearchAtom, "error");
    expect(store.get(filteredLogsAtom)).toHaveLength(1);
  });

  it("filters by trace ID text search", () => {
    const store = createStore();
    store.set(logsAtom, [
      makeLog({ traceId: "abc123", body: "a" }),
      makeLog({ traceId: "def456", body: "b" }),
    ]);
    store.set(logSearchAtom, "abc");
    expect(store.get(filteredLogsAtom)).toHaveLength(1);
  });

  it("respects traceId filter from navigation", () => {
    const store = createStore();
    store.set(logsAtom, [makeLog({ traceId: "abc" }), makeLog({ traceId: "def" })]);
    store.set(logSearchAtom, "trace_id:abc");
    expect(store.get(filteredLogsAtom)).toHaveLength(1);
  });

  // See the trace-side server-vouched tests above — same issue #161
  // pass-through/live-prepend/clear semantics for the logs list.
  it("keeps a server-returned log visible without re-proving the match client-side", () => {
    const store = createStore();
    // The server can match on fields/normalizations the client predicate may
    // not reproduce; a vouched id passes regardless of the client fields.
    store.set(setLogsAtom, [makeLog({ id: "srv1", body: "unrelated body" })]);
    store.set(logSearchAtom, "no-client-field-contains-this");
    expect(store.get(filteredLogsAtom).map((l) => l.id)).toEqual(["srv1"]);
  });

  it("hides a live-prepended non-matching log during an active search, but shows a matching one", () => {
    const store = createStore();
    store.set(setLogsAtom, [makeLog({ id: "srv1", body: "payment declined" })]);
    store.set(logSearchAtom, "payment");

    store.set(addLogAtom, makeLog({ id: "live-miss", body: "cache warmed" }));
    store.set(addLogAtom, makeLog({ id: "live-hit", body: "payment retried" }));

    expect(store.get(filteredLogsAtom).map((l) => l.id)).toEqual(["live-hit", "srv1"]);
  });

  it("applies attribute conditions to live logs alongside server results", () => {
    const store = createStore();
    store.set(setLogsAtom, [makeLog({ id: "server" })]);
    store.set(logSearchAtom, "attributes.http.method:GET AND resource.service.name:api");
    store.set(
      addLogAtom,
      makeLog({
        id: "miss",
        attributes: { "http.method": "POST" },
        resource: { "service.name": "api" },
      }),
    );
    store.set(
      addLogAtom,
      makeLog({
        id: "hit",
        attributes: { "http.method": "GET" },
        resource: { "service.name": "api" },
      }),
    );
    expect(store.get(filteredLogsAtom).map((log) => log.id)).toEqual(["hit", "server"]);
  });

  it("clearing the search restores every buffered log, including hidden live prepends", () => {
    const store = createStore();
    store.set(setLogsAtom, [makeLog({ id: "srv1", body: "payment declined" })]);
    store.set(logSearchAtom, "payment");
    store.set(addLogAtom, makeLog({ id: "live-miss", body: "cache warmed" }));
    expect(store.get(filteredLogsAtom).map((l) => l.id)).toEqual(["srv1"]);

    store.set(logSearchAtom, "");
    expect(store.get(filteredLogsAtom).map((l) => l.id)).toEqual(["live-miss", "srv1"]);
  });
});

describe("filteredMetricsAtom", () => {
  it("returns all metrics when no search is active", () => {
    const store = createStore();
    const metrics = [makeMetric()];
    store.set(metricsAtom, metrics);
    expect(store.get(filteredMetricsAtom)).toBe(metrics);
  });

  it("filters by name", () => {
    const store = createStore();
    store.set(metricsAtom, [
      makeMetric({ name: "http.requests" }),
      makeMetric({ name: "db.queries" }),
    ]);
    store.set(metricSearchAtom, "http");
    expect(store.get(filteredMetricsAtom)).toHaveLength(1);
  });

  it("does not search metric type", () => {
    const store = createStore();
    store.set(metricsAtom, [
      makeMetric({ name: "a", type: "Gauge" }),
      makeMetric({ name: "b", type: "Sum" }),
    ]);
    store.set(metricSearchAtom, "gauge");
    expect(store.get(filteredMetricsAtom)).toHaveLength(0);
  });

  it("shows a server result that is absent from the bounded live buffer", () => {
    const store = createStore();
    const retained = makeMetric({ serviceName: "archive", name: "old.requests" });
    store.set(metricsAtom, []);
    store.set(metricSearchAtom, "no-client-field-contains-this");
    store.set(metricSearchResultAtom, {
      search: "no-client-field-contains-this",
      items: [retained],
    });

    expect(store.get(filteredMetricsAtom)).toEqual([retained]);
  });

  it("uses the buffered row for a server-matched key so loaded points and live summaries survive", () => {
    const store = createStore();
    const buffered = makeMetric({ name: "http.requests", pointCount: 42 });
    const server = makeMetric({ name: "http.requests", pointCount: 40 });
    store.set(metricsAtom, [buffered]);
    store.set(metricSearchAtom, "http");
    store.set(metricSearchResultAtom, { search: "http", items: [server] });

    expect(store.get(filteredMetricsAtom)).toEqual([buffered]);
  });

  // The blocker itself: a zero-hit search must hide every row without ever
  // touching metricsAtom — the server result stays separate, it doesn't
  // clobber the buffer.
  it("a zero-hit search hides every metric without touching the buffer", () => {
    const store = createStore();
    const metrics = [makeMetric({ name: "http.requests" }), makeMetric({ name: "http.errors" })];
    store.set(metricsAtom, metrics);
    store.set(metricSearchAtom, "nomatch");
    store.set(metricSearchResultAtom, { search: "nomatch", items: [] });

    expect(store.get(filteredMetricsAtom)).toHaveLength(0);
    expect(store.get(metricsAtom)).toBe(metrics);
  });

  it("clearing the search restores every buffered metric, including one the server never vouched for", () => {
    const store = createStore();
    const metrics = [makeMetric({ name: "http.requests" }), makeMetric({ name: "http.errors" })];
    store.set(metricsAtom, metrics);
    store.set(metricSearchAtom, "nomatch");
    store.set(metricSearchResultAtom, { search: "nomatch", items: [] });
    expect(store.get(filteredMetricsAtom)).toHaveLength(0);

    store.set(metricSearchAtom, "");
    expect(store.get(filteredMetricsAtom)).toBe(metrics);
  });
});

it("does not infer a series match from incomplete metric summaries", () => {
  const store = createStore();
  const metric = makeMetric({ name: "type:Gauge", type: "Sum" });
  store.set(metricsAtom, [metric]);
  expect(store.get(createFilteredMetricsAtom("type:Gauge"))).toEqual([]);
  store.set(metricSearchResultAtom, { search: "type:Gauge", items: [metric] });
  expect(store.get(createFilteredMetricsAtom("type:Gauge"))).toEqual([metric]);
  expect(store.get(createFilteredMetricsAtom("type:Histogram"))).toEqual([]);
});

// service_name and name form the metric group key, so a summary proves them.
it("matches group-key terms against buffered metrics", () => {
  const store = createStore();
  const metric = makeMetric({ name: "queue.depth", serviceName: "api" });
  store.set(metricsAtom, [metric]);
  expect(store.get(createFilteredMetricsAtom("service_name:api"))).toEqual([metric]);
  expect(store.get(createFilteredMetricsAtom("service_name:other"))).toEqual([]);
});

describe("service scope", () => {
  const scope = 'service_name:"api"';

  it("narrows browsing traces to the scope while keeping loaded older history", () => {
    const store = createStore();
    store.set(traceListWindowAtom, { mode: "live", range: "15m" });
    store.set(setTracesAtom, [
      makeTrace({
        traceId: "api-now",
        serviceName: "api",
        spans: [],
        startTime: "2024-01-01T01:00:00Z",
      }),
      makeTrace({
        traceId: "web-now",
        serviceName: "web",
        spans: [],
        startTime: "2024-01-01T01:00:00Z",
      }),
    ]);
    store.set(serverMatchedTraceIdsAtom, new Set());
    store.set(appendTracesAtom, [
      makeTrace({ traceId: "api-old", serviceName: "api", startTime: "2024-01-01T00:00:00Z" }),
    ]);
    const rows = store.get(createFilteredTracesAtom("", scope));
    expect(rows.map((trace) => trace.traceId)).toEqual(["api-now", "api-old"]);
  });

  it("keeps a server-vouched trace whose root belongs to another service", () => {
    const store = createStore();
    store.set(traceListWindowAtom, { mode: "live", range: "all" });
    store.set(tracesAtom, [makeTrace({ traceId: "via-api", serviceName: "web", spans: [] })]);
    expect(store.get(createFilteredTracesAtom("", scope))).toEqual([]);
    store.set(serverMatchedTraceIdsAtom, new Set(["via-api"]));
    expect(store.get(createFilteredTracesAtom("", scope))).toHaveLength(1);
  });

  it("combines the scope with the user's search", () => {
    const store = createStore();
    store.set(logListWindowAtom, { mode: "live", range: "all" });
    store.set(logsAtom, [
      makeLog({ id: "a", serviceName: "api", body: "timeout" }),
      makeLog({ id: "b", serviceName: "api", body: "ok" }),
      makeLog({ id: "c", serviceName: "web", body: "timeout" }),
    ]);
    expect(store.get(createFilteredLogsAtom("", scope)).map((log) => log.id)).toEqual(["a", "b"]);
    expect(store.get(createFilteredLogsAtom("timeout", scope)).map((log) => log.id)).toEqual(["a"]);
  });

  it("applies resource scope filters to live logs", () => {
    const store = createStore();
    store.set(logListWindowAtom, { mode: "live", range: "all" });
    store.set(logsAtom, [
      makeLog({ id: "prod", serviceName: "api", resource: { env: "prod" } }),
      makeLog({ id: "dev", serviceName: "api", resource: { env: "dev" } }),
    ]);
    const rows = store.get(createFilteredLogsAtom("", `${scope} resource.env:prod`));
    expect(rows.map((log) => log.id)).toEqual(["prod"]);
  });

  it("keeps live metric groups of the scoped service without a server round-trip", () => {
    const store = createStore();
    store.set(metricsAtom, [
      makeMetric({ name: "http.duration", serviceName: "api" }),
      makeMetric({ name: "http.duration", serviceName: "web" }),
    ]);
    const rows = store.get(createFilteredMetricsAtom("", scope));
    expect(rows.map((metric) => metric.serviceName)).toEqual(["api"]);
    expect(store.get(createFilteredMetricsAtom("duration", scope))).toHaveLength(1);
    expect(store.get(createFilteredMetricsAtom("queue", scope))).toEqual([]);
  });

  it("defers resource-scoped metrics to the server result", () => {
    const store = createStore();
    const search = `${scope} resource.env:prod`;
    store.set(metricsAtom, [makeMetric({ name: "a", serviceName: "api" })]);
    expect(store.get(createFilteredMetricsAtom("", search))).toEqual([]);
    store.set(metricSearchResultAtom, {
      search,
      items: [makeMetric({ name: "a", serviceName: "api" })],
    });
    expect(store.get(createFilteredMetricsAtom("", search))).toHaveLength(1);
  });
});
