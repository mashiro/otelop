import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createStore } from "jotai";
import { cleanup, render, screen, within } from "@testing-library/react";
import { createTestRouter } from "@/test/router";
import { queryClient } from "@/lib/query-client";
import { ServiceSummary } from "./service-summary";

const { requestMock } = vi.hoisted(() => ({ requestMock: vi.fn() }));
vi.mock("@/lib/graphql", () => ({ gqlClient: { request: requestMock } }));

let reported: string[] = [];

beforeEach(() => {
  queryClient.clear();
  requestMock.mockReset();
  requestMock.mockImplementation(async (_doc: unknown, vars: Record<string, unknown>) => {
    if (!("serviceName" in vars)) return { metrics: { items: reported.map((name) => ({ name })) } };
    if ("bucketSeconds" in vars) return { metricAggregate: [] };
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
          { groupValues: ["GET", "/api/cart/{id}", "200", ""], count: 2400 },
          { groupValues: ["POST", "/api/orders", "200", ""], count: 1176 },
          { groupValues: ["POST", "/api/orders", "503", "503"], count: 24 },
        ],
      };
    return {
      byStatus: [
        { groupValues: ["200", ""], count: 3576 },
        { groupValues: ["503", "503"], count: 24 },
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
    reported = ["http.server.request.duration", "go.goroutine.count", "custom.metric"];
    await renderSummary("/summary?service=checkout&scope=resource.env%3Aprod");

    const inbound = await screen.findByRole("region", { name: "Inbound" });
    expect(await within(inbound).findByText("1/s")).toBeTruthy();
    expect(within(inbound).getByText("0.7%")).toBeTruthy();
    expect(within(inbound).getByText("118.0ms")).toBeTruthy();

    const orders = (await screen.findByText("/api/orders")).closest("tr")!;
    expect(within(orders).getByText("2%")).toBeTruthy();
    expect(within(orders).getByText("238.0ms")).toBeTruthy();

    expect(screen.getByRole("region", { name: "Runtime" })).toBeTruthy();
    expect(screen.getByText("Goroutines")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Dependencies" })).toBeNull();
    expect(
      screen.getByText(/Not reported by this service: HTTP dependencies, Database dependencies\./),
    ).toBeTruthy();
  });

  it("asks the server with the service scope", async () => {
    reported = ["http.server.request.duration"];
    await renderSummary("/summary?service=checkout&scope=resource.env%3Aprod");
    await screen.findByRole("region", { name: "Inbound" });
    expect(requestMock.mock.calls[0]?.[1]).toMatchObject({
      search: 'service_name:"checkout" resource.env:prod',
    });
    for (const [, vars] of requestMock.mock.calls.slice(1)) {
      expect(vars).toMatchObject({ search: 'service_name:"checkout" resource.env:prod' });
    }
  });

  it("explains the summary when the service reports no standard metrics", async () => {
    reported = ["claude_code.token.usage"];
    await renderSummary("/summary?service=claude-code");
    expect(await screen.findByText("No standard metrics from this service")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open Metrics" }).getAttribute("href")).toContain(
      "/metrics?service=claude-code",
    );
  });
});
