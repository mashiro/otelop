import { createTestRouter } from "@/test/router";
import type { ReactElement } from "react";
let routing: Awaited<ReturnType<typeof createTestRouter>>;
function render(ui: ReactElement) {
  return renderUI(ui, { wrapper: routing.wrapper });
}
import { describe, it, expect, afterEach, beforeEach, vi } from "vite-plus/test";
import type { ReactNode } from "react";
import { getDefaultStore } from "jotai";
import {
  render as renderUI,
  screen,
  cleanup,
  within,
  waitFor,
  act,
  fireEvent,
} from "@testing-library/react";
import { MetricList } from "./metric-list";
import {
  metricSearchResultAtom,
  metricsAtom,
  renderWindowMaxAtom,
  addMetricAtom,
} from "@/stores/telemetry";
import { makeMetric, TEST_RENDER_WINDOW_MAX } from "@/test/factories";
import { SIGNAL_PAGE_SIZE } from "@/hooks/use-signal-list-page";
import type { MetricsListQuery, MetricsListQueryVariables } from "@/gql/graphql";

// Base UI's ScrollArea calls Element.getAnimations(), which happy-dom (this
// project's test environment) doesn't implement — see the identical mock in
// metric-detail.test.tsx.
vi.mock("@/components/ui/scroll-area", () => ({
  ScrollArea: ({ children, className }: { children: ReactNode; className?: string }) => (
    <div className={className}>{children}</div>
  ),
}));

// A leaf every row renders (the type badge) whose render count doubles as a
// proxy for "how many rows actually re-rendered" — this guards the React
// Compiler's row-level bail-out (MetricRow is a plain function; no
// React.memo involved). The mock preserves children as plain text, so every
// other test's text assertions on a metric's type column are unaffected.
const { badgeRenders } = vi.hoisted(() => ({ badgeRenders: { current: 0 } }));
vi.mock("@/components/ui/badge", () => ({
  BadgeDot: () => null,
  Badge: ({ children }: { children: ReactNode }) => {
    badgeRenders.current++;
    return <span>{children}</span>;
  },
}));

// The hook is exercised for real (not mocked) in this file now: the bug this
// suite guards against (a zero-hit search wiping metricsAtom, taking the
// search box down with it) lives in the wiring between MetricList,
// hooks/use-metric-list-search.ts, and stores/filters.ts's
// filteredMetricsAtom, not in any one of them alone.
const { requestMock } = vi.hoisted(() => ({
  requestMock:
    vi.fn<(doc: unknown, vars: MetricsListQueryVariables) => Promise<MetricsListQuery>>(),
}));
vi.mock("@/lib/graphql", () => ({ gqlClient: { request: requestMock } }));

beforeEach(async () => {
  routing = await createTestRouter("/metrics");
  const store = getDefaultStore();
  store.set(metricsAtom, []);
  store.set(metricSearchResultAtom, { search: "", items: [] });
  store.set(renderWindowMaxAtom, TEST_RENDER_WINDOW_MAX);
  requestMock.mockReset();
  requestMock.mockResolvedValue({ metrics: { items: [] } });
  badgeRenders.current = 0;
});
afterEach(cleanup);

// A server summary carries every queried field, including the Sum-only ones.
function queryMetric(overrides = {}) {
  const { dataPoints: _dataPoints, ...metric } = makeMetric(overrides);
  return { temporality: null, isMonotonic: null, ...metric };
}

