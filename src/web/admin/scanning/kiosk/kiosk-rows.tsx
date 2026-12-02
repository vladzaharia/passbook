import type { ReactNode } from 'react';

export interface KioskRow {
  label: string;
  value: ReactNode;
}

/** Label left, value right: the one row pattern of the kiosk page's cards. */
export function KioskRows({ items }: { items: readonly KioskRow[] }) {
  return (
    <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-6 gap-y-2 text-sm">
      {items.map((item) => (
        <div key={item.label} className="contents">
          <dt className="text-fg-muted">{item.label}</dt>
          <dd className="min-w-0 break-words text-right text-fg">
            {item.value ?? <span className="text-fg-subtle">—</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}
