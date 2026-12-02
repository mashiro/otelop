import { combineSearch, readScope, scopeQuery } from "@/lib/scope";
import { readFilterQuery, signalSearchText } from "@/lib/log-query-state";
import { metricFields } from "@/lib/metric-search";
import { traceFields } from "@/lib/trace-search";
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
import type { SignalDestination, TabHistory } from "@/lib/tab-history";
import { queryClient } from "@/lib/query-client";
import {
  eventWindowFromSearch,
  eventWindowSearch,
  parseSearch,
  stringifySearch,
  validateSearch,
} from "@/lib/route-search";
import { initialLoadOptions } from "@/hooks/use-initial-load";

interface RouterContext {
  store: ReturnType<typeof getDefaultStore>;
  tabHistory: TabHistory;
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

// Lists and the summary are views of one service; without one, start from the
// Services page. Detail URLs (shared links, cross-signal jumps) open as-is.
function requireService(search: SignalSearch, isLeaf: boolean) {
  if (isLeaf && !search.service) {
    throw redirect({ to: "/", search: eventWindowSearch(eventWindowFromSearch(search)) });
  }
}

function listDeps(search: SignalSearch, fields?: readonly string[]) {
  return {
    window: eventWindowFromSearch(search),
    scope: scopeQuery(readScope(search)),
    query: signalSearchText(readFilterQuery(search, fields)),
  };
}

// A tab switch commits when its first result is ready. The existing panel
// stays on screen while the router loads both code and data.
const tabLoad = {
  errorComponent: lazyRouteComponent(
    () => import("./components/common/tab-load-error"),
    "TabLoadError",
  ),
  staleReloadMode: "blocking",
  shouldReload: false,
  gcTime: 0,
} as const;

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
    ...tabLoad,
    loaderDeps: ({ search }) => ({
      scope: scopeQuery(readScope(search)),
      window: eventWindowFromSearch(search),
    }),
    loader: async ({ deps }) => {
      const { reportedMetricsOptions } = await import("./hooks/use-service-summary");
      await queryClient.prefetchQuery(reportedMetricsOptions(deps.scope, deps.window));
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
    ...tabLoad,
    loaderDeps: ({ search }) => listDeps(search, traceFields),
    loader: async ({ context, deps, location }) => {
      if (location.pathname !== "/traces") return;
      const { prepareTraceList } = await import("./hooks/use-trace-list-page");
      return prepareTraceList(context.store, deps.window, deps.query, deps.scope);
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
    ...tabLoad,
    loaderDeps: ({ search }) => listDeps(search),
    loader: async ({ context, deps, location }) => {
      if (location.pathname !== "/logs") return;
      const { prepareLogList } = await import("./hooks/use-log-list-page");
      return prepareLogList(context.store, deps.window, deps.query, deps.scope);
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
    ...tabLoad,
    loaderDeps: ({ search }) => ({
      query: combineSearch(
        scopeQuery(readScope(search)),
        signalSearchText(readFilterQuery(search, metricFields)),
      ),
    }),
    loader: async ({ deps, location }) => {
      if (location.pathname !== "/metrics" || !deps.query) return;
      const { metricSearchOptions } = await import("./hooks/use-metric-list-search");
      await queryClient.prefetchQuery(metricSearchOptions(deps.query));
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
