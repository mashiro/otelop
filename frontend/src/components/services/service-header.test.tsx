import { page } from "vite-plus/test/browser";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createStore } from "jotai";
import { render } from "vitest-browser-react/pure";
import { createTestRouter } from "@/test/router";
import { queryClient } from "@/lib/query-client";
import { ServiceHeader } from "./service-header";

const { requestMock } = vi.hoisted(() => ({ requestMock: vi.fn() }));
vi.mock("@/lib/graphql", () => ({ gqlClient: { request: requestMock } }));
beforeEach(() => {
  queryClient.clear();
  requestMock.mockReset();
  requestMock.mockResolvedValue({
    services: [{ name: "checkout" }, { name: "payments" }],
    filterSuggestions: [],
  });
});
async function openScopeFilter() {
  await page.getByRole("button", { name: "Scope filter" }).click();
  return page.getByRole("dialog").element();
}
describe("ServiceHeader", () => {
  it("shows the selected service", async () => {
    const { wrapper } = await createTestRouter("/traces?service=checkout", createStore());
    await render(<ServiceHeader tab="traces" />, { wrapper });
    await expect
      .poll(() => page.getByRole("combobox", { name: "Service" }).element().textContent)
      .toContain("checkout");
  });
  it("adds a resource scope filter shared by every tab", async () => {
    const { router, wrapper } = await createTestRouter("/traces?service=checkout", createStore());
    await render(<ServiceHeader tab="traces" />, { wrapper });
    const dialog = await openScopeFilter();
    await page.elementLocator(dialog).getByLabelText("Key", { exact: true }).fill("resource.env");
    await page.elementLocator(dialog).getByLabelText("Value", { exact: true }).fill("prod");
    await page.elementLocator(dialog).getByRole("button", { name: "Add filter" }).click();
    expect(router.state.location.search.scope).toEqual(['resource.env:"prod"']);
    expect(router.state.location.search.filter).toBeUndefined();
  });
  it("rejects keys outside the resource namespace", async () => {
    const { router, wrapper } = await createTestRouter("/traces?service=checkout", createStore());
    await render(<ServiceHeader tab="traces" />, { wrapper });
    const dialog = await openScopeFilter();
    await page
      .elementLocator(dialog)
      .getByLabelText("Key", { exact: true })
      .fill("attributes.http.route");
    await page.elementLocator(dialog).getByLabelText("Value", { exact: true }).fill("/a");
    await page.elementLocator(dialog).getByRole("button", { name: "Add filter" }).click();
    await expect
      .poll(() => page.elementLocator(dialog).getByRole("alert").element().textContent)
      .toBe("Choose a resource.key.");
    expect(router.state.location.search.scope).toBeUndefined();
  });
  it("links back to the Services page keeping the time window", async () => {
    const { wrapper } = await createTestRouter("/traces?service=checkout&range=6h", createStore());
    await render(<ServiceHeader tab="traces" />, { wrapper });
    await expect
      .poll(() => page.getByRole("link", { name: "Services" }).element().getAttribute("href"))
      .toBe("/?range=6h");
  });
  it("links back with the time window from Metrics, whose URL carries none", async () => {
    const { router, wrapper } = await createTestRouter(
      "/summary?service=checkout&range=6h",
      createStore(),
    );
    await router.navigate({ to: "/metrics", search: { service: "checkout" } });
    await render(<ServiceHeader tab="metrics" />, { wrapper });
    await expect
      .poll(() => page.getByRole("link", { name: "Services" }).element().getAttribute("href"))
      .toBe("/?range=6h");
  });
  it("shows the time window on event tabs but not on Metrics", async () => {
    const { wrapper } = await createTestRouter("/traces?service=checkout", createStore());
    const view = await render(<ServiceHeader tab="summary" />, { wrapper });
    await expect.element(page.getByRole("combobox", { name: "Time range" })).toBeInTheDocument();
    await view.rerender(<ServiceHeader tab="metrics" />);
    await expect
      .element(page.getByRole("combobox", { name: "Time range" }))
      .not.toBeInTheDocument();
    await expect.element(page.getByText("All retained data", { exact: true })).toBeInTheDocument();
  });
  it("switches from a summary to all services and back to a single service", async () => {
    const { router, wrapper } = await createTestRouter(
      "/summary?service=checkout&range=6h&scope=resource.env%3Aprod",
      createStore(),
    );
    await render(<ServiceHeader tab="summary" />, { wrapper });
    const picker = page.getByRole("combobox", { name: "Service" });
    await picker.click();
    await page.getByRole("option", { name: "All services" }).click();
    await expect.poll(() => router.state.location.pathname).toBe("/traces");
    expect(router.state.location.search).toEqual({ range: "6h", scope: ["resource.env:prod"] });
    await expect.element(page.getByRole("button", { name: "Scope filter" })).toBeInTheDocument();
    await picker.click();
    await page.getByRole("option", { name: "payments" }).click();
    await expect.poll(() => router.state.location.search.service).toBe("payments");
  });
});
