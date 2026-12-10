import type { ChartTimeRange } from "@/lib/chart-time-range";
import type { LogsPageQuery, LogsPageQueryVariables } from "@/gql/graphql";
import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { describe, it, expect, vi, beforeEach } from "vite-plus/test";
import { renderHook } from "vitest-browser-react/pure";
import { createStore, Provider } from "jotai";
import { Temporal } from "temporal-polyfill";
import { useLogListPage } from "./use-log-list-page";
import { logListScopeAtom, logsAtom } from "@/stores/telemetry";
import { makeLog, flushPromises } from "@/test/factories";

const { requestMock } = vi.hoisted(() => ({
  requestMock: vi.fn<(doc: unknown, vars: LogsPageQueryVariables) => Promise<LogsPageQuery>>(),
}));
vi.mock("@/lib/graphql", () => ({ gqlClient: { request: requestMock } }));
beforeEach(() => {
  requestMock.mockReset();
});
function queryLog(id: string) {
  return makeLog({ id });
}
async function renderWithStore(range: ChartTimeRange, search = "") {
  const store = createStore();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  );
  const view = await renderHook(
    (props) => {
      const { range: r, search: s } = props!;
      return useLogListPage({ mode: "live", range: r }, s);
    },
    { wrapper, initialProps: { range, search } },
  );
  return { store, ...view };
}
describe("useLogListPage", () => {
  it("checks for an older retained log when page 1 has no next page", async () => {
    requestMock.mockResolvedValueOnce({
      logs: { items: [queryLog("recent")], hasNextPage: false, endCursor: "recent-cursor" },
    });
    requestMock.mockResolvedValueOnce({ logs: { items: [], hasNextPage: false, endCursor: null } });
    const before = Temporal.Now.instant();
    const { result } = await renderWithStore("15m");
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(2);
    const vars = requestMock.mock.calls[0]?.[1];
    expect(vars?.after).toBeNull();
    expect(vars?.limit).toBe(100);
    const fromInstant = Temporal.Instant.from(vars!.from!);
    const deltaMs = before.since(fromInstant).total("milliseconds");
    expect(deltaMs).toBeGreaterThan(14.9 * 60_000);
    expect(deltaMs).toBeLessThan(15.1 * 60_000);
    expect(requestMock.mock.calls[1]?.[1]).toMatchObject({
      from: undefined,
      to: vars?.from,
      after: null,
      limit: 1,
    });
    await expect.poll(() => result.current.hasMore).toBe(false);
  });
  it("omits `from` for the all range", async () => {
    requestMock.mockResolvedValue({ logs: { items: [], hasNextPage: false, endCursor: null } });
    await renderWithStore("all");
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(1);
    expect(requestMock.mock.calls[0]?.[1]?.from).toBeUndefined();
  });
  it("replaces logsAtom with page 1 and reports whether another page exists", async () => {
    requestMock.mockResolvedValue({
      logs: { items: [queryLog("a"), queryLog("b")], hasNextPage: true, endCursor: "cursor-1" },
    });
    const { store, result } = await renderWithStore("1h");
    await expect.poll(() => store.get(logsAtom).map((l) => l.id)).toEqual(["a", "b"]);
    await expect.poll(() => result.current.hasMore).toBe(true);
  });
  it("loads the next page from the returned cursor and appends, deduping against what's already there", async () => {
    requestMock.mockResolvedValueOnce({
      logs: { items: [queryLog("a"), queryLog("b")], hasNextPage: true, endCursor: "cursor-1" },
    });
    const { store, result } = await renderWithStore("1h");
    await expect.poll(() => store.get(logsAtom)).toHaveLength(2);
    requestMock.mockResolvedValueOnce({
      logs: { items: [queryLog("c"), queryLog("d")], hasNextPage: false, endCursor: null },
    });
    flushSync(() => result.current.loadMore());
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(2);
    const secondVars = requestMock.mock.calls[1]?.[1];
    expect(secondVars?.after).toBe("cursor-1");
    expect(secondVars?.from).toBeUndefined();
    await expect.poll(() => store.get(logsAtom).map((l) => l.id)).toEqual(["a", "b", "c", "d"]);
    await expect.poll(() => result.current.hasMore).toBe(false);
  });
  it("can load the next older page when the selected window is empty", async () => {
    requestMock.mockResolvedValueOnce({ logs: { items: [], hasNextPage: false, endCursor: null } });
    requestMock.mockResolvedValueOnce({
      logs: { items: [queryLog("probe")], hasNextPage: false, endCursor: null },
    });
    const { store, result } = await renderWithStore("1m");
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(2);
    const firstFrom = requestMock.mock.calls[0]?.[1]?.from;
    await expect.poll(() => result.current.hasMore).toBe(true);
    requestMock.mockResolvedValueOnce({
      logs: { items: [queryLog("older")], hasNextPage: false, endCursor: null },
    });
    flushSync(() => result.current.loadMore());
    await expect.poll(() => store.get(logsAtom).map((log) => log.id)).toEqual(["older"]);
    const loadMoreVars = requestMock.mock.calls[2]?.[1];
    expect(loadMoreVars?.from).toBeUndefined();
    expect(loadMoreVars?.to).toBe(firstFrom);
    expect(loadMoreVars?.after).toBeNull();
    await expect.poll(() => result.current.hasMore).toBe(false);
  });
  it("does not invent an older page for the unbounded all range", async () => {
    requestMock.mockResolvedValue({ logs: { items: [], hasNextPage: false, endCursor: null } });
    const { result } = await renderWithStore("all");
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(1);
    await expect.poll(() => result.current.hasMore).toBe(false);
  });
  it("resets pagination and refetches page 1 on a range change, keeping the previous page visible while in flight", async () => {
    requestMock.mockResolvedValueOnce({
      logs: { items: [queryLog("a")], hasNextPage: true, endCursor: "cursor-1" },
    });
    const { store, rerender } = await renderWithStore("1h");
    await expect.poll(() => store.get(logsAtom)).toHaveLength(1);
    let resolveSecond: (v: LogsPageQuery) => void = () => {};
    const pending = new Promise<LogsPageQuery>((resolve) => {
      resolveSecond = resolve;
    });
    requestMock.mockReturnValueOnce(pending);
    await rerender({ range: "24h", search: "" });
    expect(store.get(logsAtom).map((l) => l.id)).toEqual(["a"]);
    resolveSecond({
      logs: { items: [queryLog("b"), queryLog("c")], hasNextPage: true, endCursor: "cursor-1" },
    });
    await expect.poll(() => store.get(logsAtom).map((l) => l.id)).toEqual(["b", "c"]);
    const nextPageVars = requestMock.mock.calls[1]?.[1];
    expect(nextPageVars?.after).toBeNull();
  });
  it("passes search through to the query", async () => {
    requestMock.mockResolvedValue({ logs: { items: [], hasNextPage: false, endCursor: null } });
    await renderWithStore("1h", "timeout");
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(1);
    expect(requestMock.mock.calls[0]?.[1]?.search).toBe("timeout");
    expect(requestMock.mock.calls[0]?.[1]?.from).toBeDefined();
    expect(requestMock.mock.calls[0]?.[1]?.to).toBeDefined();
  });
  it("refetches search within the new time window when the range changes", async () => {
    requestMock.mockResolvedValue({ logs: { items: [], hasNextPage: false, endCursor: null } });
    const { rerender } = await renderWithStore("1m", "timeout");
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(1);
    await rerender({ range: "24h", search: "timeout" });
    await Promise.resolve();
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(2);
    expect(requestMock.mock.calls[1]?.[1]?.from).not.toBe(requestMock.mock.calls[0]?.[1]?.from);
    expect(requestMock.mock.calls[1]?.[1]?.after).toBeNull();
  });
  it("combines a trace filter and search inside the time window", async () => {
    requestMock.mockResolvedValue({ logs: { items: [], hasNextPage: false, endCursor: null } });
    const store = createStore();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <Provider store={store}>{children}</Provider>
    );
    await renderHook(
      () => useLogListPage({ mode: "live", range: "1m" }, "timeout", { traceId: "trace-a" }),
      { wrapper },
    );
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(1);
    expect(requestMock.mock.calls[0]?.[1]).toMatchObject({
      from: expect.any(String),
      to: expect.any(String),
      search: "timeout",
      traceId: "trace-a",
    });
  });
  it("resets pagination and refetches page 1 on a search change, keeping the previous page visible while in flight", async () => {
    requestMock.mockResolvedValueOnce({
      logs: { items: [queryLog("a")], hasNextPage: true, endCursor: "cursor-1" },
    });
    const { store, rerender } = await renderWithStore("1h", "");
    await expect.poll(() => store.get(logsAtom)).toHaveLength(1);
    let resolveSecond: (v: LogsPageQuery) => void = () => {};
    const pending = new Promise<LogsPageQuery>((resolve) => {
      resolveSecond = resolve;
    });
    requestMock.mockReturnValueOnce(pending);
    await rerender({ range: "1h", search: "timeout" });
    expect(store.get(logsAtom).map((l) => l.id)).toEqual(["a"]);
    resolveSecond({ logs: { items: [queryLog("b")], hasNextPage: false, endCursor: null } });
    await expect.poll(() => store.get(logsAtom).map((l) => l.id)).toEqual(["b"]);
    const secondVars = requestMock.mock.calls[1]?.[1];
    expect(secondVars?.after).toBeNull();
    expect(secondVars?.search).toBe("timeout");
  });
  it("loadMore reuses the search active when the page-1 fetch ran", async () => {
    requestMock.mockResolvedValueOnce({
      logs: { items: [queryLog("a")], hasNextPage: true, endCursor: "cursor-1" },
    });
    const { result } = await renderWithStore("1h", "timeout");
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(1);
    requestMock.mockResolvedValueOnce({
      logs: { items: [queryLog("b")], hasNextPage: false, endCursor: null },
    });
    flushSync(() => result.current.loadMore());
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(2);
    expect(requestMock.mock.calls[1]?.[1]?.search).toBe("timeout");
    expect(requestMock.mock.calls[1]?.[1]?.from).toBe(requestMock.mock.calls[0]?.[1]?.from);
    expect(requestMock.mock.calls[1]?.[1]?.to).toBe(requestMock.mock.calls[0]?.[1]?.to);
  });
  it("returns to the current browsing window when search is cleared", async () => {
    requestMock.mockResolvedValue({ logs: { items: [], hasNextPage: false, endCursor: null } });
    const { rerender } = await renderWithStore("5m", "timeout");
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(1);
    await rerender({ range: "5m", search: "" });
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(3);
    expect(requestMock.mock.calls[1]?.[1]?.from).toBeDefined();
    expect(requestMock.mock.calls[1]?.[1]?.to).toBeDefined();
    expect(requestMock.mock.calls[1]?.[1]?.search).toBe("");
  });
  it("does not append an old page after the search scope changes", async () => {
    requestMock.mockResolvedValueOnce({
      logs: { items: [queryLog("initial")], hasNextPage: true, endCursor: "old-cursor" },
    });
    const { store, result, rerender } = await renderWithStore("all");
    await expect.poll(() => result.current.hasMore).toBe(true);
    let resolveOld!: (data: LogsPageQuery) => void;
    requestMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveOld = resolve;
        }),
    );
    flushSync(() => result.current.loadMore());
    await expect.poll(() => result.current.loadingMore).toBe(true);
    requestMock.mockResolvedValueOnce({
      logs: { items: [queryLog("new-search")], hasNextPage: false, endCursor: null },
    });
    await rerender({ range: "all", search: "new-search" });
    await expect.poll(() => store.get(logsAtom).map((log) => log.id)).toEqual(["new-search"]);
    resolveOld({
      logs: { items: [queryLog("abandoned-page")], hasNextPage: false, endCursor: null },
    });
    await flushPromises();
    expect(store.get(logsAtom).map((log) => log.id)).toEqual(["new-search"]);
  });
});
describe("useLogListPage with a service scope", () => {
  it("sends the scope with every request but keeps browsing beyond the window", async () => {
    requestMock.mockResolvedValueOnce({
      logs: { items: [makeLog({ id: "recent" })], hasNextPage: false, endCursor: "c" },
    });
    requestMock.mockResolvedValueOnce({
      logs: { items: [makeLog({ id: "older" })], hasNextPage: false, endCursor: null },
    });
    const store = createStore();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <Provider store={store}>{children}</Provider>
    );
    const { result } = await renderHook(
      () => useLogListPage({ mode: "live", range: "5m" }, "", { scope: 'service_name:"api"' }),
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
    expect(store.get(logListScopeAtom)).toBe('service_name:"api"');
  });
});
