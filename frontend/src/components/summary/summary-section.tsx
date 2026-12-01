import type { ReactNode } from "react";

export function SummarySection({
  title,
  source,
  description,
  action,
  children,
}: {
  title: string;
  // The semantic-convention metric the section is built from.
  source?: string;
  description?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className="flex min-w-0 flex-col gap-2">
      <div className="flex min-h-7 flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-baseline gap-2.5">
          <h2 className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
            {title}
          </h2>
          {source && <code className="font-mono text-xs text-muted-foreground">{source}</code>}
          {description && <span className="text-xs text-muted-foreground">{description}</span>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}
