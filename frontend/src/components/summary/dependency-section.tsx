import type { DependencySection as Dependency } from "@/lib/apm-catalog";
import type { EventTimeWindow } from "@/lib/event-time-window";
import { BreakdownTable } from "./breakdown-table";

export function DependencySection({
  service,
  section,
  window,
  scope,
}: {
  service: string;
  section: Dependency;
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
      columns={[section.keyLabel]}
      countLabel="Calls"
    />
  );
}
