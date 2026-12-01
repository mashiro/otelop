import type { ReactNode } from "react";
import { SearchFilter } from "@/components/filters/search-filter";

// The time window lives in the service header (components/services/
// service-header.tsx), shared with the summary.
export const EVENT_LIST_TOOLBAR_CLASSNAME = "flex min-w-0 items-center gap-2";

interface EventListToolbarProps {
  searchValue: string;
  onSearchSubmit: (text: string) => string;
  searchPlaceholder: string;
  addFilter: ReactNode;
}

export function EventListToolbar({
  searchValue,
  onSearchSubmit,
  searchPlaceholder,
  addFilter,
}: EventListToolbarProps) {
  return (
    <>
      <SearchFilter
        value={searchValue}
        onSubmit={onSearchSubmit}
        placeholder={searchPlaceholder}
        className="min-w-0 max-w-none @min-[48rem]/list:max-w-80"
      />
      {addFilter}
    </>
  );
}
