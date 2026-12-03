import { Card, CardHeader, CardContent } from "@/components/ui/card";
import { useKeyboardShortcut } from "@/hooks/use-keyboard-shortcut";
import type { ReactNode } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";

interface DetailPanelProps {
  // Left-hand side of the header, after the close button: typically title +
  // inline metadata/badges.
  header: ReactNode;
  // Right-hand side of the header: action buttons (copy, download, navigate…).
  actions?: ReactNode;
  onClose: () => void;
  children: ReactNode;
}

export function DetailPanel({ header, actions, onClose, children }: DetailPanelProps) {
  useKeyboardShortcut("Escape", onClose);

  return (
    <Card size="flush" className="h-full">
      <CardHeader className="shrink-0">
        <div className="flex w-full flex-col gap-2 border-b border-border px-4 py-2.5 @min-[48rem]/card-header:flex-row @min-[48rem]/card-header:items-center @min-[48rem]/card-header:justify-between">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 whitespace-nowrap @min-[48rem]/card-header:flex-1">
            <Button
              variant="ghost-muted"
              size="icon-sm"
              onClick={onClose}
              aria-label="Close details"
              aria-keyshortcuts="Escape"
              title="Close details (Esc)"
            >
              <X />
            </Button>
            {header}
          </div>
          {actions && (
            <div className="flex max-w-full shrink-0 flex-wrap items-center gap-1">{actions}</div>
          )}
        </div>
      </CardHeader>
      <CardContent className="flex min-h-0 flex-1 flex-col overflow-hidden">{children}</CardContent>
    </Card>
  );
}
