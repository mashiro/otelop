import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";
import { buildServiceMap, layoutServiceMap } from "@/lib/service-map";
import { makeServiceMapEdge } from "@/test/factories";
import { ServiceMapGraph } from "./service-map-graph";

const layout = layoutServiceMap(
  buildServiceMap([makeServiceMapEdge("frontend", { name: "checkout" }, { calls: 3 })], []),
);

function renderGraph(onOpen = vi.fn()) {
  render(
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
  const map = screen.getByRole("group", { name: "Service map" });
  const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
  return { map, button, width: () => Number(map.getAttribute("viewBox")!.split(" ")[2]) };
}

describe("ServiceMapGraph", () => {
  it("shows the whole map, and the zoom buttons move in and back out", () => {
    const { button, width } = renderGraph();
    const whole = width();
    expect(whole).toBeGreaterThanOrEqual(layout.width);
    expect(button("Zoom out").disabled).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(width()).toBeLessThan(whole);
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    expect(width()).toBeLessThan(whole);

    fireEvent.click(screen.getByRole("button", { name: "Fit to view" }));
    expect(width()).toBe(whole);
  });

  it("stops panning when the button was released outside the map", () => {
    const { map, button } = renderGraph();
    fireEvent.click(button("Zoom in"));
    const before = map.getAttribute("viewBox");
    fireEvent.pointerDown(map, { button: 0, pointerId: 1, clientX: 10, clientY: 10 });
    // No pointerup reached the map; the pointer comes back with no button held.
    fireEvent.pointerMove(map, { pointerId: 1, buttons: 0, clientX: 90, clientY: 70 });
    expect(map.getAttribute("viewBox")).toBe(before);
  });

  it("keeps panning with the first finger when a second one is lifted", () => {
    const { map, button } = renderGraph();
    fireEvent.click(button("Zoom in"));
    fireEvent.pointerDown(map, { button: 0, pointerId: 1, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(map, { pointerId: 1, buttons: 1, clientX: 30, clientY: 10 });
    fireEvent.pointerDown(map, { button: 0, pointerId: 2, clientX: 200, clientY: 200 });
    fireEvent.pointerUp(map, { pointerId: 2, clientX: 200, clientY: 200 });
    const before = map.getAttribute("viewBox");
    fireEvent.pointerMove(map, { pointerId: 1, buttons: 1, clientX: 60, clientY: 10 });
    expect(map.getAttribute("viewBox")).not.toBe(before);
  });

  it("names a control on hover", async () => {
    const { button } = renderGraph();
    fireEvent.mouseEnter(button("Fit to view"));
    fireEvent.mouseMove(button("Fit to view"));
    expect(await screen.findByText("Fit to view")).toBeTruthy();
  });

  it("zooms as far for a wheel that reports lines as for one that reports pixels", () => {
    const pixels = renderGraph();
    fireEvent.wheel(pixels.map, { deltaY: -48, deltaMode: 0 });
    const byPixels = pixels.width();
    cleanup();
    const lines = renderGraph();
    fireEvent.wheel(lines.map, { deltaY: -3, deltaMode: 1 });
    expect(lines.width()).toBeCloseTo(byPixels);
  });

  it("stops offering to zoom in at the closest view", () => {
    const { button } = renderGraph();
    for (let press = 0; press < 6; press++) fireEvent.click(button("Zoom in"));
    expect(button("Zoom in").disabled).toBe(true);
    fireEvent.click(button("Zoom out"));
    expect(button("Zoom in").disabled).toBe(false);
  });

  it("zooms with the wheel", () => {
    const { map, width } = renderGraph();
    const whole = width();
    fireEvent.wheel(map, { deltaY: -200 });
    expect(width()).toBeLessThan(whole);
  });

  it("does not open a node when a drag ends on it", () => {
    const onOpen = vi.fn();
    renderGraph(onOpen);
    const node = screen.getByRole("button", { name: "frontend, Go" });
    fireEvent.pointerDown(node, { button: 0, pointerId: 1, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(node, { pointerId: 1, buttons: 1, clientX: 60, clientY: 40 });
    fireEvent.pointerUp(node, { pointerId: 1, clientX: 60, clientY: 40 });
    fireEvent.click(node);
    expect(onOpen).not.toHaveBeenCalled();

    fireEvent.pointerDown(node, { button: 0, pointerId: 1, clientX: 10, clientY: 10 });
    fireEvent.pointerUp(node, { pointerId: 1, clientX: 10, clientY: 10 });
    fireEvent.click(node);
    expect(onOpen).toHaveBeenCalledOnce();
  });
});
