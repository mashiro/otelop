import { page } from "vite-plus/test/browser";
import { flushSync } from "react-dom";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { render } from "vitest-browser-react/pure";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { createStore, Provider } from "jotai";
import { useWebSocket } from "@/hooks/use-websocket";
import { createAppRouter } from "./router";

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("@/lib/graphql", () => ({ gqlClient: { request } }));
vi.mock("@/hooks/use-initial-load", () => ({
  useInitialLoad: () => {},
  initialLoadOptions: { queryKey: ["router-test-bootstrap"], queryFn: () => ({}) },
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
let router: ReturnType<typeof createAppRouter>; // The root shell is lazy-loaded; keep cold compilation out of each route setup.
beforeAll(async () => {
  await import("./App");
}, 30_000);
beforeEach(async () => {
  request.mockReset().mockResolvedValue({
    trace: null,
    services: [],
    logs: { items: [] },
    traces: { items: [] },
    metrics: { items: [] },
  });
  router = createAppRouter(createMemoryHistory({ initialEntries: ["/"] }), createStore());
  await router.load();
});
async function show(href: string) {
  await router.navigate({ href });
  await render(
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
    await expect.element(page.getByText("Trace route", { exact: true })).toBeInTheDocument();
    expect(router.state.matches.at(-1)?.params).toEqual({ traceId: "abc" });
    await page.getByRole("link", { name: "otelop" }).click();
    await expect.poll(() => router.state.location.href).toBe("/");
    expect(router.state.location.search).toEqual({});
    flushSync(() => router.history.back());
    await expect.poll(() => router.state.location.href).toBe(href);
    expect(router.state.location.search).toMatchObject({
      q: "checkout",
      range: "6h",
      filter: ["service_name:api", "status_code:error"],
    });
    flushSync(() => router.history.forward());
    await expect.poll(() => router.state.location.href).toBe("/");
  });
  it("remembers each tab's destination, including encoded metric params and search", async () => {
    await show("/metrics/api%2Fworker/cpu.usage?service=api&range=24h&q=cpu");
    await expect.element(page.getByText("Metric route", { exact: true })).toBeInTheDocument();
    expect(router.state.matches.at(-1)?.params).toEqual({
      serviceName: "api/worker",
      name: "cpu.usage",
    });
    await page.getByRole("tab", { name: "Logs" }).click();
    await expect.element(page.getByText("Log route", { exact: true })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/logs");
    await page.getByRole("tab", { name: "Metrics" }).click();
    await expect.element(page.getByText("Metric route", { exact: true })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/metrics/api%2Fworker/cpu.usage");
    expect(router.state.location.search).toMatchObject({ q: "cpu", range: "24h" });
  });
  it("shares the event window between traces and logs without sharing their filters", async () => {
    await show("/traces?service=api&range=6h&q=checkout");
    await expect.element(page.getByText("Trace route", { exact: true })).toBeInTheDocument();
    await page.getByRole("tab", { name: "Logs" }).click();
    await expect.element(page.getByText("Log route", { exact: true })).toBeInTheDocument();
    expect(router.state.location.search).toEqual({ service: "api", range: "6h" });
    await router.navigate({ to: ".", search: { service: "api", range: "30m", q: "failed" } });
    await page.getByRole("tab", { name: "Traces" }).click();
    await expect.element(page.getByText("Trace route", { exact: true })).toBeInTheDocument();
    expect(router.state.location.search).toMatchObject({ range: "30m", q: "checkout" });
  });
  it("opens the service summary from its tab with the shared window and scope", async () => {
    await show("/traces?service=api&range=6h&scope=resource.env%3Aprod");
    await expect.element(page.getByText("Trace route", { exact: true })).toBeInTheDocument();
    await page.getByRole("tab", { name: "Summary" }).click();
    await expect.element(page.getByText("Summary route", { exact: true })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/summary");
    expect(router.state.location.search).toMatchObject({
      service: "api",
      range: "6h",
      scope: ["resource.env:prod"],
    });
  });
  it("shows the Services page at the root without service tabs", async () => {
    await show("/");
    await expect.element(page.getByText("Services route", { exact: true })).toBeInTheDocument();
    await expect.element(page.getByRole("tab", { name: "Traces" })).not.toBeInTheDocument();
  });
  it("remembers a span destination when switching tabs", async () => {
    await show("/traces/abc/spans/span1?service=api&q=checkout");
    await expect.element(page.getByText("Trace route", { exact: true })).toBeInTheDocument();
    await page.getByRole("tab", { name: "Logs" }).click();
    await expect.element(page.getByText("Log route", { exact: true })).toBeInTheDocument();
    await page.getByRole("tab", { name: "Traces" }).click();
    await expect.element(page.getByText("Trace route", { exact: true })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/traces/abc/spans/span1");
    expect(router.state.location.search).toMatchObject({ q: "checkout" });
  });
  it("remembers a log destination when switching tabs", async () => {
    await show("/logs/log1?service=api&q=checkout");
    await expect.element(page.getByText("Log route", { exact: true })).toBeInTheDocument();
    await page.getByRole("tab", { name: "Traces" }).click();
    await expect.element(page.getByText("Trace route", { exact: true })).toBeInTheDocument();
    await page.getByRole("tab", { name: "Logs" }).click();
    await expect.element(page.getByText("Log route", { exact: true })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/logs/log1");
    expect(router.state.location.search).toMatchObject({ q: "checkout" });
  });
  it("keeps the shared event window unaffected by metrics searches", async () => {
    await show("/traces?service=api&range=6h&q=checkout");
    await expect.element(page.getByText("Trace route", { exact: true })).toBeInTheDocument();
    await router.navigate({
      to: "/metrics/$serviceName/$name",
      params: { serviceName: "api/worker", name: "cpu.usage" },
      search: { service: "api", range: "24h", q: "cpu" },
    });
    await expect.element(page.getByText("Metric route", { exact: true })).toBeInTheDocument();
    await page.getByRole("tab", { name: "Logs" }).click();
    await expect.element(page.getByText("Log route", { exact: true })).toBeInTheDocument();
    expect(router.state.location.search).toMatchObject({ range: "6h" });
  });
  it("carries the current scope filters into every tab of the service", async () => {
    await show("/logs?service=api&q=timeout");
    await expect.element(page.getByText("Log route", { exact: true })).toBeInTheDocument();
    await router.navigate({
      to: "/traces",
      search: { service: "api", scope: ["resource.env:prod"] },
    });
    await page.getByRole("tab", { name: "Logs" }).click();
    await expect.element(page.getByText("Log route", { exact: true })).toBeInTheDocument();
    expect(router.state.location.search).toMatchObject({
      q: "timeout",
      service: "api",
      scope: ["resource.env:prod"],
    });
    await page.getByRole("tab", { name: "Metrics" }).click();
    await expect.element(page.getByText("Metric route", { exact: true })).toBeInTheDocument();
    expect(router.state.location.search).toMatchObject({
      service: "api",
      scope: ["resource.env:prod"],
    });
  });
  it("returns a tab to its unfiltered list when it was last open under another service", async () => {
    await show("/traces/abc?service=api&range=6h&q=checkout&filter=status_code%3Aerror");
    await expect.element(page.getByText("Trace route", { exact: true })).toBeInTheDocument(); // Through the Services page, which does not pass by the service switcher.
    await flushSync(() => router.navigate({ href: "/" }));
    await flushSync(() => router.navigate({ href: "/summary?service=web&range=6h" }));
    await expect.element(page.getByText("Summary route", { exact: true })).toBeInTheDocument();
    await page.getByRole("tab", { name: "Traces" }).click();
    await expect.element(page.getByText("Trace route", { exact: true })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/traces"); // Tab filters describe the previous service's data; the window carries over.
    expect(router.state.location.search).toEqual({ service: "web", range: "6h" });
  });
  it("reopens a remembered detail of the same service", async () => {
    await show("/traces/abc?service=api");
    await expect.element(page.getByText("Trace route", { exact: true })).toBeInTheDocument();
    await flushSync(() => router.navigate({ href: "/summary?service=api" }));
    await expect.element(page.getByText("Summary route", { exact: true })).toBeInTheDocument();
    await page.getByRole("tab", { name: "Traces" }).click();
    await expect.poll(() => router.state.location.pathname).toBe("/traces/abc");
  });
  it.each(["/logs", "/traces", "/metrics"])("opens %s across all services", async (path) => {
    await show(`${path}?range=6h&q=timeout`);
    expect(router.state.location.pathname).toBe(path);
    expect(router.state.location.search).toEqual({ range: "6h", q: "timeout" });
    await expect.element(page.getByRole("tab", { name: "Summary" })).not.toBeInTheDocument();
  });
  it("sends a summary without a service to the Services page, keeping the window", async () => {
    await show("/summary?range=6h&q=timeout");
    await expect.element(page.getByText("Services route", { exact: true })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/");
    expect(router.state.location.search).toEqual({ range: "6h" });
  });
  it("opens detail links without a service", async () => {
    await show("/traces/abc");
    await expect.element(page.getByText("Trace route", { exact: true })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/traces/abc");
  });
  it("leaves modifier-click behavior to Link", async () => {
    await show("/traces/abc?q=checkout");
    await expect.element(page.getByRole("link", { name: "otelop" })).toBeInTheDocument();
    const link = page.getByRole("link", { name: "otelop" });
    await expect.poll(() => link.element().getAttribute("href")).toBe("/");
    await link.click({ modifiers: ["ControlOrMeta"] });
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
    await expect.element(page.getByText("Trace route", { exact: true })).toBeInTheDocument();
    const onTraceRemoved = vi.mocked(useWebSocket).mock.calls.at(-1)?.[0];
    expect(onTraceRemoved).toBeDefined();
    onTraceRemoved?.("different-trace");
    expect(router.state.location.pathname).toBe("/traces/oversized");
    onTraceRemoved?.("oversized");
    await expect.poll(() => router.state.location.pathname).toBe("/traces");
    expect(router.state.location.search.q).toBe("checkout");
  });
});
it.each(["Traces", "Logs", "Metrics", "Summary"])(
  "keeps the current tab visible until the first %s result is ready",
  async (name) => {
    const source = name === "Summary" ? "Logs" : "Summary";
    await show("/" + source.toLowerCase() + "?service=cold");
    await expect
      .element(page.getByRole("tab", { name: source, selected: true }))
      .toBeInTheDocument();
    let finish!: () => void;
    request.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () =>
            resolve({ traces: { items: [] }, logs: { items: [] }, metrics: { items: [] } });
        }),
    );
    await page.getByRole("tab", { name }).click();
    await expect.poll(() => finish).toBeDefined();
    await expect
      .element(page.getByRole("tab", { name: source, selected: true }))
      .toBeInTheDocument();
    finish();
    await expect.element(page.getByRole("tab", { name, selected: true })).toBeInTheDocument();
  },
);
it("lets a later tab win when an earlier list request finishes last", async () => {
  await show("/summary?service=race");
  await expect.element(page.getByText("Summary route", { exact: true })).toBeInTheDocument();
  let finish!: () => void;
  request.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ logs: { items: [], hasNextPage: true } });
      }),
  );
  await page.getByRole("tab", { name: "Logs" }).click();
  await expect.poll(() => finish).toBeDefined();
  await page.getByRole("tab", { name: "Metrics" }).click();
  await expect.element(page.getByText("Metric route", { exact: true })).toBeInTheDocument();
  finish();
  await expect
    .element(page.getByRole("tab", { name: "Metrics", selected: true }))
    .toBeInTheDocument();
});
