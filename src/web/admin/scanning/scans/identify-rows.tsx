import { useQuery } from '@tanstack/react-query';
import { type ScanIdentifyRow, ScanIdentifyRowSchema } from '@/shared/contracts/scan-identify.ts';
import type { ScanRecordDto } from '@/shared/contracts/scanners.ts';
import { SCAN_REASON_COPY } from '@/shared/copy/scan.ts';
import { api } from '@/web/lib/api.ts';
import { formatDateTime } from '@/web/lib/format.ts';
import { KeyValue, Sheet, SheetContent, StatusPill, TechnicalDetails } from '@/web/ui/index.ts';
import { IDENTIFY_LABEL } from '../identify-copy.ts';
import { methodLabel } from './outcome-copy.ts';

export type ActivityRow = ScanRecordDto | ScanIdentifyRow;

export const isIdentify = (row: ActivityRow): row is ScanIdentifyRow => row.kind === 'identify';

export function identifyStatusKey(outcome: ScanIdentifyRow['outcome']) {
  if (outcome === 'identified') return 'identify_found';
  return outcome === 'not_found' ? 'identify_none' : 'scan_refused';
}

const VIA: Record<ScanIdentifyRow['via'], string> = {
  scan: 'Scan',
  lookup: 'Typed or searched',
  help: 'Help request',
};

export function identifyReason(row: ScanIdentifyRow): string {
  const copy = row.reason
    ? (SCAN_REASON_COPY[row.reason] as { headline: string } | undefined)
    : null;
  return copy?.headline ?? '—';
}

export const identifyWhere = (r: ScanIdentifyRow) =>
  r.scannerName ?? (r.scannerId ? 'Scanner' : 'Console');

export const identifyWho = (r: ScanIdentifyRow) =>
  r.staffName ?? (r.apiKeyId ? 'API key' : r.staffId ? 'Staff' : '—');

/** The row's kind marker: a sky edge and a diamond on Look up rows. */
export function KindMark({ identify }: { identify: boolean }) {
  if (!identify) return null;
  return (
    <span
      role="img"
      aria-label={IDENTIFY_LABEL}
      title={IDENTIFY_LABEL}
      className="mr-2 inline-block size-2 rotate-45 bg-info align-middle"
    />
  );
}

export function IdentifyDetail({ row, onClose }: { row: ScanIdentifyRow; onClose: () => void }) {
  // The list row is enough for most fields; the detail adds whatever the server fills in.
  const detail = useQuery({
    queryKey: ['admin', 'scanning', 'identify', row.id],
    queryFn: ({ signal }) =>
      api.get(`/api/v1/scans/identifies/${encodeURIComponent(row.id)}`, ScanIdentifyRowSchema, {
        signal,
      }),
  });
  const r = detail.data ?? row;
  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent title={IDENTIFY_LABEL} className="sm:w-[440px]">
        <div className="flex flex-col gap-5 p-5">
          <h2 className="text-lg font-semibold">{r.passTitle ?? 'No pass matched'}</h2>
          <StatusPill status={identifyStatusKey(r.outcome)} />
          <KeyValue
            items={[
              { label: 'Time', value: formatDateTime(r.at) },
              {
                label: 'Pass',
                value: r.passId ? (
                  <a
                    className="text-accent-fg"
                    href={`/admin/passes/${encodeURIComponent(r.passId)}`}
                  >
                    {r.passTitle ?? r.passId}
                  </a>
                ) : null,
              },
              { label: 'Template', value: r.templateName },
              { label: 'Where', value: identifyWhere(r) },
              { label: 'Who', value: identifyWho(r) === '—' ? null : identifyWho(r) },
              { label: 'API key', value: r.apiKeyId },
              { label: 'Found by', value: r.method ? methodLabel(r.method) : VIA[r.via] },
              {
                label: 'Checked in',
                value: r.usedScanId ? 'Yes, from Look up' : null,
              },
              { label: 'Reason', value: r.outcome === 'identified' ? null : identifyReason(r) },
            ]}
          />
          <TechnicalDetails items={[{ label: 'Look up ID', value: r.id, copy: true }]} />
        </div>
      </SheetContent>
    </Sheet>
  );
}
