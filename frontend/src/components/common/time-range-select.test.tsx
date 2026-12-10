import { page } from "vite-plus/test/browser";
import { describe, it, expect } from "vite-plus/test";
import { render } from "vitest-browser-react/pure";
import { TimeRangeSelect } from "./time-range-select";

describe("TimeRangeSelect", () => {
  // Base UI's Select.Value shows the selected item's raw value unless an
  // `items` map is passed — without it, "all" and "custom" showed up
  // lowercase in the trigger instead of their "All"/"Custom" labels.
  it("shows the 'All' label (not the raw 'all' value) when range is all", async () => {
    await render(<TimeRangeSelect range="all" onRangeChange={() => {}} tone="trace" />);
    await expect.element(page.getByText("All", { exact: true })).toBeInTheDocument();
    await expect.element(page.getByText("all", { exact: true })).not.toBeInTheDocument();
  });
  it("shows '1 hour' when range is 1h", async () => {
    await render(<TimeRangeSelect range="1h" onRangeChange={() => {}} tone="trace" />);
    await expect.element(page.getByText("1 hour", { exact: true })).toBeInTheDocument();
  });
  it("shows the 'Custom' label when range is null", async () => {
    await render(<TimeRangeSelect range={null} onRangeChange={() => {}} tone="trace" />);
    await expect.element(page.getByText("Custom", { exact: true })).toBeInTheDocument();
  });
});
