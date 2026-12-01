import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { queryClient } from "@/lib/query-client";
import type { ServiceMapEdge } from "@/lib/service-map";
import { makeSpan, makeTrace } from "@/test/factories";
import { TraceServiceMap } from "./trace-service-map";

const { requestMock } = vi.hoisted(() => ({ requestMock: vi.fn() }));
vi.mock("@/lib/graphql", () => ({ gqlClient: { request: requestMock } }));

const call = (
  source: string,
  target: ServiceMapEdge["target"],
  operation: { name: string; spanService: string; spanKind: string },
  overrides: Partial<ServiceMapEdge> = {},
): ServiceMapEdge => ({
  source,
  target,
  async: false,
  calls: 1,
  errors: 0,
  p95Ms: 2,
  operationCount: 1,
  operations: [{ ...operation, calls: 1, errors: 0, p95Ms: 2 }],
  ...overrides,
});

const trace = makeTrace({
  spanCount: 3,
  spans: [
    makeSpan({ spanId: "late", name: "render", startTime: "2024-01-01T00:00:00.5Z" }),
    makeSpan({ spanId: "root", name: "GET /cart" }),
    makeSpan({ spanId: "db", name: "SELECT", kind: "Client", serviceName: "checkout" }),
  ],
});

const edges = [
  call(
    "frontend",
    { kind: "SERVICE", name: "checkout", attributes: {} },
    { name: "GET /cart", spanService: "frontend", spanKind: "Server" },
    { calls: 2, errors: 1 },
  ),
  call(
    "checkout",
    {
      kind: "ADDRESS",
      name: "pay.example.com",
      attributes: { "server.address": "pay.example.com" },
    },
    { name: "SELECT", spanService: "checkout", spanKind: "Client" },
  ),
  call(
    "orders",
    { kind: "SERVICE", name: "frontend", attributes: {} },
    { name: "process", spanService: "frontend", spanKind: "Consumer" },
    { async: true },
  ),
];

beforeEach(() => {
  queryClient.clear();
  requestMock.mockReset();
  requestMock.mockResolvedValue({ trace: { serviceMap: edges } });
});
afterEach(cleanup);

async function renderMap() {
  const onSelectSpan = vi.fn();
  render(<TraceServiceMap trace={trace} onSelectSpan={onSelectSpan} />);
  const map = await screen.findByRole("group", { name: "Trace service map" });
  return { map, onSelectSpan };
}

describe("TraceServiceMap", () => {
  it("asks for the map of this trace", async () => {
    await renderMap();
    expect(requestMock).toHaveBeenCalledWith(expect.anything(), { traceId: "t1" });
  });

  it("counts each service's spans and the calls between them", async () => {
    const { map } = await renderMap();
    expect(within(map).getByRole("button", { name: "frontend, 2 spans" })).toBeTruthy();
    expect(within(map).getByRole("button", { name: "checkout, 1 span" })).toBeTruthy();
    expect(within(map).getByText("Remote address")).toBeTruthy();
    expect(
      within(map).getByRole("button", { name: "frontend to checkout: ×2 · 1 err" }),
    ).toBeTruthy();
    // A caller reached through a span link has no span here to jump to.
    expect(within(map).getByText("Linked trace")).toBeTruthy();
    expect(within(map).queryByRole("button", { name: /^orders,/ })).toBeNull();
  });

  it("jumps to a service's earliest span from its node", async () => {
    const { map, onSelectSpan } = await renderMap();
    fireEvent.click(within(map).getByRole("button", { name: "frontend, 2 spans" }));
    expect(onSelectSpan).toHaveBeenCalledWith(expect.objectContaining({ spanId: "root" }));
  });

  it("jumps to the span of a call's operation", async () => {
    const { map, onSelectSpan } = await renderMap();
    fireEvent.click(within(map).getByRole("button", { name: /^checkout to pay.example.com/ }));
    fireEvent.click(
      within(screen.getByRole("region", { name: "Selected call" })).getByText("SELECT"),
    );
    expect(onSelectSpan).toHaveBeenCalledWith(expect.objectContaining({ spanId: "db" }));
  });

  it("stays on the map when an operation's span is not loaded", async () => {
    const { map, onSelectSpan } = await renderMap();
    fireEvent.click(within(map).getByRole("button", { name: /^orders to frontend/ }));
    fireEvent.click(
      within(screen.getByRole("region", { name: "Selected call" })).getByText("process"),
    );
    expect(onSelectSpan).not.toHaveBeenCalled();
  });
});