// The metrics list's initial load stopped selecting dataPoints (issue #162);
// the "Points"/"Latest Value" columns must render from the cheap
// pointCount/latestValue summary fields the server computes instead of
// deriving them from dataPoints.length / dataPoints.at(-1)?.value.
describe("MetricList", () => {
  it("renders Points/Latest Value from pointCount/latestValue, not dataPoints", async () => {
    const store = getDefaultStore();
    store.set(metricsAtom, [
      makeMetric({
        serviceName: "frontend",
        name: "http.requests",
        pointCount: 42,
        latestValue: 7.5,
        dataPoints: [],
      }),
    ]);

    render(<MetricList />);

    expect(screen.getByText("http.requests")).toBeTruthy();
    expect(screen.getByText("42")).toBeTruthy();
    expect(screen.getByText("7.5")).toBeTruthy();
  });

  it("renders '-' for latestValue when null (no meaningful point yet)", async () => {
    const store = getDefaultStore();
    store.set(metricsAtom, [
      makeMetric({ name: "fresh.metric", pointCount: 0, latestValue: null, dataPoints: [] }),
    ]);

    render(<MetricList />);

    expect(screen.getByText("fresh.metric")).toBeTruthy();
    // Column order (see MetricList): Service, Name, Description, Type, Unit,
    // Points, Latest Value, Received — index 6 is Latest Value.
    const row = screen.getByText("fresh.metric").closest("tr")!;
    const cells = within(row).getAllByRole("cell");
    expect(cells[5]?.textContent).toBe("0");
    expect(cells[6]?.textContent).toBe("-");
  });

  // The blocker this suite exists to catch: a search with zero matches used
  // to REPLACE metricsAtom with the (empty) server result, and
  // metric-list.tsx's `allMetrics.length === 0` guard then rendered the full
  // EmptyState — unmounting the toolbar, the search box, and any way back.
  it("a zero-hit active search keeps the search box mounted instead of falling back to EmptyState", async () => {
    const store = getDefaultStore();
    store.set(metricsAtom, [makeMetric({ serviceName: "frontend", name: "http.requests" })]);
    await routing.router.navigate({ to: ".", search: { q: "nomatch" } });
    requestMock.mockResolvedValue({ metrics: { items: [] } });

    render(<MetricList />);

    await waitFor(() => expect(screen.getByText("No matching metrics")).toBeTruthy());
    expect(screen.getByPlaceholderText("Search metric names…")).toBeTruthy();
  });

  it("recovers the list once a zero-hit search is cleared", async () => {
    const store = getDefaultStore();
    store.set(metricsAtom, [makeMetric({ serviceName: "frontend", name: "http.requests" })]);
    await routing.router.navigate({ to: ".", search: { q: "nomatch" } });
    requestMock.mockResolvedValue({ metrics: { items: [] } });

    render(<MetricList />);
    await waitFor(() => expect(screen.getByText("No matching metrics")).toBeTruthy());

    await act(async () => {
      await routing.router.navigate({ to: ".", search: { q: "" } });
    });

    await waitFor(() => expect(screen.getByText("http.requests")).toBeTruthy());
  });

  it("does not clobber the metrics buffer on a zero-hit search", async () => {
    const store = getDefaultStore();
    store.set(metricsAtom, [
      makeMetric({ serviceName: "frontend", name: "http.requests" }),
      makeMetric({ serviceName: "frontend", name: "http.errors" }),
    ]);
    await routing.router.navigate({ to: ".", search: { q: "nomatch" } });
    requestMock.mockResolvedValue({ metrics: { items: [] } });

    render(<MetricList />);

    await waitFor(() => expect(requestMock).toHaveBeenCalled());
    expect(store.get(metricsAtom)).toHaveLength(2);
  });

  it("renders a server match that is no longer present in the bounded live buffer", async () => {
    const store = getDefaultStore();
    store.set(metricsAtom, []);
    await routing.router.navigate({ to: ".", search: { q: "archive" } });
    requestMock.mockResolvedValue({
      metrics: { items: [queryMetric({ serviceName: "archive", name: "old.requests" })] },
    });

    render(<MetricList />);

    await waitFor(() => expect(screen.getByText("old.requests")).toBeTruthy());
    expect(store.get(metricsAtom)).toEqual([]);
    expect(screen.getByPlaceholderText("Search metric names…")).toBeTruthy();
  });

  it("skips the redundant full-list fetch on mount when search is empty and the buffer already has data", async () => {
    const store = getDefaultStore();
    store.set(metricsAtom, [makeMetric({ name: "http.requests" })]);
    await routing.router.navigate({ to: ".", search: { q: "" } });

    render(<MetricList />);

    // Give any accidental fetch a tick to fire before asserting its absence.
    await act(async () => Promise.resolve());
    expect(requestMock).not.toHaveBeenCalled();
  });
});

// Zero-padded so string sort (MetricList sorts by name.localeCompare, not
// insertion order) matches numeric/insertion order — needed for the render
// window tests below to reason about which rows are visible after a slide.
function makeMetrics(count: number) {
  return Array.from({ length: count }, (_, i) =>
    makeMetric({ name: `metric-${String(i).padStart(5, "0")}` }),
  );
}

