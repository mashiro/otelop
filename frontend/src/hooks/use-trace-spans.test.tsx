import type { TraceSpansQuery, TraceSpansQueryVariables } from "@/gql/graphql";
import type { ReactNode } from "react";
import { queryClient } from "@/lib/query-client";
import { describe, it, expect, vi, beforeEach } from "vite-plus/test";
import { renderHook } from "vitest-browser-react/pure";
import { createStore, Provider } from "jotai";
import { useTraceSpans } from "./use-trace-spans";
import { tracesAtom } from "@/stores/telemetry";
import { makeTrace, makeSpan, toQuerySpan } from "@/test/factories";

const { requestMock } = vi.hoisted(() => ({
  requestMock: vi.fn<(doc: unknown, vars: TraceSpansQueryVariables) => Promise<TraceSpansQuery>>(),
}));
vi.mock("@/lib/graphql", () => ({ gqlClient: { request: requestMock } }));
beforeEach(() => {
  requestMock.mockReset();
});
async function renderWithStore(trace: Parameters<typeof useTraceSpans>[0]) {
  const store = createStore();
  if (trace) store.set(tracesAtom, [trace]);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  );
  const view = await renderHook(
    (props) => {
      const { t } = props!;
      return useTraceSpans(t);
    },
    { wrapper, initialProps: { t: trace } },
  );
  return { store, ...view };
}
describe("useTraceSpans", () => {
  it("fetches and merges full span data for a trace whose spans aren't loaded yet", async () => {
    const span = makeSpan({ spanId: "s1" });
    requestMock.mockResolvedValue({ trace: { spans: [toQuerySpan(span)] } });
    const trace = makeTrace({ traceId: "t1", spanCount: 1, spans: [] });
    const { store } = await renderWithStore(trace);
    await expect.poll(() => store.get(tracesAtom)[0].spans).toHaveLength(1);
    expect(store.get(tracesAtom)[0].spans[0].spanId).toBe("s1");
    expect(requestMock).toHaveBeenCalledWith(expect.anything(), { traceId: "t1" });
  });
  it("does not fetch when the trace is null", async () => {
    await renderWithStore(null);
    expect(requestMock).not.toHaveBeenCalled();
  });
  it("revalidates loaded spans when retention and arrival leave the count unchanged", async () => {
    const kept = makeSpan({ spanId: "b" });
    const added = makeSpan({ spanId: "c", linkCount: 1 });
    requestMock.mockResolvedValue({ trace: { spans: [toQuerySpan(kept), toQuerySpan(added)] } });
    const trace = makeTrace({
      traceId: "t1",
      spanCount: 2,
      spans: [makeSpan({ spanId: "a" }), kept],
    });
    const { store } = await renderWithStore(trace);
    await expect
      .poll(() => store.get(tracesAtom)[0].spans.map((s) => s.spanId))
      .toEqual(["b", "c"]);
    expect(store.get(tracesAtom)[0].spans[1].linkCount).toBe(1);
  });
  it("preserves unchanged span and trace references after revalidation", async () => {
    const span = makeSpan({ spanId: "s1" });
    requestMock.mockResolvedValue({ trace: { spans: [toQuerySpan(span)] } });
    const trace = makeTrace({ traceId: "t1", spanCount: 1, spans: [span] });
    const { store } = await renderWithStore(trace);
    await expect.poll(() => requestMock).toHaveBeenCalledOnce();
    await expect.poll(() => queryClient.isFetching()).toBe(0);
    expect(store.get(tracesAtom)[0]).toBe(trace);
  });
  it("does not refetch on rerender once a trace's spans have been requested", async () => {
    const span = makeSpan({ spanId: "s1" });
    requestMock.mockResolvedValue({ trace: { spans: [toQuerySpan(span)] } });
    const trace = makeTrace({ traceId: "t1", spanCount: 1, spans: [] });
    const { rerender } = await renderWithStore(trace);
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(1); // Same object identity re-render (e.g. an unrelated store update) must
    // not re-trigger the effect at all, let alone the request.
    await rerender({ t: trace });
    expect(requestMock).toHaveBeenCalledTimes(1);
  });
  it("shares the in-flight request when the same trace is rendered again", async () => {
    const span = makeSpan({ spanId: "s1" });
    let resolveFirst: (v: TraceSpansQuery) => void = () => {};
    const pending = new Promise<TraceSpansQuery>((resolve) => {
      resolveFirst = resolve;
    });
    requestMock.mockReturnValueOnce(pending);
    const trace1 = makeTrace({ traceId: "t1", spanCount: 1, spans: [] });
    const { store, rerender } = await renderWithStore(trace1);
    await rerender({ t: makeTrace({ traceId: "t1", spanCount: 1, spans: [] }) });
    expect(requestMock).toHaveBeenCalledTimes(1);
    resolveFirst({ trace: { spans: [toQuerySpan(span)] } });
    await expect.poll(() => store.get(tracesAtom)[0].spans).toHaveLength(1);
    expect(store.get(tracesAtom)[0].spans[0].spanId).toBe("s1");
  });
  it("leaves spans empty (does not throw) when the fetch rejects", async () => {
    requestMock.mockRejectedValue(new Error("network error"));
    const trace = makeTrace({ traceId: "t1", spanCount: 1, spans: [] });
    const { store } = await renderWithStore(trace);
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(1);
    expect(store.get(tracesAtom)[0].spans).toEqual([]);
  });
});
it("reconciles later invalidation and full retention deletion with an unchanged summary", async () => {
  const old = makeSpan({ spanId: "a" });
  const next = makeSpan({ spanId: "b" });
  requestMock.mockResolvedValue({ trace: { spans: [toQuerySpan(old)] } });
  const { store } = await renderWithStore(makeTrace({ traceId: "t1", spanCount: 1, spans: [old] }));
  await expect.poll(() => queryClient.isFetching()).toBe(0);
  requestMock.mockResolvedValue({ trace: { spans: [toQuerySpan(next)] } });
  await queryClient.invalidateQueries({ queryKey: ["trace-spans", "t1"] });
  await expect.poll(() => store.get(tracesAtom)[0].spans.map((s) => s.spanId)).toEqual(["b"]);
  requestMock.mockResolvedValue({ trace: null });
  await queryClient.invalidateQueries({ queryKey: ["trace-spans", "t1"] });
  await expect.poll(() => store.get(tracesAtom)[0].spans).toEqual([]);
});
