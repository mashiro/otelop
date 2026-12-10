import { clickFilter } from "@/test/factories";
import { page } from "vite-plus/test/browser";
import { describe, it, expect, vi } from "vite-plus/test";
import { render } from "vitest-browser-react/pure";
import { KVSection } from "./kv-section";

describe("KVSection", () => {
  it("can collapse and reopen attributes without losing their values", async () => {
    await render(<KVSection title="Attributes" data={{ method: "POST", retries: 0 }} />);
    const trigger = page.getByRole("button", { name: "Attributes 2" });
    await expect.poll(() => trigger.element().getAttribute("aria-expanded")).toBe("true");
    await trigger.click();
    await expect.poll(() => trigger.element().getAttribute("aria-expanded")).toBe("false");
    await trigger.click();
    await expect.element(page.getByText("POST", { exact: true })).toBeInTheDocument();
    await expect.element(page.getByText("0", { exact: true })).toBeInTheDocument();
  });
  it("renders structured values without losing their type and filters the original value", async () => {
    const filter = vi.fn();
    const value = { enabled: false, regions: ["jp", "us"] };
    const { rerender } = await render(<KVSection title="Resource" data={{ config: value }} />);
    await expect
      .element(page.getByText(JSON.stringify(value), { exact: true }))
      .toBeInTheDocument();
    await rerender(<KVSection title="Resource" data={{ config: value }} onFilter={filter} />);
    await clickFilter("Filter where present resource.config");
    expect(filter).toHaveBeenCalledWith("config", value);
  });
  it("expands long values with an accessible disclosure", async () => {
    const value = "long attribute ".repeat(20);
    await render(<KVSection title="Attributes" data={{ message: value }} />);
    const button = page.getByRole("button", { name: "Show more message" });
    await expect.poll(() => button.element().getAttribute("aria-expanded")).toBe("false");
    await button.click();
    await expect
      .poll(() =>
        page
          .getByRole("button", { name: "Show less message" })
          .element()
          .getAttribute("aria-expanded"),
      )
      .toBe("true");
  });
});
it("does not clip short multiline attributes without a disclosure", async () => {
  await render(<KVSection title="Attributes" data={{ message: "first\nsecond\nthird" }} />);
  const value = page.getByText("first second third", { exact: true });
  expect(value.element().classList.contains("line-clamp-2")).toBe(false);
  await expect
    .element(page.getByRole("button", { name: "Show more message" }))
    .not.toBeInTheDocument();
});
