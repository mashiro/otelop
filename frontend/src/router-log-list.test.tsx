import { createMemoryHistory, Outlet, RouterProvider } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import type { ReactNode } from "react";
import { expect, it, vi } from "vite-plus/test";
import type { LogsPageQuery, LogsPageQueryVariables } from "@/gql/graphql";
import { logsAtom } from "@/stores/telemetry";
import { makeLog } from "@/test/factories";
import { createAppRouter } from "./router";

const { request } = vi.hoisted(() => ({
  request: vi.fn<(doc: unknown, vars: LogsPageQueryVariables) => Promise<LogsPageQuery>>(),
}));
vi.mock("@/lib/graphql", () => ({ gqlClient: { request } }));
vi.mock("./App", () => ({ default: Outlet }));
vi.mock("./components/services/services-page", () => ({ ServicesPage: () => <p>Services</p> }));
vi.mock("./hooks/use-initial-load", () => ({
  initialLoadOptions: { queryKey: ["bootstrap"], queryFn: async () => ({}) },
}));
// happy-dom does not implement the animations API used by ScrollArea.
vi.mock("@/components/ui/scroll-area", () => ({
  ScrollArea: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

function page(body: string, endCursor: string | null = null): LogsPageQuery {
  return {
    logs: {
      items: [makeLog({ id: body, body })],
      endCursor,
      hasNextPage: endCursor !== null,
    },
  };
}

async function openLogs() {
  request.mockReset().mockResolvedValueOnce(page("First log", "first-cursor"));
  const store = createStore();
  const history = createMemoryHistory({ initialEntries: ["/logs?service=frontend&range=all"] });
  const router = createAppRouter(history, store);
  await router.load();
  render(
    <Provider store={store}>
      <RouterProvider router={router} />
    </Provider>,
  );
  await screen.findByRole("cell", { name: "First log" });
  return { router, store };
}

it("publishes the prepared page once and loads more from its cursor", async () => {
  const { store } = await openLogs();
  expect(store.get(logsAtom).map((log) => log.id)).toEqual(["First log"]);
  request.mockResolvedValueOnce(page("Second log"));
  fireEvent.click(screen.getByRole("button", { name: "Load more" }));
  await screen.findByRole("cell", { name: "Second log" });
  expect(request.mock.calls.map(([, vars]) => vars.after)).toEqual([null, "first-cursor"]);
  expect(store.get(logsAtom).map((log) => log.id)).toEqual(
    expect.arrayContaining(["First log", "Second log"]),
  );
});

it("keeps committed rows when a cancelled loader finishes", async () => {
  const { router, store } = await openLogs();
  const committed = store.get(logsAtom);
  let finish!: (value: LogsPageQuery) => void;
  request.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  let navigation: Promise<void>;
  act(() => {
    navigation = router.navigate({ to: "/logs", search: { service: "other", range: "all" } });
  });
  await waitFor(() => expect(finish).toBeDefined());
  expect(screen.getByRole("cell", { name: "First log" })).toBeTruthy();
  await act(async () => {
    await router.navigate({ to: "/" });
  });
  await screen.findByText("Services");
  await act(async () => {
    finish(page("Late log"));
    await navigation;
  });
  expect(store.get(logsAtom)).toBe(committed);
});
