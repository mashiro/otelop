import { page } from "vite-plus/test/browser";
import { describe, it, expect, vi } from "vite-plus/test";
import { render } from "vitest-browser-react/pure";
import { Section } from "./detail-field";

describe("Section", () => {
  it("makes overview collapsible by default", async () => {
    await render(<Section title="Overview">Service details</Section>);
    const trigger = page.getByRole("button", { name: "Overview" });
    await expect.poll(() => trigger.element().getAttribute("aria-expanded")).toBe("true");
    await expect.element(page.getByText("Service details", { exact: true })).toBeInTheDocument();
    await trigger.click();
    await expect.poll(() => trigger.element().getAttribute("aria-expanded")).toBe("false");
    await expect
      .element(page.getByText("Service details", { exact: true }))
      .not.toBeInTheDocument();
    await trigger.click();
    await expect.poll(() => trigger.element().getAttribute("aria-expanded")).toBe("true");
    await expect.element(page.getByText("Service details", { exact: true })).toBeInTheDocument();
  });
  it("keeps header actions separate from the disclosure", async () => {
    const onAction = vi.fn();
    await render(
      <Section title="Body" action={<button onClick={onAction}>Filter body</button>}>
        Message
      </Section>,
    );
    const trigger = page.getByRole("button", { name: "Body" });
    const action = page.getByRole("button", { name: "Filter body" });
    expect(trigger.element().contains(action.element())).toBe(false);
    await action.click();
    expect(onAction).toHaveBeenCalledOnce();
    await expect.poll(() => trigger.element().getAttribute("aria-expanded")).toBe("true");
  });
  it("supports an initially expanded disclosure with a count", async () => {
    await render(
      <Section title="Attributes" count={2}>
        Values
      </Section>,
    );
    const trigger = page.getByRole("button", { name: "Attributes 2" });
    await expect.poll(() => trigger.element().getAttribute("aria-expanded")).toBe("true");
    await expect.element(page.getByText("Values", { exact: true })).toBeInTheDocument();
    await trigger.click();
    await expect.poll(() => trigger.element().getAttribute("aria-expanded")).toBe("false");
    await expect.element(page.getByText("Values", { exact: true })).not.toBeInTheDocument();
    await trigger.click();
    await expect.poll(() => trigger.element().getAttribute("aria-expanded")).toBe("true");
    await expect.element(page.getByText("Values", { exact: true })).toBeInTheDocument();
  });
});
