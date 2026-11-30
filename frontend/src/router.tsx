import { parseSpanLink } from "@/lib/span-link-selection";
import { traceByIdOptions } from "@/hooks/use-trace-by-id";
import { tracesAtom } from "@/stores/telemetry";
import {
  type RouterHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  lazyRouteComponent,
  redirect,
} from "@tanstack/react-router";
import { getDefaultStore } from "jotai";
import type { ServiceTab } from "@/lib/service-tabs";
import type { SignalSearch } from "@/lib/route-search";
import { queryClient } from "@/lib/query-client";
import {
  eventWindowFromSearch,
  eventWindowSearch,
  parseSearch,
  stringifySearch,
  validateSearch,
} from "@/lib/route-search";
import { initialLoadOptions } from "@/hooks/use-initial-load";

type SignalDestination = { search: SignalSearch } & (
  | { to: "/summary" | "/traces" | "/logs" | "/metrics"; params?: never }
  | { to: "/traces/$traceId"; params: { traceId: string } }
  | { to: "/traces/$traceId/spans/$spanId"; params: { traceId: string; spanId: string } }
  | { to: "/logs/$logId"; params: { logId: string } }
  | { to: "/metrics/$serviceName/$name"; params: { serviceName: string; name: string } }
);
interface RouterContext {
  store: ReturnType<typeof getDefaultStore>;
  tabHistory: {
    destinations: Partial<Record<ServiceTab, SignalDestination>>;
    eventSearch: SignalSearch;
  };
}
declare module "@tanstack/react-router" {
  interface StaticDataRouteOption {
    tab?: ServiceTab;
  }
}
function remember(context: RouterContext, tab: ServiceTab, destination: SignalDestination) {
  context.tabHistory.destinations[tab] = destination;
  if (tab !== "metrics") context.tabHistory.eventSearch = destination.search;
}

// Where a tab reopens. A remembered detail (a trace, a log, a metric) belongs
// to the service it was opened under, so under another service the tab
// returns to its list, keeping its filters.
export function tabDestination(
  { destinations }: RouterContext["tabHistory"],
  tab: ServiceTab,
  service: string | undefined,
): SignalDestination {
  const remembered = destinations[tab];
  if (remembered && remembered.search.service === service) return remembered;
  return { to: `/${tab}`, search: remembered?.search ?? {} };
}

// Lists and the summary are views of one service; without one, start from the
// Services page. Detail URLs (shared links, cross-signal jumps) open as-is.
function requireService(search: SignalSearch, isLeaf: boolean) {
  if (isLeaf && !search.service) {
    throw redirect({ to: "/", search: eventWindowSearch(eventWindowFromSearch(search)) });
  }
}

export function createAppRouter(history?: RouterHistory, store = getDefaultStore()) {
  const rootRoute = createRootRouteWithContext<RouterContext>()({
    component: lazyRouteComponent(() => import("./App")),
    validateSearch,
    loader: () => {
      void queryClient.prefetchQuery(initialLoadOptions);
    },
  });
  const TraceList = lazyRouteComponent(() => import("./components/traces/trace-list"), "TraceList");
  const LogList = lazyRouteComponent(() => import("./components/logs/log-list"), "LogList");
  const MetricList = lazyRouteComponent(
    () => import("./components/metrics/metric-list"),
    "MetricList",
  );
  const ServicesPage = lazyRouteComponent(
    () => import("./components/services/services-page"),
    "ServicesPage",
  );
  const ServiceSummary = lazyRouteComponent(
    () => import("./components/summary/service-summary"),
    "ServiceSummary",
  );

  const servicesRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
    component: ServicesPage,
  });
  const summaryRoute = createRoute({
    staticData: { tab: "summary" },
    getParentRoute: () => rootRoute,
    path: "/summary",
    component: ServiceSummary,
    beforeLoad: ({ context, search, preload }) => {
      requireService(search, true);
      if (!preload) remember(context, "summary", { to: "/summary", search });
    },
  });
  const tracesRoute = createRoute({
    staticData: { tab: "traces" },
    getParentRoute: () => rootRoute,
    path: "/traces",
    component: TraceList,
    beforeLoad: ({ context, search, preload, matches }) => {
      const isLeaf = matches.at(-1)?.routeId === "/traces";
      requireService(search, isLeaf);
      if (!preload && isLeaf) remember(context, "traces", { to: "/traces", search });
    },
  });
  const traceRoute = createRoute({
    staticData: { tab: "traces" },
    getParentRoute: () => tracesRoute,
    path: "$traceId",
    beforeLoad: ({ context, params, search, preload, matches }) => {
      if (!preload && matches.at(-1)?.routeId === "/traces/$traceId")
        remember(context, "traces", { to: "/traces/$traceId", params, search });
    },
    loader: ({ context, params }) => {
      if (!context.store.get(tracesAtom).some((trace) => trace.traceId === params.traceId)) {
        void queryClient.prefetchQuery(traceByIdOptions(params.traceId));
      }
    },
  });
  const spanRoute = createRoute({
    staticData: { tab: "traces" },
    getParentRoute: () => traceRoute,
    path: "spans/$spanId",
    validateSearch: (
      search: Record<string, unknown>,
    ): { spanTab?: "links" | "referenced-by"; link?: string } => ({
      link: parseSpanLink(search.link) ? String(search.link) : undefined,
      spanTab:
        search.spanTab === "links" || search.spanTab === "referenced-by"
          ? search.spanTab
          : undefined,
    }),
    beforeLoad: ({ context, params, search, preload }) => {
      if (!preload)
        remember(context, "traces", { to: "/traces/$traceId/spans/$spanId", params, search });
    },
  });
  const logsRoute = createRoute({
    staticData: { tab: "logs" },
    getParentRoute: () => rootRoute,
    path: "/logs",
    component: LogList,
    beforeLoad: ({ context, search, preload, matches }) => {
      const isLeaf = matches.at(-1)?.routeId === "/logs";
      requireService(search, isLeaf);
      if (!preload && isLeaf) remember(context, "logs", { to: "/logs", search });
    },
  });
  const logRoute = createRoute({
    staticData: { tab: "logs" },
    getParentRoute: () => logsRoute,
    path: "$logId",
    beforeLoad: ({ context, params, search, preload }) => {
      if (!preload) remember(context, "logs", { to: "/logs/$logId", params, search });
    },
  });
  const metricsRoute = createRoute({
    staticData: { tab: "metrics" },
    getParentRoute: () => rootRoute,
    path: "/metrics",
    component: MetricList,
    beforeLoad: ({ context, search, preload, matches }) => {
      const isLeaf = matches.at(-1)?.routeId === "/metrics";
      requireService(search, isLeaf);
      if (!preload && isLeaf) remember(context, "metrics", { to: "/metrics", search });
    },
  });
  const metricRoute = createRoute({
    staticData: { tab: "metrics" },
    getParentRoute: () => metricsRoute,
    path: "$serviceName/$name",
    beforeLoad: ({ context, params, search, preload }) => {
      if (!preload)
        remember(context, "metrics", { to: "/metrics/$serviceName/$name", params, search });
    },
  });
  const routeTree = rootRoute.addChildren([
    servicesRoute,
    summaryRoute,
    tracesRoute.addChildren([traceRoute.addChildren([spanRoute])]),
    logsRoute.addChildren([logRoute]),
    metricsRoute.addChildren([metricRoute]),
  ]);

  const router = createRouter({
    routeTree,
    history,
    context: { store, tabHistory: { destinations: {}, eventSearch: {} } },
    parseSearch,
    stringifySearch,
    defaultPreloadStaleTime: 0,
  });
  return router;
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
