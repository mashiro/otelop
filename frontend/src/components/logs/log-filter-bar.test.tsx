import { page } from "vite-plus/test/browser";
import { beforeEach, describe, expect, it } from "vite-plus/test";
import { createStore } from "jotai";
import { render } from "vitest-browser-react/pure";
import { LogAddFilter, LogFilterBar } from "./log-filter-bar";
import { createTestRouter } from "@/test/router";
import { readFilterQuery } from "@/lib/log-query-state";

beforeEach(() => window.history.replaceState(null, "", "/logs"));
describe("Key / Operator / Value filters", () => {
  it.each([
    ["attributes.http.method", "GET", "POST"],
    ["trace_id", "01000000000000000000000000000000", "02000000000000000000000000000000"],
  ])("adds, edits, disables, enables, and removes %s", async (key, first, second) => {
    const store = createStore();
    const { router, wrapper } = await createTestRouter("/logs", store);
    await render(
      <>
        <LogAddFilter />
        <LogFilterBar />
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
    expect(readFilterQuery(router.state.location.search).filters).toHaveLength(1);
    await page.getByRole("button", { name: `Enable filter ${key}` }).click();
    expect((router.state.location.search.filter ?? []).join(" ")).toBe(
      `${key}:${JSON.stringify(second)}`,
    );
    await page.getByRole("button", { name: `Remove filter ${key}` }).click();
    expect(readFilterQuery(router.state.location.search).filters).toEqual([]);
  });
  it("does not add an invalid key", async () => {
    const store = createStore();
    const { router, wrapper } = await createTestRouter("/logs", store);
    await render(
      <>
        <LogAddFilter />
        <LogFilterBar />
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
    expect(readFilterQuery(router.state.location.search).filters).toEqual([]);
  });
});
it("replaces a standard field with an attribute without retaining its old field mapping", async () => {
  const store = createStore();
  const { router, wrapper } = await createTestRouter(
    "/logs?service=api&filter=trace_id%3A%22abc%22",
    store,
  );
  await render(
    <>
      <LogAddFilter />
      <LogFilterBar />
    </>,
    { wrapper },
  );
  await page.getByRole("button", { name: "Edit filter trace_id" }).click();
  await expect.element(page.getByRole("dialog")).toBeInTheDocument();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabelText("Key", { exact: true }).fill("attributes.http.method");
  await dialog.getByLabelText("Value", { exact: true }).fill("GET");
  await dialog.getByRole("button", { name: "Apply changes" }).click();
  expect((router.state.location.search.filter ?? []).join(" ")).toBe(
    'attributes.http.method:"GET"',
  );
  expect(readFilterQuery(router.state.location.search).filters[0].field).toBeUndefined();
});
