import type { MetricsListQuery, MetricsListQueryVariables } from "@/gql/graphql";
import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { describe, it, expect, vi, beforeEach } from "vite-plus/test";
import { renderHook } from "vitest-browser-react/pure";
import { createStore, Provider } from "jotai";
import { useMetricListSearch } from "./use-metric-list-search";
import { metricSearchResultAtom, metricsAtom, addMetricsAtom } from "@/stores/telemetry";
import { makeMetric } from "@/test/factories";

const { requestMock } = vi.hoisted(() => ({
  requestMock:
    vi.fn<(doc: unknown, vars: MetricsListQueryVariables) => Promise<MetricsListQuery>>(),
}));
vi.mock("@/lib/graphql", () => ({ gqlClient: { request: requestMock } }));
beforeEach(() => {
  requestMock.mockReset();
});
async function renderWithStore(search: string) {
  const store = createStore();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  );
  const view = await renderHook(
    (props) => {
      const { search: s } = props!;
      return useMetricListSearch(s);
    },
    { wrapper, initialProps: { search } },
  );
  return { store, ...view };
} // A server summary carries every queried field, including the Sum-only ones.
function queryMetric(overrides = {}) {
  const { dataPoints: _dataPoints, ...metric } = makeMetric(overrides);
  return { temporality: null, isMonotonic: null, ...metric };
}
describe("useMetricListSearch", () => {
  it("never writes metricsAtom even on a zero-hit search", async () => {
    requestMock.mockResolvedValue({ metrics: { hasNextPage: false, endCursor: null, items: [] } });
    const { store } = await renderWithStore("nomatch");
    store.set(metricsAtom, [makeMetric({ serviceName: "frontend", name: "http.requests" })]);
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(1); // The buffer is untouched by the search result — this is the bug fix:
    // the old hook replaced metricsAtom itself with the (possibly empty)
    // search result, which wiped the canonical buffer on a zero-hit search.
    expect(store.get(metricsAtom)).toHaveLength(1);
    await expect
      .poll(() => store.get(metricSearchResultAtom))
      .toEqual({ search: "nomatch", items: [] });
  });
  it("records full server summaries without touching the canonical buffer", async () => {
    requestMock.mockResolvedValue({
      metrics: {
        hasNextPage: false,
        endCursor: null,
        items: [queryMetric({ name: "retained.metric", serviceName: "backend" })],
      },
    });
    const { store } = await renderWithStore("http");
    const original = [makeMetric({ serviceName: "frontend", name: "http.requests" })];
    store.set(metricsAtom, original);
    await expect.poll(() => store.get(metricSearchResultAtom).items).toHaveLength(1);
    expect(store.get(metricSearchResultAtom)).toEqual({
      search: "http",
      items: [
        {
          ...makeMetric({ name: "retained.metric", serviceName: "backend" }),
          temporality: null,
          isMonotonic: null,
        },
      ],
    });
    expect(store.get(metricsAtom)).toBe(original);
  });
  it("reuses a complete bootstrap for an empty search", async () => {
    const store = createStore();
    store.set(metricsAtom, [makeMetric()]); // Mount fresh — as the metrics tab does — with the buffer already
    // populated (e.g. by hooks/use-initial-load.ts) and no active search.
    await renderHook(() => useMetricListSearch(""), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <Provider store={store}>{children}</Provider>
      ),
    });
    expect(requestMock).not.toHaveBeenCalled();
  });
  it("keeps the same service filter through every cursor and deduplicates overlapping pages", async () => {
    const search = 'service_name:"api"';
    const first = queryMetric({ serviceName: "api", name: "first" });
    const second = queryMetric({ serviceName: "api", name: "second" });
    requestMock
      .mockResolvedValueOnce({ metrics: { items: [first], hasNextPage: true, endCursor: "one" } })
      .mockResolvedValueOnce({
        metrics: { items: [first, second], hasNextPage: true, endCursor: "two" },
      })
      .mockResolvedValueOnce({
        metrics: {
          items: [queryMetric({ serviceName: "api", name: "third" })],
          hasNextPage: false,
          endCursor: "last",
        },
      });
    const { store } = await renderWithStore(search);
    await expect
      .poll(() => store.get(metricSearchResultAtom).items.map((item) => item.name))
      .toEqual(["first", "second", "third"]);
    expect(requestMock.mock.calls.map(([, vars]) => vars)).toEqual(
      [null, "one", "two"].map((after) => ({ search, after })),
    );
  });
  it("fetches again when the search text changes", async () => {
    requestMock.mockResolvedValue({ metrics: { hasNextPage: false, endCursor: null, items: [] } });
    const { rerender } = await renderWithStore("a");
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(1);
    await rerender({ search: "ab" });
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(2);
    expect(requestMock.mock.calls[1]?.[1]?.search).toBe("ab");
  });
});
it("does not repeat structured searches when live metrics arrive", async () => {
  requestMock.mockResolvedValue({
    metrics: { hasNextPage: false, endCursor: null, items: [queryMetric()] },
  });
  const { store } = await renderWithStore("service_name:frontend");
  await expect.poll(() => store.get(metricSearchResultAtom).items).toHaveLength(1);
  flushSync(() => store.set(addMetricsAtom, [makeMetric({ name: "new.metric" })]));
  await new Promise((resolve) => setTimeout(resolve, 600));
  expect(requestMock).toHaveBeenCalledTimes(1);
});
