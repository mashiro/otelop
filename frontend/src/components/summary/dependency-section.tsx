import type { DistributionSection, Resolved } from "@/lib/apm-catalog";
import type { EventTimeWindow } from "@/lib/event-time-window";
import { BreakdownTable } from "./breakdown-table";
import { RuntimeGrid, type PlacedPanel } from "./runtime-section";

export function DependencySection({
  service,
  section,
  panels,
  window,
  scope,
}: {
  service: string;
  section: Resolved<DistributionSection>;
  // Saturation of what the calls go through, such as the connection pool.
  panels: readonly PlacedPanel[];
  window: EventTimeWindow;
  scope: string;
}) {
  return (
    <BreakdownTable
      title={section.title}
      source={section.metric}
      service={service}
      section={section}
      window={window}
      scope={scope}
      columns={section.columns}
      countLabel="Calls"
    >
      {panels.length > 0 && (
        <RuntimeGrid service={service} panels={panels} window={window} scope={scope} narrow />
      )}
    </BreakdownTable>
  );
}
