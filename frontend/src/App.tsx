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
  const setActiveTab = (tab: ServiceTab) => {
    const { destinations, eventSearch } = router.options.context.tabHistory;
    const destination = destinations[tab] ?? { to: `/${tab}` as const, search: {} };
    void navigate({
      ...destination,
      search: {
        ...destination.search,
        ...(tab === "metrics" ? {} : eventWindowSearch(eventWindowFromSearch(eventSearch))),
        // The scope is global: a remembered tab must not resurrect an old one.
        ...scopeSearch(readScope(router.state.location.search)),
      },
    });
  };

  return (
    <div className="flex h-screen flex-col bg-background text-foreground">
      <Header />
      {activeTab ? (
        <Tabs
          value={activeTab}
          onValueChange={(v) => setActiveTab(v as ServiceTab)}
          className="flex flex-1 flex-col gap-3 overflow-hidden px-5 pb-4 pt-3"
        >
          <ServiceHeader tab={activeTab} />
          <TabsList variant="pill" className="shrink-0">
            {SERVICE_TABS.map((tab) => (
              <TabsTrigger key={tab.key} value={tab.key} size="lg" tone={tab.tone ?? "neutral"}>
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
        <main className="flex flex-1 flex-col overflow-hidden px-5 pb-4 pt-5">
          <Outlet />
        </main>
      )}
      <SpanLinkDialog />
    </div>
  );
}

export default App;
