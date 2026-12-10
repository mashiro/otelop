import { page } from "vite-plus/test/browser";
import { describe, expect, it } from "vite-plus/test";
import { render } from "vitest-browser-react/pure";
import { Button } from "./button";

describe("Button", () => {
  it("applies ghost-muted's hover chrome and muted text color", async () => {
    await render(<Button variant="ghost-muted">Label</Button>);
    const button = page.getByRole("button", { name: "Label" });
    await expect.poll(() => button.element().className).toContain("hover:bg-muted");
    await expect.poll(() => button.element().className).toContain("hover:text-foreground");
    await expect.poll(() => button.element().className).toContain("aria-expanded:bg-muted");
    await expect.poll(() => button.element().className).toContain("aria-expanded:text-foreground");
    await expect.poll(() => button.element().className).toContain("dark:hover:bg-muted/50");
    await expect.poll(() => button.element().className).toContain("text-muted-foreground");
  });
  it("applies success's tinted background and stays fully opaque while disabled", async () => {
    await render(
      <Button variant="success" disabled>
        Live
      </Button>,
    );
    const button = page.getByRole("button", { name: "Live" });
    await expect.poll(() => button.element().className).toContain("bg-success/10");
    await expect.poll(() => button.element().className).toContain("text-success");
    await expect.poll(() => button.element().className).toContain("hover:bg-success/20");
    await expect.poll(() => button.element().className).toContain("dark:bg-success/15");
    await expect.poll(() => button.element().className).toContain("dark:hover:bg-success/25");
    await expect.poll(() => button.element().className).toContain("disabled:opacity-100");
  });
  it("applies ghost-toggle's hover-only aria-expanded highlight", async () => {
    await render(<Button variant="ghost-toggle">Toggle</Button>);
    const button = page.getByRole("button", { name: "Toggle" });
    await expect.poll(() => button.element().className).toContain("hover:bg-muted");
    await expect.poll(() => button.element().className).toContain("hover:text-foreground");
    await expect
      .poll(() => button.element().className)
      .toContain("aria-expanded:not-hover:bg-transparent");
    await expect.poll(() => button.element().className).toContain("dark:hover:bg-muted/50"); // ghost-toggle drops ghost's persistent aria-expanded highlight.
    await expect.poll(() => button.element().className).not.toContain("aria-expanded:bg-muted");
  });
  it.each([
    ["trace", "text-trace"],
    ["metric", "text-metric"],
    ["log", "text-log"],
  ] as const)("applies tone=%s as %s", async (tone, expectedClass) => {
    await render(<Button tone={tone}>Label</Button>);
    const button = page.getByRole("button", { name: "Label" });
    await expect.poll(() => button.element().className).toContain(expectedClass);
  });
  it("applies no tone color by default", async () => {
    await render(<Button>Label</Button>);
    const button = page.getByRole("button", { name: "Label" });
    await expect.poll(() => button.element().className).not.toContain("text-trace");
    await expect.poll(() => button.element().className).not.toContain("text-metric");
    await expect.poll(() => button.element().className).not.toContain("text-log");
  });
});
