import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createStore } from "jotai";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createTestRouter } from "@/test/router";
import { queryClient } from "@/lib/query-client";
import { ServiceSummary } from "./service-summary";

const { requestMock } = vi.hoisted(() => ({ requestMock: vi.fn() }));
vi.mock("@/lib/graphql", () => ({ gqlClient: { request: requestMock } }));

let reported: string[] = [];
let units: Record<string, string> = {};
// Decides which requests fail; reset to none before each test.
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
  requestMock.mockImplementation(async (_doc: unknown, vars: Record<string, unknown>) => {
    if (failing(vars)) throw new Error("offline");
    if (!("serviceName" in vars))
      return {
        metrics: {
          items: reported.map((name) => ({ name, unit: units[name] ?? "s" })),
        },
      };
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
afterEach(cleanup);

async function renderSummary(href: string) {
  const routing = await createTestRouter(href, createStore());
  render(<ServiceSummary />, { wrapper: routing.wrapper });
  return routing;
}

describe("ServiceSummary", () => {
  it("builds inbound, endpoints, and runtime sections from reported metrics", async () => {
    reported = ["http.server.request.duration", "go.memory.used", "custom.metric"];
    await renderSummary("/summary?service=checkout&scope=resource.env%3Aprod");

    const inbound = await screen.findByRole("region", { name: "Inbound · HTTP" });
    expect(await within(inbound).findByText("1/s")).toBeTruthy();
    expect(within(inbound).getByText("0.7%")).toBeTruthy();
    expect(within(inbound).getAllByText("118.0ms").length).toBeGreaterThan(0);
    const legend = within(inbound).getByRole("list", { name: "Latency over the window" });
    expect(within(legend).getByText("30.0ms")).toBeTruthy();
    expect(within(legend).getByText("300.0ms")).toBeTruthy();

    const orders = (await screen.findByText("/api/orders")).closest("tr")!;
    expect(within(orders).getByText("2%")).toBeTruthy();
    expect(within(orders).getByText("238.0ms")).toBeTruthy();

    expect(screen.getByRole("region", { name: "Runtime" })).toBeTruthy();
    expect(screen.getByText("Go memory")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Dependencies" })).toBeNull();
    expect(screen.getByText(/Not reported by this service: Dependencies\./)).toBeTruthy();
  });

  it("opens the traces of an endpoint from its row", async () => {
    reported = ["http.server.request.duration"];
    const { router } = await renderSummary("/summary?service=checkout&range=6h");
    const orders = (await screen.findByText("/api/orders")).closest("tr")!;
    await act(async () => {
      fireEvent.click(orders);
    });
    expect(router.state.location.pathname).toBe("/traces");
    expect(router.state.location.search).toMatchObject({
      service: "checkout",
      range: "6h",
      // Spans need not carry http.route; url.path is required on server spans.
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
    await screen.findByRole("region", { name: "Runtime" });
    for (const metric of [
      "http.server.request.duration",
      "http.client.request.duration",
      "go.memory.used",
    ]) {
      expect(
        screen.getByRole("link", { name: `Open ${metric} in Metrics` }).getAttribute("href"),
      ).toContain(`/metrics/checkout/${metric}`);
    }
  });

  it("fills a section from the metric's earlier name, in seconds and by status code", async () => {
    reported = ["rpc.server.duration"];
    units = { "rpc.server.duration": "ms" };
    await renderSummary("/summary?service=checkout");
    const inbound = await screen.findByRole("region", { name: "Inbound · RPC" });
    expect(within(inbound).getByText("rpc.server.duration")).toBeTruthy();
    expect(within(inbound).getByText("server-side gRPC status")).toBeTruthy();
    // 10 of 200 calls ended UNAVAILABLE; NOT_FOUND is the caller's mistake.
    expect(await within(inbound).findByText("5%")).toBeTruthy();
    expect(within(inbound).getAllByText("64.0ms").length).toBeGreaterThan(0);

    const row = (await screen.findByText("ledger.v1.Ledger/Post")).closest("tr")!;
    expect(within(row).getByText("5%")).toBeTruthy();
    expect(within(row).getByText("64.0ms")).toBeTruthy();
    expect(within(row).getByText("120.0ms")).toBeTruthy();
  });

  it("lists dependencies by peer, failing calls by error.type", async () => {
    reported = ["http.client.request.duration", "db.client.operation.duration"];
    await renderSummary("/summary?service=checkout");
    await screen.findByRole("region", { name: "Dependencies" });

    const http = (await screen.findByText("payments.example.com")).closest("tr")!;
    expect(within(http).getByText("4%")).toBeTruthy();
    expect(within(http).getByText("420.0ms")).toBeTruthy();

    const db = (await screen.findByText("postgresql · orders")).closest("tr")!;
    expect(within(db).getByText("2%")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Inbound · HTTP" })).toBeNull();
  });

  it("draws the connection pool against its limit in the database section", async () => {
    reported = [
      "db.client.operation.duration",
      "db.client.connection.count",
      "db.client.connection.limit",
    ];
    await renderSummary("/summary?service=checkout");
    const database = await screen.findByRole("region", { name: "Database" });
    expect(within(database).getByText("Connections in use")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Runtime" })).toBeNull();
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
    const runtime = await screen.findByRole("region", { name: "Runtime" });
    expect(await within(runtime).findByText("32.0 MB")).toBeTruthy();
    expect(await within(runtime).findByText("of 1.00 GB")).toBeTruthy();
  });

  it("asks the server with the service scope", async () => {
    reported = ["http.server.request.duration"];
    await renderSummary("/summary?service=checkout&scope=resource.env%3Aprod");
    await screen.findByRole("region", { name: "Inbound · HTTP" });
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
    const runtime = await screen.findByRole("region", { name: "Runtime" });
    const alert = await within(runtime).findByRole("alert");
    expect(alert.textContent).toContain("Could not load.");
    expect(within(runtime).queryByLabelText(/loading$/)).toBeNull();

    failing = () => false;
    fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
    expect(await within(runtime).findByText("32.0 MB")).toBeTruthy();
    expect(within(runtime).queryByRole("alert")).toBeNull();
  });

  it("tells a breakdown that failed to load from an empty one, and retries it", async () => {
    reported = ["http.client.request.duration"];
    failing = (vars) => "groupBy" in vars && !("bucketSeconds" in vars);
    await renderSummary("/summary?service=checkout");
    const http = await screen.findByRole("region", { name: "HTTP" });
    const alert = await within(http).findByRole("alert");
    expect(alert.textContent).toContain("Could not load http.");
    const header = within(http).getByRole("columnheader", { name: "Calls" });

    failing = () => false;
    fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
    expect(await within(http).findByText("payments.example.com")).toBeTruthy();
    expect(within(http).getByRole("columnheader", { name: "Calls" })).toBe(header);
  });

  it("fails an inbound card when its figure cannot be loaded", async () => {
    reported = ["http.server.request.duration"];
    failing = (vars) => "errorGroupBy" in vars && !("groupBy" in vars);
    await renderSummary("/summary?service=checkout");
    const inbound = await screen.findByRole("region", { name: "Inbound · HTTP" });
    expect((await within(inbound).findAllByRole("alert")).length).toBe(3);

    failing = () => false;
    fireEvent.click(within(inbound).getAllByRole("button", { name: "Retry" })[0]);
    expect((await within(inbound).findAllByText("118.0ms")).length).toBeGreaterThan(0);
    expect(within(inbound).queryByRole("alert")).toBeNull();
  });

  it("offers a retry when the reported metrics cannot be loaded", async () => {
    requestMock.mockRejectedValue(new Error("offline"));
    await renderSummary("/summary?service=checkout");
    expect((await screen.findByRole("alert")).textContent).toContain("Could not load the summary.");
  });

  it("explains the summary when the service reports no standard metrics", async () => {
    reported = ["claude_code.token.usage"];
    await renderSummary("/summary?service=claude-code");
    expect(await screen.findByText("No standard metrics from this service")).toBeTruthy();
    expect(
      screen.getByText(/View this service’s signals in the Traces, Metrics, and Logs tabs\./),
    ).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Open Metrics" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Open Logs" })).toBeNull();
  });
});
