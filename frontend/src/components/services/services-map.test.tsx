import type { ServiceMapEdge } from "@/lib/service-map";
import { page, userEvent } from "vite-plus/test/browser";
import { flushSync } from "react-dom";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createStore } from "jotai";
import { render } from "vitest-browser-react/pure";
import { createTestRouter } from "@/test/router";
import { queryClient } from "@/lib/query-client";
import { makeService as service, makeServiceMapEdge } from "@/test/factories";
import { ServicesPage } from "./services-page";

const { requestMock } = vi.hoisted(() => ({ requestMock: vi.fn() }));
vi.mock("@/lib/graphql", () => ({ gqlClient: { request: requestMock } }));
const edges: ServiceMapEdge[] = [
  {
    source: "frontend",
    target: { kind: "SERVICE", name: "checkout", attributes: {} },
    async: false,
    calls: 1200,
    errors: 0,
    p95Ms: 34,
    operationCount: 1,
    operations: [
      {
        name: "POST /charge",
        spanService: "frontend",
        spanKind: "Client",
        calls: 1200,
        errors: 0,
        p95Ms: 34,
      },
    ],
  },
  {
    source: "checkout",
    target: {
      kind: "DATABASE",
      name: "postgresql",
      attributes: { "db.namespace": "shop", "db.system.name": "postgresql" },
    },
    async: false,
    calls: 400,
    errors: 100,
    p95Ms: 8.5,
    operationCount: 12,
    operations: [
      {
        name: "INSERT",
        spanService: "checkout",
        spanKind: "Client",
        calls: 300,
        errors: 100,
        p95Ms: 9,
      },
    ],
  },
];
beforeEach(() => {
  queryClient.clear();
  requestMock.mockReset();
  requestMock.mockImplementation(() => ({
    services: [service("frontend", "nodejs"), service("checkout", "go"), service("idle", null)],
    metrics: { items: [], hasNextPage: false, endCursor: null },
    serviceMap: edges,
  }));
});
async function renderMap(href = "/?view=map") {
  const routing = await createTestRouter(href, createStore());
  await render(<ServicesPage />, { wrapper: routing.wrapper });
  await expect.element(page.getByRole("group", { name: "Service map" })).toBeInTheDocument();
  const map = page.getByRole("group", { name: "Service map" });
  return { ...routing, map: map.element() };
}
describe("services map", () => {
  it("switches between the list and the map through the URL", async () => {
    const routing = await createTestRouter("/", createStore());
    await render(<ServicesPage />, { wrapper: routing.wrapper });
    await expect.element(page.getByRole("columnheader", { name: "Service" })).toBeInTheDocument();
    await page.getByRole("tab", { name: "Map" }).click();
    await expect.element(page.getByRole("group", { name: "Service map" })).toBeInTheDocument();
    expect(routing.router.state.location.search.view).toBe("map");
    await page.getByRole("tab", { name: "List" }).click();
    await expect.element(page.getByRole("columnheader", { name: "Service" })).toBeInTheDocument();
    expect(routing.router.state.location.search.view).toBeUndefined();
  });
  it("keeps the map's zoom and selected call behind the list", async () => {
    const { map } = await renderMap();
    await page.getByRole("button", { name: "Zoom in" }).click();
    await page
      .elementLocator(map)
      .getByRole("button", { name: /^frontend to checkout/ })
      .click();
    await page.getByRole("tab", { name: "List" }).click();
    await expect.element(page.getByRole("columnheader", { name: "Service" })).toBeInTheDocument(); // Behind the list the call's panel is gone, and Escape with it.
    await expect
      .element(page.getByRole("region", { name: "Selected call" }))
      .not.toBeInTheDocument();
    await page.getByRole("tab", { name: "Map" }).click();
    await expect.element(page.getByRole("region", { name: "Selected call" })).toBeInTheDocument();
    await expect
      .poll(
        () =>
          (page.getByRole("button", { name: "Zoom out" }).element() as HTMLButtonElement).disabled,
      )
      .toBe(false);
  });
  it("does not read the map while the list is shown", async () => {
    const routing = await createTestRouter("/", createStore());
    await render(<ServicesPage />, { wrapper: routing.wrapper });
    await expect.element(page.getByRole("columnheader", { name: "Service" })).toBeInTheDocument();
    const documents = requestMock.mock.calls.map(([document]) => JSON.stringify(document));
    await expect
      .poll(() => documents.some((document) => document.includes("serviceMap")))
      .toBe(false);
  });
  it("draws every listed service, the systems they call, and the calls", async () => {
    const { map } = await renderMap();
    await expect
      .element(page.elementLocator(map).getByRole("button", { name: "frontend, Node.js" }))
      .toBeInTheDocument(); // A service without calls, or without an SDK language, still has a node.
    await expect
      .element(page.elementLocator(map).getByRole("button", { name: "idle, Service" }))
      .toBeInTheDocument();
    await expect
      .element(page.elementLocator(map).getByText("postgresql · shop", { exact: true }))
      .toBeInTheDocument();
    await expect
      .element(page.elementLocator(map).getByText("Database", { exact: true }))
      .toBeInTheDocument();
    await expect
      .element(page.elementLocator(map).getByRole("button", { name: "frontend to checkout: 1.2K" }))
      .toBeInTheDocument();
    await expect
      .element(
        page
          .elementLocator(map)
          .getByRole("button", { name: "checkout to postgresql · shop: 400 · 25%" }),
      )
      .toBeInTheDocument(); // A remote system has no summary to open.
    await expect
      .element(page.elementLocator(map).getByRole("button", { name: /^postgresql/ }))
      .not.toBeInTheDocument();
  });
  it("opens a service's summary from its node", async () => {
    const { map, router } = await renderMap("/?view=map&range=15m");
    await page.elementLocator(map).getByRole("button", { name: "checkout, Go" }).click();
    await expect.poll(() => router.state.location.pathname).toBe("/summary");
    expect(router.state.location.search).toMatchObject({ service: "checkout", range: "15m" });
  });
  it("shows a call's figures and opens the traces of one of its operations", async () => {
    const { map, router } = await renderMap();
    const label = page.elementLocator(map).getByRole("button", { name: /^checkout to postgresql/ });
    await label.click();
    await expect.poll(() => label.element().getAttribute("aria-pressed")).toBe("true");
    const detail = page.getByRole("region", { name: "Selected call" });
    await expect
      .poll(() => detail.getByRole("heading").element().textContent)
      .toContain("checkout → postgresql · shop");
    await expect.element(detail.getByText("8.5ms", { exact: true })).toBeInTheDocument();
    await expect
      .element(detail.getByText("The 1 most called of 12 operations.", { exact: true }))
      .toBeInTheDocument();
    await detail.getByText("INSERT", { exact: true }).click();
    await expect.poll(() => router.state.location.pathname).toBe("/traces");
    expect(router.state.location.search).toMatchObject({
      service: "checkout",
      filter: [
        'kind:"Client"',
        'name:"INSERT"',
        'attributes.db.system.name:"postgresql"',
        'attributes.db.namespace:"shop"',
      ],
    });
  });
  it("closes the detail when its label is pressed again", async () => {
    const { map } = await renderMap();
    const label = page.elementLocator(map).getByRole("button", { name: /^frontend to checkout/ });
    label.element().focus();
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByRole("region", { name: "Selected call" })).toBeInTheDocument();
    label.element().focus();
    await userEvent.keyboard(" ");
    await expect
      .element(page.getByRole("region", { name: "Selected call" }))
      .not.toBeInTheDocument();
  });
  it("narrows the map to the services matching the search and what they call", async () => {
    await renderMap();
    await page.getByRole("searchbox", { name: "Search services" }).fill("front"); // The search draws a map of its own, so it is looked up again.
    const map = () => page.getByRole("group", { name: "Service map" });
    await expect.element(map().getByText("idle", { exact: true })).not.toBeInTheDocument();
    await expect.element(page.getByText("frontend", { exact: true })).toBeInTheDocument();
    await expect.element(page.getByText("checkout", { exact: true })).toBeInTheDocument();
    await expect
      .element(page.getByText("postgresql · shop", { exact: true }))
      .not.toBeInTheDocument();
    await page.getByRole("searchbox", { name: "Search services" }).fill("nothing");
    await expect
      .element(page.getByText("No matching services", { exact: true }))
      .toBeInTheDocument();
  });
  it("shows the whole map again when the search changes what is drawn", async () => {
    await renderMap();
    const zoomOut = () => page.getByRole("button", { name: "Zoom out" }).element();
    await page.getByRole("button", { name: "Zoom in" }).click();
    expect(zoomOut().hasAttribute("disabled")).toBe(false);
    await page.getByRole("searchbox", { name: "Search services" }).fill("front");
    await expect.poll(() => zoomOut().hasAttribute("disabled")).toBe(true);
  });
  it("does not reopen a call's detail when a refresh brings the call back", async () => {
    const { map } = await renderMap();
    await page
      .elementLocator(map)
      .getByRole("button", { name: /^checkout to postgresql/ })
      .click();
    const respond = (serviceMap: ServiceMapEdge[]) =>
      requestMock.mockImplementation(() => ({
        services: [service("frontend", "nodejs"), service("checkout", "go")],
        metrics: { items: [], hasNextPage: false, endCursor: null },
        serviceMap,
      }));
    respond(edges.slice(0, 1));
    await flushSync(() => queryClient.refetchQueries({ queryKey: ["service-map"] }));
    await expect
      .element(page.getByRole("region", { name: "Selected call" }))
      .not.toBeInTheDocument();
    respond(edges);
    await flushSync(() => queryClient.refetchQueries({ queryKey: ["service-map"] }));
    await expect
      .element(page.getByRole("button", { name: /^checkout to postgresql/ }))
      .toBeInTheDocument();
    await expect
      .element(page.getByRole("region", { name: "Selected call" }))
      .not.toBeInTheDocument();
  });
  it("closes a call's detail when the window changes", async () => {
    const { map, router } = await renderMap("/?view=map&range=15m");
    await page
      .elementLocator(map)
      .getByRole("button", { name: /^checkout to postgresql/ })
      .click();
    await expect.element(page.getByRole("region", { name: "Selected call" })).toBeInTheDocument();
    await flushSync(() => router.navigate({ to: "/", search: { view: "map", range: "1h" } }));
    await expect
      .element(page.getByRole("button", { name: /^checkout to postgresql/ }))
      .toBeInTheDocument();
    await expect
      .element(page.getByRole("region", { name: "Selected call" }))
      .not.toBeInTheDocument();
  });
  it("does not reopen a call's detail when the search that hid it is cleared", async () => {
    const { map } = await renderMap();
    await page
      .elementLocator(map)
      .getByRole("button", { name: /^checkout to postgresql/ })
      .click();
    const search = page.getByRole("searchbox", { name: "Search services" });
    await search.fill("idle");
    await expect
      .element(page.getByRole("region", { name: "Selected call" }))
      .not.toBeInTheDocument();
    await search.fill("");
    await expect
      .element(page.getByRole("button", { name: /^checkout to postgresql/ }))
      .toBeInTheDocument();
    await expect
      .element(page.getByRole("region", { name: "Selected call" }))
      .not.toBeInTheDocument();
  });
  it("does not open a summary from an address that spells a service's name", async () => {
    requestMock.mockImplementation(() => ({
      services: [service("frontend", "nodejs"), service("checkout", "go")],
      metrics: { items: [], hasNextPage: false, endCursor: null },
      serviceMap: [
        makeServiceMapEdge("frontend", {
          kind: "ADDRESS",
          name: "checkout",
          attributes: { "server.address": "checkout" },
        }),
      ],
    }));
    const { map } = await renderMap();
    await expect
      .element(page.elementLocator(map).getByRole("button", { name: "checkout, Go" }))
      .toBeInTheDocument();
    await expect
      .element(page.elementLocator(map).getByRole("button", { name: "checkout, Remote address" }))
      .not.toBeInTheDocument();
  });
  it("keeps the map when a refresh fails", async () => {
    const { map } = await renderMap();
    requestMock.mockImplementation((document: unknown) => {
      if (JSON.stringify(document).includes('"serviceMap"')) throw new Error("down");
      return {
        services: [service("frontend", "nodejs"), service("checkout", "go")],
        metrics: { items: [], hasNextPage: false, endCursor: null },
      };
    });
    await queryClient.refetchQueries({ queryKey: ["service-map"] });
    await expect.element(page.getByRole("alert")).toBeInTheDocument();
    await expect
      .poll(() => page.getByRole("alert").element().textContent)
      .toContain("Could not refresh the service map.");
    expect(map.isConnected).toBe(true);
    await expect
      .element(page.elementLocator(map).getByRole("button", { name: "frontend, Node.js" }))
      .toBeInTheDocument();
  });
  it("says a refresh failed when the map has nothing to draw", async () => {
    requestMock.mockImplementation(() => ({
      services: [],
      metrics: { items: [], hasNextPage: false, endCursor: null },
      serviceMap: [],
    }));
    const routing = await createTestRouter("/?view=map", createStore());
    await render(<ServicesPage />, { wrapper: routing.wrapper });
    await expect.element(page.getByText("No services yet", { exact: true })).toBeInTheDocument();
    requestMock.mockImplementation((document: unknown) => {
      if (JSON.stringify(document).includes('"serviceMap"')) throw new Error("down");
      return { services: [], metrics: { items: [], hasNextPage: false, endCursor: null } };
    });
    await queryClient.refetchQueries({ queryKey: ["service-map"] });
    await expect.element(page.getByRole("alert")).toBeInTheDocument();
    await expect
      .poll(() => page.getByRole("alert").element().textContent)
      .toContain("Could not refresh the service map.");
    await expect.element(page.getByText("No services yet", { exact: true })).toBeInTheDocument();
  });
  it("keeps the map when the services list fails to refresh", async () => {
    const { map } = await renderMap();
    requestMock.mockImplementation((document: unknown) => {
      if (JSON.stringify(document).includes('"services"')) throw new Error("down");
      return { metrics: { items: [], hasNextPage: false, endCursor: null }, serviceMap: edges };
    });
    await queryClient.refetchQueries({ queryKey: ["services"] });
    expect(map.isConnected).toBe(true);
  });
  it("offers a retry when the map cannot be loaded", async () => {
    let failing = true;
    requestMock.mockImplementation((document: unknown) => {
      if (failing && JSON.stringify(document).includes('"serviceMap"')) throw new Error("down");
      return {
        services: [service("frontend", "go")],
        metrics: { items: [], hasNextPage: false, endCursor: null },
        serviceMap: [],
      };
    });
    const routing = await createTestRouter("/?view=map", createStore());
    await render(<ServicesPage />, { wrapper: routing.wrapper });
    await expect.element(page.getByRole("alert")).toBeInTheDocument();
    await expect
      .poll(() => page.getByRole("alert").element().textContent)
      .toContain("Could not load the service map.");
    failing = false;
    await page.getByRole("button", { name: "Retry" }).click();
    await expect.element(page.getByRole("group", { name: "Service map" })).toBeInTheDocument();
  });
});
