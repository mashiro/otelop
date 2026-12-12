import { page, userEvent } from "vite-plus/test/browser";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createStore } from "jotai";
import { render } from "vitest-browser-react/pure";
import { createTestRouter } from "@/test/router";
import { queryClient } from "@/lib/query-client";
import { ServicesPage } from "./services-page";

const { requestMock } = vi.hoisted(() => ({ requestMock: vi.fn() }));
vi.mock("@/lib/graphql", () => ({ gqlClient: { request: requestMock } }));
const services = [
  {
    name: "checkout",
    sdkLanguage: "go",
    traceCount: 4100,
    logCount: 12,
    metricCount: 38,
    lastSeen: new Date().toISOString(),
  },
  {
    name: "ledger",
    sdkLanguage: "java",
    traceCount: 10,
    logCount: 0,
    metricCount: 20,
    lastSeen: null,
  },
  {
    name: "archive",
    sdkLanguage: "java",
    traceCount: 5,
    logCount: 0,
    metricCount: 12,
    lastSeen: null,
  },
  {
    name: "claude-code",
    sdkLanguage: null,
    traceCount: 0,
    logCount: 1500,
    metricCount: 8,
    lastSeen: null,
  },
];
const none = { byStatus: [], overall: [] }; // Mostly gRPC, with a trickle of HTTP health checks.
const ledgerInbound: Record<string, unknown> = {
  "http.server.request.duration": {
    byStatus: [{ groupValues: [""], count: 36 }],
    overall: [{ count: 36, p50: 0.001, p95: 0.002, p99: 0.003 }],
  },
  "rpc.server.call.duration": {
    byStatus: [
      { groupValues: [""], count: 6840 },
      { groupValues: ["UNAVAILABLE"], count: 360 },
    ],
    overall: [{ count: 7200, p50: 0.01, p95: 0.045, p99: 0.09 }],
  },
};
let reportedMetrics: { serviceName: string; name: string; unit: string }[] = [];
const reports = (serviceName: string, name: string, unit = "s") => ({ serviceName, name, unit }); // Before the rename: milliseconds, and a status code in place of error.type.
const archiveInbound = {
  byStatus: [
    { groupValues: ["0"], count: 1620 },
    { groupValues: ["5"], count: 90 },
    { groupValues: ["14"], count: 90 },
  ],
  overall: [{ count: 1800, p50: 8, p95: 64, p99: 120 }],
};
beforeEach(() => {
  queryClient.clear();
  reportedMetrics = [
    reports("checkout", "http.server.request.duration"),
    reports("ledger", "http.server.request.duration"),
    reports("ledger", "rpc.server.call.duration"),
    reports("archive", "rpc.server.duration", "ms"),
  ];
  requestMock.mockReset();
  requestMock.mockImplementation((_doc: unknown, vars: Record<string, unknown>) => {
    // The services list and the reported-metrics list share this shape.
    if (!("serviceName" in vars)) {
      // Two metrics per page, so the list has to follow the cursor.
      const start = Number(vars.after ?? 0);
      const end = start + 2;
      return {
        services,
        signalCounts: { traceCount: 4108, metricCount: 78, logCount: 1512 },
        metrics: {
          items: reportedMetrics.slice(start, end),
          hasNextPage: end < reportedMetrics.length,
          endCursor: String(end),
        },
      };
    }
    if (vars.serviceName === "ledger") return ledgerInbound[vars.name as string] ?? none;
    if (vars.serviceName === "archive" && vars.name === "rpc.server.duration")
      return archiveInbound;
    if (vars.serviceName === "checkout" && vars.name !== "http.server.request.duration")
      return none;
    if (vars.serviceName === "checkout")
      return {
        byStatus: [
          { groupValues: [""], count: 3564 },
          { groupValues: ["500"], count: 36 },
        ],
        overall: [{ count: 3600, p50: 0.02, p95: 0.118, p99: 0.3 }],
      };
    return none;
  });
});
async function renderPage(href = "/") {
  const routing = await createTestRouter(href, createStore());
  await render(<ServicesPage />, { wrapper: routing.wrapper });
  return routing;
}
describe("ServicesPage", () => {
  it("opens all services from the first row with distinct counts and the current window", async () => {
    const { router } = await renderPage("/?range=6h");
    const row = page.getByRole("row").nth(1);
    await expect.element(row.getByRole("cell", { name: "All services" })).toBeInTheDocument();
    expect(
      row
        .getByRole("cell")
        .elements()
        .map((cell) => cell.textContent),
    ).toEqual(["All services", "—", "—", "—", "—", expect.stringContaining("4108"), "—"]);
    await expect.element(row.getByText("4108")).toBeInTheDocument();
    await expect.element(row.getByText("78")).toBeInTheDocument();
    await expect.element(row.getByText("1512")).toBeInTheDocument();
    await row.click();
    expect(router.state.location.pathname).toBe("/traces");
    expect(router.state.location.search).toEqual({ range: "6h" });
  });
  it("summarizes inbound requests per service over the selected window", async () => {
    await renderPage("/");
    await expect.element(page.getByText("checkout", { exact: true })).toBeInTheDocument();
    const row = page
      .getByRole("row")
      .filter({ has: page.getByRole("cell", { name: "checkout", exact: true }) }); // 3,600 requests over the default one-hour window.
    await expect.element(row.getByText("1/s", { exact: true })).toBeInTheDocument();
    await expect.element(row.getByText("1%", { exact: true })).toBeInTheDocument();
    await expect.element(row.getByText("118.0ms", { exact: true })).toBeInTheDocument();
    await expect.element(row.getByText("Go", { exact: true })).toBeInTheDocument();
  });
  it("heads the telemetry.sdk.language column as SDK, not as a runtime", async () => {
    await renderPage("/");
    await expect.element(page.getByText("checkout", { exact: true })).toBeInTheDocument();
    await expect.element(page.getByRole("columnheader", { name: "SDK" })).toBeInTheDocument();
    await expect
      .element(page.getByRole("columnheader", { name: "Runtime" }))
      .not.toBeInTheDocument();
  });
  it("shows the busiest inbound protocol for a service that reports several", async () => {
    await renderPage("/");
    await expect.element(page.getByText("ledger", { exact: true })).toBeInTheDocument();
    const row = page
      .getByRole("row")
      .filter({ has: page.getByRole("cell", { name: "ledger", exact: true }) }); // 7,200 RPC calls over the one-hour window outweigh 36 HTTP requests.
    await expect.element(row.getByText("2/s", { exact: true })).toBeInTheDocument();
    await expect.element(row.getByText("5%", { exact: true })).toBeInTheDocument();
    await expect.element(row.getByText("45.0ms", { exact: true })).toBeInTheDocument();
  });
  it("reads a metric under its earlier name when the service reports only that", async () => {
    await renderPage("/");
    await expect.element(page.getByText("archive", { exact: true })).toBeInTheDocument();
    const row = page
      .getByRole("row")
      .filter({ has: page.getByRole("cell", { name: "archive", exact: true }) }); // 1,800 calls over the hour; of the non-OK codes only UNAVAILABLE is the
    // server's failure, and 64 is milliseconds.
    await expect.element(row.getByText("0.5/s", { exact: true })).toBeInTheDocument();
    await expect.element(row.getByText("5%", { exact: true })).toBeInTheDocument();
    await expect.element(row.getByText("64.0ms", { exact: true })).toBeInTheDocument();
  });
  it("reads every page of reported metrics", async () => {
    await renderPage("/"); // archive's metric sits on the second page.
    await expect.element(page.getByText("archive", { exact: true })).toBeInTheDocument();
    const row = page
      .getByRole("row")
      .filter({ has: page.getByRole("cell", { name: "archive", exact: true }) });
    await expect.element(row.getByText("0.5/s", { exact: true })).toBeInTheDocument();
    const cursors = requestMock.mock.calls
      .map(([, vars]) => vars as Record<string, unknown>)
      .filter((vars) => "after" in vars)
      .map((vars) => vars.after);
    expect(cursors).toEqual([null, "2"]);
  });
  it("says so when the inbound figures cannot be loaded", async () => {
    const answer = requestMock.getMockImplementation()!;
    requestMock.mockImplementation((doc: unknown, vars: Record<string, unknown>) => {
      if ("after" in vars) throw new Error("offline");
      return answer(doc, vars);
    });
    await renderPage("/");
    await expect.element(page.getByText("checkout", { exact: true })).toBeInTheDocument();
    await expect.element(page.getByRole("alert")).toBeInTheDocument();
    await expect
      .poll(() => page.getByRole("alert").element().textContent)
      .toContain("Could not load inbound figures.");
  });
  it("asks only for the inbound metrics a service reports", async () => {
    await renderPage("/");
    await expect.element(page.getByText("checkout", { exact: true })).toBeInTheDocument();
    const row = page
      .getByRole("row")
      .filter({ has: page.getByRole("cell", { name: "checkout", exact: true }) });
    await expect.element(row.getByText("1/s", { exact: true })).toBeInTheDocument();
    const asked = requestMock.mock.calls
      .map(([, vars]) => vars as Record<string, unknown>)
      .filter((vars) => "serviceName" in vars)
      .map((vars) => `${String(vars.serviceName)} ${String(vars.name)}`)
      .sort();
    expect(asked).toEqual([
      "archive rpc.server.duration",
      "checkout http.server.request.duration",
      "ledger http.server.request.duration",
      "ledger rpc.server.call.duration",
    ]);
  });
  it("shows dashes for a service without inbound metrics", async () => {
    await renderPage("/");
    await expect.element(page.getByText("claude-code", { exact: true })).toBeInTheDocument();
    const row = page
      .getByRole("row")
      .filter({ has: page.getByRole("cell", { name: "claude-code", exact: true }) });
    await expect
      .poll(() => row.getByText("—", { exact: true }).elements().length)
      .toBeGreaterThanOrEqual(4);
  });
  it("opens the summary for the clicked service, keeping the window", async () => {
    const { router } = await renderPage("/?range=6h");
    await expect.element(page.getByText("checkout", { exact: true })).toBeInTheDocument();
    await userEvent.click(
      page
        .getByRole("row")
        .filter({ has: page.getByRole("cell", { name: "checkout", exact: true }) }),
    );
    expect(router.state.location.pathname).toBe("/summary");
    expect(router.state.location.search).toMatchObject({ service: "checkout", range: "6h" });
  });
  it("narrows the list by name", async () => {
    await renderPage("/");
    await expect.element(page.getByText("checkout", { exact: true })).toBeInTheDocument();
    await page.getByRole("searchbox", { name: "Search services" }).fill("CLAUDE");
    await expect.element(page.getByText("checkout", { exact: true })).not.toBeInTheDocument();
    await expect.element(page.getByText("claude-code", { exact: true })).toBeInTheDocument();
    await expect.element(page.getByText("All services")).not.toBeInTheDocument();
  });
  it("shows the shared empty-matches state when the search finds no service", async () => {
    await renderPage("/");
    await expect.element(page.getByText("checkout", { exact: true })).toBeInTheDocument();
    await page.getByRole("searchbox", { name: "Search services" }).fill("nothing-like-this");
    await expect
      .element(page.getByText("No matching services", { exact: true }))
      .toBeInTheDocument();
    await expect
      .element(page.getByText("Try adjusting your search or filters.", { exact: true }))
      .toBeInTheDocument();
    await expect.element(page.getByRole("table")).not.toBeInTheDocument();
  });
  it("explains how to send telemetry when nothing is retained", async () => {
    requestMock.mockResolvedValue({ services: [] });
    await renderPage("/");
    await expect.element(page.getByText("No services yet", { exact: true })).toBeInTheDocument();
  });
});
