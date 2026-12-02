import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { queryClient } from "@/lib/query-client";
import type { ServiceMapEdge } from "@/lib/service-map";
import { makeServiceMapEdge, makeServiceMapOperation, makeSpan, makeTrace } from "@/test/factories";
import { TraceServiceMap } from "./trace-service-map";

const { requestMock } = vi.hoisted(() => ({ requestMock: vi.fn() }));
vi.mock("@/lib/graphql", () => ({ gqlClient: { request: requestMock } }));

const call = (
  source: string,
  target: ServiceMapEdge["target"],
  operation: { name: string; spanService: string; spanKind: string },
  overrides: Partial<ServiceMapEdge> = {},
) =>
  makeServiceMapEdge(source, target, {
    operations: [makeServiceMapOperation(operation)],
    ...overrides,
  });

const trace = makeTrace({
  spanCount: 3,
  spans: [
    makeSpan({ spanId: "late", name: "render", startTime: "2024-01-01T00:00:00.5Z" }),
    makeSpan({ spanId: "root", name: "GET /cart" }),
    makeSpan({
      spanId: "db",
      name: "SELECT",
      kind: "Client",
      serviceName: "checkout",
      attributes: { "server.address": "pay.example.com" },
    }),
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
  render(<TraceServiceMap trace={trace} live={false} onSelectSpan={onSelectSpan} />);
  const map = await screen.findByRole("group", { name: "Trace service map" });
  return { map, onSelectSpan };
}

describe("TraceServiceMap", () => {
  it("opens the span of the selected call, not another call's of the same name", async () => {
    const twice = makeTrace({
      spanCount: 5,
      spans: [
        makeSpan({ spanId: "root", name: "GET /", serviceName: "a" }),
        makeSpan({
          spanId: "to-b",
          parentSpanId: "root",
          name: "GET",
          kind: "Client",
          serviceName: "a",
        }),
        makeSpan({
          spanId: "b",
          parentSpanId: "to-b",
          name: "GET",
          kind: "Server",
          serviceName: "b",
        }),
        makeSpan({
          spanId: "to-c",
          parentSpanId: "root",
          name: "GET",
          kind: "Client",
          serviceName: "a",
          startTime: "2024-01-01T00:00:00.5Z",
        }),
        makeSpan({
          spanId: "to-db",
          parentSpanId: "root",
          name: "GET",
          kind: "Client",
          serviceName: "a",
          startTime: "2024-01-01T00:00:00.7Z",
          attributes: { "db.system.name": "redis" },
        }),
        makeSpan({
          spanId: "c",
          parentSpanId: "to-c",
          name: "GET",
          kind: "Server",
          serviceName: "c",
        }),
      ],
    });
    const get = { name: "GET", spanService: "a", spanKind: "Client" };
    requestMock.mockResolvedValue({
      trace: {
        serviceMap: [
          call("a", { kind: "SERVICE", name: "b", attributes: {} }, get),
          call("a", { kind: "SERVICE", name: "c", attributes: {} }, get),
          call(
            "a",
            { kind: "DATABASE", name: "redis", attributes: { "db.system.name": "redis" } },
            get,
          ),
        ],
      },
    });
    const onSelectSpan = vi.fn();
    render(<TraceServiceMap trace={twice} live={false} onSelectSpan={onSelectSpan} />);
    const map = await screen.findByRole("group", { name: "Trace service map" });
    const open = (label: RegExp) => {
      fireEvent.click(within(map).getByRole("button", { name: label }));
      fireEvent.click(
        within(screen.getByRole("region", { name: "Selected call" })).getByText("GET"),
      );
      return onSelectSpan.mock.lastCall?.[0].spanId;
    };
    expect(open(/^a to c/)).toBe("to-c");
    expect(open(/^a to redis/)).toBe("to-db");
    expect(open(/^a to b/)).toBe("to-b");
  });

  it("tells a system apart from the same system with a namespace, and a called span from a linked one", async () => {
    const select = { name: "SELECT", spanService: "a", spanKind: "Client" };
    const process = { name: "process", spanService: "b", spanKind: "Consumer" };
    const mixed = makeTrace({
      spanCount: 6,
      spans: [
        makeSpan({ spanId: "a-root", name: "GET /", serviceName: "a" }),
        makeSpan({ spanId: "c-root", name: "GET /", serviceName: "c" }),
        makeSpan({
          spanId: "orders",
          parentSpanId: "a-root",
          name: "SELECT",
          kind: "Client",
          serviceName: "a",
          attributes: { "db.system.name": "postgresql", "db.namespace": "orders" },
        }),
        makeSpan({
          spanId: "plain",
          parentSpanId: "a-root",
          name: "SELECT",
          kind: "Client",
          serviceName: "a",
          startTime: "2024-01-01T00:00:00.5Z",
          attributes: { "db.system.name": "postgresql" },
        }),
        // Called by c, and linking somewhere else: not a call from a.
        makeSpan({
          spanId: "from-c",
          parentSpanId: "c-root",
          name: "process",
          kind: "Consumer",
          serviceName: "b",
          linkCount: 1,
        }),
        makeSpan({
          spanId: "from-a",
          parentSpanId: "a-root",
          name: "process",
          kind: "Consumer",
          serviceName: "b",
          startTime: "2024-01-01T00:00:00.5Z",
        }),
      ],
    });
    requestMock.mockResolvedValue({
      trace: {
        serviceMap: [
          call(
            "a",
            {
              kind: "DATABASE",
              name: "postgresql",
              attributes: { "db.system.name": "postgresql" },
            },
            select,
          ),
          call(
            "a",
            {
              kind: "DATABASE",
              name: "postgresql",
              attributes: { "db.system.name": "postgresql", "db.namespace": "orders" },
            },
            select,
          ),
          call("a", { kind: "SERVICE", name: "b", attributes: {} }, process, { async: true }),
          call("c", { kind: "SERVICE", name: "b", attributes: {} }, process, { async: true }),
          // Reached through a span link only: z has no span in this trace.
          call("z", { kind: "SERVICE", name: "b", attributes: {} }, process, { async: true }),
        ],
      },
    });
    const onSelectSpan = vi.fn();
    render(<TraceServiceMap trace={mixed} live={false} onSelectSpan={onSelectSpan} />);
    const map = await screen.findByRole("group", { name: "Trace service map" });
    const open = (label: string, operation: string) => {
      fireEvent.click(within(map).getByRole("button", { name: label }));
      fireEvent.click(
        within(screen.getByRole("region", { name: "Selected call" })).getByText(operation),
      );
      return onSelectSpan.mock.lastCall?.[0].spanId;
    };
    expect(open("a to postgresql: ×1", "SELECT")).toBe("plain");
    expect(open("a to postgresql · orders: ×1", "SELECT")).toBe("orders");
    expect(open("a to b: ×1", "process")).toBe("from-a");
    expect(open("c to b: ×1", "process")).toBe("from-c");
    expect(open("z to b: ×1", "process")).toBe("from-c");
  });

  it("waits for the trace's spans before saying what it holds", async () => {
    requestMock.mockResolvedValue({ trace: { serviceMap: [] } });
    render(
      <TraceServiceMap
        trace={makeTrace({ spanCount: 4, spans: [] })}
        live={false}
        onSelectSpan={() => {}}
      />,
    );
    await waitFor(() => expect(requestMock).toHaveBeenCalled());
    expect(screen.queryByText("No services in this trace")).toBeNull();
    expect(document.querySelector("[aria-busy=true]")).toBeTruthy();
  });

  it("keeps drawing while the trace's span count runs ahead of its spans", async () => {
    render(
      <TraceServiceMap
        trace={{ ...trace, spanCount: trace.spans.length + 5 }}
        live
        onSelectSpan={() => {}}
      />,
    );
    expect(await screen.findByRole("group", { name: "Trace service map" })).toBeTruthy();
  });

  it("keeps the map when the request for a new span count fails", async () => {
    const view = render(<TraceServiceMap trace={trace} live onSelectSpan={() => {}} />);
    await screen.findByRole("group", { name: "Trace service map" });
    requestMock.mockRejectedValue(new Error("down"));
    view.rerender(
      <TraceServiceMap
        trace={{ ...trace, spanCount: trace.spanCount + 1 }}
        live
        onSelectSpan={() => {}}
      />,
    );
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Could not refresh the service map.",
    );
    expect(screen.getByRole("group", { name: "Trace service map" })).toBeTruthy();
  });

  it("closes the selected call, and nothing else, on Escape", async () => {
    const { map } = await renderMap();
    // The trace's detail around the map ignores a key that was handled.
    const handled: boolean[] = [];
    const outer = (event: KeyboardEvent) => handled.push(event.defaultPrevented);
    window.addEventListener("keydown", outer);
    fireEvent.click(within(map).getByRole("button", { name: /^checkout to pay.example.com/ }));
    fireEvent.keyDown(document.body, { key: "Escape" });
    window.removeEventListener("keydown", outer);
    expect(screen.queryByRole("region", { name: "Selected call" })).toBeNull();
    expect(handled).toEqual([true]);
  });

  it("says a trace without named services has none, not that a search missed", async () => {
    requestMock.mockResolvedValue({ trace: { serviceMap: [] } });
    render(
      <TraceServiceMap
        trace={makeTrace({ spans: [makeSpan({ serviceName: "" })] })}
        live={false}
        onSelectSpan={() => {}}
      />,
    );
    expect(await screen.findByText("No services in this trace")).toBeTruthy();
  });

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

  it("offers no jump from an operation whose span is not in this trace", async () => {
    const { map, onSelectSpan } = await renderMap();
    fireEvent.click(within(map).getByRole("button", { name: /^orders to frontend/ }));
    const detail = screen.getByRole("region", { name: "Selected call" });
    const row = within(detail).getByText("process").closest("tr")!;
    expect(row.getAttribute("tabindex")).toBeNull();
    fireEvent.click(row);
    expect(onSelectSpan).not.toHaveBeenCalled();

    fireEvent.click(within(map).getByRole("button", { name: /^checkout to pay.example.com/ }));
    const open = within(screen.getByRole("region", { name: "Selected call" }))
      .getByText("SELECT")
      .closest("tr")!;
    expect(open.getAttribute("tabindex")).toBe("0");
  });
});
