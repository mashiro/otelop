import { readFilterQuery, filterQuerySearch } from "@/lib/log-query-state";
import { createTestRouter } from "@/test/router";
import type { ReactElement, ReactNode } from "react";
import { describe, it, expect, beforeEach, vi } from "vite-plus/test";
import { getDefaultStore } from "jotai";
import { render as renderUI } from "vitest-browser-react/pure";
import { page, userEvent } from "vite-plus/test/browser";
import { flushSync } from "react-dom";
import { LogList } from "./log-list";
import {
  logsAtom,
  totalLogCountAtom,
  newLogCountAtom,
  renderWindowMaxAtom,
  addLogAtom,
  logListWindowAtom,
} from "@/stores/telemetry";
import { makeLog, TEST_RENDER_WINDOW_MAX } from "@/test/factories";
import { SIGNAL_PAGE_SIZE } from "@/hooks/use-signal-list-page";
import type { LogsPageQuery, LogsPageQueryVariables } from "@/gql/graphql";

const { requestMock } = vi.hoisted(() => ({
  requestMock: vi.fn<(doc: unknown, vars: LogsPageQueryVariables) => Promise<LogsPageQuery>>(),
}));
vi.mock("@/lib/graphql", () => ({ gqlClient: { request: requestMock } }));

// A leaf every row renders (the severity badge) whose render count doubles as
// a proxy for "how many rows actually re-rendered" — this guards the
// React Compiler's row-level bail-out (LogRow is a plain function; no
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
  routing = await createTestRouter("/logs");
  const store = getDefaultStore();
  store.set(logsAtom, []);
  store.set(renderWindowMaxAtom, TEST_RENDER_WINDOW_MAX);
  requestMock.mockReset();
  // Preserve seeded rows while an unsolicited initial fetch is pending.
  // Pagination tests supply their own explicit server responses.
  requestMock.mockImplementation(() => new Promise(() => {}));
  badgeRenders.current = 0;
});

function makeLogs(count: number, idPrefix = "log") {
  return Array.from({ length: count }, (_, i) =>
    makeLog({
      id: `${idPrefix}-${i}`,
      // Unique per row (unlike makeLog()'s default "request handled") so
      // individual rows are queryable by body text below.
      body: `${idPrefix}-${i}`,
      timestamp: `2024-01-01T00:${String(i % 60).padStart(2, "0")}:00Z`,
    }),
  );
}

// Wire-shaped items (LogsPageQuery's item selection) for driving requestMock
// directly, as opposed to makeLogs()'s domain-shaped LogData for presetting
// logsAtom.
function makeQueryLogs(count: number, idPrefix = "q-log"): LogsPageQuery["logs"]["items"] {
  return Array.from({ length: count }, (_, i) => ({
    id: `${idPrefix}-${i}`,
    timestamp: `2024-01-01T00:${String(i % 60).padStart(2, "0")}:00Z`,
    observedTimestamp: `2024-01-01T00:${String(i % 60).padStart(2, "0")}:00Z`,
    traceId: "",
    spanId: "",
    severityNumber: 9,
    severityText: "INFO",
    body: `${idPrefix}-${i}`,
    serviceName: "checkout",
    attributes: {},
    resource: {},
  }));
}

