import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";
import { buildServiceMap, layoutServiceMap } from "@/lib/service-map";
import { ServiceMapGraph } from "./service-map-graph";

const layout = layoutServiceMap(
  buildServiceMap(
    [
      {
        source: "frontend",
        target: { kind: "SERVICE", name: "checkout", attributes: {} },
        async: false,
        calls: 3,
        errors: 0,
        p95Ms: 1,
        operationCount: 0,
        operations: [],
      },
    ],
    [],
  ),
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

  it("names a control on hover", async () => {
    const { button } = renderGraph();
    fireEvent.mouseEnter(button("Fit to view"));
    fireEvent.mouseMove(button("Fit to view"));
    expect(await screen.findByText("Fit to view")).toBeTruthy();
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
    fireEvent.pointerMove(node, { pointerId: 1, clientX: 60, clientY: 40 });
    fireEvent.pointerUp(node, { pointerId: 1, clientX: 60, clientY: 40 });
    fireEvent.click(node);
    expect(onOpen).not.toHaveBeenCalled();

    fireEvent.pointerDown(node, { button: 0, pointerId: 1, clientX: 10, clientY: 10 });
    fireEvent.pointerUp(node, { pointerId: 1, clientX: 10, clientY: 10 });
    fireEvent.click(node);
    expect(onOpen).toHaveBeenCalledOnce();
  });
});
