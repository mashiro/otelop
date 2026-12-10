import { createTestRouter } from "@/test/router";
import type { ReactElement, ReactNode } from "react";
import { describe, it, expect, beforeEach, vi } from "vite-plus/test";
import { getDefaultStore } from "jotai";
import { render as renderUI } from "vitest-browser-react/pure";
import { page } from "vite-plus/test/browser";
import { flushSync } from "react-dom";
import { TraceList } from "./trace-list";
import {
  tracesAtom,
  renderWindowMaxAtom,
  addTraceAtom,
  traceListWindowAtom,
} from "@/stores/telemetry";
import { makeTrace, TEST_RENDER_WINDOW_MAX } from "@/test/factories";
import { SIGNAL_PAGE_SIZE } from "@/hooks/use-signal-list-page";
import type { TracesPageQuery, TracesPageQueryVariables } from "@/gql/graphql";

const { requestMock } = vi.hoisted(() => ({
  requestMock: vi.fn<(doc: unknown, vars: TracesPageQueryVariables) => Promise<TracesPageQuery>>(),
}));
vi.mock("@/lib/graphql", () => ({ gqlClient: { request: requestMock } }));

// A leaf every row renders (the status badge) whose render count doubles as a
// proxy for "how many rows actually re-rendered" — this guards the React
// Compiler's row-level bail-out (TraceRow is a plain function; no
// React.memo involved).
const { badgeRenders } = vi.hoisted(() => ({ badgeRenders: { current: 0 } }));
vi.mock("@/components/ui/badge", () => ({
  BadgeDot: () => null,
  Badge: ({ children }: { children: ReactNode }) => {
    badgeRenders.current++;
    return <span>{children}</span>;
  },
}));

let routing: Awaited<ReturnType<typeof createTestRouter>>;
function render(ui: ReactElement) {
  return renderUI(ui, { wrapper: routing.wrapper });
}

beforeEach(async () => {
  routing = await createTestRouter("/traces");
  const store = getDefaultStore();
  store.set(tracesAtom, []);
  store.set(renderWindowMaxAtom, TEST_RENDER_WINDOW_MAX);
  requestMock.mockReset();
  // Preserve seeded rows while an unsolicited initial fetch is pending.
  // Pagination tests supply their own explicit server responses.
  requestMock.mockImplementation(() => new Promise(() => {}));
  badgeRenders.current = 0;
});

function makeTraces(count: number, idPrefix = "trace") {
  return Array.from({ length: count }, (_, i) =>
    makeTrace({
      traceId: `${idPrefix}-${i}`,
      serviceName: "checkout",
      startTime: `2024-01-01T00:${String(i % 60).padStart(2, "0")}:00Z`,
    }),
  );
}

// A later hour than makeTraces()'s fixtures, so newestTraceStartFirst always
// sorts a live-arrived trace ahead of any preset row — see addTraceAtom in
// stores/telemetry.ts, which re-sorts on every WS insert.
function makeLiveTrace(id: string, minute: number) {
  return makeTrace({
    traceId: id,
    serviceName: "checkout",
    startTime: `2024-01-01T01:${String(minute).padStart(2, "0")}:00Z`,
  });
}

// Wire-shaped items (TracesPageQuery's item selection) for driving requestMock
// directly, as opposed to makeTraces()'s domain-shaped TraceData for
// presetting tracesAtom.
function makeQueryTraces(count: number, idPrefix = "q-trace"): TracesPageQuery["traces"]["items"] {
  return Array.from({ length: count }, (_, i) => ({
    traceId: `${idPrefix}-${i}`,
    serviceName: "checkout",
    spanCount: 1,
    linkCount: 0,
    startTime: `2024-01-01T00:${String(i % 60).padStart(2, "0")}:00Z`,
    durationMs: 5,
    rootSpan: null,
  }));
}

// addTraceAtom re-sorts newest-first on every call, so seeding traces one at
// a time (rather than presetting tracesAtom directly) gives a
// production-faithful order for the anchor/live-insert tests below.
function seedLiveTraces(
  store: ReturnType<typeof getDefaultStore>,
  specs: Array<[id: string, minute: number]>,
) {
  for (const [id, minute] of specs) {
    store.set(addTraceAtom, makeLiveTrace(id, minute));
  }
}

