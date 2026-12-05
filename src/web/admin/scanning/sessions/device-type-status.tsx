import type { ScanningDevice } from '@/shared/contracts/scanning-sessions.ts';
import { DEVICE_TYPE_COPY } from '@/shared/copy/scan-device-types.ts';
import { firstPlan } from '@/web/ui/included-gate.tsx';
import { Badge } from '@/web/ui/index.ts';
import { RelTime, useNow } from '../../../ui/rel-time.tsx';
import { TYPE_FAILURE } from './device-type-copy.ts';

const TONE = { pending: 'warning', applied: 'success', failed: 'danger' } as const;

/** Pending (saved at), Applied (confirmed at) or Failed (reason); and Suspended under a lapsed plan. */
export function DeviceTypeStatus({ device, zone }: { device: ScanningDevice; zone?: string }) {
  const now = useNow();
  const status = device.typeStatus;
  const suspended = device.view?.suspended;
  if (!status && !suspended) return null;
  const plan = suspended ? firstPlan(suspended.key)?.name : undefined;
  return (
    <div className="grid min-w-0 gap-1 text-xs text-fg-muted" data-testid="device-type-status">
      {status ? (
        <p className="flex flex-wrap items-center gap-2">
          <Badge tone={TONE[status.state]}>{DEVICE_TYPE_COPY.status[status.state]}</Badge>
          {status.state === 'pending' ? (
            <span>
              Saved <RelTime at={status.requestedAt} now={now} zone={zone} />
            </span>
          ) : null}
          {status.state === 'applied' && status.appliedAt ? (
            <span>
              Confirmed <RelTime at={status.appliedAt} now={now} zone={zone} />
            </span>
          ) : null}
          {status.state === 'failed' && status.reason ? (
            <span>{TYPE_FAILURE[status.reason]}</span>
          ) : null}
        </p>
      ) : null}
      {status?.refusedOffline ? (
        <p>{`${status.refusedOffline} offline scan${status.refusedOffline === 1 ? '' : 's'} refused`}</p>
      ) : null}
      {suspended ? (
        <p>{DEVICE_TYPE_COPY.suspended.replace('{plan}', plan ?? 'a higher plan')}</p>
      ) : null}
    </div>
  );
}
