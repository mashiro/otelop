import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createStore } from "jotai";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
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
    name: "claude-code",
    sdkLanguage: null,
    traceCount: 0,
    logCount: 1500,
    metricCount: 8,
    lastSeen: null,
  },
];

const none = { byStatus: [], overall: [] };

// Mostly gRPC, with a trickle of HTTP health checks.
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

beforeEach(() => {
  queryClient.clear();
  requestMock.mockReset();
  requestMock.mockImplementation(async (_doc: unknown, vars: Record<string, unknown>) => {
    if (!("serviceName" in vars)) return { services };
    if (vars.serviceName === "ledger") return ledgerInbound[vars.name as string] ?? none;
    if (vars.serviceName === "checkout" && vars.name !== "http.server.request.duration")
      return none;
    if (vars.serviceName === "checkout")
      return {
        byStatus: [
          { groupValues: ["200", ""], count: 3564 },
          { groupValues: ["500", "500"], count: 36 },
        ],
        overall: [{ count: 3600, p50: 0.02, p95: 0.118, p99: 0.3 }],
      };
    return none;
  });
});
afterEach(cleanup);

async function renderPage(href = "/") {
  const routing = await createTestRouter(href, createStore());
  render(<ServicesPage />, { wrapper: routing.wrapper });
  return routing;
}

describe("ServicesPage", () => {
  it("summarizes inbound requests per service over the selected window", async () => {
    await renderPage("/");
    const row = (await screen.findByText("checkout")).closest("tr")!;
    // 3,600 requests over the default one-hour window.
    expect(await within(row).findByText("1/s")).toBeTruthy();
    expect(within(row).getByText("1%")).toBeTruthy();
    expect(within(row).getByText("118.0ms")).toBeTruthy();
    expect(within(row).getByText("Go")).toBeTruthy();
  });

  it("heads the telemetry.sdk.language column as SDK, not as a runtime", async () => {
    await renderPage("/");
    await screen.findByText("checkout");
    expect(screen.getByRole("columnheader", { name: "SDK" })).toBeTruthy();
    expect(screen.queryByRole("columnheader", { name: "Runtime" })).toBeNull();
  });

  it("shows the busiest inbound protocol for a service that reports several", async () => {
    await renderPage("/");
    const row = (await screen.findByText("ledger")).closest("tr")!;
    // 7,200 RPC calls over the one-hour window outweigh 36 HTTP requests.
    expect(await within(row).findByText("2/s")).toBeTruthy();
    expect(within(row).getByText("5%")).toBeTruthy();
    expect(within(row).getByText("45.0ms")).toBeTruthy();
  });

  it("shows dashes for a service without inbound metrics", async () => {
    await renderPage("/");
    const row = (await screen.findByText("claude-code")).closest("tr")!;
    expect(within(row).getAllByText("—").length).toBeGreaterThanOrEqual(4);
  });

  it("opens the summary for the clicked service, keeping the window", async () => {
    const { router } = await renderPage("/?range=6h");
    await act(async () => {
      fireEvent.click((await screen.findByText("checkout")).closest("tr")!);
    });
    expect(router.state.location.pathname).toBe("/summary");
    expect(router.state.location.search).toMatchObject({ service: "checkout", range: "6h" });
  });

  it("narrows the list by name", async () => {
    await renderPage("/");
    await screen.findByText("checkout");
    fireEvent.change(screen.getByRole("searchbox", { name: "Search services" }), {
      target: { value: "CLAUDE" },
    });
    expect(screen.queryByText("checkout")).toBeNull();
    expect(screen.getByText("claude-code")).toBeTruthy();
  });

  it("shows the shared empty-matches state when the search finds no service", async () => {
    await renderPage("/");
    await screen.findByText("checkout");
    fireEvent.change(screen.getByRole("searchbox", { name: "Search services" }), {
      target: { value: "nothing-like-this" },
    });
    expect(screen.getByText("No matching services")).toBeTruthy();
    expect(screen.getByText("Try adjusting your search or filters.")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("explains how to send telemetry when nothing is retained", async () => {
    requestMock.mockResolvedValue({ services: [] });
    await renderPage("/");
    expect(await screen.findByText("No services yet")).toBeTruthy();
  });
});
