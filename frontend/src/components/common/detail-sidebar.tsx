import { HelpTooltip } from "./help-tooltip";
import type { ReactNode } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useBreakpoint } from "@/hooks/use-breakpoint";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useKeyboardShortcut } from "@/hooks/use-keyboard-shortcut";
import { cn } from "@/lib/utils";
import type { Tone } from "@/lib/tones";

type SidebarTone = Extract<Tone, "trace" | "metric" | "log">;

// Tailwind v4 can't scan dynamic class interpolation (e.g. `text-${tone}`),
// so each tone's classes must be listed literally here — see
// common/detail-field.tsx's toneClasses.
const titleToneClasses: Record<SidebarTone, string> = {
  trace: "text-trace",
  metric: "text-metric",
  log: "text-log",
};

interface DetailSidebarProps {
  title: string;
  scrollable?: boolean;
  tone: SidebarTone;
  // Rendered before the close button (e.g. a CopyJsonButton).
  actions?: ReactNode;
  onClose: () => void;
  closeLabel?: string;
  children: ReactNode;
}

// DetailSidebar is the shell shared by the span/log/data-point sidebars
// nested inside a trace or list view: the sized container (stacked below
// `xl`, right-hand rail above it), header, and scrollable body used to
// drift between the three call sites, so unify them here.
export function DetailSidebar({
  title,
  scrollable = true,
  tone,
  actions,
  onClose,
  closeLabel = "Close details",
  children,
}: DetailSidebarProps) {
  const desktop = useBreakpoint("sm");

  // Nested inside a DetailPanel that also listens for Escape (see
  // detail-panel.tsx): capture phase makes this, the innermost visible
  // layer, see and consume the key first, so one Escape closes only the
  // sidebar instead of both levels at once.
  useKeyboardShortcut("Escape", onClose, { capture: true });

  const closeButton = (
    <Button
      variant="ghost-muted"
      size="icon-xs"
      onClick={desktop ? onClose : undefined}
      aria-label={closeLabel}
      aria-keyshortcuts="Escape"
      title={`${closeLabel} (Esc)`}
    >
      <X />
    </Button>
  );
  const content = (
    <div className="flex h-full min-h-0 flex-col">
      <div className="group/filter-field flex shrink-0 items-center justify-between gap-2 border-b border-border px-4 py-2">
        <HelpTooltip content={title}>
          <h3
            tabIndex={desktop ? 0 : undefined}
            className={cn("min-w-0 flex-1 truncate text-sm font-semibold", titleToneClasses[tone])}
          >
            {title}
          </h3>
        </HelpTooltip>
        <div className="flex shrink-0 items-center gap-1">
          {actions}
          {desktop ? closeButton : <DialogClose render={closeButton} />}
        </div>
      </div>
      {scrollable ? (
        <ScrollArea className="min-h-0 flex-1">
          <div className="animate-slide-up-fade flex flex-col gap-4 p-4">{children}</div>
        </ScrollArea>
      ) : (
        children
      )}
    </div>
  );

  if (!desktop) {
    return (
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
      >
        <DialogContent
          className="flex h-5/6 flex-col overflow-hidden"
          showCloseButton={false}
          initialFocus={false}
        >
          <DialogTitle className="sr-only">{title}</DialogTitle>
          {content}
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <div className="h-[45%] min-h-0 shrink-0 border-t border-border xl:h-auto xl:w-105 xl:border-t-0 xl:border-l">
      {content}
    </div>
  );
}
