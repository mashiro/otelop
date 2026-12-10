import { page, userEvent } from "vite-plus/test/browser";
import { flushSync } from "react-dom";
import { describe, it, expect, vi } from "vite-plus/test";
import { render } from "vitest-browser-react/pure";
import { DataPointsTable } from "./data-points-table";
import { DataPointDetail } from "./data-point-detail";
import { makeDataPoint, makeMetric, clickFilter } from "@/test/factories";

function attrRow(text: string) {
  return page.getByText(text, { exact: true }).element().closest("tr")!;
}
describe("DataPointsTable", () => {
  it("calls onSelect with the data point id when a row is clicked", async () => {
    const metric = makeMetric({
      dataPoints: [
        makeDataPoint({
          id: "dp-a",
          attributes: { "http.method": "GET", "http.route": "/api/users/{id}" },
        }),
      ],
    });
    const onSelect = vi.fn();
    await render(
      <DataPointsTable
        metric={metric}
        dataPoints={metric.dataPoints}
        selectedId={null}
        onSelect={onSelect}
      />,
    );
    await userEvent.click(attrRow('http.method="GET", http.route="/api/users/{id}"'));
    expect(onSelect).toHaveBeenCalledWith("dp-a");
  });
  it("calls onSelect with null when the selected row is clicked again", async () => {
    const metric = makeMetric({
      dataPoints: [makeDataPoint({ id: "dp-a", attributes: { k: "v" } })],
    });
    const onSelect = vi.fn();
    await render(
      <DataPointsTable
        metric={metric}
        dataPoints={metric.dataPoints}
        selectedId="dp-a"
        onSelect={onSelect}
      />,
    );
    await userEvent.click(attrRow('k="v"'));
    expect(onSelect).toHaveBeenCalledWith(null);
  });
  it.each(["Enter", " "])("toggles row selection with %s", async (key) => {
    const metric = makeMetric({
      dataPoints: [makeDataPoint({ id: "dp-a", attributes: { k: "v" } })],
    });
    const onSelect = vi.fn();
    const { rerender } = await render(
      <DataPointsTable
        metric={metric}
        dataPoints={metric.dataPoints}
        selectedId={null}
        onSelect={onSelect}
      />,
    );
    const row = attrRow('k="v"');
    expect(row.tabIndex).toBe(0);
    flushSync(() =>
      row.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key })),
    );
    expect(onSelect).toHaveBeenLastCalledWith("dp-a");
    await rerender(
      <DataPointsTable
        metric={metric}
        dataPoints={metric.dataPoints}
        selectedId="dp-a"
        onSelect={onSelect}
      />,
    );
    await expect.poll(() => row.getAttribute("aria-selected")).toBe("true");
    flushSync(() =>
      row.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key })),
    );
    expect(onSelect).toHaveBeenLastCalledWith(null);
  });
  it("highlights the selected row", async () => {
    const metric = makeMetric({
      dataPoints: [
        makeDataPoint({ id: "dp-a", attributes: { k: "va" } }),
        makeDataPoint({ id: "dp-b", attributes: { k: "vb" } }),
      ],
    });
    await render(
      <DataPointsTable
        metric={metric}
        dataPoints={metric.dataPoints}
        selectedId="dp-b"
        onSelect={() => {}}
      />,
    );
    await expect.poll(() => attrRow('k="va"').className).not.toContain("bg-metric/10");
    await expect.poll(() => attrRow('k="vb"').className).toContain("bg-metric/10");
  });
  it("does not render an inline detail row for the selected data point", async () => {
    const metric = makeMetric({
      dataPoints: [makeDataPoint({ id: "dp-a", attributes: { k: "v" } })],
    });
    await render(
      <DataPointsTable
        metric={metric}
        dataPoints={metric.dataPoints}
        selectedId="dp-a"
        onSelect={() => {}}
      />,
    );
    await expect
      .element(page.getByRole("heading", { level: 3, name: /^Attributes/ }))
      .not.toBeInTheDocument();
  });
});
describe("DataPointDetail", () => {
  it("shows Timestamp and Value fields", async () => {
    const dp = makeDataPoint({ id: "dp-a", timestamp: "2024-01-01T00:00:00Z", value: 42 });
    await render(<DataPointDetail dp={dp} resource={{}} unit="" isDistribution={false} />);
    await expect.element(page.getByText("Timestamp", { exact: true })).toBeInTheDocument();
    await expect.element(page.getByText("Value", { exact: true })).toBeInTheDocument();
    await expect.element(page.getByText("42", { exact: true })).toBeInTheDocument();
  });
  it("shows the Value field in the metric tone", async () => {
    const dp = makeDataPoint({ id: "dp-a", value: 42 });
    await render(<DataPointDetail dp={dp} resource={{}} unit="" isDistribution={false} />);
    await expect
      .poll(() => page.getByText("42", { exact: true }).element().className)
      .toContain("text-metric");
  });
  it("shows Attributes with full key/value", async () => {
    const dp = makeDataPoint({
      id: "dp-a",
      attributes: { "http.method": "GET", "http.route": "/api/users/{id}" },
    });
    await render(<DataPointDetail dp={dp} resource={{}} unit="" isDistribution={false} />);
    await expect
      .element(page.getByRole("heading", { level: 3, name: /^Attributes/ }))
      .toBeInTheDocument();
    await expect.element(page.getByText("http.method", { exact: true })).toBeInTheDocument();
    await expect.element(page.getByText("GET", { exact: true })).toBeInTheDocument();
    await expect.element(page.getByText("http.route", { exact: true })).toBeInTheDocument();
    await expect.element(page.getByText("/api/users/{id}", { exact: true })).toBeInTheDocument();
  });
  it("hides the Attributes section when the data point has no attributes", async () => {
    const dp = makeDataPoint({ id: "dp-a", attributes: {} });
    await render(
      <DataPointDetail
        dp={dp}
        resource={{ "service.name": "checkout" }}
        unit=""
        isDistribution={false}
      />,
    );
    await expect
      .element(page.getByRole("heading", { level: 3, name: /^Attributes/ }))
      .not.toBeInTheDocument();
  });
  it("hides the Resource section when the metric has no resource", async () => {
    const dp = makeDataPoint({ id: "dp-a", attributes: { k: "v" } });
    await render(<DataPointDetail dp={dp} resource={{}} unit="" isDistribution={false} />);
    await expect
      .element(page.getByRole("heading", { level: 3, name: /^Resource/ }))
      .not.toBeInTheDocument();
  });
  it("shows the Resource section with keys and values when resource is set", async () => {
    const dp = makeDataPoint({ id: "dp-a", attributes: { k: "v" } });
    await render(
      <DataPointDetail
        dp={dp}
        resource={{ "service.name": "checkout", "service.version": "1.2.3" }}
        unit=""
        isDistribution={false}
      />,
    );
    await expect
      .element(page.getByRole("heading", { level: 3, name: /^Resource/ }))
      .toBeInTheDocument();
    await expect.element(page.getByText("service.name", { exact: true })).toBeInTheDocument();
    await expect.element(page.getByText("checkout", { exact: true })).toBeInTheDocument();
    await expect.element(page.getByText("service.version", { exact: true })).toBeInTheDocument();
    await expect.element(page.getByText("1.2.3", { exact: true })).toBeInTheDocument();
  });
  it("shows Count/Sum/Min/Max for distribution metrics, omitting null fields", async () => {
    const dp = makeDataPoint({ id: "dp-a", value: 12.5, count: 10, sum: 125, min: null, max: 20 });
    await render(<DataPointDetail dp={dp} resource={{}} unit="" isDistribution={true} />);
    await expect.element(page.getByText("Count", { exact: true })).toBeInTheDocument();
    await expect.element(page.getByText("10", { exact: true })).toBeInTheDocument();
    await expect.element(page.getByText("Sum", { exact: true })).toBeInTheDocument();
    await expect.element(page.getByText("Max", { exact: true })).toBeInTheDocument();
    await expect.element(page.getByText("Min", { exact: true })).not.toBeInTheDocument();
  });
  it("does not show distribution fields for non-distribution metrics", async () => {
    const dp = makeDataPoint({ id: "dp-a", value: 1, count: 10, sum: 5, min: 1, max: 2 });
    await render(<DataPointDetail dp={dp} resource={{}} unit="" isDistribution={false} />);
    await expect.element(page.getByText("Count", { exact: true })).not.toBeInTheDocument();
    await expect.element(page.getByText("Sum", { exact: true })).not.toBeInTheDocument();
    await expect.element(page.getByText("Min", { exact: true })).not.toBeInTheDocument();
    await expect.element(page.getByText("Max", { exact: true })).not.toBeInTheDocument();
  });
});
it("adds data point attributes and resource values as distinct filter keys", async () => {
  const onFilter = vi.fn();
  await render(
    <DataPointDetail
      dp={makeDataPoint({ attributes: { region: "east" } })}
      resource={{ host: "node-1" }}
      unit=""
      isDistribution={false}
      onFilter={onFilter}
    />,
  );
  await clickFilter("Filter by attributes.region");
  await clickFilter("Filter by resource.host");
  expect(onFilter).toHaveBeenNthCalledWith(1, "attributes.region", "east");
  expect(onFilter).toHaveBeenNthCalledWith(2, "resource.host", "node-1");
});