describe("LogList row rendering", () => {
  it("renders one row per log when under the display cap", async () => {
    const store = getDefaultStore();
    store.set(logsAtom, makeLogs(3));

    await render(<LogList />);

    await expect.poll(() => page.getByRole("row").elements()).toHaveLength(4);
  });

  it("caps rendered rows at TEST_RENDER_WINDOW_MAX on initial mount", async () => {
    const store = getDefaultStore();
    const total = TEST_RENDER_WINDOW_MAX + 20;
    store.set(logsAtom, makeLogs(total));

    await render(<LogList />);

    await expect
      .poll(() => page.getByRole("row").elements())
      .toHaveLength(TEST_RENDER_WINDOW_MAX + 1); // + header row
    await expect.element(page.getByRole("button", { name: "Load more" })).toBeVisible();
  });

  it("does not show Load more when loaded rows are within the cap and there's no next page", async () => {
    const store = getDefaultStore();
    store.set(logsAtom, makeLogs(TEST_RENDER_WINDOW_MAX));

    await render(<LogList />);

    await expect.element(page.getByRole("button", { name: "Load more" })).not.toBeInTheDocument();
  });

  it("does not re-render every row when an unrelated store update produces a new array of the same log objects (React Compiler bail-out)", async () => {
    const store = getDefaultStore();
    store.set(logsAtom, makeLogs(5));

    await render(<LogList />);
    const rendersAfterMount = badgeRenders.current;
    expect(rendersAfterMount).toBe(5);

    // Same log objects, new outer array reference — simulates a derived-atom
    // recompute that doesn't actually touch any individual row's data.
    flushSync(() => {
      store.set(logsAtom, (prev) => [...prev]);
    });

    expect(badgeRenders.current).toBe(rendersAfterMount);
  });

  it("re-renders only the affected rows when a single log's selection state changes", async () => {
    const store = getDefaultStore();
    const logs = makeLogs(5);
    store.set(logsAtom, logs);

    await render(<LogList />);
    const rendersAfterMount = badgeRenders.current;

    await routing.router.navigate({ to: "/logs/$logId", params: { logId: logs[2].id } });

    // Selecting a log swaps in the detail pane (which renders its own badge)
    // on top of re-rendering that one list row — bounded, not a full
    // re-render of all 5 rows' badges.
    expect(badgeRenders.current).toBeLessThan(rendersAfterMount + 5);
  });

  it("still renders correctly after a log is updated (its row reflects the new data)", async () => {
    const store = getDefaultStore();
    store.set(logsAtom, [makeLog({ id: "log-0", body: "first" })]);

    await render(<LogList />);
    await expect.element(page.getByText("first", { exact: true })).toBeVisible();

    flushSync(() => {
      store.set(logsAtom, [makeLog({ id: "log-0", body: "updated" })]);
    });

    await expect.element(page.getByText("first", { exact: true })).not.toBeInTheDocument();
    await expect.element(page.getByText("updated", { exact: true })).toBeVisible();
  });

  it("shows the Trace ID link only for logs with a non-zero traceId", async () => {
    const store = getDefaultStore();
    store.set(logsAtom, [
      makeLog({ id: "with-trace", traceId: "abc123def456" }),
      makeLog({ id: "no-trace", traceId: "" }),
    ]);

    await render(<LogList />);

    const rows = page.getByRole("row");
    await expect.element(rows.nth(1).getByRole("button", { name: /View trace/ })).toBeVisible();
    await expect
      .element(rows.nth(2).getByRole("button", { name: /View trace/ }))
      .not.toBeInTheDocument();
  });
});

// addLogAtom prepends (no re-sort — see stores/telemetry.ts), so the body
// text doubles as a stable per-row identifier across live inserts.
function makeLiveLog(id: string) {
  return makeLog({ id, body: id });
}

function seedLiveLogs(store: ReturnType<typeof getDefaultStore>, ids: string[]) {
  for (const id of ids) {
    store.set(addLogAtom, makeLiveLog(id));
  }
}

// Detail actions are pointer-enabled only while their field is hovered.
async function clickFilter(key: string) {
  const button = page.getByRole("button", { name: `Filter by ${key}` });
  const field = button.element().closest<HTMLElement>('[class~="group/filter-field"]')!;
  await userEvent.hover(field);
  await button.click();
}

