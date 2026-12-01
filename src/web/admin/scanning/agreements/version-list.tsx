import type { Agreement, AgreementVersion } from '@/shared/contracts/scan-agreements.ts';
import { cn } from '@/web/lib/cn.ts';
import { formatShortDateIn } from '@/web/lib/format.ts';
import { Card, CardHeader, StatusPill } from '@/web/ui/index.ts';

/** Versions newest first: the draft, the one kiosks use, then the earlier ones. Picking one opens it. */
export function VersionList({
  agreement,
  versions,
  shown,
  zone,
  onPick,
}: {
  agreement: Agreement;
  versions: readonly AgreementVersion[];
  shown: number | undefined;
  zone: string;
  onPick: (version: number) => void;
}) {
  return (
    <Card>
      <CardHeader title="Versions" />
      <ul aria-label="Versions" className="grid divide-y divide-border">
        {versions.map((v) => {
          const live = !agreement.archivedAt && agreement.current?.id === v.id;
          return (
            <li key={v.id}>
              <button
                type="button"
                aria-current={shown === v.version ? 'true' : undefined}
                onClick={() => onPick(v.version)}
                className={cn(
                  'flex min-h-12 w-full cursor-pointer items-center justify-between gap-3 px-4 py-2 text-left text-sm hover:bg-surface-sunken focus-visible:outline-2 focus-visible:outline-focus',
                  shown === v.version && 'bg-surface-sunken',
                )}
              >
                <span className="grid">
                  <span className="font-medium text-fg-strong">Version {v.version}</span>
                  <span className="text-xs text-fg-muted">
                    {v.publishedAt ? formatShortDateIn(v.publishedAt, zone) : 'Not published'}
                  </span>
                </span>
                {v.publishedAt === null ? (
                  <StatusPill status="draft" />
                ) : live ? (
                  <StatusPill status="live" />
                ) : null}
              </button>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
