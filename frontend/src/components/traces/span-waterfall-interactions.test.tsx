import { render as renderUI } from "vitest-browser-react/pure";
import { page, userEvent } from "vite-plus/test/browser";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { makeSpan, makeTrace } from "@/test/factories";
import { SpanWaterfall } from "./span-waterfall";

// Give ResizeObserver and the native scroll area a real, bounded layout.
async function render(ui: ReactNode) {
  const container = document.createElement("div");
  container.style.width = "900px";
  container.style.height = "600px";
  document.body.append(container);
  const result = await renderUI(ui, { container });
  await expect.element(page.getByRole("textbox", { name: "Find span" })).toBeVisible();
  return result;
}

function scrollViewport() {
  return page
    .getByLabelText("Span rows")
    .element()
    .querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]')!;
}

async function scrollTo(top: number) {
  const viewport = scrollViewport();
  const scrolled = new Promise<void>((resolve) => {
    viewport.addEventListener("scroll", () => resolve(), { once: true });
  });
  viewport.scrollTo({ top, behavior: "instant" });
  await scrolled;
}

describe("SpanWaterfall interactions", () => {
  it("preserves the top row and its offset across compact breakpoint changes", async () => {
    const spans = Array.from({ length: 500 }, (_, i) =>
      makeSpan({ spanId: String(i), name: `operation-${i}` }),
    );
    const trace = makeTrace({ spans });
    const props = { trace, selectedSpan: null, onSelectSpan: vi.fn() };
    const { container } = await render(<SpanWaterfall {...props} />);
    const viewport = scrollViewport();
    await scrollTo(100 * 32 + 7);
    await expect
      .element(page.getByRole("button", { name: "operation-100 timeline" }))
      .toBeVisible();
    container.style.width = "420px";
    // Native scrolling may round the restored offset by one CSS pixel.
    await expect.poll(() => Math.abs(viewport.scrollTop - (100 * 44 + 7))).toBeLessThanOrEqual(1);
    expect(Math.floor(viewport.scrollTop / 44)).toBe(100);
    await expect
      .element(page.getByRole("button", { name: "operation-100 timeline" }))
      .toBeVisible();
    container.style.width = "900px";
    await expect.poll(() => Math.abs(viewport.scrollTop - (100 * 32 + 7))).toBeLessThanOrEqual(1);
    expect(Math.floor(viewport.scrollTop / 32)).toBe(100);
  });

  it("bounds mounted rows for large traces and reveals a distant selected span", async () => {
    const spans = Array.from({ length: 2000 }, (_, i) =>
      makeSpan({ spanId: String(i), name: `operation-${i}` }),
    );
    const trace = makeTrace({ spans, spanCount: spans.length });
    const { rerender } = await render(
      <SpanWaterfall trace={trace} selectedSpan={null} onSelectSpan={vi.fn()} />,
    );
    await expect
      .poll(() => page.getByRole("button", { name: / timeline$/ }).elements().length)
      .toBeLessThan(80);
    await rerender(
      <SpanWaterfall trace={trace} selectedSpan={spans[1500]} onSelectSpan={vi.fn()} />,
    );
    await expect
      .element(page.getByRole("button", { name: "operation-1500 timeline" }))
      .toBeVisible();
    await expect
      .poll(() => page.getByRole("button", { name: / timeline$/ }).elements().length)
      .toBeLessThan(80);
  });

  it("keeps visible selections and collapsed branches at the current scroll position", async () => {
    const spans = Array.from({ length: 200 }, (_, i) =>
      makeSpan({ spanId: String(i), name: `operation-${i}`, parentSpanId: i === 54 ? "53" : "" }),
    );
    const trace = makeTrace({ spans });
    const { rerender } = await render(
      <SpanWaterfall trace={trace} selectedSpan={null} onSelectSpan={vi.fn()} />,
    );
    const viewport = scrollViewport();
    const viewportHeight = viewport.clientHeight;
    await scrollTo(50 * 32);
    await rerender(<SpanWaterfall trace={trace} selectedSpan={spans[52]} onSelectSpan={vi.fn()} />);
    await expect.poll(() => viewport.scrollTop).toBe(50 * 32);
    await page.getByRole("button", { name: "Collapse operation-53" }).click();
    await expect.poll(() => viewport.scrollTop).toBe(50 * 32);
    await expect
      .element(page.getByRole("button", { name: "operation-54 timeline" }))
      .not.toBeInTheDocument();
    await rerender(
      <SpanWaterfall trace={trace} selectedSpan={spans[100]} onSelectSpan={vi.fn()} />,
    );
    await expect.poll(() => viewport.scrollTop).toBe(100 * 32 - viewportHeight);
  });

  it("retains the measured name width when wider rows leave the virtual window", async () => {
    const longName = "wide-operation-".repeat(80);
    const spans = Array.from({ length: 200 }, (_, i) =>
      makeSpan({ spanId: String(i), name: i === 0 ? longName : `operation-${i}` }),
    );
    await render(
      <SpanWaterfall trace={makeTrace({ spans })} selectedSpan={null} onSelectSpan={vi.fn()} />,
    );
    const content = page.getByLabelText("Span tree").element().firstElementChild as HTMLElement;
    await expect.poll(() => content.scrollWidth).toBeGreaterThan(900);
    const initialWidth = content.scrollWidth;
    const namesWidth = content.style.getPropertyValue("--names-width");
    await scrollTo(100 * 32);
    await expect
      .element(page.getByRole("button", { name: `${longName} timeline` }))
      .not.toBeInTheDocument();
    await expect
      .element(page.getByRole("button", { name: "operation-100 timeline" }))
      .toBeVisible();
    await expect.poll(() => content.scrollWidth).toBe(initialWidth);
    expect(content.style.getPropertyValue("--names-width")).toBe(namesWidth);
  });

  const parent = makeSpan({ spanId: "parent", name: "checkout" });
  const child = makeSpan({
    spanId: "child",
    parentSpanId: "parent",
    name: "payment",
    statusCode: "Error",
  });
  const sibling = makeSpan({ spanId: "sibling", name: "background job" });
  const trace = makeTrace({ spans: [parent, child, sibling], spanCount: 3 });

  it("mounts a distant span when opening its URL directly", async () => {
    const spans = Array.from({ length: 500 }, (_, i) =>
      makeSpan({ spanId: String(i), name: `operation-${i}` }),
    );
    await render(
      <SpanWaterfall
        trace={makeTrace({ spans })}
        selectedSpan={spans[450]}
        onSelectSpan={vi.fn()}
      />,
    );
    await expect
      .element(page.getByRole("button", { name: "operation-450 timeline" }))
      .toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "operation-0 timeline" }))
      .not.toBeInTheDocument();
    await page.getByRole("textbox", { name: "Find span" }).fill("operation-0");
    await expect.element(page.getByRole("button", { name: "operation-0 timeline" })).toBeVisible();
  });

  it("collapses only descendants without selecting a span", async () => {
    const select = vi.fn();
    await render(<SpanWaterfall trace={trace} selectedSpan={null} onSelectSpan={select} />);
    await page.getByRole("button", { name: "Collapse checkout" }).click();
    await expect.element(page.getByRole("button", { name: /payment,/ })).not.toBeInTheDocument();
    await expect
      .element(page.getByRole("button", { name: "payment timeline" }))
      .not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: /background job,/ })).toBeVisible();
    expect(select).not.toHaveBeenCalled();
    await page.getByRole("button", { name: "Expand checkout" }).click();
    await page.getByRole("button", { name: /payment,.*Error/ }).click();
    expect(select).toHaveBeenCalledWith(child);
  });

  it("reveals a linked selection and still lets the user collapse it again", async () => {
    const select = vi.fn();
    const { rerender } = await render(
      <SpanWaterfall trace={trace} selectedSpan={null} onSelectSpan={select} />,
    );
    await page.getByRole("button", { name: "Collapse checkout" }).click();
    await expect
      .element(page.getByRole("button", { name: "payment timeline" }))
      .not.toBeInTheDocument();
    await rerender(<SpanWaterfall trace={trace} selectedSpan={child} onSelectSpan={select} />);
    await expect.element(page.getByRole("button", { name: "payment timeline" })).toBeVisible();
    const collapse = page.getByRole("button", { name: "Collapse checkout" });
    await expect.element(collapse).toHaveAttribute("aria-expanded", "true");
    await collapse.click();
    await expect
      .element(page.getByRole("button", { name: "payment timeline" }))
      .not.toBeInTheDocument();
  });

  it("shows the selected span again when asked for it once more", async () => {
    const view = (count: number) => (
      <SpanWaterfall
        trace={trace}
        selectedSpan={child}
        reveal={{ spanId: "child", count }}
        onSelectSpan={vi.fn()}
      />
    );
    const { rerender } = await render(view(0));
    await page.getByRole("button", { name: "Collapse checkout" }).click();
    await page.getByRole("textbox", { name: "Find span" }).fill("background");
    await expect
      .element(page.getByRole("button", { name: "payment timeline" }))
      .not.toBeInTheDocument();

    await rerender(view(1));
    await expect.element(page.getByRole("button", { name: "payment timeline" })).toBeVisible();
    await expect.element(page.getByRole("textbox", { name: "Find span" })).toHaveValue("");
  });

  it("keeps a search that shows the span asked for while the selection catches up", async () => {
    const view = (selected: typeof child, spanId: string, count: number) => (
      <SpanWaterfall
        trace={trace}
        selectedSpan={selected}
        reveal={{ spanId, count }}
        onSelectSpan={vi.fn()}
      />
    );
    const { rerender } = await render(view(child, "", 0));
    const search = page.getByRole("textbox", { name: "Find span" });
    await search.fill("background");

    // The request arrives a render before the router's selection.
    await rerender(view(child, "sibling", 1));
    await rerender(view(sibling, "sibling", 1));
    await expect.element(search).toHaveValue("background");
    await expect
      .element(page.getByRole("button", { name: "background job timeline" }))
      .toBeVisible();
  });

  it("resets collapsed branches when moving to another trace", async () => {
    const { rerender } = await render(
      <SpanWaterfall trace={trace} selectedSpan={null} onSelectSpan={vi.fn()} />,
    );
    await page.getByRole("button", { name: "Collapse checkout" }).click();
    await rerender(
      <SpanWaterfall
        trace={{ ...trace, traceId: "another-trace" }}
        selectedSpan={null}
        onSelectSpan={vi.fn()}
      />,
    );
    await expect.element(page.getByRole("button", { name: /payment,/ })).toBeVisible();
  });

  it("selects the same span from its timeline bar", async () => {
    const select = vi.fn();
    await render(<SpanWaterfall trace={trace} selectedSpan={null} onSelectSpan={select} />);
    await page.getByRole("button", { name: "payment timeline" }).click();
    expect(select).toHaveBeenCalledWith(child);
  });

  it("highlights both halves of a row", async () => {
    const select = vi.fn();
    await render(<SpanWaterfall trace={trace} selectedSpan={null} onSelectSpan={select} />);
    const label = page.getByRole("button", { name: /^payment,/ });
    const timeline = page.getByRole("button", { name: "payment timeline" });
    await timeline.hover();
    await expect.element(label).toHaveClass("bg-trace/5");
    await expect.element(timeline).toHaveClass("bg-trace/5");
    await userEvent.unhover(timeline);
    await expect.element(label).not.toHaveClass("bg-trace/5");
  });

  it("keeps sub-millisecond spans visible on the full multi-root trace range", async () => {
    const early = makeSpan({
      spanId: "early",
      name: "early",
      startTime: "2024-01-01T00:00:00.000000000Z",
      endTime: "2024-01-01T00:00:00.000000100Z",
      duration: 100,
    });
    const late = makeSpan({
      spanId: "late",
      name: "late",
      startTime: "2024-01-01T00:00:00.000000500Z",
      endTime: "2024-01-01T00:00:00.000001000Z",
      duration: 500,
    });
    await render(
      <SpanWaterfall
        trace={makeTrace({ spans: [early, late], duration: 1000, spanCount: 2 })}
        selectedSpan={late}
        onSelectSpan={vi.fn()}
      />,
    );
    const row = page.getByRole("button", { name: /^late,/ });
    await expect.element(row).toHaveAttribute("aria-pressed", "true");
    await expect.element(page.getByText("1.0µs", { exact: true })).toBeVisible();
    await expect.element(page.getByText("100ns", { exact: true })).toBeVisible();
    await expect.element(page.getByText("500ns", { exact: true })).toBeVisible();
  });
  it("keeps ancestors when finding a span inside a collapsed branch", async () => {
    await render(<SpanWaterfall trace={trace} selectedSpan={null} onSelectSpan={vi.fn()} />);
    await page.getByRole("button", { name: "Collapse all" }).click();
    await page.getByRole("textbox", { name: "Find span" }).fill("payment");
    await expect.element(page.getByRole("button", { name: /^checkout,/ })).toBeVisible();
    await expect.element(page.getByRole("button", { name: /^payment,/ })).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: /^background job,/ }))
      .not.toBeInTheDocument();
  });

  it("does not add a selected non-match to search results", async () => {
    await render(<SpanWaterfall trace={trace} selectedSpan={sibling} onSelectSpan={vi.fn()} />);
    await page.getByRole("textbox", { name: "Find span" }).fill("payment");
    await expect
      .element(page.getByRole("button", { name: /^background job,/ }))
      .not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: /^payment,/ })).toBeVisible();
  });

  it("drops a filter that would hide a span selected from elsewhere", async () => {
    const { rerender } = await render(
      <SpanWaterfall trace={trace} selectedSpan={null} onSelectSpan={vi.fn()} />,
    );
    const find = page.getByRole("textbox", { name: "Find span" });
    await find.fill("payment");
    await expect
      .element(page.getByRole("button", { name: /^background job,/ }))
      .not.toBeInTheDocument();
    await rerender(<SpanWaterfall trace={trace} selectedSpan={sibling} onSelectSpan={vi.fn()} />);
    await expect.element(find).toHaveValue("");
    await expect
      .element(page.getByRole("button", { name: /^background job,/ }))
      .toHaveAttribute("aria-pressed", "true");
    // A selection the filter shows leaves the filter alone.
    await find.fill("payment");
    await rerender(<SpanWaterfall trace={trace} selectedSpan={child} onSelectSpan={vi.fn()} />);
    await expect.element(find).toHaveValue("payment");
  });

  it("filters errors with their parent context", async () => {
    await render(<SpanWaterfall trace={trace} selectedSpan={sibling} onSelectSpan={vi.fn()} />);
    await page.getByRole("button", { name: "Errors only" }).click();
    await expect.element(page.getByRole("button", { name: /^payment,/ })).toBeVisible();
    await expect.element(page.getByRole("button", { name: /^checkout,/ })).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: /^background job,/ }))
      .not.toBeInTheDocument();
  });

  it("clips bars to the selected range and leaves out-of-range rows empty", async () => {
    const early = makeSpan({
      name: "early",
      spanId: "early",
      startTime: "2024-01-01T00:00:00Z",
      endTime: "2024-01-01T00:00:00.000000100Z",
      duration: 100,
    });
    await render(
      <SpanWaterfall
        trace={makeTrace({ spans: [early], duration: 1000 })}
        range={[50, 100]}
        selectedSpan={null}
        onSelectSpan={vi.fn()}
      />,
    );
    await expect
      .element(page.getByRole("button", { name: "early timeline" }))
      .toBeEmptyDOMElement();
  });
});

