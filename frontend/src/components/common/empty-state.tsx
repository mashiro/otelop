import { SearchX } from "lucide-react";
import type { SignalConfig } from "@/lib/signals";
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  EmptyDescription,
} from "@/components/ui/empty";
import { SignalIcon } from "./signal-icon";

export function EmptyState({ signal, filtered }: { signal: SignalConfig; filtered: boolean }) {
  if (filtered) return <EmptyMatches label={signal.key} />;
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="signal" tone={signal.token} aria-hidden="true">
          <SignalIcon signal={signal} />
        </EmptyMedia>
        <EmptyTitle>{signal.emptyTitle}</EmptyTitle>
        <EmptyDescription>{signal.emptyHint}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

export function EmptyMatches({ label }: { label: string }) {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon" aria-hidden="true">
          <SearchX />
        </EmptyMedia>
        <EmptyTitle>No matching {label}</EmptyTitle>
        <EmptyDescription>Try adjusting your search or filters.</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}
