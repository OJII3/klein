import type { ComponentChildren } from "preact";

export function EntryRow({
  children,
  meta,
}: {
  children: ComponentChildren;
  meta: ComponentChildren;
}) {
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-x-4">
      <div className="min-w-0 sm:flex-1">{children}</div>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-[0.68rem] text-ink-faint sm:shrink-0 sm:flex-col sm:items-end sm:text-right">
        {meta}
      </div>
    </div>
  );
}
