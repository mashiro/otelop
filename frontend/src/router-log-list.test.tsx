import type { LogsPageQuery, LogsPageQueryVariables } from "@/gql/graphql";
import { page } from "vite-plus/test/browser";
import { flushSync } from "react-dom";
import { createMemoryHistory, Outlet, RouterProvider } from "@tanstack/react-router";
import { render } from "vitest-browser-react/pure";
import { createStore, Provider } from "jotai";
import { beforeAll, expect, it, vi } from "vite-plus/test";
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
  initialLoadOptions: { queryKey: ["bootstrap"], queryFn: () => ({}) },
})); // Compile lazy modules before timing navigation; cold Vite transforms are not
// part of the loader commit/cancellation behavior these tests exercise.
beforeAll(async () => {
  await Promise.all([import("./components/logs/log-list"), import("./hooks/use-log-list-page")]);
}, 30_000);
function logPage(body: string, endCursor: string | null = null): LogsPageQuery {
  return {
    logs: { items: [makeLog({ id: body, body })], endCursor, hasNextPage: endCursor !== null },
  };
}
async function openLogs() {
  request.mockReset().mockResolvedValueOnce(logPage("First log", "first-cursor"));
  const store = createStore();
  const history = createMemoryHistory({ initialEntries: ["/logs?service=frontend&range=all"] });
  const router = createAppRouter(history, store);
  await router.load();
  await render(
    <Provider store={store}>
      <RouterProvider router={router} />
    </Provider>,
  );
  await expect.element(page.getByRole("cell", { name: "First log" })).toBeInTheDocument();
  return { router, store };
}
it("publishes the prepared page once and loads more from its cursor", async () => {
  const { store } = await openLogs();
  expect(store.get(logsAtom).map((log) => log.id)).toEqual(["First log"]);
  request.mockResolvedValueOnce(logPage("Second log"));
  await page.getByRole("button", { name: "Load more" }).click();
  await expect.element(page.getByRole("cell", { name: "Second log" })).toBeInTheDocument();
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
  let navigation!: Promise<void>;
  flushSync(() => {
    navigation = router.navigate({ to: "/logs", search: { service: "other", range: "all" } });
  });
  await expect.poll(() => finish).toBeDefined();
  await expect.element(page.getByRole("cell", { name: "First log" })).toBeInTheDocument();
  await router.navigate({ to: "/" });
  await expect.element(page.getByText("Services", { exact: true })).toBeInTheDocument();
  finish(logPage("Late log"));
  await navigation;
  expect(store.get(logsAtom)).toBe(committed);
});