describe("MetricList row rendering", () => {
  it("renders one row per metric when under the display cap", async () => {
    const store = getDefaultStore();
    store.set(metricsAtom, makeMetrics(3));

    render(<MetricList />);

    const rows = screen.getAllByRole("row");
    expect(rows).toHaveLength(4); // + header row
  });

  it("caps rendered rows at TEST_RENDER_WINDOW_MAX on initial mount", async () => {
    const store = getDefaultStore();
    const total = TEST_RENDER_WINDOW_MAX + 3;
    store.set(metricsAtom, makeMetrics(total));

    render(<MetricList />);

    const rows = screen.getAllByRole("row");
    expect(rows).toHaveLength(TEST_RENDER_WINDOW_MAX + 1);
    expect(screen.getByRole("button", { name: "Load more" })).toBeTruthy();
  });

  it("does not show Load more when loaded rows are within the cap", async () => {
    const store = getDefaultStore();
    store.set(metricsAtom, makeMetrics(TEST_RENDER_WINDOW_MAX));

    render(<MetricList />);

    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });

  it("does not re-render every row when an unrelated store update produces a new array of the same metric objects (React Compiler bail-out)", async () => {
    const store = getDefaultStore();
    store.set(metricsAtom, makeMetrics(5));

    render(<MetricList />);
    const rendersAfterMount = badgeRenders.current;
    expect(rendersAfterMount).toBe(5);

    act(() => {
      store.set(metricsAtom, (prev) => [...prev]);
    });

    expect(badgeRenders.current).toBe(rendersAfterMount);
  });

  it("re-renders the affected row when a single metric is updated in place", async () => {
    const store = getDefaultStore();
    store.set(metricsAtom, [makeMetric({ name: "http.requests", pointCount: 1 })]);

    render(<MetricList />);
    expect(screen.getByText("1")).toBeTruthy();

    act(() => {
      store.set(metricsAtom, [makeMetric({ name: "http.requests", pointCount: 2 })]);
    });

    expect(screen.getByText("2")).toBeTruthy();
  });
});