describe("TraceList row rendering", () => {
  it("renders one row per trace when under the display cap", async () => {
    const store = getDefaultStore();
    store.set(tracesAtom, makeTraces(3));

    await render(<TraceList />);

    await expect.poll(() => page.getByRole("row").elements()).toHaveLength(4); // + header row
  });

  it("caps rendered rows at TEST_RENDER_WINDOW_MAX on initial mount", async () => {
    const store = getDefaultStore();
    const total = TEST_RENDER_WINDOW_MAX + 7;
    store.set(tracesAtom, makeTraces(total));

    await render(<TraceList />);

    await expect
      .poll(() => page.getByRole("row").elements())
      .toHaveLength(TEST_RENDER_WINDOW_MAX + 1);
    await expect.element(page.getByRole("button", { name: "Load more" })).toBeVisible();
  });

  it("does not show Load more when loaded rows are within the cap and there's no next page", async () => {
    const store = getDefaultStore();
    store.set(tracesAtom, makeTraces(TEST_RENDER_WINDOW_MAX));

    await render(<TraceList />);

    await expect.element(page.getByRole("button", { name: "Load more" })).not.toBeInTheDocument();
  });

  it("does not re-render every row when an unrelated store update produces a new array of the same trace objects (React Compiler bail-out)", async () => {
    const store = getDefaultStore();
    store.set(tracesAtom, makeTraces(5));

    await render(<TraceList />);
    const rendersAfterMount = badgeRenders.current;
    expect(rendersAfterMount).toBe(5);

    flushSync(() => {
      store.set(tracesAtom, (prev) => [...prev]);
    });

    expect(badgeRenders.current).toBe(rendersAfterMount);
  });

  it("re-renders the affected row when a single trace is updated in place", async () => {
    const store = getDefaultStore();
    store.set(tracesAtom, [makeTrace({ traceId: "t1", serviceName: "checkout" })]);

    await render(<TraceList />);
    await expect.element(page.getByText("checkout", { exact: true })).toBeVisible();

    flushSync(() => {
      store.set(tracesAtom, [makeTrace({ traceId: "t1", serviceName: "billing" })]);
    });

    await expect.element(page.getByText("checkout", { exact: true })).not.toBeInTheDocument();
    await expect.element(page.getByText("billing", { exact: true })).toBeVisible();
  });
});

