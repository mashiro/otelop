import type { ServiceMapEdge } from "@/lib/service-map";
import { page, userEvent } from "vite-plus/test/browser";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { render } from "vitest-browser-react/pure";
import { queryClient } from "@/lib/query-client";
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
async function renderMap() {
  const onSelectSpan = vi.fn();
  await render(<TraceServiceMap trace={trace} live={false} onSelectSpan={onSelectSpan} />);
  await expect.element(page.getByRole("group", { name: "Trace service map" })).toBeInTheDocument();
  const map = page.getByRole("group", { name: "Trace service map" });
  return { map: map.element(), onSelectSpan };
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
    await render(<TraceServiceMap trace={twice} live={false} onSelectSpan={onSelectSpan} />);
    await expect
      .element(page.getByRole("group", { name: "Trace service map" }))
      .toBeInTheDocument();
    const map = page.getByRole("group", { name: "Trace service map" });
    const open = async (label: RegExp) => {
      await map.getByRole("button", { name: label }).click();
      await page
        .getByRole("region", { name: "Selected call" })
        .getByText("GET", { exact: true })
        .click();
      return onSelectSpan.mock.lastCall?.[0].spanId;
    };
    expect(await open(/^a to c/)).toBe("to-c");
    expect(await open(/^a to redis/)).toBe("to-db");
    expect(await open(/^a to b/)).toBe("to-b");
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
        }), // Called by c, and linking somewhere else: not a call from a.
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
          call("c", { kind: "SERVICE", name: "b", attributes: {} }, process, { async: true }), // Reached through a span link only: z has no span in this trace.
          call("z", { kind: "SERVICE", name: "b", attributes: {} }, process, { async: true }),
        ],
      },
    });
    const onSelectSpan = vi.fn();
    await render(<TraceServiceMap trace={mixed} live={false} onSelectSpan={onSelectSpan} />);
    await expect
      .element(page.getByRole("group", { name: "Trace service map" }))
      .toBeInTheDocument();
    const map = page.getByRole("group", { name: "Trace service map" });
    const open = async (label: string, operation: string) => {
      await map.getByRole("button", { name: label }).click();
      await page
        .getByRole("region", { name: "Selected call" })
        .getByText(operation, { exact: true })
        .click();
      return onSelectSpan.mock.lastCall?.[0].spanId;
    };
    expect(await open("a to postgresql: ×1", "SELECT")).toBe("plain");
    expect(await open("a to postgresql · orders: ×1", "SELECT")).toBe("orders");
    expect(await open("a to b: ×1", "process")).toBe("from-a");
    expect(await open("c to b: ×1", "process")).toBe("from-c");
    expect(await open("z to b: ×1", "process")).toBe("from-c");
  });
  it("waits for the trace's spans before saying what it holds", async () => {
    requestMock.mockResolvedValue({ trace: { serviceMap: [] } });
    await render(
      <TraceServiceMap
        trace={makeTrace({ spanCount: 4, spans: [] })}
        live={false}
        onSelectSpan={() => {}}
      />,
    );
    await expect.poll(() => requestMock).toHaveBeenCalled();
    await expect
      .element(page.getByText("No services in this trace", { exact: true }))
      .not.toBeInTheDocument();
    await expect.poll(() => document.querySelector("[aria-busy=true]")).toBeTruthy();
  });
  it("keeps drawing while the trace's span count runs ahead of its spans", async () => {
    await render(
      <TraceServiceMap
        trace={{ ...trace, spanCount: trace.spans.length + 5 }}
        live
        onSelectSpan={() => {}}
      />,
    );
    await expect
      .element(page.getByRole("group", { name: "Trace service map" }))
      .toBeInTheDocument();
  });
  it("keeps the map when the request for a new span count fails", async () => {
    const view = await render(<TraceServiceMap trace={trace} live onSelectSpan={() => {}} />);
    await expect
      .element(page.getByRole("group", { name: "Trace service map" }))
      .toBeInTheDocument();
    requestMock.mockRejectedValue(new Error("down"));
    await view.rerender(
      <TraceServiceMap
        trace={{ ...trace, spanCount: trace.spanCount + 1 }}
        live
        onSelectSpan={() => {}}
      />,
    );
    await expect.element(page.getByRole("alert")).toBeInTheDocument();
    await expect
      .poll(() => page.getByRole("alert").element().textContent)
      .toContain("Could not refresh the service map.");
    await expect
      .element(page.getByRole("group", { name: "Trace service map" }))
      .toBeInTheDocument();
  });
  it("closes the selected call, and nothing else, on Escape", async () => {
    const { map } = await renderMap(); // The trace's detail around the map ignores a key that was handled.
    const handled: boolean[] = [];
    const outer = (event: KeyboardEvent) => handled.push(event.defaultPrevented);
    window.addEventListener("keydown", outer);
    await page
      .elementLocator(map)
      .getByRole("button", { name: /^checkout to pay.example.com/ })
      .click();
    await userEvent.keyboard("{Escape}");
    window.removeEventListener("keydown", outer);
    await expect
      .element(page.getByRole("region", { name: "Selected call" }))
      .not.toBeInTheDocument();
    expect(handled).toEqual([true]);
  });
  it("says a trace without named services has none, not that a search missed", async () => {
    requestMock.mockResolvedValue({ trace: { serviceMap: [] } });
    await render(
      <TraceServiceMap
        trace={makeTrace({ spans: [makeSpan({ serviceName: "" })] })}
        live={false}
        onSelectSpan={() => {}}
      />,
    );
    await expect
      .element(page.getByText("No services in this trace", { exact: true }))
      .toBeInTheDocument();
  });
  it("asks for the map of this trace", async () => {
    await renderMap();
    expect(requestMock).toHaveBeenCalledWith(expect.anything(), { traceId: "t1" });
  });
  it("counts each service's spans and the calls between them", async () => {
    const { map } = await renderMap();
    await expect
      .element(page.elementLocator(map).getByRole("button", { name: "frontend, 2 spans" }))
      .toBeInTheDocument();
    await expect
      .element(page.elementLocator(map).getByRole("button", { name: "checkout, 1 span" }))
      .toBeInTheDocument();
    await expect
      .element(page.elementLocator(map).getByText("Remote address", { exact: true }))
      .toBeInTheDocument();
    await expect
      .element(
        page.elementLocator(map).getByRole("button", { name: "frontend to checkout: ×2 · 1 err" }),
      )
      .toBeInTheDocument(); // A caller reached through a span link has no span here to jump to.
    await expect
      .element(page.elementLocator(map).getByText("Linked trace", { exact: true }))
      .toBeInTheDocument();
    await expect
      .element(page.elementLocator(map).getByRole("button", { name: /^orders,/ }))
      .not.toBeInTheDocument();
  });
  it("jumps to a service's earliest span from its node", async () => {
    const { map, onSelectSpan } = await renderMap();
    await page.elementLocator(map).getByRole("button", { name: "frontend, 2 spans" }).click();
    expect(onSelectSpan).toHaveBeenCalledWith(expect.objectContaining({ spanId: "root" }));
  });
  it("jumps to the span of a call's operation", async () => {
    const { map, onSelectSpan } = await renderMap();
    await page
      .elementLocator(map)
      .getByRole("button", { name: /^checkout to pay.example.com/ })
      .click();
    await page
      .getByRole("region", { name: "Selected call" })
      .getByText("SELECT", { exact: true })
      .click();
    expect(onSelectSpan).toHaveBeenCalledWith(expect.objectContaining({ spanId: "db" }));
  });
  it("offers no jump from an operation whose span is not in this trace", async () => {
    const { map, onSelectSpan } = await renderMap();
    await page
      .elementLocator(map)
      .getByRole("button", { name: /^orders to frontend/ })
      .click();
    const detail = page.getByRole("region", { name: "Selected call" });
    const row = detail.getByText("process", { exact: true }).element().closest("tr")!;
    await expect.poll(() => row.getAttribute("tabindex")).toBeNull();
    await userEvent.click(row);
    expect(onSelectSpan).not.toHaveBeenCalled();
    await page
      .elementLocator(map)
      .getByRole("button", { name: /^checkout to pay.example.com/ })
      .click();
    const open = page
      .getByRole("region", { name: "Selected call" })
      .getByText("SELECT", { exact: true })
      .element()
      .closest("tr")!;
    await expect.poll(() => open.getAttribute("tabindex")).toBe("0");
  });
});
