import { afterEach, describe, expect, it } from "vite-plus/test";
import { cleanup, render, screen } from "@testing-library/react";
import { ChartTooltipBody } from "./chart-tooltip";

afterEach(cleanup);

describe("ChartTooltipBody", () => {
  it("shows the time and one row per series in its color", () => {
    render(
      <ChartTooltipBody
        time="01:16:00"
        rows={[
          { label: "p50", color: "var(--chart-6)", value: "37.5ms" },
          { label: "p95", color: "var(--chart-5)", value: "—" },
        ]}
      />,
    );
    expect(screen.getByText("01:16:00")).toBeTruthy();
    const value = screen.getByText("37.5ms");
    expect(value.style.color).toBe("var(--chart-6)");
    expect(screen.getByText("p95")).toBeTruthy();
    expect(screen.getByText("—")).toBeTruthy();
  });
});