// MetricList has no server-side pagination — its render window only ever
// slides over what's already in metricsAtom (metric-list.tsx's handleSlide).
// Order comes from name.localeCompare, not arrival time, so a "live" metric
// re-sorting to the front behaves exactly like a live prepend in
// trace-list.tsx/log-list.tsx — the same anchor mechanic applies to a
// re-sort as to a literal prepend.
describe("MetricList render window (bounded sliding)", () => {
  it("slides onto already-loaded rows when Load more is clicked", async () => {
    const store = getDefaultStore();
    const total = TEST_RENDER_WINDOW_MAX + SIGNAL_PAGE_SIZE + 50;
    store.set(metricsAtom, makeMetrics(total));

    render(<MetricList />);
    expect(screen.getByText("metric-00000")).toBeTruthy();

    act(() => {
      screen.getByRole("button", { name: "Load more" }).click();
    });

    expect(screen.getAllByRole("row")).toHaveLength(TEST_RENDER_WINDOW_MAX + 1);
    expect(screen.queryByText("metric-00000")).toBeNull();
    expect(screen.getByText(`metric-${String(SIGNAL_PAGE_SIZE).padStart(5, "0")}`)).toBeTruthy();
  });

  it("resets the render window to the head when the search changes", async () => {
    const store = getDefaultStore();
    store.set(metricsAtom, makeMetrics(TEST_RENDER_WINDOW_MAX + SIGNAL_PAGE_SIZE + 50));

    render(<MetricList />);
    act(() => {
      screen.getByRole("button", { name: "Load more" }).click();
    });
    expect(screen.queryByText("metric-00000")).toBeNull();

    // "metric-" matches every preset name, so the filtered list stays
    // populated purely client-side (stores/filters.ts's filteredMetricsAtom
    // client-side substring branch — no need to wait on the search request).
    await act(async () => {
      await routing.router.navigate({ to: ".", search: { q: "metric-" } });
    });

    expect(screen.getByText("metric-00000")).toBeTruthy();
    expect(screen.getAllByRole("row")).toHaveLength(TEST_RENDER_WINDOW_MAX + 1);
  });

  it("never mounts more rows than the configured max, even immediately after repeated sliding", async () => {
    const store = getDefaultStore();
    store.set(renderWindowMaxAtom, 3);
    store.set(metricsAtom, makeMetrics(1000));

    render(<MetricList />);
    expect(screen.getAllByRole("row")).toHaveLength(4);

    act(() => {
      screen.getByRole("button", { name: "Load more" }).click();
    });
    expect(screen.getAllByRole("row")).toHaveLength(4);

    act(() => {
      screen.getByRole("button", { name: "Load more" }).click();
    });
    expect(screen.getAllByRole("row")).toHaveLength(4);
  });

  it("stays at the head as a re-sorted-to-front metric arrives, letting the last visible row fall out of the window", async () => {
    const store = getDefaultStore();
    store.set(renderWindowMaxAtom, 3);
    store.set(metricsAtom, [
      makeMetric({ serviceName: "svc", name: "b-metric" }),
      makeMetric({ serviceName: "svc", name: "c-metric" }),
      makeMetric({ serviceName: "svc", name: "d-metric" }),
    ]);

    render(<MetricList />);
    expect(screen.getByText("b-metric")).toBeTruthy();
    expect(screen.getByText("c-metric")).toBeTruthy();
    expect(screen.getByText("d-metric")).toBeTruthy();

    act(() => {
      store.set(addMetricAtom, makeMetric({ serviceName: "svc", name: "a-metric" }));
    });

    expect(screen.getByText("a-metric")).toBeTruthy();
    expect(screen.getByText("b-metric")).toBeTruthy();
    expect(screen.getByText("c-metric")).toBeTruthy();
    expect(screen.queryByText("d-metric")).toBeNull();
  });

  it("keeps the visible rows stable when a row is inserted while scrolled into history, growing the newer count instead of shifting content", async () => {
    const store = getDefaultStore();
    store.set(renderWindowMaxAtom, 2);
    store.set(metricsAtom, [
      makeMetric({ serviceName: "svc", name: "b-metric" }),
      makeMetric({ serviceName: "svc", name: "c-metric" }),
      makeMetric({ serviceName: "svc", name: "d-metric" }),
      makeMetric({ serviceName: "svc", name: "e-metric" }),
      makeMetric({ serviceName: "svc", name: "f-metric" }),
    ]);

    render(<MetricList />);
    expect(screen.getByText("b-metric")).toBeTruthy();
    expect(screen.getByText("c-metric")).toBeTruthy();

    act(() => {
      screen.getByRole("button", { name: "Load more" }).click();
    });
    expect(screen.getByText("d-metric")).toBeTruthy();
    expect(screen.getByText("e-metric")).toBeTruthy();
    expect(screen.getByRole("button", { name: /2 earlier/ })).toBeTruthy();

    act(() => {
      store.set(addMetricAtom, makeMetric({ serviceName: "svc", name: "a-metric" }));
    });

    expect(screen.getByText("d-metric")).toBeTruthy();
    expect(screen.getByText("e-metric")).toBeTruthy();
    expect(screen.getByRole("button", { name: /3 earlier/ })).toBeTruthy();
  });

  it("returns to the head when 'back to top' is clicked", async () => {
    const store = getDefaultStore();
    store.set(renderWindowMaxAtom, 2);
    store.set(metricsAtom, [
      makeMetric({ serviceName: "svc", name: "b-metric" }),
      makeMetric({ serviceName: "svc", name: "c-metric" }),
      makeMetric({ serviceName: "svc", name: "d-metric" }),
      makeMetric({ serviceName: "svc", name: "e-metric" }),
      makeMetric({ serviceName: "svc", name: "f-metric" }),
    ]);

    render(<MetricList />);
    act(() => {
      screen.getByRole("button", { name: "Load more" }).click();
    });
    expect(screen.getByText("e-metric")).toBeTruthy();

    act(() => {
      screen.getByRole("button", { name: /earlier — back to top/ }).click();
    });

    expect(screen.getByText("b-metric")).toBeTruthy();
    expect(screen.getByText("c-metric")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /back to top/ })).toBeNull();
  });
});

