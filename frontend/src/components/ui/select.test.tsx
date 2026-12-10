import { describe, it, expect, afterEach } from "vite-plus/test";
import { render, cleanup } from "vitest-browser-react/pure";
import { Select, SelectTrigger, SelectValue } from "./select";

afterEach(cleanup); // SelectTrigger renders directly inside the trigger (SelectContent is the
// only portaled part of Base UI's Select), so it can be queried straight
// from the render container without opening the popup.
async function renderTrigger(props: React.ComponentProps<typeof SelectTrigger>) {
  const { container } = await render(
    <Select items={[{ value: "a", label: "A" }]} defaultValue="a">
      <SelectTrigger {...props}>
        <SelectValue />
      </SelectTrigger>
    </Select>,
  );
  return container.querySelector('[data-slot="select-trigger"]') as HTMLElement;
}
describe("SelectTrigger", () => {
  it("defaults to the neutral focus ring and default variant", async () => {
    const trigger = await renderTrigger({});
    await expect.poll(() => trigger.className).toContain("focus-visible:border-ring");
    await expect.poll(() => trigger.className).toContain("focus-visible:ring-ring/50");
    await expect.poll(() => trigger.className).not.toContain("bg-muted/50");
  });
  it.each([
    ["trace", "focus-visible:border-trace/60", "focus-visible:ring-trace/20"],
    ["metric", "focus-visible:border-metric/60", "focus-visible:ring-metric/20"],
    ["log", "focus-visible:border-log/60", "focus-visible:ring-log/20"],
  ] as const)(
    "applies the %s tone's focus ring and drops the neutral one",
    async (tone, border, ring) => {
      const trigger = await renderTrigger({ tone });
      await expect.poll(() => trigger.className).toContain(border);
      await expect.poll(() => trigger.className).toContain(ring);
      await expect.poll(() => trigger.className).not.toContain("focus-visible:border-ring");
      await expect.poll(() => trigger.className).not.toContain("focus-visible:ring-ring/50");
    },
  );
  it.each([
    ["default", "data-[size=default]:h-8"],
    ["sm", "data-[size=sm]:h-7"],
  ] as const)(
    "sets data-size=%s and keeps the matching height class",
    async (size, expectedClass) => {
      const trigger = await renderTrigger({ size });
      await expect.poll(() => trigger.getAttribute("data-size")).toBe(size);
      await expect.poll(() => trigger.className).toContain(expectedClass);
    },
  );
  it("merges a caller className alongside the variant classes", async () => {
    const trigger = await renderTrigger({ tone: "trace", className: "min-w-18" });
    await expect.poll(() => trigger.className).toContain("min-w-18");
    await expect.poll(() => trigger.className).toContain("focus-visible:border-trace/60");
  });
});