describe("selection updates", () => {
  it("does not scroll the selected row when unrelated spans arrive", async () => {
    const spans = Array.from({ length: 200 }, (_, i) =>
      makeSpan({ spanId: String(i), name: `operation-${i}` }),
    );
    const selected = spans[0];
    const { rerender } = await render(
      <SpanWaterfall trace={makeTrace({ spans })} selectedSpan={selected} onSelectSpan={vi.fn()} />,
    );
    await scrollTo(100 * 32);
    await expect
      .element(page.getByRole("button", { name: "operation-100 timeline" }))
      .toBeVisible();
    const top = scrollViewport().scrollTop;
    await rerender(
      <SpanWaterfall
        trace={makeTrace({ spans: [...spans, makeSpan({ spanId: "new", name: "new" })] })}
        selectedSpan={selected}
        onSelectSpan={vi.fn()}
      />,
    );
    await expect.poll(() => scrollViewport().scrollTop).toBe(top);
    await expect
      .element(page.getByRole("button", { name: "operation-0 timeline" }))
      .not.toBeInTheDocument();
  });
  it("reveals a selected child again after navigating away and back", async () => {
    const parent = makeSpan({ spanId: "p", name: "parent" });
    const child = makeSpan({ spanId: "c", parentSpanId: "p", name: "child" });
    const other = makeSpan({ spanId: "o", name: "other" });
    const trace = makeTrace({ spans: [parent, child, other] });
    const { rerender } = await render(
      <SpanWaterfall trace={trace} selectedSpan={child} onSelectSpan={vi.fn()} />,
    );
    await page.getByRole("button", { name: "Collapse parent" }).click();
    await rerender(<SpanWaterfall trace={trace} selectedSpan={other} onSelectSpan={vi.fn()} />);
    await rerender(<SpanWaterfall trace={trace} selectedSpan={child} onSelectSpan={vi.fn()} />);
    await expect.element(page.getByRole("button", { name: "child timeline" })).toBeVisible();
  });
});
