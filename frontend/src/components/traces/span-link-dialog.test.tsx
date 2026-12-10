import { page } from "vite-plus/test/browser";
import { flushSync } from "react-dom";
import { render } from "vitest-browser-react/pure";
import { expect, it, vi } from "vite-plus/test";
import { createTestRouter } from "@/test/router";
import { SpanLinks } from "./span-links";
import { SpanLinkDialog } from "./span-link-dialog";
import { makeSpan } from "@/test/factories";

const mocks = vi.hoisted(() => ({ detail: vi.fn(), list: vi.fn() }));
vi.mock("@/hooks/use-span-link", () => ({ useSpanLink: mocks.detail }));
vi.mock("@/hooks/use-span-links", () => ({ useSpanLinks: mocks.list }));
const link = {
  sourceTraceId: "source",
  sourceSpanId: "origin",
  ordinal: 24,
  traceId: "target",
  spanId: "destination",
  source: { traceId: "source", spanId: "origin", name: "consume", serviceName: "worker" },
  target: { traceId: "target", spanId: "destination", name: "publish", serviceName: "api" },
  attributes: { "message.id": "event-24" },
  traceState: "",
  flags: 0,
  droppedAttributesCount: 0,
};
function seed() {
  mocks.detail.mockReturnValue({ isSuccess: true, data: link });
  mocks.list.mockReturnValue({ data: { pages: [{ items: [link] }] } });
}
it("keeps link identity in URL history and opens destination Details", async () => {
  seed();
  const { router, wrapper } = await createTestRouter(
    "/traces/target/spans/destination?spanTab=referenced-by&range=6h",
  );
  await render(
    <>
      <SpanLinks span={makeSpan({ traceId: "target", spanId: "destination" })} incoming />
      <SpanLinkDialog />
    </>,
    { wrapper },
  );
  await expect.element(page.getByText("event-24", { exact: true })).not.toBeInTheDocument();
  await page.getByRole("link", { name: "Link info" }).click();
  await expect.element(page.getByRole("dialog", { name: "SpanLink" })).toBeInTheDocument();
  expect(router.state.location.search.link).toBe("source/origin/24");
  await expect.element(page.getByText("event-24", { exact: true })).toBeInTheDocument();
  flushSync(() => router.history.back());
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  expect(router.state.location.search.spanTab).toBe("referenced-by");
  flushSync(() => router.history.forward());
  await expect.element(page.getByRole("dialog")).toBeInTheDocument();
  await page.getByRole("link", { name: "publish" }).click();
  await expect.poll(() => router.state.location.search.spanTab).toBeUndefined();
  expect(router.state.location.search.link).toBeUndefined();
  expect(router.state.location.search.range).toBe("6h");
});
it("loads a direct detail URL without list data and closes to its parent context", async () => {
  seed();
  const { router, wrapper } = await createTestRouter(
    "/traces/target/spans/destination?spanTab=referenced-by&link=source%2Forigin%2F24",
  );
  await render(<SpanLinkDialog />, { wrapper });
  await expect.element(page.getByRole("dialog")).toBeInTheDocument();
  expect(mocks.detail).toHaveBeenCalledWith({
    sourceTraceId: "source",
    sourceSpanId: "origin",
    ordinal: 24,
  });
  await page.getByRole("button", { name: "Close" }).click();
  await expect.poll(() => router.state.location.search.link).toBeUndefined();
  expect(router.state.location.search.spanTab).toBe("referenced-by");
});
it("shows deleted links without substituting another recorded link", async () => {
  mocks.detail.mockReturnValue({ isSuccess: true, data: null });
  const { wrapper } = await createTestRouter(
    "/traces/target/spans/destination?link=source%2Forigin%2F24",
  );
  await render(<SpanLinkDialog />, { wrapper });
  await expect
    .element(page.getByText("This SpanLink is no longer available.", { exact: true }))
    .toBeInTheDocument();
  await expect.element(page.getByText("event-24", { exact: true })).not.toBeInTheDocument();
});
it("identifies both services and keeps unavailable target context readable", async () => {
  seed();
  mocks.detail.mockReturnValue({ isSuccess: true, data: { ...link, target: null } });
  const { wrapper } = await createTestRouter(
    "/traces/source/spans/origin?link=source%2Forigin%2F24",
  );
  await render(<SpanLinkDialog />, { wrapper });
  await expect.element(page.getByText("worker", { exact: true })).toBeInTheDocument();
  await expect.element(page.getByText("Referenced span", { exact: true })).toBeInTheDocument();
  await expect.element(page.getByText("Span not available", { exact: true })).toBeInTheDocument();
  await expect.element(page.getByText("destination", { exact: true })).toBeInTheDocument();
  await expect.element(page.getByRole("table", { name: "Link attributes" })).toBeInTheDocument();
  await expect.element(page.getByText("event-24", { exact: true })).toBeInTheDocument();
});
