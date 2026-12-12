import { createTestRouter } from "@/test/router";
import type { ReactElement, ReactNode } from "react";
import { describe, it, expect, beforeEach, vi } from "vite-plus/test";
import { getDefaultStore } from "jotai";
import { render as renderUI } from "vitest-browser-react/pure";
import { page, userEvent } from "vite-plus/test/browser";
import { flushSync } from "react-dom";
import { MetricList } from "./metric-list";
import {
  metricSearchResultAtom,
  metricCatalogIncompleteAtom,
  metricsAtom,
  renderWindowMaxAtom,
  addMetricAtom,
} from "@/stores/telemetry";
import { makeMetric, TEST_RENDER_WINDOW_MAX } from "@/test/factories";
import { SIGNAL_PAGE_SIZE } from "@/hooks/use-signal-list-page";
import type { MetricsListQuery, MetricsListQueryVariables } from "@/gql/graphql";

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

let routing: Awaited<ReturnType<typeof createTestRouter>>;
function render(ui: ReactElement) {
  return renderUI(ui, { wrapper: routing.wrapper });
}

beforeEach(async () => {
  routing = await createTestRouter("/metrics");
  const store = getDefaultStore();
  store.set(metricCatalogIncompleteAtom, false);
  store.set(metricsAtom, []);
  store.set(metricSearchResultAtom, { search: "", items: [] });
  store.set(renderWindowMaxAtom, TEST_RENDER_WINDOW_MAX);
  requestMock.mockReset();
  requestMock.mockResolvedValue({ metrics: { hasNextPage: false, endCursor: null, items: [] } });
  badgeRenders.current = 0;
});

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

    await render(<MetricList />);

    await expect.element(page.getByText("http.requests", { exact: true })).toBeVisible();
    await expect.element(page.getByText("42", { exact: true })).toBeVisible();
    await expect.element(page.getByText("7.5", { exact: true })).toBeVisible();
  });

  it("renders '-' for latestValue when null (no meaningful point yet)", async () => {
    const store = getDefaultStore();
    store.set(metricsAtom, [
      makeMetric({ name: "fresh.metric", pointCount: 0, latestValue: null, dataPoints: [] }),
    ]);

    await render(<MetricList />);

    await expect.element(page.getByText("fresh.metric", { exact: true })).toBeVisible();
    // Column order (see MetricList): Service, Name, Description, Type, Unit,
    // Points, Latest Value, Received — index 6 is Latest Value.
    const cells = page.getByRole("row").filter({ hasText: "fresh.metric" }).getByRole("cell");
    await expect.element(cells.nth(5)).toHaveTextContent("0");
    await expect.element(cells.nth(6)).toHaveTextContent("-");
  });

  // The blocker this suite exists to catch: a search with zero matches used
  // to REPLACE metricsAtom with the (empty) server result, and
  // metric-list.tsx's `allMetrics.length === 0` guard then rendered the full
  // EmptyState — unmounting the toolbar, the search box, and any way back.
  it("a zero-hit active search keeps the search box mounted instead of falling back to EmptyState", async () => {
    const store = getDefaultStore();
    store.set(metricsAtom, [makeMetric({ serviceName: "frontend", name: "http.requests" })]);
    await routing.router.navigate({ to: ".", search: { q: "nomatch" } });
    requestMock.mockResolvedValue({ metrics: { hasNextPage: false, endCursor: null, items: [] } });

    await render(<MetricList />);

    await expect.element(page.getByText("No matching metrics", { exact: true })).toBeVisible();
    await expect.element(page.getByPlaceholder("Search metric names…")).toBeVisible();
  });

  it("recovers the list once a zero-hit search is cleared", async () => {
    const store = getDefaultStore();
    store.set(metricsAtom, [makeMetric({ serviceName: "frontend", name: "http.requests" })]);
    await routing.router.navigate({ to: ".", search: { q: "nomatch" } });
    requestMock.mockResolvedValue({ metrics: { hasNextPage: false, endCursor: null, items: [] } });

    await render(<MetricList />);
    await expect.element(page.getByText("No matching metrics", { exact: true })).toBeVisible();

    await routing.router.navigate({ to: ".", search: { q: "" } });

    await expect.element(page.getByText("http.requests", { exact: true })).toBeVisible();
  });

  it("does not clobber the metrics buffer on a zero-hit search", async () => {
    const store = getDefaultStore();
    store.set(metricsAtom, [
      makeMetric({ serviceName: "frontend", name: "http.requests" }),
      makeMetric({ serviceName: "frontend", name: "http.errors" }),
    ]);
    await routing.router.navigate({ to: ".", search: { q: "nomatch" } });
    requestMock.mockResolvedValue({ metrics: { hasNextPage: false, endCursor: null, items: [] } });

    await render(<MetricList />);

    await expect.poll(() => requestMock).toHaveBeenCalled();
    await expect.poll(() => store.get(metricsAtom)).toHaveLength(2);
  });

  it("renders a server match that is no longer present in the bounded live buffer", async () => {
    const store = getDefaultStore();
    store.set(metricsAtom, []);
    await routing.router.navigate({ to: ".", search: { q: "archive" } });
    requestMock.mockResolvedValue({
      metrics: {
        hasNextPage: false,
        endCursor: null,
        items: [queryMetric({ serviceName: "archive", name: "old.requests" })],
      },
    });

    await render(<MetricList />);

    await expect.element(page.getByText("old.requests", { exact: true })).toBeVisible();
    await expect.poll(() => store.get(metricsAtom)).toEqual([]);
    await expect.element(page.getByPlaceholder("Search metric names…")).toBeVisible();
  });

  it("browses older groups beyond the bootstrap page without replacing live metrics", async () => {
    const store = getDefaultStore();
    const live = makeMetric({ name: "current", latestValue: 7 });
    store.set(metricsAtom, [live]);
    store.set(metricCatalogIncompleteAtom, true);
    requestMock
      .mockResolvedValueOnce({
        metrics: {
          items: [queryMetric({ name: "current", latestValue: 1 })],
          hasNextPage: true,
          endCursor: "older",
        },
      })
      .mockResolvedValueOnce({
        metrics: {
          items: [queryMetric({ name: "retained" })],
          hasNextPage: false,
          endCursor: null,
        },
      });
    await render(<MetricList />);
    await expect.element(page.getByText("retained", { exact: true })).toBeVisible();
    expect(requestMock.mock.calls.map(([, vars]) => vars.after)).toEqual([null, "older"]);
    expect(page.getByText("current", { exact: true }).elements()).toHaveLength(1);
    expect(store.get(metricsAtom)).toEqual([live]);
  });

  it("skips the redundant full-list fetch on mount when search is empty and the buffer already has data", async () => {
    const store = getDefaultStore();
    store.set(metricsAtom, [makeMetric({ name: "http.requests" })]);
    await routing.router.navigate({ to: ".", search: { q: "" } });

    await render(<MetricList />);

    await expect.poll(() => requestMock).not.toHaveBeenCalled();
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

    await render(<MetricList />);

    await expect.poll(() => page.getByRole("row").elements()).toHaveLength(4); // + header row
  });

  it("caps rendered rows at TEST_RENDER_WINDOW_MAX on initial mount", async () => {
    const store = getDefaultStore();
    const total = TEST_RENDER_WINDOW_MAX + 3;
    store.set(metricsAtom, makeMetrics(total));

    await render(<MetricList />);

    await expect
      .poll(() => page.getByRole("row").elements())
      .toHaveLength(TEST_RENDER_WINDOW_MAX + 1);
    await expect.element(page.getByRole("button", { name: "Load more" })).toBeVisible();
  });

  it("does not show Load more when loaded rows are within the cap", async () => {
    const store = getDefaultStore();
    store.set(metricsAtom, makeMetrics(TEST_RENDER_WINDOW_MAX));

    await render(<MetricList />);

    await expect.element(page.getByRole("button", { name: "Load more" })).not.toBeInTheDocument();
  });

  it("does not re-render every row when an unrelated store update produces a new array of the same metric objects (React Compiler bail-out)", async () => {
    const store = getDefaultStore();
    store.set(metricsAtom, makeMetrics(5));

    await render(<MetricList />);
    const rendersAfterMount = badgeRenders.current;
    expect(rendersAfterMount).toBe(5);

    flushSync(() => {
      store.set(metricsAtom, (prev) => [...prev]);
    });

    expect(badgeRenders.current).toBe(rendersAfterMount);
  });

  it("re-renders the affected row when a single metric is updated in place", async () => {
    const store = getDefaultStore();
    store.set(metricsAtom, [makeMetric({ name: "http.requests", pointCount: 1 })]);

    await render(<MetricList />);
    await expect.element(page.getByText("1", { exact: true })).toBeVisible();

    flushSync(() => {
      store.set(metricsAtom, [makeMetric({ name: "http.requests", pointCount: 2 })]);
    });

    await expect.element(page.getByText("2", { exact: true })).toBeVisible();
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

    await render(<MetricList />);
    await expect.element(page.getByText("metric-00000", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Load more" }).click();

    await expect
      .poll(() => page.getByRole("row").elements())
      .toHaveLength(TEST_RENDER_WINDOW_MAX + 1);
    await expect.element(page.getByText("metric-00000", { exact: true })).not.toBeInTheDocument();
    await expect
      .element(
        page.getByText(`metric-${String(SIGNAL_PAGE_SIZE).padStart(5, "0")}`, { exact: true }),
      )
      .toBeVisible();
  });

  it("resets the render window to the head when the search changes", async () => {
    const store = getDefaultStore();
    store.set(metricsAtom, makeMetrics(TEST_RENDER_WINDOW_MAX + SIGNAL_PAGE_SIZE + 50));

    await render(<MetricList />);
    await page.getByRole("button", { name: "Load more" }).click();
    await expect.element(page.getByText("metric-00000", { exact: true })).not.toBeInTheDocument();

    // "metric-" matches every preset name, so the filtered list stays
    // populated purely client-side (stores/filters.ts's filteredMetricsAtom
    // client-side substring branch — no need to wait on the search request).
    await routing.router.navigate({ to: ".", search: { q: "metric-" } });

    await expect.element(page.getByText("metric-00000", { exact: true })).toBeVisible();
    await expect
      .poll(() => page.getByRole("row").elements())
      .toHaveLength(TEST_RENDER_WINDOW_MAX + 1);
  });

  it("never mounts more rows than the configured max, even immediately after repeated sliding", async () => {
    const store = getDefaultStore();
    store.set(renderWindowMaxAtom, 3);
    store.set(metricsAtom, makeMetrics(1000));

    await render(<MetricList />);
    await expect.poll(() => page.getByRole("row").elements()).toHaveLength(4);

    await page.getByRole("button", { name: "Load more" }).click();
    await expect.poll(() => page.getByRole("row").elements()).toHaveLength(4);

    await page.getByRole("button", { name: "Load more" }).click();
    await expect.poll(() => page.getByRole("row").elements()).toHaveLength(4);
  });

  it("stays at the head as a re-sorted-to-front metric arrives, letting the last visible row fall out of the window", async () => {
    const store = getDefaultStore();
    store.set(renderWindowMaxAtom, 3);
    store.set(metricsAtom, [
      makeMetric({ serviceName: "svc", name: "b-metric" }),
      makeMetric({ serviceName: "svc", name: "c-metric" }),
      makeMetric({ serviceName: "svc", name: "d-metric" }),
    ]);

    await render(<MetricList />);
    await expect.element(page.getByText("b-metric", { exact: true })).toBeVisible();
    await expect.element(page.getByText("c-metric", { exact: true })).toBeVisible();
    await expect.element(page.getByText("d-metric", { exact: true })).toBeVisible();

    flushSync(() => {
      store.set(addMetricAtom, makeMetric({ serviceName: "svc", name: "a-metric" }));
    });

    await expect.element(page.getByText("a-metric", { exact: true })).toBeVisible();
    await expect.element(page.getByText("b-metric", { exact: true })).toBeVisible();
    await expect.element(page.getByText("c-metric", { exact: true })).toBeVisible();
    await expect.element(page.getByText("d-metric", { exact: true })).not.toBeInTheDocument();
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

    await render(<MetricList />);
    await expect.element(page.getByText("b-metric", { exact: true })).toBeVisible();
    await expect.element(page.getByText("c-metric", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Load more" }).click();
    await expect.element(page.getByText("d-metric", { exact: true })).toBeVisible();
    await expect.element(page.getByText("e-metric", { exact: true })).toBeVisible();
    await expect.element(page.getByRole("button", { name: /2 earlier/ })).toBeVisible();

    flushSync(() => {
      store.set(addMetricAtom, makeMetric({ serviceName: "svc", name: "a-metric" }));
    });

    await expect.element(page.getByText("d-metric", { exact: true })).toBeVisible();
    await expect.element(page.getByText("e-metric", { exact: true })).toBeVisible();
    await expect.element(page.getByRole("button", { name: /3 earlier/ })).toBeVisible();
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

    await render(<MetricList />);
    await page.getByRole("button", { name: "Load more" }).click();
    await expect.element(page.getByText("e-metric", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: /earlier — back to top/ }).click();

    await expect.element(page.getByText("b-metric", { exact: true })).toBeVisible();
    await expect.element(page.getByText("c-metric", { exact: true })).toBeVisible();
    await expect.element(page.getByRole("button", { name: /back to top/ })).not.toBeInTheDocument();
  });
});

it("keeps fixed metric conditions while searching, disabling, and restoring the URL", async () => {
  const store = getDefaultStore();
  store.set(metricsAtom, [makeMetric()]);
  routing = await createTestRouter(
    "/metrics?service=frontend&filter=service_name%3A%22frontend%22",
  );
  await render(<MetricList />);
  await expect
    .element(page.getByRole("button", { name: "Edit filter service_name" }))
    .toBeVisible();
  const input = page.getByPlaceholder("Search metric names…");
  await input.fill("http name:http.*");
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => routing.router.state.location.search.q).toBe("http");
  await expect
    .poll(() => routing.router.state.location.search.filter)
    .toEqual(['service_name:"frontend"', "name:http.*"]);
  await page.getByRole("button", { name: "Disable filter service_name" }).click();
  await expect
    .poll(() => routing.router.state.location.search.disabled_filter)
    .toEqual(['service_name:"frontend"']);
  await expect
    .element(page.getByRole("button", { name: "Enable filter service_name" }))
    .toBeVisible();
});

it("keeps disabled filters accessible when there are no metrics", async () => {
  routing = await createTestRouter("/metrics?service=frontend&disabled_filter=name%3Ahttp.*");
  await render(<MetricList />);
  await expect.element(page.getByRole("button", { name: "Enable filter name" })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Add filter" })).toBeVisible();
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
  await render(<MetricList />);
  await expect.element(page.getByRole("status")).toHaveTextContent("Searching metrics…");
  await expect
    .element(page.getByText("No matching metrics", { exact: true }))
    .not.toBeInTheDocument();
  rejectSearch(new Error("offline"));
  await expect.element(page.getByRole("alert")).toMatchTextContent("Could not search metrics");
  await expect
    .element(page.getByText("No matching metrics", { exact: true }))
    .not.toBeInTheDocument();
  let resolveSearch!: (value: MetricsListQuery) => void;
  requestMock.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveSearch = resolve;
      }),
  );
  await page.getByRole("button", { name: "Retry" }).click();
  await expect.element(page.getByRole("status")).toBeVisible();
  resolveSearch({
    metrics: {
      hasNextPage: false,
      endCursor: null,
      items: [queryMetric({ serviceName: "api", name: "recovered.metric" })],
    },
  });
  await expect.element(page.getByText("recovered.metric", { exact: true })).toBeVisible();
  await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
  await expect.element(page.getByRole("status")).not.toBeInTheDocument();
  await expect.poll(() => requestMock).toHaveBeenCalledTimes(2);
});