describe("TraceList render window (bounded sliding)", () => {
  it("slides onto already-loaded rows without fetching when Load more is clicked", async () => {
    const store = getDefaultStore();
    const total = TEST_RENDER_WINDOW_MAX + SIGNAL_PAGE_SIZE + 50;
    store.set(tracesAtom, makeTraces(total));

    await render(<TraceList />);
    const callsAfterMount = requestMock.mock.calls.length;
    await expect.element(page.getByText("trace-0", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Load more" }).click();

    // The window slides by SIGNAL_PAGE_SIZE — it never grows past the max.
    await expect
      .poll(() => page.getByRole("row").elements())
      .toHaveLength(TEST_RENDER_WINDOW_MAX + 1);
    await expect.element(page.getByText("trace-0", { exact: true })).not.toBeInTheDocument();
    await expect
      .element(page.getByText(`trace-${SIGNAL_PAGE_SIZE}`, { exact: true }))
      .toBeVisible();
    // Sliding onto rows the store already has is client-side only.
    expect(requestMock.mock.calls.length).toBe(callsAfterMount);
  });

  it("falls through to fetching another page once loaded rows run out, then slides onto it", async () => {
    const store = getDefaultStore();
    requestMock.mockResolvedValueOnce({
      traces: {
        items: makeQueryTraces(TEST_RENDER_WINDOW_MAX).map((trace) => ({
          ...trace,
          startTime: "2024-01-01T00:30:00Z",
        })),
        hasNextPage: true,
        endCursor: "cursor-1",
      },
    });
    requestMock.mockResolvedValueOnce({
      traces: {
        items: makeQueryTraces(SIGNAL_PAGE_SIZE, "older-trace").map((trace) => ({
          ...trace,
          startTime: "2024-01-01T00:00:00Z",
        })),
        hasNextPage: false,
        endCursor: null,
      },
    });

    await render(<TraceList />);
    await expect.poll(() => store.get(tracesAtom)).toHaveLength(TEST_RENDER_WINDOW_MAX);

    const button = page.getByRole("button", { name: "Load more" });
    await button.click();

    await expect.poll(() => requestMock).toHaveBeenCalledTimes(2);
    expect(requestMock.mock.calls[1]?.[1]).toMatchObject({ after: "cursor-1" });

    // Once the fetched page lands in the store, the window slides onto it —
    // a click must not silently do nothing just because the fetch itself
    // doesn't resolve synchronously.
    await expect
      .poll(() => store.get(tracesAtom))
      .toHaveLength(TEST_RENDER_WINDOW_MAX + SIGNAL_PAGE_SIZE);
    await expect
      .poll(() => page.getByRole("row").elements())
      .toHaveLength(TEST_RENDER_WINDOW_MAX + 1);
    await expect.element(page.getByText("older-trace-0", { exact: true })).toBeVisible();
    await expect.element(page.getByText("q-trace-0", { exact: true })).not.toBeInTheDocument();
  });

  it("resets the render window to the head when the search changes", async () => {
    const store = getDefaultStore();
    // Keep API responses pending to isolate sliding over the buffered rows.
    requestMock.mockImplementation(() => new Promise(() => {}));
    const total = TEST_RENDER_WINDOW_MAX + SIGNAL_PAGE_SIZE + 50;
    store.set(tracesAtom, makeTraces(total));

    await render(<TraceList />);
    await page.getByRole("button", { name: "Load more" }).click();
    await expect.element(page.getByText("trace-0", { exact: true })).not.toBeInTheDocument();

    // "checkout" matches every preset trace's serviceName, so the filtered
    // list stays populated purely client-side — no need to wait on the
    // search request use-trace-list-page.ts also kicks off.
    await routing.router.navigate({ to: ".", search: { q: "checkout" } });

    await expect.element(page.getByText("trace-0", { exact: true })).toBeVisible();
    await expect
      .poll(() => page.getByRole("row").elements())
      .toHaveLength(TEST_RENDER_WINDOW_MAX + 1);
  });

  it("never mounts more rows than the configured max, even immediately after repeated sliding", async () => {
    const store = getDefaultStore();
    store.set(traceListWindowAtom, { mode: "live", range: "all" });
    store.set(renderWindowMaxAtom, 3);
    store.set(tracesAtom, makeTraces(1000));

    await render(<TraceList />);
    await expect.poll(() => page.getByRole("row").elements()).toHaveLength(4);

    await page.getByRole("button", { name: "Load more" }).click();
    await expect.poll(() => page.getByRole("row").elements()).toHaveLength(4);

    await page.getByRole("button", { name: "Load more" }).click();
    await expect.poll(() => page.getByRole("row").elements()).toHaveLength(4);
  });

  it("stays at the head as live rows arrive, letting the oldest visible row fall out of the window", async () => {
    const store = getDefaultStore();
    store.set(traceListWindowAtom, { mode: "live", range: "all" });
    store.set(renderWindowMaxAtom, 3);
    seedLiveTraces(store, [
      ["a", 0],
      ["b", 1],
      ["c", 2],
    ]);

    await render(<TraceList />);
    await expect.element(page.getByText("c", { exact: true })).toBeVisible();
    await expect.element(page.getByText("b", { exact: true })).toBeVisible();
    await expect.element(page.getByText("a", { exact: true })).toBeVisible();

    flushSync(() => {
      store.set(addTraceAtom, makeLiveTrace("d", 3));
    });

    await expect.element(page.getByText("d", { exact: true })).toBeVisible();
    await expect.element(page.getByText("c", { exact: true })).toBeVisible();
    await expect.element(page.getByText("b", { exact: true })).toBeVisible();
    await expect.element(page.getByText("a", { exact: true })).not.toBeInTheDocument();
  });

  it("keeps the visible rows stable when a live row arrives while scrolled into history, growing the newer count instead of shifting content", async () => {
    const store = getDefaultStore();
    store.set(traceListWindowAtom, { mode: "live", range: "all" });
    store.set(renderWindowMaxAtom, 2);
    seedLiveTraces(store, [
      ["a", 0],
      ["b", 1],
      ["c", 2],
      ["d", 3],
      ["e", 4],
    ]);

    await render(<TraceList />);
    await expect.element(page.getByText("e", { exact: true })).toBeVisible();
    await expect.element(page.getByText("d", { exact: true })).toBeVisible();

    // 5 loaded rows, window of 2: a slide advances by min(pageSize, max) = 2
    // so the new window (c, b) adjoins the old one (e, d) with no skipped
    // rows — see use-render-window.test.ts for the continuity guarantee.
    await page.getByRole("button", { name: "Load more" }).click();
    await expect.element(page.getByText("c", { exact: true })).toBeVisible();
    await expect.element(page.getByText("b", { exact: true })).toBeVisible();
    await expect.element(page.getByText("e", { exact: true })).not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: /2 newer/ })).toBeVisible();

    flushSync(() => {
      store.set(addTraceAtom, makeLiveTrace("f", 5));
    });

    // The anchor (row "c") holds — still showing c, b — while the newer
    // count grows to include the freshly arrived row.
    await expect.element(page.getByText("c", { exact: true })).toBeVisible();
    await expect.element(page.getByText("b", { exact: true })).toBeVisible();
    await expect.element(page.getByRole("button", { name: /3 newer/ })).toBeVisible();
  });

  it("returns to the head when 'back to latest' is clicked", async () => {
    const store = getDefaultStore();
    store.set(traceListWindowAtom, { mode: "live", range: "all" });
    store.set(renderWindowMaxAtom, 2);
    seedLiveTraces(store, [
      ["a", 0],
      ["b", 1],
      ["c", 2],
      ["d", 3],
      ["e", 4],
    ]);

    await render(<TraceList />);
    await page.getByRole("button", { name: "Load more" }).click();
    await expect.element(page.getByText("b", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: /newer — back to latest/ }).click();

    await expect.element(page.getByText("e", { exact: true })).toBeVisible();
    await expect.element(page.getByText("d", { exact: true })).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: /back to latest/ }))
      .not.toBeInTheDocument();
  });
});
