import { page } from "vite-plus/test/browser";
import { describe, expect, it } from "vite-plus/test";
import { render } from "vitest-browser-react/pure";
import { ChartTooltipBody } from "./chart-tooltip";

describe("ChartTooltipBody", () => {
  it("shows the time and one row per series in its color", async () => {
    await render(
      <ChartTooltipBody
        time="01:16:00"
        rows={[
          { label: "p50", color: "var(--chart-6)", value: "37.5ms" },
          { label: "p95", color: "var(--chart-5)", value: "—" },
        ]}
      />,
    );
    await expect.element(page.getByText("01:16:00", { exact: true })).toBeInTheDocument();
    const value = page.getByText("37.5ms", { exact: true });
    expect(value.element().style.color).toBe("var(--chart-6)");
    await expect.element(page.getByText("p95", { exact: true })).toBeInTheDocument();
    await expect.element(page.getByText("—", { exact: true })).toBeInTheDocument();
  });
});
