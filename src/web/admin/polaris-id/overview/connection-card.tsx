import { formatCount, formatDay } from '@/web/lib/format.ts';
import {
  Button,
  Card,
  CardBody,
  CardHeader,
  KeyValue,
  RelTime,
  StatusPill,
  useNow,
} from '@/web/ui/index.ts';
import { CONNECTION_LABEL as L, PAGE_COPY, RUNBOOK } from '../copy.ts';
import type { Status } from '../states.tsx';

const MONTH = 30 * 86_400_000;
const DAY = 86_400_000;

/** Where Polaris ID is, how PassBook talks to it, the key and the write mode. */
export function ConnectionCard({ status, checkedAt }: { status: Status; checkedAt: number }) {
  const now = useNow(30_000);
  const left = status.keyExpiresAt === null ? null : status.keyExpiresAt - now;
  const soon = left !== null && left < MONTH;
  const open = Object.values(status.drift).reduce((a, n) => a + n, 0);
  return (
    <Card>
      <CardHeader title="Connection" />
      <CardBody>
        <KeyValue
          items={[
            { label: L.address, value: status.origin, mono: true },
            { label: L.version, value: status.layout },
            { label: L.transport, value: 'Service binding' },
            {
              label: L.key,
              value: (
                <span className="inline-flex flex-wrap items-center gap-2">
                  {formatDay(status.keyExpiresAt, 'Not set')}
                  {soon ? (
                    <StatusPill status="expiring" tone="warning">
                      {left <= 0 ? 'Expired' : `In ${Math.max(1, Math.ceil(left / DAY))} days`}
                    </StatusPill>
                  ) : null}
                </span>
              ),
            },
            {
              label: L.writeMode,
              value: status.mode ? (
                <StatusPill status={status.mode === 'live' ? 'idp_live' : 'idp_dry_run'} />
              ) : null,
            },
            ...(status.mode === 'dry_run'
              ? [
                  {
                    label: L.goLive,
                    value: (
                      <a
                        className="cursor-pointer underline underline-offset-2"
                        href={RUNBOOK.goLive}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {PAGE_COPY.actions.how}
                      </a>
                    ),
                  },
                ]
              : []),
            { label: L.changes, value: status.frozen ? 'Paused' : 'Running' },
            { label: L.lastCheck, value: <RelTime at={checkedAt} now={now} /> },
            {
              label: L.lastPush,
              value: status.lastScimAt ? <RelTime at={status.lastScimAt} now={now} /> : 'Never',
            },
            { label: L.differences, value: open === 0 ? 'None' : formatCount(open) },
          ]}
        />
      </CardBody>
    </Card>
  );
}
