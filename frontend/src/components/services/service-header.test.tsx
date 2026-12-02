import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createStore } from "jotai";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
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
afterEach(cleanup);

async function openScopeFilter() {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Scope filter" }));
  });
  return screen.findByRole("dialog");
}

describe("ServiceHeader", () => {
  it("shows the selected service", async () => {
    const { wrapper } = await createTestRouter("/traces?service=checkout", createStore());
    render(<ServiceHeader tab="traces" />, { wrapper });
    expect(screen.getByRole("combobox", { name: "Service" }).textContent).toContain("checkout");
  });

  it("adds a resource scope filter shared by every tab", async () => {
    const { router, wrapper } = await createTestRouter("/traces?service=checkout", createStore());
    render(<ServiceHeader tab="traces" />, { wrapper });
    const dialog = await openScopeFilter();
    fireEvent.change(within(dialog).getByLabelText("Key"), { target: { value: "resource.env" } });
    fireEvent.change(within(dialog).getByLabelText("Value"), { target: { value: "prod" } });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Add filter" }));
    });
    expect(router.state.location.search.scope).toEqual(['resource.env:"prod"']);
    expect(router.state.location.search.filter).toBeUndefined();
  });

  it("rejects keys outside the resource namespace", async () => {
    const { router, wrapper } = await createTestRouter("/traces?service=checkout", createStore());
    render(<ServiceHeader tab="traces" />, { wrapper });
    const dialog = await openScopeFilter();
    fireEvent.change(within(dialog).getByLabelText("Key"), {
      target: { value: "attributes.http.route" },
    });
    fireEvent.change(within(dialog).getByLabelText("Value"), { target: { value: "/a" } });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Add filter" }));
    });
    expect(within(dialog).getByRole("alert").textContent).toBe("Choose a resource.key.");
    expect(router.state.location.search.scope).toBeUndefined();
  });

  it("links back to the Services page keeping the time window", async () => {
    const { wrapper } = await createTestRouter("/traces?service=checkout&range=6h", createStore());
    render(<ServiceHeader tab="traces" />, { wrapper });
    expect(screen.getByRole("link", { name: "Services" }).getAttribute("href")).toBe("/?range=6h");
  });

  it("links back with the time window from Metrics, whose URL carries none", async () => {
    const { router, wrapper } = await createTestRouter(
      "/summary?service=checkout&range=6h",
      createStore(),
    );
    await router.navigate({ to: "/metrics", search: { service: "checkout" } });
    render(<ServiceHeader tab="metrics" />, { wrapper });
    expect(screen.getByRole("link", { name: "Services" }).getAttribute("href")).toBe("/?range=6h");
  });

  it("shows the time window on event tabs but not on Metrics", async () => {
    const { wrapper } = await createTestRouter("/traces?service=checkout", createStore());
    const view = render(<ServiceHeader tab="summary" />, { wrapper });
    expect(screen.getByRole("combobox", { name: "Time range" })).toBeTruthy();
    view.rerender(<ServiceHeader tab="metrics" />);
    expect(screen.queryByRole("combobox", { name: "Time range" })).toBeNull();
    expect(screen.getByText("All retained data")).toBeTruthy();
  });

  it("hides scope filters until a service is chosen", async () => {
    const { wrapper } = await createTestRouter("/traces/abc", createStore());
    render(<ServiceHeader tab="traces" />, { wrapper });
    expect(screen.queryByRole("button", { name: "Scope filter" })).toBeNull();
  });
});
