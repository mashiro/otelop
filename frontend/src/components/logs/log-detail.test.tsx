import { page } from "vite-plus/test/browser";
import { describe, it, expect, vi } from "vite-plus/test";
import { render } from "vitest-browser-react/pure";
import { createTestRouter } from "@/test/router";
import { makeLog } from "@/test/factories";
import { LogDetail } from "./log-detail";

async function renderLog(body: string) {
  const { wrapper } = await createTestRouter("/logs");
  return render(
    <LogDetail
      log={makeLog({ body })}
      onClose={vi.fn()}
      onNavigateToTrace={vi.fn()}
      onShowContext={vi.fn()}
    />,
    { wrapper },
  );
}
describe("LogDetail body", () => {
  it.each(["", " \n\t "])(
    "omits the body section and its filter when visually empty: %j",
    async (body) => {
      await renderLog(body);
      await expect.element(page.getByRole("button", { name: "Overview" })).toBeInTheDocument();
      await expect.element(page.getByRole("button", { name: "Body" })).not.toBeInTheDocument();
      await expect
        .element(page.getByRole("button", { name: "Filter by body" }))
        .not.toBeInTheDocument();
    },
  );
  it("preserves nonempty body text and its filter", async () => {
    const body = "  first line\nsecond line  ";
    await renderLog(body);
    await expect
      .poll(() => page.getByRole("region", { name: "Body" }).element().textContent)
      .toBe(body);
    await expect.element(page.getByRole("button", { name: "Filter by body" })).toBeInTheDocument();
  });
});
