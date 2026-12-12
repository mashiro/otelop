import { SpanLinkDialog } from "@/components/traces/span-link-dialog";
import { Outlet, useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import { useThemeSync } from "@/hooks/use-theme";
import { useWebSocket } from "@/hooks/use-websocket";
import { useInitialLoad } from "@/hooks/use-initial-load";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Header } from "@/components/layout/header";
import { ServiceHeader } from "@/components/services/service-header";
import { eventWindowFromSearch, eventWindowSearch } from "@/lib/route-search";
import { SERVICE_TABS, type ServiceTab } from "@/lib/service-tabs";
import { readScope, scopeSearch } from "@/lib/scope";
import { tabDestination } from "@/lib/tab-history";

function App() {
  const router = useRouter();
  const navigate = useNavigate();
  useThemeSync();
  useWebSocket((traceId) => {
    if (
      !router.state.location.search.link &&
      router.matchRoute({ to: "/traces/$traceId", params: { traceId } })
    ) {
      void navigate({ to: "/traces", search: true });
    }
  });
  useInitialLoad();

  const activeTab = useRouterState({
    select: (state) => state.matches.at(-1)?.staticData.tab,
  });
  const service = useRouterState({ select: (state) => state.location.search.service });
  const isLoading = useRouterState({ select: (state) => state.isLoading });
  const setActiveTab = (tab: ServiceTab) => {
    const { tabHistory } = router.options.context;
    const scope = readScope(router.state.location.search);
    const destination = tabDestination(tabHistory, tab, scope.service);
    void navigate({
      ...destination,
      search: {
        ...destination.search,
        ...(tab === "metrics"
          ? {}
          : eventWindowSearch(eventWindowFromSearch(tabHistory.eventSearch))),
        // The scope is global: a remembered tab must not resurrect an old one.
        ...scopeSearch(scope),
      },
    });
  };

  return (
    <div className="flex h-dvh flex-col bg-background text-foreground">
      <Header />
      {activeTab ? (
        <Tabs
          value={activeTab}
          onValueChange={(v) => setActiveTab(v as ServiceTab)}
          className="flex flex-1 flex-col gap-2 overflow-hidden px-2 pb-2 pt-2 sm:gap-3 sm:px-5 sm:pb-4 sm:pt-3"
        >
          <ServiceHeader tab={activeTab} />
          <TabsList variant="pill" className="max-w-full shrink-0">
            {SERVICE_TABS.filter((tab) => tab.key !== "summary" || service).map((tab) => (
              <TabsTrigger key={tab.key} value={tab.key} size="lg" tone={tab.tone}>
                {tab.label}
              </TabsTrigger>
            ))}
          </TabsList>
          <TabsContent
            value={activeTab}
            className="relative z-10 flex flex-1 flex-col overflow-hidden"
          >
            <Outlet />
          </TabsContent>
        </Tabs>
      ) : (
        <main className="flex flex-1 flex-col overflow-hidden px-2 pb-2 pt-3 sm:px-5 sm:pb-4 sm:pt-5">
          <Outlet />
        </main>
      )}
      {isLoading && (
        <span
          role="status"
          className="tab-loading pointer-events-none fixed bottom-4 right-4 z-20 rounded-md border bg-popover px-2 py-1 text-xs text-popover-foreground"
        >
          Loading…
        </span>
      )}
      <SpanLinkDialog />
    </div>
  );
}

export default App;
