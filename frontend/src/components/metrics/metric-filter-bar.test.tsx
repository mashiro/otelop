import { page } from "vite-plus/test/browser";
import { beforeEach, describe, expect, it } from "vite-plus/test";
import { createStore } from "jotai";
import { render } from "vitest-browser-react/pure";
import { MetricAddFilter, MetricFilterBar } from "./metric-filter-bar";
import { createTestRouter } from "@/test/router";
import { metricFields } from "@/lib/metric-search";
import { readFilterQuery } from "@/lib/log-query-state";

beforeEach(() => window.history.replaceState(null, "", "/metrics"));
describe("Key / Operator / Value filters", () => {
  it.each([
    ["attributes.http.method", "GET", "POST"],
    ["name", "http.requests", "jobs.completed"],
    ["service_name", "api", "worker"],
    ["resource.deployment.environment", "prod", "staging"],
  ])("adds, edits, disables, enables, and removes %s", async (key, first, second) => {
    const store = createStore();
    const { router, wrapper } = await createTestRouter("/metrics", store);
    await render(
      <>
        <MetricAddFilter />
        <MetricFilterBar />
      </>,
      { wrapper },
    );
    await page.getByRole("button", { name: "Add filter" }).click();
    await expect.element(page.getByRole("dialog")).toBeInTheDocument();
    const dialog = page.getByRole("dialog");
    await expect.element(dialog.getByLabelText("Operator", { exact: true })).toBeInTheDocument();
    await dialog.getByLabelText("Key", { exact: true }).fill(key);
    await dialog.getByLabelText("Value", { exact: true }).fill(first);
    await dialog.getByRole("button", { name: "Add filter" }).click();
    expect((router.state.location.search.filter ?? []).join(" ")).toBe(
      `${key}:${JSON.stringify(first)}`,
    );
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    await page.getByRole("button", { name: `Edit filter ${key}` }).click();
    await expect.element(page.getByRole("dialog")).toBeInTheDocument();
    const edit = page.getByRole("dialog");
    await edit.getByLabelText("Value", { exact: true }).fill(second);
    await edit.getByRole("button", { name: "Apply changes" }).click();
    expect((router.state.location.search.filter ?? []).join(" ")).toBe(
      `${key}:${JSON.stringify(second)}`,
    );
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    await page.getByRole("button", { name: `Disable filter ${key}` }).click();
    expect((router.state.location.search.filter ?? []).join(" ")).toBe("");
    expect(readFilterQuery(router.state.location.search, metricFields).filters).toHaveLength(1);
    await page.getByRole("button", { name: `Enable filter ${key}` }).click();
    expect((router.state.location.search.filter ?? []).join(" ")).toBe(
      `${key}:${JSON.stringify(second)}`,
    );
    await page.getByRole("button", { name: `Remove filter ${key}` }).click();
    expect(readFilterQuery(router.state.location.search, metricFields).filters).toEqual([]);
  });
  it("does not add an invalid key", async () => {
    const store = createStore();
    const { router, wrapper } = await createTestRouter("/metrics", store);
    await render(
      <>
        <MetricAddFilter />
        <MetricFilterBar />
      </>,
      { wrapper },
    );
    await page.getByRole("button", { name: "Add filter" }).click();
    await expect.element(page.getByRole("dialog")).toBeInTheDocument();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Add filter" }).click();
    await expect
      .poll(() => page.getByRole("alert").element().textContent)
      .toContain("attributes.key");
    expect(readFilterQuery(router.state.location.search, metricFields).filters).toEqual([]);
  });
});
