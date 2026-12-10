import { page } from "vite-plus/test/browser";
import { render } from "vitest-browser-react/pure";
import { describe, expect, it, vi } from "vite-plus/test";
import { createTestRouter } from "@/test/router";
import { makeSpan } from "@/test/factories";
import { SpanLinks } from "./span-links";

const fetchNextPage = vi.fn();
const refetch = vi.fn();
const useSpanLinks = vi.fn();
vi.mock("@/hooks/use-span-links", () => ({
  useSpanLinks: (...args: unknown[]) => useSpanLinks(...args),
}));
const target = { traceId: "target", spanId: "producer", serviceName: "checkout", name: "publish" };
const link = {
  ordinal: 0,
  sourceTraceId: "source",
  sourceSpanId: "consumer",
  traceId: "target",
  spanId: "producer",
  target,
  source: { ...target, traceId: "source", spanId: "consumer" },
  targetStatus: "AVAILABLE",
  attributes: { batch: 1 },
  flags: 0,
  traceFlags: 0,
  isRemote: null,
  traceState: "",
  droppedAttributesCount: 0,
};
describe("span links", () => {
  it("navigates to the exact target span and explicitly loads another page", async () => {
    useSpanLinks.mockReturnValue({
      data: { pages: [{ items: [link] }] },
      hasNextPage: true,
      fetchNextPage,
      refetch,
    });
    const { router, wrapper } = await createTestRouter("/traces/source/spans/consumer?range=6h");
    await render(
      <SpanLinks
        span={makeSpan({
          traceId: "source",
          spanId: "consumer",
          name: "process_batch",
          serviceName: "worker",
          linkCount: 1,
          droppedLinksCount: 2,
        })}
        incoming={false}
      />,
      { wrapper },
    );
    await expect
      .element(page.getByRole("button", { name: "Link details" }))
      .not.toBeInTheDocument();
    await page.getByRole("button", { name: "Load more" }).click();
    expect(fetchNextPage).toHaveBeenCalledOnce();
    await expect.element(page.getByText("batch", { exact: true })).not.toBeInTheDocument();
    await expect
      .poll(() => page.getByRole("link", { name: "Link info" }).element().getAttribute("href"))
      .toContain("link=source%2Fconsumer%2F0");
    await page.getByRole("link", { name: /publish/ }).click();
    await expect.poll(() => router.state.location.pathname).toBe("/traces/target/spans/producer");
    expect(router.state.location.search.range).toBe("6h");
  });
  it("distinguishes missing and invalid targets without offering navigation", async () => {
    useSpanLinks.mockReturnValue({
      data: {
        pages: [
          {
            items: [
              { ...link, target: null, targetStatus: "NOT_FOUND" },
              { ...link, ordinal: 1, target: null, targetStatus: "INVALID_CONTEXT" },
            ],
          },
        ],
      },
      refetch,
    });
    const { wrapper } = await createTestRouter("/traces/source/spans/consumer");
    await render(
      <SpanLinks
        span={makeSpan({ traceId: "source", spanId: "consumer", linkCount: 2 })}
        incoming={false}
      />,
      { wrapper },
    );
    await expect.element(page.getByText("Span not available", { exact: true })).toBeInTheDocument();
    await expect
      .element(page.getByText("Invalid span context", { exact: true }))
      .toBeInTheDocument();
    await expect
      .poll(() => page.getByRole("link", { name: "Link info" }).elements())
      .toHaveLength(2);
  });
});
it("shows authoritative span removal without stale links or a retry error", async () => {
  useSpanLinks.mockReturnValue({
    data: { pages: [{ available: false, items: [], hasNextPage: false }] },
    isSuccess: true,
  });
  const { wrapper } = await createTestRouter("/traces/source/spans/consumer");
  await render(
    <SpanLinks span={makeSpan({ traceId: "source", spanId: "consumer" })} incoming={false} />,
    { wrapper },
  );
  await expect
    .element(page.getByText("The selected span is no longer available.", { exact: true }))
    .toBeInTheDocument();
  await expect.element(page.getByRole("link")).not.toBeInTheDocument();
  await expect.element(page.getByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  await expect
    .element(page.getByText("No links recorded.", { exact: true }))
    .not.toBeInTheDocument();
});
