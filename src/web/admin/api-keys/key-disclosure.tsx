import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { type InstructionStep, Instructions, RevealPanel } from '@/web/ui/index.ts';
import { useOrgTimeZone } from '../settings/use-org-time-zone.ts';
import { useKeyDetail } from './detail-queries.ts';
import { TEST_ROUTE } from './key-expiry.ts';
import type { ApiKey } from './queries.ts';

const POLL_STOP = 600_000;

/** Quick at first, then slower; none once the reveal has waited ten minutes. */
function pollEvery(waited: number): number | false {
  if (waited >= POLL_STOP) return false;
  if (waited < 30_000) return 4000;
  return waited < 120_000 ? 8000 : waited < 300_000 ? 15_000 : 30_000;
}

/** The one-time key, and the two steps that put it to work, the last ticking on its first call. */
export function KeyDisclosure({
  created,
  principal,
  orgName,
}: {
  created: ApiKey & { secret: string };
  principal: string;
  orgName?: string | undefined;
}) {
  const zone = useOrgTimeZone(created.orgId ?? undefined);
  const detail = useKeyDetail(principal, created.orgId, created.id);
  const usedAt = detail.data?.lastUsedAt ?? null;
  const [round, setRound] = useState(0);
  const since = useRef(Date.now());
  const [stopped, setStopped] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new round restarts the clock
  useEffect(() => {
    setStopped(false);
    const t = setTimeout(() => setStopped(true), POLL_STOP);
    return () => clearTimeout(t);
  }, [round]);
  useQuery({
    queryKey: ['key-first-call', created.id, round, usedAt !== null],
    queryFn: async () => (await detail.refetch()).data?.lastUsedAt ?? null,
    enabled: usedAt === null && !stopped,
    refetchInterval: () => pollEvery(Date.now() - since.current),
  });
  const steps: InstructionStep[] = [
    {
      id: 'store',
      title: 'Store the key',
      where: 'On your server',
      parts: [
        { t: 'copy', label: 'Name', value: 'PASSBOOK_API_KEY' },
        {
          t: 'node',
          node: (
            <p className="text-sm text-fg-muted">Add it to your secret store under this name.</p>
          ),
        },
      ],
    },
    {
      id: 'call',
      title: 'Make a test call',
      where: 'On your server',
      parts: [
        {
          t: 'command',
          label: 'Test call',
          lang: 'curl',
          code: `curl -H "Authorization: Bearer $PASSBOOK_API_KEY" ${location.origin}${TEST_ROUTE}`,
        },
      ],
      check:
        usedAt !== null
          ? { state: 'ok', label: 'First call', at: usedAt }
          : stopped
            ? {
                state: 'failed',
                label: 'No call yet',
                detail: 'Run the command, then check again.',
                onRetry: () => {
                  since.current = Date.now();
                  setRound((r) => r + 1);
                },
              }
            : { state: 'waiting', label: 'Waiting for the first call' },
    },
  ];
  return (
    <div data-tour="ak-secret">
      <RevealPanel
        onceNote
        zone={zone}
        expiresAt={created.expiresAt ?? undefined}
        values={[
          {
            kind: 'secret',
            label: 'API key',
            value: created.secret,
            filename: `${created.name}.txt`,
            copyLabel: 'Copy API key',
          },
        ]}
      >
        <p className="text-xs text-fg-muted">
          {[orgName, created.mode === 'test' ? 'Test' : 'Live'].filter(Boolean).join(' \u00b7 ')}
        </p>
        <Instructions label="After creating the key" steps={steps} zone={zone} />
      </RevealPanel>
    </div>
  );
}
