import { page } from "vite-plus/test/browser";
import { flushSync } from "react-dom";
import { describe, it, expect, vi, beforeEach } from "vite-plus/test";
import { render } from "vitest-browser-react/pure";
import { ServerInfoDialog } from "./server-info-dialog";
import { queryClient } from "@/lib/query-client";
import {
  makeServerInfoResponse,
  makeLargeServerInfoResponse,
  rowValue,
  selectTab,
  setViewport,
} from "@/test/factories";
const { requestMock } = vi.hoisted(() => ({ requestMock: vi.fn() }));
vi.mock("@/lib/graphql", () => ({ gqlClient: { request: requestMock } }));
const writeText = vi.fn();
beforeEach(() => {
  // index.css (which emits this via @theme static) isn't loaded in tests.
  document.documentElement.style.setProperty("--breakpoint-sm", "40rem");
  requestMock.mockReset();
  writeText.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
});
async function openDialog() {
  await render(<ServerInfoDialog />);
  await page.getByRole("button", { name: "Server info" }).click();
  return page.getByRole("dialog").element();
}
describe("ServerInfoDialog", () => {
  it("does not fetch server info until the dialog is opened", async () => {
    requestMock.mockResolvedValue(makeServerInfoResponse());
    await render(<ServerInfoDialog />);
    expect(requestMock).not.toHaveBeenCalled();
  });
  it("shows the version as a badge in the title and uptime/started in the description", async () => {
    requestMock.mockResolvedValue(
      makeServerInfoResponse({
        status: { uptimeMs: 123_000, startedAt: new Date(2026, 8, 23, 6, 0, 47).toISOString() },
      }),
    );
    const dialog = await openDialog();
    await expect
      .element(page.elementLocator(dialog).getByText("v1.2.3", { exact: true }))
      .toBeInTheDocument();
    await expect
      .element(page.elementLocator(dialog).getByText(/Up 2m 3s/, { exact: true }))
      .toBeInTheDocument();
    await expect
      .element(page.elementLocator(dialog).getByText(/started 2026-09-23/, { exact: true }))
      .toBeInTheDocument();
  });
  it("opens on Overview with endpoints, resource usage, and a retention summary only", async () => {
    requestMock.mockResolvedValue(makeServerInfoResponse());
    const dialog = await openDialog();
    const tabs = page.elementLocator(dialog).getByRole("tab").elements();
    await expect
      .poll(() => tabs.map((tab) => tab.textContent))
      .toEqual(["Overview", "Storage", "Runtime"]);
    const { hostname, host } = window.location;
    expect(rowValue(dialog, "OTLP gRPC")).toBe(`${hostname}:4317`);
    expect(rowValue(dialog, "OTLP HTTP")).toBe(`${hostname}:4318`);
    expect(rowValue(dialog, "Web UI")).toBe(host);
    const disk = page.elementLocator(dialog).getByRole("progressbar", { name: "Disk" });
    const memory = page.elementLocator(dialog).getByRole("progressbar", { name: "Memory" });
    await expect
      .poll(() => disk.element().getAttribute("aria-valuetext"))
      .toBe("1.05 MB of 4.29 GB, 0%");
    await expect
      .poll(() => memory.element().getAttribute("aria-valuetext"))
      .toBe("8.39 MB of 537 MB, 1%");
    await expect.poll(() => disk.element().textContent).toContain("1.05 MB of 4.29 GB0%");
    await expect
      .element(
        page
          .elementLocator(dialog)
          .getByText(/Keeps 7d of data, next sweep at \d{4}-/, { exact: true }),
      )
      .toBeInTheDocument();
    await expect
      .element(page.elementLocator(dialog).getByText("Tables", { exact: true }))
      .not.toBeInTheDocument();
    await expect
      .element(page.elementLocator(dialog).getByText("Traces", { exact: true }))
      .not.toBeInTheDocument();
  });
  it("copies the endpoint as the browser host plus the bind port", async () => {
    requestMock.mockResolvedValue(makeServerInfoResponse());
    const dialog = await openDialog();
    await expect
      .element(page.elementLocator(dialog).getByRole("button", { name: "Copy OTLP gRPC" }))
      .toBeInTheDocument();
    await page.elementLocator(dialog).getByRole("button", { name: "Copy OTLP gRPC" }).click();
    expect(writeText).toHaveBeenCalledWith(`${window.location.hostname}:4317`);
  });
  it("shows usage past its limit instead of capping it at 100%", async () => {
    requestMock.mockResolvedValue(
      makeServerInfoResponse({
        storage: { fileSizeBytes: 6_000_000_000, maxSizeBytes: 4_000_000_000 },
      }),
    );
    const dialog = await openDialog();
    await expect
      .element(page.elementLocator(dialog).getByRole("progressbar", { name: "Disk" }))
      .toBeInTheDocument();
    const disk = page.elementLocator(dialog).getByRole("progressbar", { name: "Disk" });
    await expect
      .poll(() => disk.element().getAttribute("aria-valuetext"))
      .toBe("6.00 GB of 4.00 GB, 150%");
    await expect.poll(() => disk.element().textContent).toContain("150%");
  });
  it("rounds usage down so a nearly full resource never reads as full", async () => {
    requestMock.mockResolvedValue(
      makeServerInfoResponse({
        storage: { fileSizeBytes: 3_990_000_000, maxSizeBytes: 4_000_000_000 },
      }),
    );
    const dialog = await openDialog();
    await expect
      .element(page.elementLocator(dialog).getByRole("progressbar", { name: "Disk" }))
      .toBeInTheDocument();
    const disk = page.elementLocator(dialog).getByRole("progressbar", { name: "Disk" });
    await expect
      .poll(() => disk.element().getAttribute("aria-valuetext"))
      .toBe("3.99 GB of 4.00 GB, 99%");
  });
  it("shows a dash without a copy button when a bind address has no port", async () => {
    requestMock.mockResolvedValue(makeServerInfoResponse({ status: { otlpGrpcAddr: "" } }));
    const dialog = await openDialog();
    await expect
      .element(page.elementLocator(dialog).getByText("OTLP gRPC", { exact: true }))
      .toBeInTheDocument();
    expect(rowValue(dialog, "OTLP gRPC")).toBe("—");
    await expect
      .element(page.elementLocator(dialog).getByRole("button", { name: "Copy OTLP gRPC" }))
      .not.toBeInTheDocument();
  });
  it("surfaces a failed sweep on Overview", async () => {
    requestMock.mockResolvedValue(
      makeServerInfoResponse({
        lastSweep: {
          startedAt: new Date(Date.now() - 12 * 60_000).toISOString(),
          durationMs: 850,
          deletedRows: 0,
          maxSizeIterations: 0,
          error: "storage: checkpoint: disk full",
        },
      }),
    );
    const dialog = await openDialog();
    await expect
      .element(
        page.elementLocator(dialog).getByText("storage: checkpoint: disk full", { exact: true }),
      )
      .toBeInTheDocument();
    const error = page
      .elementLocator(dialog)
      .getByText("storage: checkpoint: disk full", { exact: true });
    await expect
      .poll(() => error.element().closest('[data-slot="alert"]')?.className)
      .toContain("text-destructive");
    await expect
      .element(page.elementLocator(dialog).getByText("Last sweep failed", { exact: true }))
      .toBeInTheDocument();
    await selectTab(dialog, "Storage");
    await expect
      .element(page.elementLocator(dialog).getByText("Last sweep failed", { exact: true }))
      .toBeInTheDocument();
    await expect
      .element(
        page.elementLocator(dialog).getByText("storage: checkpoint: disk full", { exact: true }),
      )
      .toBeInTheDocument();
  });
  it("shows file details, retained data, sweep, and tables on the Storage tab", async () => {
    requestMock.mockResolvedValue(makeServerInfoResponse());
    const dialog = await openDialog();
    await selectTab(dialog, "Storage");
    expect(rowValue(dialog, "WAL")).toBe("4.10 KB");
    expect(rowValue(dialog, "Blocks")).toBe("64 used, 64 free");
    expect(rowValue(dialog, "Traces")).toBe("10");
    expect(rowValue(dialog, "Logs")).toBe("40");
    expect(rowValue(dialog, "Retention")).toBe("7d");
    expect(rowValue(dialog, "Next sweep")).toMatch(/^2024-01-02 /);
    expect(rowValue(dialog, "Last sweep")).toBe("Not run yet");
    await expect
      .element(page.elementLocator(dialog).getByText("Max-size iterations", { exact: true }))
      .not.toBeInTheDocument();
    expect(rowValue(dialog, "spans")).toBe("120 rows");
  });
  it("copies the database path and wraps it only at slashes", async () => {
    requestMock.mockResolvedValue(
      makeServerInfoResponse({
        status: {
          config: {
            storagePath: "/var/folders/otelop.duckdb",
            traceCount: 10,
            metricCount: 2,
            logCount: 40,
          },
        },
      }),
    );
    const dialog = await openDialog();
    await selectTab(dialog, "Storage");
    const pathEl = page.elementLocator(dialog).getByTitle("/var/folders/otelop.duckdb");
    await expect.poll(() => pathEl.element().textContent).toBe("/var/folders/otelop.duckdb");
    await expect.poll(() => pathEl.element().querySelectorAll("wbr").length).toBe(3);
    await page.elementLocator(dialog).getByRole("button", { name: "Copy database path" }).click();
    expect(writeText).toHaveBeenCalledWith("/var/folders/otelop.duckdb");
  });
  it("renders the last sweep summary and max-size iterations when present", async () => {
    requestMock.mockResolvedValue(
      makeServerInfoResponse({
        lastSweep: {
          startedAt: new Date(Date.now() - 12 * 60_000).toISOString(),
          durationMs: 850,
          deletedRows: 1234,
          maxSizeIterations: 2,
          error: "",
        },
      }),
    );
    const dialog = await openDialog();
    await selectTab(dialog, "Storage");
    expect(rowValue(dialog, "Last sweep")).toBe("12m ago, deleted 1,234 rows in 850ms");
    const summary = page
      .elementLocator(dialog)
      .getByText("12m ago, deleted 1,234 rows in 850ms", { exact: true });
    await expect.poll(() => summary.element().className).toContain("break-words");
    await expect.poll(() => summary.element().className).not.toContain("truncate");
    await expect.poll(() => summary.element().getAttribute("title")).toBeNull();
    expect(rowValue(dialog, "Max-size iterations")).toBe("2");
  });
  it("shows exporters, debug, and log level on the Runtime tab", async () => {
    requestMock.mockResolvedValue(
      makeServerInfoResponse({
        status: {
          exporters: [
            { name: "backup", url: "https://backup.example.com", protocol: "http" },
            { name: "primary", url: "https://collector.example.com:4317", protocol: "grpc" },
          ],
        },
      }),
    );
    const dialog = await openDialog();
    await selectTab(dialog, "Runtime");
    expect(rowValue(dialog, "backup")).toBe("https://backup.example.com (http)");
    expect(rowValue(dialog, "primary")).toBe("https://collector.example.com:4317 (grpc)");
    await expect
      .element(page.elementLocator(dialog).getByText("None configured", { exact: true }))
      .not.toBeInTheDocument();
    expect(rowValue(dialog, "Debug")).toBe("off");
    expect(rowValue(dialog, "Log level")).toBe("warn");
  });
  it("says no exporters are configured on the Runtime tab", async () => {
    requestMock.mockResolvedValue(makeServerInfoResponse());
    const dialog = await openDialog();
    await selectTab(dialog, "Runtime");
    await expect
      .element(page.elementLocator(dialog).getByText("Exporters", { exact: true }))
      .toBeInTheDocument();
    await expect
      .element(page.elementLocator(dialog).getByText("None configured", { exact: true }))
      .toBeInTheDocument();
  });
  it("keeps showing the last data without an error when a background refetch fails", async () => {
    requestMock.mockResolvedValueOnce(makeServerInfoResponse());
    const dialog = await openDialog();
    await expect
      .element(page.elementLocator(dialog).getByText("OTLP gRPC", { exact: true }))
      .toBeInTheDocument();
    requestMock.mockRejectedValue(new Error("network error"));
    await queryClient.refetchQueries({ queryKey: ["server-info"] });
    expect(queryClient.getQueryState(["server-info"])?.status).toBe("error"); // react-query batches observer notifications onto a timer.
    await flushSync(() => new Promise((resolve) => setTimeout(resolve, 10)));
    await expect
      .element(page.elementLocator(dialog).getByText("OTLP gRPC", { exact: true }))
      .toBeInTheDocument();
    await expect
      .element(
        page.elementLocator(dialog).getByText("Failed to load server info.", { exact: true }),
      )
      .not.toBeInTheDocument();
  });
  it("reports the retention storage applies, not the raw configured string", async () => {
    requestMock.mockResolvedValue(
      makeServerInfoResponse({ storage: { retentionMs: 259_200_000 } }),
    );
    const dialog = await openDialog();
    await expect
      .element(page.elementLocator(dialog).getByText(/Keeps 3d of data/, { exact: true }))
      .toBeInTheDocument();
    await selectTab(dialog, "Storage");
    expect(rowValue(dialog, "Retention")).toBe("3d");
  });
  it("shows an error message when the fetch fails, without the tabbed layout's fixed height", async () => {
    requestMock.mockRejectedValue(new Error("network error"));
    const dialog = await openDialog();
    await expect
      .element(
        page.elementLocator(dialog).getByText("Failed to load server info.", { exact: true }),
      )
      .toBeInTheDocument();
    await expect.poll(() => dialog.className).not.toContain("h-128");
  });
  it("truncates addresses instead of wrapping", async () => {
    requestMock.mockResolvedValue(makeServerInfoResponse());
    const dialog = await openDialog();
    await expect
      .element(page.elementLocator(dialog).getByText(window.location.host, { exact: true }))
      .toBeInTheDocument();
    const webUi = page.elementLocator(dialog).getByText(window.location.host, { exact: true });
    await expect.poll(() => webUi.element().className).toContain("truncate");
  });
  it("formats production-scale values and keeps the full error message available", async () => {
    requestMock.mockResolvedValue(makeLargeServerInfoResponse());
    const dialog = await openDialog();
    const errorText =
      "storage: checkpoint: disk full: no space left on device while writing write-ahead log segment 00000482";
    await expect
      .element(page.elementLocator(dialog).getByText(errorText, { exact: true }))
      .toBeInTheDocument();
    const errorValue = page.elementLocator(dialog).getByText(errorText, { exact: true });
    await expect.poll(() => errorValue.element().className).not.toContain("truncate");
    const disk = page.elementLocator(dialog).getByRole("progressbar", { name: "Disk" });
    await expect
      .poll(() => disk.element().getAttribute("aria-valuetext"))
      .toBe("1.32 GB of 4.00 GB, 33%");
    await selectTab(dialog, "Storage");
    expect(rowValue(dialog, "Traces")).toBe("168,248");
    expect(rowValue(dialog, "Logs")).toBe("3,028,393");
    expect(rowValue(dialog, "metric_points")).toBe("12,884,901 rows");
    const longPath =
      "/var/folders/dx/nrqfyl811vv5504krhcv4r_r0000gn/T/some-really-long-directory-name-that-keeps-going/otelop-production-instance/otelop.duckdb";
    await expect
      .poll(
        () =>
          page.elementLocator(dialog).getByTitle(longPath).element().querySelectorAll("wbr").length,
      )
      .toBeGreaterThan(0);
  });
  it("stacks the tab list above the content on narrow screens", async () => {
    const { innerWidth, innerHeight } = window;
    await setViewport(400, 800);
    try {
      requestMock.mockResolvedValue(makeServerInfoResponse());
      const dialog = await openDialog();
      await expect.element(page.elementLocator(dialog).getByRole("tablist")).toBeInTheDocument();
      const tablist = page.elementLocator(dialog).getByRole("tablist"); // Horizontal is ARIA's default, so Base UI leaves the attribute off.
      await expect
        .poll(() => tablist.element().getAttribute("aria-orientation"))
        .not.toBe("vertical");
    } finally {
      await setViewport(innerWidth, innerHeight);
    }
  });
  it("puts the tab list beside the content on wider screens", async () => {
    requestMock.mockResolvedValue(makeServerInfoResponse());
    const dialog = await openDialog();
    await expect.element(page.elementLocator(dialog).getByRole("tablist")).toBeInTheDocument();
    const tablist = page.elementLocator(dialog).getByRole("tablist");
    await expect.poll(() => tablist.element().getAttribute("aria-orientation")).toBe("vertical");
  });
});
