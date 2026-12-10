import { page, userEvent } from "vite-plus/test/browser";
import { flushSync } from "react-dom";
import { render as renderUI } from "vitest-browser-react/pure";
import { createStore } from "jotai";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createTestRouter } from "@/test/router";
import { makeSpan, makeTrace, clickFilter } from "@/test/factories";
import { tracesAtom } from "@/stores/telemetry";
import { useSpanLinks } from "@/hooks/use-span-links";
import { TraceDetail } from "./trace-detail";

vi.mock("@/hooks/use-span-links", () => ({ useSpanLinks: vi.fn() }));
vi.mock("@/hooks/use-trace-spans", () => ({ useTraceSpans: () => {} }));
vi.mock("@/hooks/use-service-map", () => ({
  useTraceServiceMap: () => ({ edges: [], loading: false, error: false, retry: () => {} }),
}));
beforeEach(() => {
  vi.mocked(useSpanLinks).mockReturnValue({
    data: { pages: [{ items: [] }] },
    refetch: vi.fn(),
  } as unknown as ReturnType<typeof useSpanLinks>);
});
async function setup(path: string) {
  const store = createStore();
  store.set(tracesAtom, [
    makeTrace({ spans: [makeSpan({ linkCount: 2 })] }),
    makeTrace({
      traceId: "t2",
      spans: [makeSpan({ traceId: "t2", spanId: "s2", name: "publish" })],
    }),
  ]);
  const { router, wrapper } = await createTestRouter(path, store);
  await render(<TraceDetail />, { wrapper });
  return router;
}
describe("trace views", () => {
  it("switches to the service map and back to the waterfall with a service's span selected", async () => {
    const router = await setup("/traces/t1");
    await page.getByRole("tab", { name: "Map" }).click();
    await expect
      .element(page.getByRole("button", { name: "frontend, 1 span" }))
      .toBeInTheDocument();
    await page.getByRole("button", { name: "frontend, 1 span" }).click();
    await expect.poll(() => router.state.location.pathname).toBe("/traces/t1/spans/s1");
    await expect
      .poll(() =>
        page.getByRole("tab", { name: "Waterfall" }).element().getAttribute("aria-selected"),
      )
      .toBe("true");
  });
  it("keeps the waterfall as it was while the map is shown", async () => {
    await setup("/traces/t1");
    await expect
      .element(page.getByRole("button", { name: "Links for GET /api (2)" }))
      .toBeVisible();
    const row = page.getByRole("button", { name: "Links for GET /api (2)" }).element();
    await page.getByRole("tab", { name: "Map" }).click();
    await expect
      .element(page.getByRole("button", { name: "frontend, 1 span" }))
      .toBeInTheDocument();
    expect(row.isConnected).toBe(true);
  });
  it("returns to the waterfall when navigation selects a span", async () => {
    const router = await setup("/traces/t1");
    await page.getByRole("tab", { name: "Map" }).click();
    const map = () =>
      page.getByRole("tab", { name: "Map" }).element().getAttribute("aria-selected");
    expect(map()).toBe("true");
    await flushSync(() =>
      router.navigate({
        to: "/traces/$traceId/spans/$spanId",
        params: { traceId: "t1", spanId: "s1" },
      }),
    );
    await expect.poll(() => map()).toBe("false");
  });
  it("stays on the map when the selected span is cleared", async () => {
    const router = await setup("/traces/t1/spans/s1");
    await page.getByRole("tab", { name: "Map" }).click(); // The inspector belongs to the waterfall: hidden with it, it takes no keys.
    await expect
      .element(page.getByRole("button", { name: "Close span details" }))
      .not.toBeInTheDocument();
    await flushSync(() => router.navigate({ to: "/traces/$traceId", params: { traceId: "t1" } }));
    await expect.poll(() => router.state.location.pathname).toBe("/traces/t1");
    await expect
      .poll(() => page.getByRole("tab", { name: "Map" }).element().getAttribute("aria-selected"))
      .toBe("true");
  });
});
describe("span detail navigation", () => {
  it("keeps the full operation name in the scrollable details when the heading is truncated", async () => {
    await setup("/traces/t1/spans/s1");
    const label = page.getByText("Operation", { exact: true });
    await expect.poll(() => label.element().nextElementSibling?.textContent).toBe("GET /api");
  });
  it("opens links from their owning waterfall row without nesting another detail view", async () => {
    await setup("/traces/t1");
    await page.getByRole("button", { name: "Links for GET /api (2)" }).click();
    await expect.element(page.getByRole("heading", { name: "GET /api" })).toBeInTheDocument();
    await expect
      .poll(() =>
        page.getByRole("tab", { name: "Links (2)" }).element().getAttribute("aria-selected"),
      )
      .toBe("true");
    await page.getByRole("tab", { name: "Details" }).click();
    await expect.element(page.getByRole("button", { name: "Filter by kind" })).toBeInTheDocument();
    await page.getByRole("tab", { name: "Referenced by" }).click();
    await expect
      .element(page.getByText("No retained spans reference this span.", { exact: true }))
      .toBeInTheDocument();
    await page.getByRole("tab", { name: "Links (2)" }).click();
    await expect.element(page.getByText("No links recorded.", { exact: true })).toBeInTheDocument();
  });
  it("uses browser back and forward for linked spans while retaining the source tab and scroll position", async () => {
    vi.mocked(useSpanLinks).mockReturnValue({
      data: {
        pages: [
          {
            items: Array.from({ length: 20 }, (_, ordinal) => ({
              ordinal,
              sourceTraceId: "t1",
              sourceSpanId: "s1",
              traceId: "t2",
              spanId: "s2",
              targetStatus: "AVAILABLE",
              target: {
                traceId: "t2",
                spanId: "s2",
                name: ordinal === 3 ? "publish" : `publish-${ordinal}`,
                serviceName: "worker",
              },
              attributes: {},
              traceFlags: 1,
              flags: 1,
              isRemote: true,
              droppedAttributesCount: 0,
            })),
          },
        ],
      },
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof useSpanLinks>);
    const router = await setup("/traces/t1/spans/s1?range=6h&spanTab=links");
    await expect
      .poll(() =>
        page.getByRole("tab", { name: "Links (2)" }).element().getAttribute("aria-selected"),
      )
      .toBe("true");
    const viewport = page.getByLabelText("Span information content").element();
    const scrolled = new Promise<void>((resolve) =>
      viewport.addEventListener("scroll", () => resolve(), { once: true }),
    );
    viewport.scrollTo({ top: 160, behavior: "instant" });
    await scrolled;
    await expect.poll(() => viewport.scrollTop).toBe(160);
    let departureScroll = 0;
    viewport.addEventListener(
      "pointerdown",
      () => {
        departureScroll = viewport.scrollTop;
      },
      { once: true },
    );
    await page.getByRole("link", { name: "publish worker" }).click();
    await expect.poll(() => router.state.location.pathname).toBe("/traces/t2/spans/s2");
    expect(router.state.location.search.spanTab).toBeUndefined();
    await expect.element(page.getByRole("link", { name: /^Back to / })).not.toBeInTheDocument();
    flushSync(() => router.history.back());
    await expect.poll(() => router.state.location.pathname).toBe("/traces/t1/spans/s1");
    await expect
      .poll(() =>
        page.getByRole("tab", { name: "Links (2)" }).element().getAttribute("aria-selected"),
      )
      .toBe("true");
    await expect
      .poll(
        () => page.getByLabelText("Span information content", { exact: true }).element().scrollTop,
      )
      .toBe(departureScroll);
    expect(departureScroll).toBeGreaterThan(0);
    expect(router.state.location.search.range).toBe("6h");
    flushSync(() => router.history.forward());
    await expect.poll(() => router.state.location.pathname).toBe("/traces/t2/spans/s2");
    await expect.element(page.getByRole("link", { name: /^Back to / })).not.toBeInTheDocument();
  });
  it("keeps the selected tab in URL history and does not reset it on row clicks", async () => {
    const router = await setup("/traces/t1/spans/s1?spanTab=referenced-by&range=6h");
    await expect
      .poll(() =>
        page.getByRole("tab", { name: "Referenced by" }).element().getAttribute("aria-selected"),
      )
      .toBe("true");
    await page.getByRole("button", { name: "GET /api timeline" }).click();
    await expect.poll(() => router.state.location.search.spanTab).toBe("referenced-by");
    await page.getByRole("tab", { name: "Details" }).click();
    await expect.poll(() => router.state.location.search.spanTab).toBeUndefined();
    flushSync(() => router.history.back());
    await expect
      .poll(() =>
        page.getByRole("tab", { name: "Referenced by" }).element().getAttribute("aria-selected"),
      )
      .toBe("true");
    flushSync(() => router.history.forward());
    await expect
      .poll(() =>
        page.getByRole("tab", { name: "Details" }).element().getAttribute("aria-selected"),
      )
      .toBe("true");
  });
  it.each(["links", "referenced-by"])(
    "restores %s from a fresh URL and clears spanTab when closing",
    async (tab) => {
      const router = await setup(`/traces/t1/spans/s1?range=6h&spanTab=${tab}`);
      await expect
        .poll(() =>
          page
            .getByRole("tab", { name: tab === "links" ? "Links (2)" : "Referenced by" })
            .element()
            .getAttribute("aria-selected"),
        )
        .toBe("true");
      await page.getByRole("button", { name: "Close span details" }).click();
      await expect.poll(() => router.state.location.pathname).toBe("/traces/t1");
      expect(router.state.location.searchStr).not.toContain("spanTab");
      expect(router.state.location.search.range).toBe("6h");
    },
  );
  it("defaults an invalid tab to Details", async () => {
    await setup("/traces/t1/spans/s1?spanTab=invalid");
    await expect
      .poll(() =>
        page.getByRole("tab", { name: "Details" }).element().getAttribute("aria-selected"),
      )
      .toBe("true");
  });
  it("records span selection and restores it through browser history", async () => {
    const router = await setup("/traces/t1?range=6h");
    await page.getByRole("button", { name: "GET /api timeline" }).click();
    await expect.poll(() => router.state.location.pathname).toBe("/traces/t1/spans/s1");
    await expect.element(page.getByRole("tab", { name: "Details" })).toBeInTheDocument();
    expect(router.state.location.search.range).toBe("6h");
    await page.getByRole("button", { name: "Close span details" }).click();
    await expect.poll(() => router.state.location.pathname).toBe("/traces/t1");
    flushSync(() => router.history.back());
    await expect.element(page.getByRole("tab", { name: "Details" })).toBeInTheDocument();
    flushSync(() => router.history.forward());
    await expect.element(page.getByRole("tab", { name: "Details" })).not.toBeInTheDocument();
  });
  it("opens a span URL directly and dismisses one detail level per Escape", async () => {
    const router = await setup("/traces/t1/spans/s1?range=6h&service=frontend");
    await expect.element(page.getByRole("tab", { name: "Details" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => router.state.location.pathname).toBe("/traces/t1");
    await expect.element(page.getByRole("tab", { name: "Details" })).not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "Close details" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => router.state.location.pathname).toBe("/traces");
    expect(router.state.location.search.range).toBe("6h");
  });
  it("filters by a field recognized as a trace field, not an attribute", async () => {
    // "kind" is in traceFields (lib/trace-search.ts) but not in the default
    // fields draftTerm falls back to — this is the one thing
    // useFilterByAction("traces") (hooks/use-filter-by-action.tsx) branches
    // on, so a wrong `fields` list here would silently turn every trace
    // filter into an attributes.* term instead.
    const router = await setup("/traces/t1/spans/s1?range=6h&service=frontend");
    await clickFilter("Filter by kind");
    await expect.poll(() => router.state.location.search.filter).toHaveLength(1);
    expect(router.state.location.search.filter?.[0]).toBe('kind:"Server"');
  });
});
async function render(ui: React.ReactNode, options?: Parameters<typeof renderUI>[1]) {
  const container = document.createElement("div");
  container.style.width = "1100px";
  container.style.height = "600px";
  document.body.append(container);
  const result = await renderUI(ui, { ...options, container });
  await new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  );
  return result;
}