describe("LogList render window (bounded sliding)", () => {
  it("slides onto already-loaded rows without fetching when Load more is clicked", async () => {
    const store = getDefaultStore();
    const total = TEST_RENDER_WINDOW_MAX + SIGNAL_PAGE_SIZE + 50;
    store.set(logsAtom, makeLogs(total));

    await render(<LogList />);
    const callsAfterMount = requestMock.mock.calls.length;
    await expect.element(page.getByText("log-0", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Load more" }).click();

    await expect
      .poll(() => page.getByRole("row").elements())
      .toHaveLength(TEST_RENDER_WINDOW_MAX + 1);
    await expect.element(page.getByText("log-0", { exact: true })).not.toBeInTheDocument();
    await expect.element(page.getByText(`log-${SIGNAL_PAGE_SIZE}`, { exact: true })).toBeVisible();
    expect(requestMock.mock.calls.length).toBe(callsAfterMount);
  });

  it("falls through to fetching another page once loaded rows run out, then slides onto it", async () => {
    const store = getDefaultStore();
    requestMock.mockResolvedValueOnce({
      logs: {
        items: makeQueryLogs(TEST_RENDER_WINDOW_MAX),
        hasNextPage: true,
        endCursor: "cursor-1",
      },
    });
    requestMock.mockResolvedValueOnce({
      logs: {
        items: makeQueryLogs(SIGNAL_PAGE_SIZE, "older-log"),
        hasNextPage: false,
        endCursor: null,
      },
    });

    await render(<LogList />);
    await expect.poll(() => store.get(logsAtom)).toHaveLength(TEST_RENDER_WINDOW_MAX);

    const button = page.getByRole("button", { name: "Load more" });
    await button.click();

    await expect.poll(() => requestMock).toHaveBeenCalledTimes(2);
    expect(requestMock.mock.calls[1]?.[1]).toMatchObject({ after: "cursor-1" });
    await expect
      .poll(() => store.get(logsAtom))
      .toHaveLength(TEST_RENDER_WINDOW_MAX + SIGNAL_PAGE_SIZE);
    await expect
      .poll(() => page.getByRole("row").elements())
      .toHaveLength(TEST_RENDER_WINDOW_MAX + 1);
    await expect.element(page.getByText("older-log-0", { exact: true })).toBeVisible();
    await expect.element(page.getByText("q-log-0", { exact: true })).not.toBeInTheDocument();
  });

  it("adds detail fields as URL filters and deduplicates repeated clicks", async () => {
    const store = getDefaultStore();
    const log = makeLog({
      id: "details",
      traceId: "01000000000000000000000000000000",
      spanId: "0200000000000000",
      severityNumber: 17,
      body: "request failed",
      attributes: { arguments: '{"cmd":"git diff --check"}' },
      resource: { "service.name": "api" },
    });
    requestMock.mockResolvedValue({ logs: { items: [log], hasNextPage: false, endCursor: null } });
    await routing.router.navigate({ to: "/logs" });
    store.set(logsAtom, [log]);
    await routing.router.navigate({ to: "/logs/$logId", params: { logId: log.id } });
    await render(<LogList />);
    for (const key of [
      "trace_id",
      "span_id",
      "service_name",
      "severity_number",
      "body",
      "attributes.arguments",
      "resource.service.name",
    ]) {
      await clickFilter(key);
    }
    expect(readFilterQuery(routing.router.state.location.search).filters).toHaveLength(7);
    expect(routing.router.state.location.search.filter).toHaveLength(7);
    expect((routing.router.state.location.search.filter ?? []).join(" ")).toContain(
      'attributes.arguments:"{',
    );
    await clickFilter("trace_id");
    expect(readFilterQuery(routing.router.state.location.search).filters).toHaveLength(7);
    await routing.router.navigate({
      to: ".",
      search: (previous) => ({
        ...previous,
        ...filterQuerySearch({
          ...readFilterQuery(previous),
          filters: readFilterQuery(previous).filters.map((f) => ({ ...f, enabled: false })),
        }),
      }),
    });
    await clickFilter("trace_id");
    expect(
      readFilterQuery(routing.router.state.location.search).filters.filter((f) => f.enabled),
    ).toHaveLength(1);
  });

  it("resets the render window to the head when the search changes", async () => {
    const store = getDefaultStore();
    requestMock.mockImplementation(() => new Promise(() => {}));
    store.set(logsAtom, makeLogs(TEST_RENDER_WINDOW_MAX + SIGNAL_PAGE_SIZE + 50));

    await render(<LogList />);
    await page.getByRole("button", { name: "Load more" }).click();
    await expect.element(page.getByText("log-0", { exact: true })).not.toBeInTheDocument();

    // Keep the response pending to verify the buffered rows while the new
    // search is in flight. Its eventual server response is tested separately.
    await routing.router.navigate({ to: ".", search: { q: "frontend" } });

    await expect.element(page.getByText("log-0", { exact: true })).toBeVisible();
    await expect
      .poll(() => page.getByRole("row").elements())
      .toHaveLength(TEST_RENDER_WINDOW_MAX + 1);
  });

  it("stays at the head as live rows arrive, letting the oldest visible row fall out of the window", async () => {
    const store = getDefaultStore();
    store.set(logListWindowAtom, { mode: "live", range: "all" });
    store.set(renderWindowMaxAtom, 3);
    seedLiveLogs(store, ["a", "b", "c"]);

    await render(<LogList />);
    await expect.element(page.getByText("c", { exact: true })).toBeVisible();
    await expect.element(page.getByText("b", { exact: true })).toBeVisible();
    await expect.element(page.getByText("a", { exact: true })).toBeVisible();

    flushSync(() => {
      store.set(addLogAtom, makeLiveLog("d"));
    });

    await expect.element(page.getByText("d", { exact: true })).toBeVisible();
    await expect.element(page.getByText("c", { exact: true })).toBeVisible();
    await expect.element(page.getByText("b", { exact: true })).toBeVisible();
    await expect.element(page.getByText("a", { exact: true })).not.toBeInTheDocument();
  });

  it("keeps the visible rows stable when a live row arrives while scrolled into history, growing the newer count instead of shifting content", async () => {
    const store = getDefaultStore();
    store.set(logListWindowAtom, { mode: "live", range: "all" });
    store.set(renderWindowMaxAtom, 2);
    seedLiveLogs(store, ["a", "b", "c", "d", "e"]);

    await render(<LogList />);
    await expect.element(page.getByText("e", { exact: true })).toBeVisible();
    await expect.element(page.getByText("d", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Load more" }).click();
    await expect.element(page.getByText("c", { exact: true })).toBeVisible();
    await expect.element(page.getByText("b", { exact: true })).toBeVisible();
    await expect.element(page.getByRole("button", { name: /2 newer/ })).toBeVisible();

    flushSync(() => {
      store.set(addLogAtom, makeLiveLog("f"));
    });

    await expect.element(page.getByText("c", { exact: true })).toBeVisible();
    await expect.element(page.getByText("b", { exact: true })).toBeVisible();
    await expect.element(page.getByRole("button", { name: /3 newer/ })).toBeVisible();
  });

  it("returns to the head when 'back to latest' is clicked", async () => {
    const store = getDefaultStore();
    store.set(logListWindowAtom, { mode: "live", range: "all" });
    store.set(renderWindowMaxAtom, 2);
    seedLiveLogs(store, ["a", "b", "c", "d", "e"]);

    await render(<LogList />);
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

it("keeps search controls available when no logs exist and a filter is active", async () => {
  getDefaultStore().set(totalLogCountAtom, 0);
  getDefaultStore().set(newLogCountAtom, 0);
  routing = await createTestRouter("/logs?service=api&filter=service_name%3A%22missing%22");
  await render(<LogList />);
  await expect.element(page.getByRole("textbox", { name: "Search logs…" })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Add filter" })).toBeVisible();
});
