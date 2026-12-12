import { flushSync } from "react-dom";
import { describe, it, expect } from "vite-plus/test";
import { renderHook } from "vitest-browser-react/pure";
import { createStore } from "jotai";
import { createTestRouter } from "@/test/router";
import {
  useSignalQuery,
  useTimeWindow,
  useTraceSelection,
  useMetricSelection,
  useLogSelection,
  useRelatedSignals,
  useScope,
} from "./use-signal-route";
import { tracesAtom, metricsAtom, logsAtom, metricSearchResultAtom } from "@/stores/telemetry";
import { makeTrace, makeMetric, makeLog } from "@/test/factories";
import { draftTerm } from "@/lib/log-filter";

async function setup(href = "/traces") {
  const store = createStore();
  const routing = await createTestRouter(href, store);
  return { store, ...routing };
}
describe("URL-backed signal state", () => {
  it("opens a retained metric outside the live buffer and prefers live updates", async () => {
    const { store, wrapper } = await setup("/metrics/api/cpu");
    const retained = makeMetric({ serviceName: "api", name: "cpu" });
    store.set(metricSearchResultAtom, { search: "", items: [retained] });
    const { result } = await renderHook(() => useMetricSelection(), { wrapper });
    expect(result.current.metric).toBe(retained);
    const live = { ...retained, latestValue: 42 };
    flushSync(() => store.set(metricsAtom, [live]));
    await expect.poll(() => result.current.metric).toBe(live);
  });
  it("restores selections from Router params as buffered data arrives", async () => {
    const { store, router, wrapper } = await setup("/traces/outside-page?service=api");
    const { result } = await renderHook(
      () => ({ ...useTraceSelection(), ...useMetricSelection(), ...useLogSelection() }),
      { wrapper },
    );
    await expect.poll(() => result.current.traceId).toBe("outside-page");
    await expect.poll(() => result.current.trace).toBeNull();
    flushSync(() => store.set(tracesAtom, [makeTrace({ traceId: "outside-page" })]));
    await expect.poll(() => result.current.trace?.traceId).toBe("outside-page");
    await result.current.selectTrace(null);
    await expect.poll(() => result.current.traceId).toBeNull();
    expect(router.state.location.pathname).toBe("/traces");
    const metric = makeMetric({ serviceName: "api/worker & 日本語", name: "cpu/usage" });
    flushSync(() => store.set(metricsAtom, [metric]));
    await result.current.selectMetric(metric);
    await expect.poll(() => result.current.metric).toBe(metric);
    expect(router.state.location.pathname).toContain("api%2Fworker");
    expect(router.state.location.pathname).toContain("cpu%2Fusage");
    await result.current.selectMetric(null);
    await expect.poll(() => result.current.metric).toBeNull();
    const log = makeLog({ id: "log/1" });
    flushSync(() => store.set(logsAtom, [log]));
    await result.current.selectLog(log);
    await expect.poll(() => result.current.log).toBe(log);
    expect(router.state.location.pathname).toBe("/logs/log%2F1");
  });
  it("round-trips the metrics search, clearing q while preserving other params", async () => {
    const { router, wrapper } = await setup("/metrics?range=6h");
    const { result } = await renderHook(() => useSignalQuery("metrics"), { wrapper });
    await expect.poll(() => result.current.search).toBe("");
    await expect.poll(() => result.current.setText("cpu")).toBe("cpu");
    await expect.poll(() => result.current.search).toBe("cpu");
    expect(router.state.location.search.range).toBe("6h");
    await expect.poll(() => result.current.setText("")).toBe("");
    await expect.poll(() => result.current.search).toBe("");
    expect(router.state.location.search.q).toBeUndefined();
    expect(router.state.location.search.range).toBe("6h");
  });
  it.each(["traces", "logs"] as const)(
    "round-trips %s filters, text, selection and nanosecond bounds",
    async (signal) => {
      const { router, wrapper } = await setup(`/${signal}/abc`);
      const { result } = await renderHook(
        () => ({ query: useSignalQuery(signal), window: useTimeWindow() }),
        { wrapper },
      );
      await result.current.window[1]({
        mode: "fixed",
        from: "2026-09-14T00:00:00.123456789Z",
        to: "2026-09-14T00:01:00Z",
      });
      result.current.query.setText('diff & + # 日本語 attributes.cmd:"a&b"');
      await expect.poll(() => result.current.query.state.text).toBe("diff & + # 日本語");
      await expect.poll(() => result.current.query.state.filters).toHaveLength(1);
      await result.current.query.setState((state) => ({
        ...state,
        filters: state.filters.map((f) => ({ ...f, enabled: false })),
      }));
      const href = router.state.location.href;
      await router.navigate({ to: "/", search: {} });
      await expect.poll(() => result.current.query.state).toEqual({ text: "", filters: [] });
      await router.navigate({ href });
      await expect
        .poll(() => result.current.query.state)
        .toMatchObject({ text: "diff & + # 日本語", filters: [{ enabled: false, value: "a&b" }] });
      await expect
        .poll(() => result.current.window[0])
        .toEqual({
          mode: "fixed",
          from: "2026-09-14T00:00:00.123456789Z",
          to: "2026-09-14T00:01:00Z",
        });
      expect(router.state.location.pathname).toBe(`/${signal}/abc`);
      await result.current.window[1]({ mode: "live", range: "1h" });
      expect(router.state.location.search.from).toBeUndefined();
      expect(router.state.location.search.to).toBeUndefined();
      expect(router.state.location.search.range).toBeUndefined();
    },
  );
  it("deduplicates detail filters, reenables disabled conditions, and clears filter-only text", async () => {
    const { wrapper } = await setup("/logs");
    const { result } = await renderHook(() => useSignalQuery("logs"), { wrapper });
    const term = draftTerm({ key: "trace_id", operator: "is", value: "abc" });
    await result.current.addFilter(term);
    await result.current.addFilter(term);
    await expect.poll(() => result.current.state.filters).toHaveLength(1);
    await result.current.setState((state) => ({
      ...state,
      filters: state.filters.map((f) => ({ ...f, enabled: false })),
    }));
    await result.current.addFilter(term);
    await expect.poll(() => result.current.state.filters).toMatchObject([{ enabled: true }]);
    await expect.poll(() => result.current.setText('attributes.method:"GET"')).toBe("");
    await expect.poll(() => result.current.state.text).toBe("");
    await expect.poll(() => result.current.state.filters).toHaveLength(2);
  });
  it("opens related logs in one history entry, retaining filters and the current window", async () => {
    const { router, wrapper } = await setup(
      "/logs?service=api&filter=severity_text%3AERROR&disabled_filter=trace_id%3A%22abc%22",
    );
    await router.navigate({
      to: "/traces/$traceId",
      params: { traceId: "abc" },
      search: { range: "6h", service: "api" },
    });
    const { result } = await renderHook(
      () => ({ ...useRelatedSignals(), query: useSignalQuery("logs"), ...useLogSelection() }),
      { wrapper },
    );
    const length = router.history.length;
    await result.current.navigateToLogs("abc");
    expect(router.history.length).toBe(length + 1);
    expect(router.state.location.pathname).toBe("/logs");
    expect(router.state.location.search.range).toBe("6h");
    await expect
      .poll(() => result.current.query.state.filters)
      .toMatchObject([{ enabled: true }, { enabled: true }]);
    await expect.poll(() => result.current.query.search).toBe('severity_text:ERROR trace_id:"abc"');
    await result.current.selectLog(makeLog({ id: "focused-log" }));
    await result.current.showSurroundingLogs({
      mode: "fixed",
      from: "2026-09-14T00:00:00Z",
      to: "2026-09-14T00:01:00Z",
    });
    await expect.poll(() => result.current.query.state).toEqual({ text: "", filters: [] });
    expect(router.state.location.pathname).toBe("/logs/focused-log");
    expect(router.state.location.search.from).toBe("2026-09-14T00:00:00Z");
  });
  it("keeps the service scope when showing the logs around one", async () => {
    const { router, wrapper } = await setup(
      "/logs/focused-log?service=api&scope=resource.env%3Aprod&q=timeout",
    );
    const { result } = await renderHook(() => useLogSelection(), { wrapper });
    await result.current.showSurroundingLogs({
      mode: "fixed",
      from: "2026-09-14T00:00:00Z",
      to: "2026-09-14T00:01:00Z",
    });
    expect(router.state.location.search).toEqual({
      service: "api",
      scope: ["resource.env:prod"],
      from: "2026-09-14T00:00:00Z",
      to: "2026-09-14T00:01:00Z",
    });
  });
  it("opens related signals without the filters another service left on the tab", async () => {
    const { router, wrapper } = await setup("/logs?service=api&filter=severity_text%3AERROR");
    await router.navigate({ to: "/traces", search: { service: "api", q: "checkout" } });
    await router.navigate({
      to: "/logs/$logId",
      params: { logId: "one" },
      search: { service: "web" },
    });
    const { result } = await renderHook(() => useRelatedSignals(), { wrapper });
    await result.current.navigateToTrace("abc");
    expect(router.state.location.search).toEqual({ service: "web" });
    await result.current.navigateToLogs("abc");
    expect(router.state.location.search).toEqual({ service: "web", filter: ['trace_id:"abc"'] });
  });
  it("keeps the service scope when opening related signals", async () => {
    const { router, wrapper } = await setup("/traces/abc?service=api&scope=resource.env%3Aprod");
    const { result } = await renderHook(() => useRelatedSignals(), { wrapper });
    await result.current.navigateToLogs("abc");
    expect(router.state.location.search).toMatchObject({
      service: "api",
      scope: ["resource.env:prod"],
    });
  });
});
describe("useScope", () => {
  it("serializes the service and enabled scope filters into one query", async () => {
    const { wrapper } = await setup(
      "/traces?service=api&scope=resource.env%3Aprod&disabled_scope=resource.region%3Aeu",
    );
    const { result } = await renderHook(() => useScope(), { wrapper });
    await expect.poll(() => result.current.scope.service).toBe("api");
    await expect.poll(() => result.current.query).toBe('service_name:"api" resource.env:prod');
  });
  it("switching service leaves detail views and tab filters, keeping the window and scope filters", async () => {
    const { router, wrapper } = await setup(
      "/logs?service=api&range=6h&scope=resource.env%3Aprod&q=timeout",
    );
    await router.navigate({ to: "/traces/$traceId", params: { traceId: "abc" }, search: true });
    const { result } = await renderHook(() => useScope(), { wrapper });
    await result.current.setService("web");
    expect(router.state.location.pathname).toBe("/traces");
    expect(router.state.location.search).toEqual({
      service: "web",
      range: "6h",
      scope: ["resource.env:prod"],
    });
  });
  it("adds, toggles, and removes scope filters", async () => {
    const { router, wrapper } = await setup("/traces?service=api");
    const { result } = await renderHook(() => useScope(), { wrapper });
    await result.current.addFilter(
      draftTerm({ key: "resource.env", operator: "is", value: "prod" }),
    );
    expect(router.state.location.search.scope).toEqual([`resource.env:"prod"`]);
    await result.current.setFilters((filters) =>
      filters.map((filter) => ({ ...filter, enabled: false })),
    );
    expect(router.state.location.search.disabled_scope).toEqual([`resource.env:"prod"`]);
    await expect.poll(() => result.current.query).toBe('service_name:"api"');
  });
});
