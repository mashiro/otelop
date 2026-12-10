import type { ChartTimeRange } from "@/lib/chart-time-range";
import type { TracesPageQuery, TracesPageQueryVariables } from "@/gql/graphql";
import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { describe, it, expect, vi, beforeEach } from "vite-plus/test";
import { renderHook } from "vitest-browser-react/pure";
import { createStore, Provider } from "jotai";
import { Temporal } from "temporal-polyfill";
import { useTraceListPage } from "./use-trace-list-page";
import {
  addTraceAtom,
  tracesAtom,
  serverMatchedTraceIdsAtom,
  traceListScopeAtom,
} from "@/stores/telemetry";
import { makeTrace } from "@/test/factories";

const { requestMock } = vi.hoisted(() => ({
  requestMock: vi.fn<(doc: unknown, vars: TracesPageQueryVariables) => Promise<TracesPageQuery>>(),
}));
vi.mock("@/lib/graphql", () => ({ gqlClient: { request: requestMock } }));
beforeEach(() => {
  requestMock.mockReset();
});
function queryTrace(traceId: string) {
  const t = makeTrace({ traceId });
  const rootSpan = t.spans[0]!;
  return {
    traceId: t.traceId,
    serviceName: t.serviceName,
    spanCount: t.spanCount,
    linkCount: t.linkCount,
    startTime: t.startTime,
    durationMs: t.duration / 1_000_000,
    rootSpan: {
      name: rootSpan.name,
      kind: rootSpan.kind,
      statusCode: rootSpan.statusCode,
      durationMs: rootSpan.duration / 1_000_000,
    },
  };
}
async function renderWithStore(range: ChartTimeRange, search = "") {
  const store = createStore();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  );
  const view = await renderHook(
    (props) => {
      const { range: r, search: s } = props!;
      return useTraceListPage({ mode: "live", range: r }, s);
    },
    { wrapper, initialProps: { range, search } },
  );
  return { store, ...view };
}
describe("useTraceListPage", () => {
  it("checks for an older retained trace when page 1 has no next page", async () => {
    requestMock.mockResolvedValueOnce({
      traces: { items: [queryTrace("recent")], hasNextPage: false, endCursor: "recent-cursor" },
    });
    requestMock.mockResolvedValueOnce({
      traces: { items: [], hasNextPage: false, endCursor: null },
    });
    const before = Temporal.Now.instant();
    const { result } = await renderWithStore("5m");
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(2);
    const vars = requestMock.mock.calls[0]?.[1];
    expect(vars?.after).toBeNull();
    expect(vars?.limit).toBe(100);
    const fromInstant = Temporal.Instant.from(vars!.from!);
    const deltaMs = before.since(fromInstant).total("milliseconds");
    expect(deltaMs).toBeGreaterThan(4.9 * 60_000);
    expect(deltaMs).toBeLessThan(5.1 * 60_000);
    expect(requestMock.mock.calls[1]?.[1]).toMatchObject({
      from: undefined,
      to: vars?.from,
      after: null,
      limit: 1,
    });
    await expect.poll(() => result.current.hasMore).toBe(false);
  });
  it("omits `from` for the all range", async () => {
    requestMock.mockResolvedValue({ traces: { items: [], hasNextPage: false, endCursor: null } });
    await renderWithStore("all");
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(1);
    expect(requestMock.mock.calls[0]?.[1]?.from).toBeUndefined();
  });
  it("replaces tracesAtom with page 1 and reports whether another page exists", async () => {
    requestMock.mockResolvedValue({
      traces: {
        items: [queryTrace("a"), queryTrace("b")],
        hasNextPage: true,
        endCursor: "cursor-1",
      },
    });
    const { store, result } = await renderWithStore("1h");
    await expect.poll(() => store.get(tracesAtom).map((t) => t.traceId)).toEqual(["a", "b"]);
    await expect.poll(() => result.current.hasMore).toBe(true);
  });
  it("loads the next page from the returned cursor and appends, deduping against what's already there", async () => {
    requestMock.mockResolvedValueOnce({
      traces: {
        items: [queryTrace("a"), queryTrace("b")],
        hasNextPage: true,
        endCursor: "cursor-1",
      },
    });
    const { store, result } = await renderWithStore("1h");
    await expect.poll(() => store.get(tracesAtom)).toHaveLength(2);
    requestMock.mockResolvedValueOnce({
      traces: { items: [queryTrace("c"), queryTrace("d")], hasNextPage: false, endCursor: null },
    });
    flushSync(() => result.current.loadMore());
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(2);
    const secondVars = requestMock.mock.calls[1]?.[1];
    expect(secondVars?.after).toBe("cursor-1");
    expect(secondVars?.from).toBeUndefined();
    expect(secondVars?.limit).toBe(100);
    await expect
      .poll(() => store.get(tracesAtom).map((t) => t.traceId))
      .toEqual(["a", "b", "c", "d"]);
    await expect.poll(() => result.current.hasMore).toBe(false);
  });
  it("continues past the window lower bound from the returned cursor", async () => {
    requestMock.mockResolvedValue({
      traces: { items: [queryTrace("a")], hasNextPage: true, endCursor: "cursor-1" },
    });
    const { result } = await renderWithStore("1h");
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(1);
    const firstTo = requestMock.mock.calls[0]?.[1]?.to;
    expect(firstTo).toBeDefined();
    flushSync(() => result.current.loadMore());
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(2);
    expect(requestMock.mock.calls[1]?.[1]?.from).toBeUndefined();
    expect(requestMock.mock.calls[1]?.[1]?.to).toBe(firstTo);
  });
  it("loads the next older page when the selected window is empty", async () => {
    requestMock.mockResolvedValueOnce({
      traces: { items: [], hasNextPage: false, endCursor: null },
    });
    requestMock.mockResolvedValueOnce({
      traces: { items: [queryTrace("probe")], hasNextPage: false, endCursor: null },
    });
    const { store, result } = await renderWithStore("1m");
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(2);
    const firstFrom = requestMock.mock.calls[0]?.[1]?.from;
    await expect.poll(() => result.current.hasMore).toBe(true);
    requestMock.mockResolvedValueOnce({
      traces: { items: [queryTrace("older")], hasNextPage: false, endCursor: null },
    });
    flushSync(() => result.current.loadMore());
    await expect.poll(() => store.get(tracesAtom).map((trace) => trace.traceId)).toEqual(["older"]);
    expect(requestMock.mock.calls[2]?.[1]).toMatchObject({
      from: undefined,
      to: firstFrom,
      after: null,
    });
    await expect.poll(() => result.current.hasMore).toBe(false);
  });
  it("ignores a load-more response from a previous search session", async () => {
    requestMock.mockResolvedValueOnce({
      traces: { items: [queryTrace("a")], hasNextPage: true, endCursor: "cursor-1" },
    });
    const { store, result, rerender } = await renderWithStore("1h", "");
    await expect.poll(() => store.get(tracesAtom).map((t) => t.traceId)).toEqual(["a"]);
    let resolveOldPage: (value: TracesPageQuery) => void = () => {};
    requestMock.mockReturnValueOnce(
      new Promise<TracesPageQuery>((resolve) => {
        resolveOldPage = resolve;
      }),
    );
    flushSync(() => result.current.loadMore());
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(2);
    requestMock.mockResolvedValueOnce({
      traces: { items: [queryTrace("c")], hasNextPage: false, endCursor: null },
    });
    await rerender({ range: "1h", search: "new" });
    await expect.poll(() => store.get(tracesAtom).map((t) => t.traceId)).toEqual(["c"]);
    resolveOldPage({ traces: { items: [queryTrace("b")], hasNextPage: false, endCursor: null } });
    await Promise.resolve();
    expect(store.get(tracesAtom).map((t) => t.traceId)).toEqual(["c"]);
  });
  it("preserves a WebSocket row received while page 1 is in flight", async () => {
    let resolvePage: (value: TracesPageQuery) => void = () => {};
    requestMock.mockReturnValueOnce(
      new Promise<TracesPageQuery>((resolve) => {
        resolvePage = resolve;
      }),
    );
    const { store } = await renderWithStore("1h");
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(1);
    store.set(addTraceAtom, makeTrace({ traceId: "live" }));
    resolvePage({
      traces: {
        items: [queryTrace("live"), queryTrace("page")],
        hasNextPage: false,
        endCursor: null,
      },
    });
    await expect.poll(() => store.get(tracesAtom).map((t) => t.traceId)).toEqual(["live", "page"]);
    expect(store.get(tracesAtom)[0]?.spans).not.toHaveLength(0);
    expect(store.get(serverMatchedTraceIdsAtom)).toEqual(new Set(["live", "page"]));
  });
  it("resets pagination and refetches page 1 on a range change, keeping the previous page visible while in flight", async () => {
    requestMock.mockResolvedValueOnce({
      traces: { items: [queryTrace("a")], hasNextPage: true, endCursor: "cursor-1" },
    });
    const { store, rerender } = await renderWithStore("1h");
    await expect.poll(() => store.get(tracesAtom)).toHaveLength(1);
    let resolveSecond: (v: TracesPageQuery) => void = () => {};
    const pending = new Promise<TracesPageQuery>((resolve) => {
      resolveSecond = resolve;
    });
    requestMock.mockReturnValueOnce(pending);
    await rerender({ range: "6h", search: "" }); // Still showing the 1h page while the 6h range's page 1 is in flight.
    expect(store.get(tracesAtom).map((t) => t.traceId)).toEqual(["a"]);
    resolveSecond({
      traces: {
        items: [queryTrace("b"), queryTrace("c")],
        hasNextPage: true,
        endCursor: "cursor-1",
      },
    });
    await expect.poll(() => store.get(tracesAtom).map((t) => t.traceId)).toEqual(["b", "c"]);
    const secondVars = requestMock.mock.calls[1]?.[1];
    expect(secondVars?.after).toBeNull();
  });
  it("keeps showing the previous page when a range-change fetch rejects", async () => {
    requestMock.mockResolvedValueOnce({
      traces: { items: [queryTrace("a")], hasNextPage: true, endCursor: "cursor-1" },
    });
    const { store, rerender } = await renderWithStore("1h");
    await expect.poll(() => store.get(tracesAtom)).toHaveLength(1);
    requestMock.mockRejectedValueOnce(new Error("network error"));
    await rerender({ range: "6h", search: "" });
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(2);
    expect(store.get(tracesAtom).map((t) => t.traceId)).toEqual(["a"]);
  });
  it("passes search through to the query", async () => {
    requestMock.mockResolvedValue({ traces: { items: [], hasNextPage: false, endCursor: null } });
    await renderWithStore("1h", "checkout");
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(1);
    expect(requestMock.mock.calls[0]?.[1]?.search).toBe("checkout");
    expect(requestMock.mock.calls[0]?.[1]?.from).toBeDefined();
    expect(requestMock.mock.calls[0]?.[1]?.to).toBeDefined();
  });
  it("refetches search inside the new time window when the range changes", async () => {
    requestMock.mockResolvedValue({ traces: { items: [], hasNextPage: false, endCursor: null } });
    const { rerender } = await renderWithStore("1m", "checkout");
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(1);
    await rerender({ range: "24h", search: "checkout" });
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(2);
    expect(requestMock.mock.calls[1]?.[1]?.from).not.toBe(requestMock.mock.calls[0]?.[1]?.from);
  });
  it("resets pagination and refetches page 1 on a search change, keeping the previous page visible while in flight", async () => {
    requestMock.mockResolvedValueOnce({
      traces: { items: [queryTrace("a")], hasNextPage: true, endCursor: "cursor-1" },
    });
    const { store, rerender } = await renderWithStore("1h", "");
    await expect.poll(() => store.get(tracesAtom)).toHaveLength(1);
    let resolveSecond: (v: TracesPageQuery) => void = () => {};
    const pending = new Promise<TracesPageQuery>((resolve) => {
      resolveSecond = resolve;
    });
    requestMock.mockReturnValueOnce(pending);
    await rerender({ range: "1h", search: "checkout" });
    expect(store.get(tracesAtom).map((t) => t.traceId)).toEqual(["a"]);
    resolveSecond({ traces: { items: [queryTrace("b")], hasNextPage: false, endCursor: null } });
    await expect.poll(() => store.get(tracesAtom).map((t) => t.traceId)).toEqual(["b"]);
    const secondVars = requestMock.mock.calls[1]?.[1];
    expect(secondVars?.after).toBeNull();
    expect(secondVars?.search).toBe("checkout");
  });
  it("loadMore reuses the search active when the page-1 fetch ran", async () => {
    requestMock.mockResolvedValueOnce({
      traces: { items: [queryTrace("a")], hasNextPage: true, endCursor: "cursor-1" },
    });
    const { result } = await renderWithStore("1h", "checkout");
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(1);
    requestMock.mockResolvedValueOnce({
      traces: { items: [queryTrace("b")], hasNextPage: false, endCursor: null },
    });
    flushSync(() => result.current.loadMore());
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(2);
    expect(requestMock.mock.calls[1]?.[1]?.search).toBe("checkout");
    expect(requestMock.mock.calls[1]?.[1]?.from).toBe(requestMock.mock.calls[0]?.[1]?.from);
    expect(requestMock.mock.calls[1]?.[1]?.to).toBe(requestMock.mock.calls[0]?.[1]?.to);
  });
  it("returns to the current browsing window when search is cleared", async () => {
    requestMock.mockResolvedValue({ traces: { items: [], hasNextPage: false, endCursor: null } });
    const { rerender } = await renderWithStore("5m", "checkout");
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(1);
    await rerender({ range: "5m", search: "" });
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(3);
    expect(requestMock.mock.calls[1]?.[1]?.from).toBeDefined();
    expect(requestMock.mock.calls[1]?.[1]?.to).toBeDefined();
    expect(requestMock.mock.calls[1]?.[1]?.search).toBe("");
  }); // The server-vouched id set (stores/telemetry.ts's
  // serverMatchedTraceIdsAtom, consumed by stores/filters.ts's display
  // filter): page 1 replaces it, "Load more" unions into it, and the next
  // fetch session (here: a search change) starts fresh so ids matched under
  // the previous search don't keep passing the filter.
  it("tracks server-returned ids per fetch session: page 1 replaces, loadMore unions, a search change resets", async () => {
    requestMock.mockResolvedValueOnce({
      traces: { items: [queryTrace("a")], hasNextPage: true, endCursor: "cursor-1" },
    });
    const { store, result, rerender } = await renderWithStore("1h", "");
    await expect.poll(() => store.get(serverMatchedTraceIdsAtom)).toEqual(new Set(["a"]));
    requestMock.mockResolvedValueOnce({
      traces: { items: [queryTrace("b")], hasNextPage: false, endCursor: null },
    });
    flushSync(() => result.current.loadMore());
    await expect.poll(() => store.get(serverMatchedTraceIdsAtom)).toEqual(new Set(["a", "b"]));
    requestMock.mockResolvedValueOnce({
      traces: { items: [queryTrace("c")], hasNextPage: false, endCursor: null },
    });
    await rerender({ range: "1h", search: "narrower" });
    await expect.poll(() => store.get(serverMatchedTraceIdsAtom)).toEqual(new Set(["c"]));
  });
});
describe("useTraceListPage with a service scope", () => {
  it("sends the scope with every request but keeps browsing beyond the window", async () => {
    requestMock.mockResolvedValueOnce({
      traces: { items: [queryTrace("recent")], hasNextPage: false, endCursor: "recent-cursor" },
    });
    requestMock.mockResolvedValueOnce({
      traces: { items: [queryTrace("older")], hasNextPage: false, endCursor: null },
    });
    const store = createStore();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <Provider store={store}>{children}</Provider>
    );
    const { result } = await renderHook(
      () => useTraceListPage({ mode: "live", range: "5m" }, "", 'service_name:"api"'),
      { wrapper },
    );
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(2);
    expect(requestMock.mock.calls[0]?.[1].search).toBe('service_name:"api"');
    expect(requestMock.mock.calls[1]?.[1]).toMatchObject({
      from: undefined,
      limit: 1,
      search: 'service_name:"api"',
    });
    await expect.poll(() => result.current.hasMore).toBe(true);
    expect(store.get(traceListScopeAtom)).toBe('service_name:"api"');
  });
  it("combines the scope with the user's search", async () => {
    requestMock.mockResolvedValue({ traces: { items: [], hasNextPage: false, endCursor: null } });
    const store = createStore();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <Provider store={store}>{children}</Provider>
    );
    await renderHook(
      () => useTraceListPage({ mode: "live", range: "5m" }, "error", 'service_name:"api"'),
      { wrapper },
    );
    await expect.poll(() => requestMock).toHaveBeenCalled();
    expect(requestMock.mock.calls[0]?.[1].search).toBe('service_name:"api" error');
  });
});
