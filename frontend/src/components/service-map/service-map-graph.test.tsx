import { page, userEvent, commands } from "vite-plus/test/browser";
import { flushSync } from "react-dom";
import { cleanup, render as renderUI } from "vitest-browser-react/pure";
import { describe, expect, it, vi } from "vite-plus/test";
import { buildServiceMap, layoutServiceMap } from "@/lib/service-map";
import { makeServiceMapEdge } from "@/test/factories";
import { ServiceMapGraph } from "./service-map-graph";

const layout = layoutServiceMap(
  buildServiceMap([makeServiceMapEdge("frontend", { name: "checkout" }, { calls: 3 })], []),
);
async function renderGraph(onOpen = vi.fn()) {
  await render(
    <ServiceMapGraph
      layout={layout}
      label="Service map"
      selectedLinkId={null}
      onSelectLink={() => {}}
      nodeDetail={() => "Go"}
      onOpenNode={() => onOpen}
      linkLabel={() => "3"}
    />,
  );
  const map = page.getByRole("group", { name: "Service map" });
  const button = (name: string) => page.getByRole("button", { name }).element();
  return {
    map: map.element(),
    button,
    width: () => Number(map.element().getAttribute("viewBox")!.split(" ")[2]),
  };
}
describe("ServiceMapGraph", () => {
  it("shows the whole map, and the zoom buttons move in and back out", async () => {
    const { button, width } = await renderGraph();
    const whole = width();
    expect(whole).toBeGreaterThanOrEqual(layout.width);
    expect(button("Zoom out").hasAttribute("disabled")).toBe(true);
    await page.getByRole("button", { name: "Zoom in" }).click();
    expect(width()).toBeLessThan(whole);
    await page.getByRole("button", { name: "Zoom in" }).click();
    await page.getByRole("button", { name: "Zoom out" }).click();
    expect(width()).toBeLessThan(whole);
    await page.getByRole("button", { name: "Fit to view" }).click();
    expect(width()).toBe(whole);
  });
  it("stops panning when the button was released outside the map", async () => {
    const { map, button } = await renderGraph();
    await userEvent.click(button("Zoom in"));
    const before = map.getAttribute("viewBox");
    flushSync(() =>
      map.dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          cancelable: true,
          button: 0,
          pointerId: 1,
          clientX: 10,
          clientY: 10,
        }),
      ),
    ); // No pointerup reached the map; the pointer comes back with no button held.
    flushSync(() =>
      map.dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          cancelable: true,
          pointerId: 1,
          buttons: 0,
          clientX: 90,
          clientY: 70,
        }),
      ),
    );
    await expect.poll(() => map.getAttribute("viewBox")).toBe(before);
  });
  it("keeps panning with the first finger when a second one is lifted", async () => {
    const { map, button } = await renderGraph();
    await userEvent.click(button("Zoom in"));
    flushSync(() =>
      map.dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          cancelable: true,
          button: 0,
          pointerId: 1,
          clientX: 10,
          clientY: 10,
        }),
      ),
    );
    flushSync(() =>
      map.dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          cancelable: true,
          pointerId: 1,
          buttons: 1,
          clientX: 30,
          clientY: 10,
        }),
      ),
    );
    flushSync(() =>
      map.dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          cancelable: true,
          button: 0,
          pointerId: 2,
          clientX: 200,
          clientY: 200,
        }),
      ),
    );
    flushSync(() =>
      map.dispatchEvent(
        new PointerEvent("pointerup", {
          bubbles: true,
          cancelable: true,
          pointerId: 2,
          clientX: 200,
          clientY: 200,
        }),
      ),
    );
    const before = map.getAttribute("viewBox");
    flushSync(() =>
      map.dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          cancelable: true,
          pointerId: 1,
          buttons: 1,
          clientX: 60,
          clientY: 10,
        }),
      ),
    );
    await expect.poll(() => map.getAttribute("viewBox")).not.toBe(before);
  });
  it("names a control on hover", async () => {
    const { button } = await renderGraph();
    await userEvent.hover(button("Fit to view"));
    await expect.element(page.getByText("Fit to view", { exact: true })).toBeInTheDocument();
  });
  it("zooms as far for a wheel that reports lines as for one that reports pixels", async () => {
    const pixels = await renderGraph();
    flushSync(() =>
      pixels.map.dispatchEvent(
        new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -48, deltaMode: 0 }),
      ),
    );
    const byPixels = pixels.width();
    await cleanup();
    const lines = await renderGraph();
    flushSync(() =>
      lines.map.dispatchEvent(
        new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -3, deltaMode: 1 }),
      ),
    );
    expect(lines.width()).toBeCloseTo(byPixels);
  });
  it("stops offering to zoom in at the closest view", async () => {
    const { button } = await renderGraph();
    for (let press = 0; press < 6; press++) await userEvent.click(button("Zoom in"));
    expect(button("Zoom in").hasAttribute("disabled")).toBe(true);
    await userEvent.click(button("Zoom out"));
    expect(button("Zoom in").hasAttribute("disabled")).toBe(false);
  });
  it("zooms with the wheel", async () => {
    const { width } = await renderGraph();
    const whole = width();
    await commands.pointer(page.getByRole("group", { name: "Service map" }).selector, [
      { type: "move", x: 450, y: 300 },
      { type: "wheel", deltaY: -200 },
    ]);
    await expect.poll(width).toBeLessThan(whole);
  });
  it("does not open a node when a drag ends on it", async () => {
    const onOpen = vi.fn();
    await renderGraph(onOpen);
    const node = page.getByRole("button", { name: "frontend, Go" });
    await commands.pointer(node.selector, [
      { type: "move", x: 20, y: 20 },
      { type: "down" },
      { type: "move", x: 70, y: 50 },
      { type: "up" },
    ]);
    expect(onOpen).not.toHaveBeenCalled();
    await node.click();
    expect(onOpen).toHaveBeenCalledOnce();
  });
});
async function render(ui: React.ReactNode) {
  const container = document.createElement("div");
  Object.assign(container.style, { width: "900px", height: "600px", display: "flex" });
  document.body.append(container);
  return renderUI(ui, { container });
}
