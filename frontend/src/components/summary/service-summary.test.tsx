import { page, userEvent } from "vite-plus/test/browser";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createStore } from "jotai";
import { render } from "vitest-browser-react/pure";
import { createTestRouter } from "@/test/router";
import { queryClient } from "@/lib/query-client";
import { ServiceSummary } from "./service-summary";

const { requestMock } = vi.hoisted(() => ({ requestMock: vi.fn() }));
vi.mock("@/lib/graphql", () => ({ gqlClient: { request: requestMock } }));
let reported: string[] = [];
let units: Record<string, string> = {}; // Decides which requests fail; reset to none before each test.
let failing: (vars: Record<string, unknown>) => boolean = () => false;
let aggregates: Record<string, unknown[]> = {};
const level = (value: number) => [
  { groupValues: [], points: [{ timestamp: new Date().toISOString(), value }] },
];
beforeEach(() => {
  queryClient.clear();
  aggregates = {};
  units = {};
  failing = () => false;
  requestMock.mockReset();
  requestMock.mockImplementation((_doc: unknown, vars: Record<string, unknown>) => {
    if (failing(vars)) throw new Error("offline");
    if (!("serviceName" in vars))
      return { metrics: { items: reported.map((name) => ({ name, unit: units[name] ?? "s" })) } };
    if ("bucketSeconds" in vars) return { metricAggregate: aggregates[vars.name as string] ?? [] };
    if ("groupBy" in vars && vars.name === "http.client.request.duration")
      return {
        latency: [
          { groupValues: ["payments.example.com"], count: 100, p50: 0.1, p95: 0.42, p99: 0.9 },
        ],
        errors: [
          { groupValues: ["payments.example.com", ""], count: 96 },
          { groupValues: ["payments.example.com", "404"], count: 4 },
        ],
      };
    if ("groupBy" in vars && vars.name === "rpc.server.duration")
      return {
        latency: [
          { groupValues: ["ledger.v1.Ledger", "Post"], count: 200, p50: 8, p95: 64, p99: 120 },
        ],
        errors: [
          { groupValues: ["ledger.v1.Ledger", "Post", "0"], count: 180 },
          { groupValues: ["ledger.v1.Ledger", "Post", "5"], count: 10 },
          { groupValues: ["ledger.v1.Ledger", "Post", "14"], count: 10 },
        ],
      };
    if (vars.name === "rpc.server.duration")
      return {
        byStatus: [
          { groupValues: ["0"], count: 180 },
          { groupValues: ["5"], count: 10 },
          { groupValues: ["14"], count: 10 },
        ],
        overall: [{ count: 200, p50: 8, p95: 64, p99: 120 }],
      };
    if ("groupBy" in vars && vars.name === "db.client.operation.duration")
      return {
        latency: [
          { groupValues: ["postgresql", "orders"], count: 50, p50: 0.002, p95: 0.009, p99: 0.02 },
        ],
        errors: [
          { groupValues: ["postgresql", "orders", ""], count: 49 },
          { groupValues: ["postgresql", "orders", "timeout"], count: 1 },
        ],
      };
    if ("groupBy" in vars)
      return {
        latency: [
          {
            groupValues: ["GET", "/api/cart/{id}"],
            count: 2400,
            p50: 0.018,
            p95: 0.064,
            p99: 0.14,
          },
          { groupValues: ["POST", "/api/orders"], count: 1200, p50: 0.072, p95: 0.238, p99: 0.512 },
        ],
        errors: [
          { groupValues: ["GET", "/api/cart/{id}", ""], count: 2400 },
          { groupValues: ["POST", "/api/orders", ""], count: 1176 },
          { groupValues: ["POST", "/api/orders", "503"], count: 24 },
        ],
      };
    return {
      byStatus: [
        { groupValues: [""], count: 3576 },
        { groupValues: ["503"], count: 24 },
      ],
      overall: [{ count: 3600, p50: 0.03, p95: 0.118, p99: 0.3 }],
    };
  });
});
async function renderSummary(href: string) {
  const routing = await createTestRouter(href, createStore());
  await render(<ServiceSummary />, { wrapper: routing.wrapper });
  return routing;
}
describe("ServiceSummary", () => {
  it("builds inbound, endpoints, and runtime sections from reported metrics", async () => {
    reported = ["http.server.request.duration", "go.memory.used", "custom.metric"];
    await renderSummary("/summary?service=checkout&scope=resource.env%3Aprod");
    await expect.element(page.getByRole("region", { name: "Inbound · HTTP" })).toBeInTheDocument();
    const inbound = page.getByRole("region", { name: "Inbound · HTTP" });
    await expect.element(inbound.getByText("1/s", { exact: true })).toBeInTheDocument();
    await expect.element(inbound.getByText("0.7%", { exact: true })).toBeInTheDocument();
    await expect
      .poll(() => inbound.getByText("118.0ms", { exact: true }).elements().length)
      .toBeGreaterThan(0);
    const legend = inbound.getByRole("list", { name: "Latency over the window" });
    await expect.element(legend.getByText("30.0ms", { exact: true })).toBeInTheDocument();
    await expect.element(legend.getByText("300.0ms", { exact: true })).toBeInTheDocument();
    await expect.element(page.getByText("/api/orders", { exact: true })).toBeInTheDocument();
    const orders = page.getByText("/api/orders", { exact: true }).element().closest("tr")!;
    await expect
      .element(page.elementLocator(orders).getByText("2%", { exact: true }))
      .toBeInTheDocument();
    await expect
      .element(page.elementLocator(orders).getByText("238.0ms", { exact: true }))
      .toBeInTheDocument();
    await expect.element(page.getByRole("region", { name: "Runtime" })).toBeInTheDocument();
    await expect.element(page.getByText("Go memory", { exact: true })).toBeInTheDocument();
    await expect
      .element(page.getByRole("region", { name: "Dependencies" }))
      .not.toBeInTheDocument();
    await expect
      .element(page.getByText(/Not reported by this service: Dependencies\./, { exact: true }))
      .toBeInTheDocument();
  });
  it("opens the traces of an endpoint from its row", async () => {
    reported = ["http.server.request.duration"];
    const { router } = await renderSummary("/summary?service=checkout&range=6h");
    await expect.element(page.getByText("/api/orders", { exact: true })).toBeInTheDocument();
    const orders = page.getByText("/api/orders", { exact: true }).element().closest("tr")!;
    await userEvent.click(orders);
    expect(router.state.location.pathname).toBe("/traces");
    expect(router.state.location.search).toMatchObject({
      service: "checkout",
      range: "6h", // Spans need not carry http.route; url.path is required on server spans.
      filter: [
        'kind:"Server"',
        'attributes.http.request.method:"POST"',
        'attributes.url.path:"/api/orders"',
      ],
    });
  });
  it("links every section to its metric", async () => {
    reported = ["http.server.request.duration", "http.client.request.duration", "go.memory.used"];
    await renderSummary("/summary?service=checkout");
    await expect.element(page.getByRole("region", { name: "Runtime" })).toBeInTheDocument();
    for (const metric of [
      "http.server.request.duration",
      "http.client.request.duration",
      "go.memory.used",
    ]) {
      await expect
        .poll(() =>
          page
            .getByRole("link", { name: `Open ${metric} in Metrics` })
            .element()
            .getAttribute("href"),
        )
        .toContain(`/metrics/checkout/${metric}`);
    }
  });
  it("fills a section from the metric's earlier name, in seconds and by status code", async () => {
    reported = ["rpc.server.duration"];
    units = { "rpc.server.duration": "ms" };
    await renderSummary("/summary?service=checkout");
    await expect.element(page.getByRole("region", { name: "Inbound · RPC" })).toBeInTheDocument();
    const inbound = page.getByRole("region", { name: "Inbound · RPC" });
    await expect
      .element(inbound.getByText("rpc.server.duration", { exact: true }))
      .toBeInTheDocument();
    await expect
      .element(inbound.getByText("server-side gRPC status", { exact: true }))
      .toBeInTheDocument(); // 10 of 200 calls ended UNAVAILABLE; NOT_FOUND is the caller's mistake.
    await expect.element(inbound.getByText("5%", { exact: true })).toBeInTheDocument();
    await expect
      .poll(() => inbound.getByText("64.0ms", { exact: true }).elements().length)
      .toBeGreaterThan(0);
    await expect
      .element(page.getByText("ledger.v1.Ledger/Post", { exact: true }))
      .toBeInTheDocument();
    const row = page.getByText("ledger.v1.Ledger/Post", { exact: true }).element().closest("tr")!;
    await expect
      .element(page.elementLocator(row).getByText("5%", { exact: true }))
      .toBeInTheDocument();
    await expect
      .element(page.elementLocator(row).getByText("64.0ms", { exact: true }))
      .toBeInTheDocument();
    await expect
      .element(page.elementLocator(row).getByText("120.0ms", { exact: true }))
      .toBeInTheDocument();
  });
  it("lists dependencies by peer, failing calls by error.type", async () => {
    reported = ["http.client.request.duration", "db.client.operation.duration"];
    await renderSummary("/summary?service=checkout");
    await expect.element(page.getByRole("region", { name: "Dependencies" })).toBeInTheDocument();
    await expect
      .element(page.getByText("payments.example.com", { exact: true }))
      .toBeInTheDocument();
    const http = page.getByText("payments.example.com", { exact: true }).element().closest("tr")!;
    await expect
      .element(page.elementLocator(http).getByText("4%", { exact: true }))
      .toBeInTheDocument();
    await expect
      .element(page.elementLocator(http).getByText("420.0ms", { exact: true }))
      .toBeInTheDocument();
    await expect
      .element(page.getByText("postgresql · orders", { exact: true }))
      .toBeInTheDocument();
    const db = page.getByText("postgresql · orders", { exact: true }).element().closest("tr")!;
    await expect
      .element(page.elementLocator(db).getByText("2%", { exact: true }))
      .toBeInTheDocument();
    await expect
      .element(page.getByRole("region", { name: "Inbound · HTTP" }))
      .not.toBeInTheDocument();
  });
  it("draws the connection pool against its limit in the database section", async () => {
    reported = [
      "db.client.operation.duration",
      "db.client.connection.count",
      "db.client.connection.limit",
    ];
    await renderSummary("/summary?service=checkout");
    await expect.element(page.getByRole("region", { name: "Database" })).toBeInTheDocument();
    const database = page.getByRole("region", { name: "Database" });
    await expect
      .element(database.getByText("Connections in use", { exact: true }))
      .toBeInTheDocument();
    await expect.element(page.getByRole("region", { name: "Runtime" })).not.toBeInTheDocument();
    const asked = requestMock.mock.calls.map(([, vars]) => vars);
    expect(asked).toContainEqual(
      expect.objectContaining({
        name: "db.client.connection.count",
        groupBy: ["db.client.connection.state"],
      }),
    );
    expect(asked).toContainEqual(
      expect.objectContaining({ name: "db.client.connection.limit", groupBy: [] }),
    );
  });
  it("states the limit beside the latest usage", async () => {
    reported = ["go.memory.used", "go.memory.limit"];
    aggregates = { "go.memory.used": level(32e6), "go.memory.limit": level(1e9) };
    await renderSummary("/summary?service=checkout");
    await expect.element(page.getByRole("region", { name: "Runtime" })).toBeInTheDocument();
    const runtime = page.getByRole("region", { name: "Runtime" });
    await expect.element(runtime.getByText("32.0 MB", { exact: true })).toBeInTheDocument();
    await expect.element(runtime.getByText("of 1.00 GB", { exact: true })).toBeInTheDocument();
  });
  it("asks the server with the service scope", async () => {
    reported = ["http.server.request.duration"];
    await renderSummary("/summary?service=checkout&scope=resource.env%3Aprod");
    await expect.element(page.getByRole("region", { name: "Inbound · HTTP" })).toBeInTheDocument();
    expect(requestMock.mock.calls[0]?.[1]).toMatchObject({
      search: 'service_name:"checkout" resource.env:prod',
    });
    for (const [, vars] of requestMock.mock.calls.slice(1)) {
      expect(vars).toMatchObject({ search: 'service_name:"checkout" resource.env:prod' });
    }
  });
  it("tells a chart that failed to load from one still loading, and retries it", async () => {
    reported = ["go.memory.used"];
    aggregates = { "go.memory.used": level(32e6) };
    failing = (vars) => "bucketSeconds" in vars;
    await renderSummary("/summary?service=checkout");
    await expect.element(page.getByRole("region", { name: "Runtime" })).toBeInTheDocument();
    const runtime = page.getByRole("region", { name: "Runtime" });
    await expect.element(runtime.getByRole("alert")).toBeInTheDocument();
    const alert = runtime.getByRole("alert");
    await expect.poll(() => alert.element().textContent).toContain("Could not load.");
    await expect
      .element(runtime.getByLabelText(/loading$/, { exact: true }))
      .not.toBeInTheDocument();
    failing = () => false;
    await alert.getByRole("button", { name: "Retry" }).click();
    await expect.element(runtime.getByText("32.0 MB", { exact: true })).toBeInTheDocument();
    await expect.element(runtime.getByRole("alert")).not.toBeInTheDocument();
  });
  it("tells a breakdown that failed to load from an empty one, and retries it", async () => {
    reported = ["http.client.request.duration"];
    failing = (vars) => "groupBy" in vars && !("bucketSeconds" in vars);
    await renderSummary("/summary?service=checkout");
    await expect.element(page.getByRole("region", { name: "HTTP" })).toBeInTheDocument();
    const http = page.getByRole("region", { name: "HTTP" });
    await expect.element(http.getByRole("alert")).toBeInTheDocument();
    const alert = http.getByRole("alert");
    await expect.poll(() => alert.element().textContent).toContain("Could not load http.");
    const header = http.getByRole("columnheader", { name: "Calls" }).element();
    failing = () => false;
    await alert.getByRole("button", { name: "Retry" }).click();
    await expect
      .element(http.getByText("payments.example.com", { exact: true }))
      .toBeInTheDocument();
    await expect
      .poll(() => http.getByRole("columnheader", { name: "Calls" }).element())
      .toBe(header);
  });
  it("fails an inbound card when its figure cannot be loaded", async () => {
    reported = ["http.server.request.duration"];
    failing = (vars) => "errorGroupBy" in vars && !("groupBy" in vars);
    await renderSummary("/summary?service=checkout");
    await expect.element(page.getByRole("region", { name: "Inbound · HTTP" })).toBeInTheDocument();
    const inbound = page.getByRole("region", { name: "Inbound · HTTP" });
    await expect.poll(() => inbound.getByRole("alert").elements().length).toBe(3);
    failing = () => false;
    await userEvent.click(inbound.getByRole("button", { name: "Retry" }).elements()[0]);
    await expect
      .poll(() => inbound.getByText("118.0ms", { exact: true }).elements().length)
      .toBeGreaterThan(0);
    await expect.element(inbound.getByRole("alert")).not.toBeInTheDocument();
  });
  it("offers a retry when the reported metrics cannot be loaded", async () => {
    requestMock.mockRejectedValue(new Error("offline"));
    await renderSummary("/summary?service=checkout");
    await expect.element(page.getByRole("alert")).toBeInTheDocument();
    await expect
      .poll(() => page.getByRole("alert").element().textContent)
      .toContain("Could not load the summary.");
  });
  it("explains the summary when the service reports no standard metrics", async () => {
    reported = ["claude_code.token.usage"];
    await renderSummary("/summary?service=claude-code");
    await expect
      .element(page.getByText("No standard metrics from this service", { exact: true }))
      .toBeVisible();
    await expect
      .element(
        page.getByText(/View this service’s signals in the Traces, Metrics, and Logs tabs\./),
      )
      .toBeVisible();
    await expect.element(page.getByRole("link", { name: "Open Metrics" })).not.toBeInTheDocument();
    await expect.element(page.getByRole("link", { name: "Open Logs" })).not.toBeInTheDocument();
  });
});
