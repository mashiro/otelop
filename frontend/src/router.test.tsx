import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { createStore, Provider } from "jotai";
import { useWebSocket } from "@/hooks/use-websocket";
import { createAppRouter } from "./router";

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("@/lib/graphql", () => ({ gqlClient: { request } }));
vi.mock("@/hooks/use-initial-load", () => ({
  useInitialLoad: () => {},
  initialLoadOptions: { queryKey: ["router-test-bootstrap"], queryFn: async () => ({}) },
}));
vi.mock("@/hooks/use-websocket", () => ({ useWebSocket: vi.fn() }));
vi.mock("@/hooks/use-theme", () => ({ useThemeSync: () => {} }));
vi.mock("./components/traces/trace-list", () => ({ TraceList: () => <p>Trace route</p> }));
vi.mock("./components/logs/log-list", () => ({ LogList: () => <p>Log route</p> }));
vi.mock("./components/metrics/metric-list", () => ({ MetricList: () => <p>Metric route</p> }));
vi.mock("./components/services/services-page", () => ({
  ServicesPage: () => <p>Services route</p>,
}));
vi.mock("./components/summary/service-summary", () => ({
  ServiceSummary: () => <p>Summary route</p>,
}));
let router: ReturnType<typeof createAppRouter>;
beforeEach(async () => {
  request.mockReset().mockResolvedValue({
    trace: null,
    logs: { items: [] },
    traces: { items: [] },
    metrics: { items: [] },
  });
  router = createAppRouter(createMemoryHistory({ initialEntries: ["/"] }), createStore());
  await router.load();
});
async function show(href: string) {
  await router.navigate({ href });
  render(
    <Provider store={router.options.context.store}>
      <RouterProvider router={router} />
    </Provider>,
  );
}

