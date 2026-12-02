import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createStore } from "jotai";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createTestRouter } from "@/test/router";
import { queryClient } from "@/lib/query-client";
import type { ServiceMapEdge } from "@/lib/service-map";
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
  requestMock.mockImplementation(async () => ({
    services: [service("frontend", "nodejs"), service("checkout", "go"), service("idle", null)],
    metrics: { items: [], hasNextPage: false, endCursor: null },
    serviceMap: edges,
  }));
});
afterEach(cleanup);

async function renderMap(href = "/?view=map") {
  const routing = await createTestRouter(href, createStore());
  render(<ServicesPage />, { wrapper: routing.wrapper });
  const map = await screen.findByRole("group", { name: "Service map" });
  return { ...routing, map };
}

describe("services map", () => {
  it("switches between the list and the map through the URL", async () => {
    const routing = await createTestRouter("/", createStore());
    render(<ServicesPage />, { wrapper: routing.wrapper });
    await screen.findByRole("columnheader", { name: "Service" });
    fireEvent.click(screen.getByRole("tab", { name: "Map" }));
    await screen.findByRole("group", { name: "Service map" });
    expect(routing.router.state.location.search.view).toBe("map");
    fireEvent.click(screen.getByRole("tab", { name: "List" }));
    await screen.findByRole("columnheader", { name: "Service" });
    expect(routing.router.state.location.search.view).toBeUndefined();
  });

  it("keeps the map's zoom and selected call behind the list", async () => {
    const { map } = await renderMap();
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    fireEvent.click(within(map).getByRole("button", { name: /^frontend to checkout/ }));

    fireEvent.click(screen.getByRole("tab", { name: "List" }));
    await screen.findByRole("columnheader", { name: "Service" });
    // Behind the list the call's panel is gone, and Escape with it.
    expect(screen.queryByRole("region", { name: "Selected call" })).toBeNull();

    fireEvent.click(screen.getByRole("tab", { name: "Map" }));
    await screen.findByRole("region", { name: "Selected call" });
    expect((screen.getByRole("button", { name: "Zoom out" }) as HTMLButtonElement).disabled).toBe(
      false,
    );
  });

  it("does not read the map while the list is shown", async () => {
    const routing = await createTestRouter("/", createStore());
    render(<ServicesPage />, { wrapper: routing.wrapper });
    await screen.findByRole("columnheader", { name: "Service" });
    const documents = requestMock.mock.calls.map(([document]) => JSON.stringify(document));
    expect(documents.some((document) => document.includes("serviceMap"))).toBe(false);
  });

  it("draws every listed service, the systems they call, and the calls", async () => {
    const { map } = await renderMap();
    expect(within(map).getByRole("button", { name: "frontend, Node.js" })).toBeTruthy();
    // A service without calls, or without an SDK language, still has a node.
    expect(within(map).getByRole("button", { name: "idle, Service" })).toBeTruthy();
    expect(within(map).getByText("postgresql · shop")).toBeTruthy();
    expect(within(map).getByText("Database")).toBeTruthy();
    expect(within(map).getByRole("button", { name: "frontend to checkout: 1.2K" })).toBeTruthy();
    expect(
      within(map).getByRole("button", { name: "checkout to postgresql · shop: 400 · 25%" }),
    ).toBeTruthy();
    // A remote system has no summary to open.
    expect(within(map).queryByRole("button", { name: /^postgresql/ })).toBeNull();
  });

  it("opens a service's summary from its node", async () => {
    const { map, router } = await renderMap("/?view=map&range=15m");
    fireEvent.click(within(map).getByRole("button", { name: "checkout, Go" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/summary"));
    expect(router.state.location.search).toMatchObject({ service: "checkout", range: "15m" });
  });

  it("shows a call's figures and opens the traces of one of its operations", async () => {
    const { map, router } = await renderMap();
    const label = within(map).getByRole("button", { name: /^checkout to postgresql/ });
    fireEvent.click(label);
    expect(label.getAttribute("aria-pressed")).toBe("true");
    const detail = screen.getByRole("region", { name: "Selected call" });
    expect(within(detail).getByRole("heading").textContent).toContain(
      "checkout → postgresql · shop",
    );
    expect(within(detail).getByText("8.5ms")).toBeTruthy();
    expect(within(detail).getByText("The 1 most called of 12 operations.")).toBeTruthy();

    fireEvent.click(within(detail).getByText("INSERT"));
    await waitFor(() => expect(router.state.location.pathname).toBe("/traces"));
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
    const label = within(map).getByRole("button", { name: /^frontend to checkout/ });
    fireEvent.keyDown(label, { key: "Enter" });
    expect(screen.getByRole("region", { name: "Selected call" })).toBeTruthy();
    fireEvent.keyDown(label, { key: " " });
    expect(screen.queryByRole("region", { name: "Selected call" })).toBeNull();
  });

  it("narrows the map to the services matching the search and what they call", async () => {
    await renderMap();
    fireEvent.change(screen.getByRole("searchbox", { name: "Search services" }), {
      target: { value: "front" },
    });
    // The search draws a map of its own, so it is looked up again.
    const map = () => screen.getByRole("group", { name: "Service map" });
    await waitFor(() => expect(within(map()).queryByText("idle")).toBeNull());
    expect(screen.getByText("frontend")).toBeTruthy();
    expect(screen.getByText("checkout")).toBeTruthy();
    expect(screen.queryByText("postgresql · shop")).toBeNull();

    fireEvent.change(screen.getByRole("searchbox", { name: "Search services" }), {
      target: { value: "nothing" },
    });
    expect(await screen.findByText("No matching services")).toBeTruthy();
  });

  it("shows the whole map again when the search changes what is drawn", async () => {
    await renderMap();
    const zoomOut = () => screen.getByRole<HTMLButtonElement>("button", { name: "Zoom out" });
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(zoomOut().disabled).toBe(false);
    fireEvent.change(screen.getByRole("searchbox", { name: "Search services" }), {
      target: { value: "front" },
    });
    await waitFor(() => expect(zoomOut().disabled).toBe(true));
  });

  it("does not reopen a call's detail when a refresh brings the call back", async () => {
    const { map } = await renderMap();
    fireEvent.click(within(map).getByRole("button", { name: /^checkout to postgresql/ }));
    const respond = (serviceMap: ServiceMapEdge[]) =>
      requestMock.mockImplementation(async () => ({
        services: [service("frontend", "nodejs"), service("checkout", "go")],
        metrics: { items: [], hasNextPage: false, endCursor: null },
        serviceMap,
      }));
    respond(edges.slice(0, 1));
    await act(() => queryClient.refetchQueries({ queryKey: ["service-map"] }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Selected call" })).toBeNull());
    respond(edges);
    await act(() => queryClient.refetchQueries({ queryKey: ["service-map"] }));
    await screen.findByRole("button", { name: /^checkout to postgresql/ });
    expect(screen.queryByRole("region", { name: "Selected call" })).toBeNull();
  });

  it("closes a call's detail when the window changes", async () => {
    const { map, router } = await renderMap("/?view=map&range=15m");
    fireEvent.click(within(map).getByRole("button", { name: /^checkout to postgresql/ }));
    expect(screen.getByRole("region", { name: "Selected call" })).toBeTruthy();
    await act(() => router.navigate({ to: "/", search: { view: "map", range: "1h" } }));
    await screen.findByRole("button", { name: /^checkout to postgresql/ });
    expect(screen.queryByRole("region", { name: "Selected call" })).toBeNull();
  });

  it("does not reopen a call's detail when the search that hid it is cleared", async () => {
    const { map } = await renderMap();
    fireEvent.click(within(map).getByRole("button", { name: /^checkout to postgresql/ }));
    const search = screen.getByRole("searchbox", { name: "Search services" });
    fireEvent.change(search, { target: { value: "idle" } });
    await waitFor(() => expect(screen.queryByRole("region", { name: "Selected call" })).toBeNull());
    fireEvent.change(search, { target: { value: "" } });
    await screen.findByRole("button", { name: /^checkout to postgresql/ });
    expect(screen.queryByRole("region", { name: "Selected call" })).toBeNull();
  });

  it("does not open a summary from an address that spells a service's name", async () => {
    requestMock.mockImplementation(async () => ({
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
    expect(within(map).getByRole("button", { name: "checkout, Go" })).toBeTruthy();
    expect(within(map).queryByRole("button", { name: "checkout, Remote address" })).toBeNull();
  });

  it("keeps the map when a refresh fails", async () => {
    const { map } = await renderMap();
    requestMock.mockImplementation(async (document: unknown) => {
      if (JSON.stringify(document).includes('"serviceMap"')) throw new Error("down");
      return {
        services: [service("frontend", "nodejs"), service("checkout", "go")],
        metrics: { items: [], hasNextPage: false, endCursor: null },
      };
    });
    await queryClient.refetchQueries({ queryKey: ["service-map"] });
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Could not refresh the service map.",
    );
    expect(map.isConnected).toBe(true);
    expect(within(map).getByRole("button", { name: "frontend, Node.js" })).toBeTruthy();
  });

  it("says a refresh failed when the map has nothing to draw", async () => {
    requestMock.mockImplementation(async () => ({
      services: [],
      metrics: { items: [], hasNextPage: false, endCursor: null },
      serviceMap: [],
    }));
    const routing = await createTestRouter("/?view=map", createStore());
    render(<ServicesPage />, { wrapper: routing.wrapper });
    await screen.findByText("No services yet");
    requestMock.mockImplementation(async (document: unknown) => {
      if (JSON.stringify(document).includes('"serviceMap"')) throw new Error("down");
      return { services: [], metrics: { items: [], hasNextPage: false, endCursor: null } };
    });
    await queryClient.refetchQueries({ queryKey: ["service-map"] });
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Could not refresh the service map.",
    );
    expect(screen.getByText("No services yet")).toBeTruthy();
  });

  it("keeps the map when the services list fails to refresh", async () => {
    const { map } = await renderMap();
    requestMock.mockImplementation(async (document: unknown) => {
      if (JSON.stringify(document).includes('"services"')) throw new Error("down");
      return { metrics: { items: [], hasNextPage: false, endCursor: null }, serviceMap: edges };
    });
    await queryClient.refetchQueries({ queryKey: ["services"] });
    expect(map.isConnected).toBe(true);
  });

  it("offers a retry when the map cannot be loaded", async () => {
    let failing = true;
    requestMock.mockImplementation(async (document: unknown) => {
      if (failing && JSON.stringify(document).includes('"serviceMap"')) throw new Error("down");
      return {
        services: [service("frontend", "go")],
        metrics: { items: [], hasNextPage: false, endCursor: null },
        serviceMap: [],
      };
    });
    const routing = await createTestRouter("/?view=map", createStore());
    render(<ServicesPage />, { wrapper: routing.wrapper });
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Could not load the service map.",
    );
    failing = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("group", { name: "Service map" })).toBeTruthy();
  });
});
