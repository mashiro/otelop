import { page, userEvent, commands } from "vite-plus/test/browser";
import { render } from "vitest-browser-react/pure";
import { describe, expect, it, vi } from "vite-plus/test";
import { makeTrace } from "@/test/factories";
import { TraceOverview } from "./trace-overview";

const slider = () => page.getByRole("group", { name: "Visible time range" });
async function setup(
  change: (range: [number, number]) => void,
  range: [number, number] = [0, 100],
) {
  const container = document.createElement("div");
  container.style.width = "1032px";
  document.body.append(container);
  return render(<TraceOverview trace={makeTrace()} range={range} onRangeChange={change} />, {
    container,
  });
}
describe("TraceOverview", () => {
  it("changes the selected start time by keyboard and resets to the full range", async () => {
    const change = vi.fn();
    const { rerender } = await setup(change);
    page.getByRole("slider", { name: "Range start" }).element().focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(change).toHaveBeenCalledWith([0.1, 100], expect.anything());
    await rerender(<TraceOverview trace={makeTrace()} range={[25, 75]} onRangeChange={change} />);
    await slider().dblClick();
    expect(change).toHaveBeenLastCalledWith([0, 100]);
    change.mockClear();
    await userEvent.keyboard("{Escape}");
    expect(change).not.toHaveBeenCalled();
  });
  it("shrinks a selection back to its anchor after dragging starts", async () => {
    const change = vi.fn();
    await setup(change);
    const width = slider().element().getBoundingClientRect().width;
    await commands.pointer(slider().selector, [
      { type: "move", x: width * 0.1, y: 20 },
      { type: "down" },
      { type: "move", x: width * 0.5, y: 20 },
      { type: "move", x: width * 0.101, y: 20 },
      { type: "up" },
    ]);
    expect(change).toHaveBeenCalledWith([10, 50]);
    expect(change).toHaveBeenLastCalledWith([10, 10.1]);
  });
  it.each([
    [0.7, 0.2, [20, 70]],
    [0.1, 1.1, [10, 100]],
    [0.5, -0.1, [0, 50]],
  ])("uses the release coordinate from %s to %s", async (from, to, expected) => {
    const change = vi.fn();
    await setup(change);
    const width = slider().element().getBoundingClientRect().width;
    await commands.pointer(slider().selector, [
      { type: "move", x: Number(from) * width, y: 20 },
      { type: "down" },
      { type: "move", x: Number(to) * width, y: 20 },
      { type: "up" },
    ]);
    expect(change).toHaveBeenLastCalledWith(expected);
    change.mockClear();
    await slider().hover({ position: { x: width / 2, y: 20 } });
    expect(change).not.toHaveBeenCalled();
  });
  it("ignores clicks and cancelled drags", async () => {
    const change = vi.fn();
    await setup(change, [20, 80]);
    await slider().click({ position: { x: 100, y: 20 } });
    expect(change).not.toHaveBeenCalled();
    await commands.pointer(slider().selector, [
      { type: "move", x: 100, y: 20 },
      { type: "down" },
      { type: "cancel" },
      { type: "move", x: 500, y: 20 },
      { type: "up" },
    ]);
    expect(change).not.toHaveBeenCalled();
  });
});