describe("application routing", () => {
  it("resets URL state with the home Link and restores it on back/forward", async () => {
    const href =
      "/traces/abc?range=6h&q=checkout&filter=service_name%3Aapi&filter=status_code%3Aerror#detail";
    await show(href);
    expect(await screen.findByText("Trace route")).toBeDefined();
    expect(router.state.matches.at(-1)?.params).toEqual({ traceId: "abc" });
    expect(fireEvent.click(screen.getByRole("link", { name: "otelop" }))).toBe(false);
    await waitFor(() => expect(router.state.location.href).toBe("/"));
    expect(router.state.location.search).toEqual({});
    act(() => router.history.back());
    await waitFor(() => expect(router.state.location.href).toBe(href));
    expect(router.state.location.search).toMatchObject({
      q: "checkout",
      range: "6h",
      filter: ["service_name:api", "status_code:error"],
    });
    act(() => router.history.forward());
    await waitFor(() => expect(router.state.location.href).toBe("/"));
  });
  it("remembers each tab's destination, including encoded metric params and search", async () => {
    await show("/metrics/api%2Fworker/cpu.usage?service=api&range=24h&q=cpu");
    expect(await screen.findByText("Metric route")).toBeDefined();
    expect(router.state.matches.at(-1)?.params).toEqual({
      serviceName: "api/worker",
      name: "cpu.usage",
    });
    fireEvent.click(screen.getByRole("tab", { name: "Logs" }));
    await screen.findByText("Log route");
    expect(router.state.location.pathname).toBe("/logs");
    fireEvent.click(screen.getByRole("tab", { name: "Metrics" }));
    await screen.findByText("Metric route");
    expect(router.state.location.pathname).toBe("/metrics/api%2Fworker/cpu.usage");
    expect(router.state.location.search).toMatchObject({ q: "cpu", range: "24h" });
  });
  it("shares the event window between traces and logs without sharing their filters", async () => {
    await show("/traces?service=api&range=6h&q=checkout");
    await screen.findByText("Trace route");
    fireEvent.click(screen.getByRole("tab", { name: "Logs" }));
    await screen.findByText("Log route");
    expect(router.state.location.search).toEqual({ service: "api", range: "6h" });
    await act(async () => {
      await router.navigate({ to: ".", search: { service: "api", range: "30m", q: "failed" } });
    });
    fireEvent.click(screen.getByRole("tab", { name: "Traces" }));
    await screen.findByText("Trace route");
    expect(router.state.location.search).toMatchObject({ range: "30m", q: "checkout" });
  });
  it("opens the service summary from its tab with the shared window and scope", async () => {
    await show("/traces?service=api&range=6h&scope=resource.env%3Aprod");
    await screen.findByText("Trace route");
    fireEvent.click(screen.getByRole("tab", { name: "Summary" }));
    await screen.findByText("Summary route");
    expect(router.state.location.pathname).toBe("/summary");
    expect(router.state.location.search).toMatchObject({
      service: "api",
      range: "6h",
      scope: ["resource.env:prod"],
    });
  });
  it("shows the Services page at the root without service tabs", async () => {
    await show("/");
    expect(await screen.findByText("Services route")).toBeDefined();
    expect(screen.queryByRole("tab", { name: "Traces" })).toBeNull();
  });
  it("remembers a span destination when switching tabs", async () => {
    await show("/traces/abc/spans/span1?service=api&q=checkout");
    await screen.findByText("Trace route");
    fireEvent.click(screen.getByRole("tab", { name: "Logs" }));
    await screen.findByText("Log route");
    fireEvent.click(screen.getByRole("tab", { name: "Traces" }));
    await screen.findByText("Trace route");
    expect(router.state.location.pathname).toBe("/traces/abc/spans/span1");
    expect(router.state.location.search).toMatchObject({ q: "checkout" });
  });
  it("remembers a log destination when switching tabs", async () => {
    await show("/logs/log1?service=api&q=checkout");
    await screen.findByText("Log route");
    fireEvent.click(screen.getByRole("tab", { name: "Traces" }));
    await screen.findByText("Trace route");
    fireEvent.click(screen.getByRole("tab", { name: "Logs" }));
    await screen.findByText("Log route");
    expect(router.state.location.pathname).toBe("/logs/log1");
    expect(router.state.location.search).toMatchObject({ q: "checkout" });
  });
  it("keeps the shared event window unaffected by metrics searches", async () => {
    await show("/traces?service=api&range=6h&q=checkout");
    await screen.findByText("Trace route");
    await act(async () => {
      await router.navigate({
        to: "/metrics/$serviceName/$name",
        params: { serviceName: "api/worker", name: "cpu.usage" },
        search: { service: "api", range: "24h", q: "cpu" },
      });
    });
    await screen.findByText("Metric route");
    fireEvent.click(screen.getByRole("tab", { name: "Logs" }));
    await screen.findByText("Log route");
    expect(router.state.location.search).toMatchObject({ range: "6h" });
  });
  it("carries the current scope filters into every tab of the service", async () => {
    await show("/logs?service=api&q=timeout");
    await screen.findByText("Log route");
    await act(async () => {
      await router.navigate({
        to: "/traces",
        search: { service: "api", scope: ["resource.env:prod"] },
      });
    });
    fireEvent.click(screen.getByRole("tab", { name: "Logs" }));
    await screen.findByText("Log route");
    expect(router.state.location.search).toMatchObject({
      q: "timeout",
      service: "api",
      scope: ["resource.env:prod"],
    });
    fireEvent.click(screen.getByRole("tab", { name: "Metrics" }));
    await screen.findByText("Metric route");
    expect(router.state.location.search).toMatchObject({
      service: "api",
      scope: ["resource.env:prod"],
    });
  });
  it("returns a tab to its unfiltered list when it was last open under another service", async () => {
    await show("/traces/abc?service=api&range=6h&q=checkout&filter=status_code%3Aerror");
    await screen.findByText("Trace route");
    // Through the Services page, which does not pass by the service switcher.
    await act(() => router.navigate({ href: "/" }));
    await act(() => router.navigate({ href: "/summary?service=web&range=6h" }));
    await screen.findByText("Summary route");
    fireEvent.click(screen.getByRole("tab", { name: "Traces" }));
    await screen.findByText("Trace route");
    expect(router.state.location.pathname).toBe("/traces");
    // Tab filters describe the previous service's data; the window carries over.
    expect(router.state.location.search).toEqual({ service: "web", range: "6h" });
  });
  it("reopens a remembered detail of the same service", async () => {
    await show("/traces/abc?service=api");
    await screen.findByText("Trace route");
    await act(() => router.navigate({ href: "/summary?service=api" }));
    await screen.findByText("Summary route");
    fireEvent.click(screen.getByRole("tab", { name: "Traces" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/traces/abc"));
  });
  it.each(["/logs", "/traces", "/metrics", "/summary"])(
    "sends %s without a service to the Services page, keeping the window",
    async (path) => {
      await show(`${path}?range=6h&q=timeout`);
      expect(await screen.findByText("Services route")).toBeDefined();
      expect(router.state.location.pathname).toBe("/");
      expect(router.state.location.search).toEqual({ range: "6h" });
    },
  );
  it("opens detail links without a service", async () => {
    await show("/traces/abc");
    expect(await screen.findByText("Trace route")).toBeDefined();
    expect(router.state.location.pathname).toBe("/traces/abc");
  });
  it("leaves modifier-click behavior to Link", async () => {
    await show("/traces/abc?q=checkout");
    const link = await screen.findByRole("link", { name: "otelop" });
    expect(link.getAttribute("href")).toBe("/");
    expect(fireEvent.click(link, { metaKey: true })).toBe(true);
    expect(router.state.location.pathname).toBe("/traces/abc");
  });
  it("does not alter tab bookmarks or the active route during preload", async () => {
    await router.navigate({ to: "/traces/$traceId", params: { traceId: "abc" } });
    await router.preloadRoute({ to: "/logs" });
    expect(router.state.location.pathname).toBe("/traces/abc");
    expect(router.options.context.tabHistory.destinations.logs).toBeUndefined();
  });
  it("closes an oversized trace removed by the backend while preserving its search", async () => {
    await show("/traces/oversized?service=api&q=checkout");
    await screen.findByText("Trace route");
    const onTraceRemoved = vi.mocked(useWebSocket).mock.calls.at(-1)?.[0];
    expect(onTraceRemoved).toBeDefined();
    await act(async () => onTraceRemoved?.("different-trace"));
    expect(router.state.location.pathname).toBe("/traces/oversized");
    await act(async () => onTraceRemoved?.("oversized"));
    await waitFor(() => expect(router.state.location.pathname).toBe("/traces"));
    expect(router.state.location.search.q).toBe("checkout");
  });
});

it.each(["Traces", "Logs", "Metrics", "Summary"])(
  "keeps the current tab visible until the first %s result is ready",
  async (name) => {
    const source = name === "Summary" ? "Logs" : "Summary";
    await show("/" + source.toLowerCase() + "?service=cold");
    await screen.findByRole("tab", { name: source, selected: true });
    let finish!: () => void;
    request.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () =>
            resolve({ traces: { items: [] }, logs: { items: [] }, metrics: { items: [] } });
        }),
    );
    fireEvent.click(screen.getByRole("tab", { name }));
    await waitFor(() => expect(finish).toBeDefined());
    expect(screen.getByRole("tab", { name: source, selected: true })).toBeTruthy();
    await act(async () => finish());
    await screen.findByRole("tab", { name, selected: true });
  },
);

it("lets a later tab win when an earlier list request finishes last", async () => {
  await show("/summary?service=race");
  await screen.findByText("Summary route");
  let finish!: () => void;
  request.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ logs: { items: [], hasNextPage: true } });
      }),
  );
  fireEvent.click(screen.getByRole("tab", { name: "Logs" }));
  await waitFor(() => expect(finish).toBeDefined());
  fireEvent.click(screen.getByRole("tab", { name: "Metrics" }));
  await screen.findByText("Metric route");
  await act(async () => finish());
  expect(screen.getByRole("tab", { name: "Metrics", selected: true })).toBeTruthy();
});