it("clears the failure state when the search is removed", async () => {
  getDefaultStore().set(metricsAtom, [makeMetric()]);
  await routing.router.navigate({ to: ".", search: { filter: ["service_name:api"] } });
  requestMock.mockRejectedValue(new Error("offline"));
  await render(<MetricList />);
  await expect.element(page.getByRole("alert")).toBeVisible();
  await routing.router.navigate({ to: ".", search: {} });
  await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
  await expect.element(page.getByRole("status")).not.toBeInTheDocument();
  await expect.element(page.getByText("http.requests", { exact: true })).toBeVisible();
});

// Opening the list under a service scope always runs a server search; rows
// already buffered for the service must not be pushed down by a status line
// that disappears once the search settles.
it("keeps buffered rows in place while the scoped search is in flight", async () => {
  getDefaultStore().set(metricsAtom, [makeMetric({ serviceName: "api", name: "http.requests" })]);
  await routing.router.navigate({ to: ".", search: { service: "api" } });
  requestMock.mockImplementationOnce(() => new Promise(() => {}));
  await render(<MetricList />);
  await expect.element(page.getByText("http.requests", { exact: true })).toBeVisible();
  await expect.element(page.getByRole("status")).not.toBeInTheDocument();
});

it("keeps the scoped empty result in place when only other services have metrics", async () => {
  const store = getDefaultStore();
  store.set(metricsAtom, [makeMetric({ serviceName: "other" })]);
  await routing.router.navigate({ to: ".", search: { service: "api" } });
  await render(<MetricList />);
  const empty = page.getByText("No matching metrics", { exact: true }).element();
  await expect.element(page.getByRole("status")).not.toBeInTheDocument();
  await expect.poll(() => store.get(metricSearchResultAtom).search).toContain("api");
  await expect
    .poll(() => page.getByText("No matching metrics", { exact: true }).element())
    .toBe(empty);
});