it("keeps fixed metric conditions while searching, disabling, and restoring the URL", async () => {
  const store = getDefaultStore();
  store.set(metricsAtom, [makeMetric()]);
  routing = await createTestRouter(
    "/metrics?service=frontend&filter=service_name%3A%22frontend%22",
  );
  render(<MetricList />);
  expect(screen.getByRole("button", { name: "Edit filter service_name" })).toBeTruthy();
  const input = screen.getByPlaceholderText("Search metric names…");
  fireEvent.change(input, { target: { value: "http name:http.*" } });
  await act(async () => {
    fireEvent.keyDown(input, { key: "Enter" });
  });
  expect(routing.router.state.location.search.q).toBe("http");
  expect(routing.router.state.location.search.filter).toEqual([
    'service_name:"frontend"',
    "name:http.*",
  ]);
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Disable filter service_name" }));
  });
  expect(routing.router.state.location.search.disabled_filter).toEqual(['service_name:"frontend"']);
  expect(screen.getByRole("button", { name: "Enable filter service_name" })).toBeTruthy();
});

it("keeps disabled filters accessible when there are no metrics", async () => {
  routing = await createTestRouter("/metrics?service=frontend&disabled_filter=name%3Ahttp.*");
  render(<MetricList />);
  expect(screen.getByRole("button", { name: "Enable filter name" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Add filter" })).toBeTruthy();
});

it("distinguishes a pending or failed structured search from empty results and retries manually", async () => {
  await routing.router.navigate({ to: ".", search: { filter: ["service_name:api"] } });
  let rejectSearch!: (reason: Error) => void;
  requestMock.mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        rejectSearch = reject;
      }),
  );
  render(<MetricList />);
  expect(screen.getByRole("status").textContent).toContain("Searching metrics");
  expect(screen.queryByText("No matching metrics")).toBeNull();
  await act(async () => rejectSearch(new Error("offline")));
  await waitFor(() =>
    expect(screen.getByRole("alert").textContent).toContain("Could not search metrics"),
  );
  expect(screen.queryByText("No matching metrics")).toBeNull();
  let resolveSearch!: (value: MetricsListQuery) => void;
  requestMock.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveSearch = resolve;
      }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(screen.getByRole("status")).toBeTruthy());
  await act(async () =>
    resolveSearch({
      metrics: { items: [queryMetric({ serviceName: "api", name: "recovered.metric" })] },
    }),
  );
  await waitFor(() => expect(screen.getByText("recovered.metric")).toBeTruthy());
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByRole("status")).toBeNull();
  expect(requestMock).toHaveBeenCalledTimes(2);
});

it("clears the failure state when the search is removed", async () => {
  getDefaultStore().set(metricsAtom, [makeMetric()]);
  await routing.router.navigate({ to: ".", search: { filter: ["service_name:api"] } });
  requestMock.mockRejectedValue(new Error("offline"));
  render(<MetricList />);
  await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
  await act(async () => {
    await routing.router.navigate({ to: ".", search: {} });
  });
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByRole("status")).toBeNull();
  expect(screen.getByText("http.requests")).toBeTruthy();
});

// Opening the list under a service scope always runs a server search; rows
// already buffered for the service must not be pushed down by a status line
// that disappears once the search settles.
it("keeps buffered rows in place while the scoped search is in flight", async () => {
  getDefaultStore().set(metricsAtom, [makeMetric({ serviceName: "api", name: "http.requests" })]);
  await routing.router.navigate({ to: ".", search: { service: "api" } });
  requestMock.mockImplementationOnce(() => new Promise(() => {}));
  render(<MetricList />);
  expect(screen.getByText("http.requests")).toBeTruthy();
  expect(screen.queryByRole("status")).toBeNull();
});

it("keeps the scoped empty result in place when only other services have metrics", async () => {
  const store = getDefaultStore();
  store.set(metricsAtom, [makeMetric({ serviceName: "other" })]);
  await routing.router.navigate({ to: ".", search: { service: "api" } });
  render(<MetricList />);
  const empty = screen.getByText("No matching metrics");
  expect(screen.queryByRole("status")).toBeNull();
  await waitFor(() => expect(store.get(metricSearchResultAtom).search).toContain("api"));
  expect(screen.getByText("No matching metrics")).toBe(empty);
});
