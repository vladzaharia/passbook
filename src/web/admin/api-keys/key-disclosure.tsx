import { useQuery } from '@tanstack/react-query';
import { type InstructionStep, Instructions, RevealPanel } from '@/web/ui/index.ts';
import { useOrgTimeZone } from '../settings/use-org-time-zone.ts';
import { useKeyDetail } from './detail-queries.ts';
import { testRoute } from './key-expiry.ts';
import type { ApiKey } from './queries.ts';

/** The one-time key, and the two steps that put it to work, the last ticking on its first call. */
export function KeyDisclosure({
  created,
  principal,
}: {
  created: ApiKey & { secret: string };
  principal: string;
}) {
  const zone = useOrgTimeZone(created.orgId ?? undefined);
  const detail = useKeyDetail(principal, created.orgId, created.id);
  const usedAt = detail.data?.lastUsedAt ?? null;
  // Poll until the first call lands; the query is cheap and stops when it does.
  useQuery({
    queryKey: ['key-first-call', created.id, usedAt !== null],
    queryFn: async () => (await detail.refetch()).data?.lastUsedAt ?? null,
    enabled: usedAt === null,
    refetchInterval: 4000,
  });
  const steps: InstructionStep[] = [
    {
      id: 'store',
      title: 'Store the key',
      where: 'On your server',
      parts: [{ t: 'copy', label: 'PASSBOOK_API_KEY', value: created.secret, secret: true }],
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
          code: `curl -H "Authorization: Bearer $PASSBOOK_API_KEY" ${location.origin}${testRoute(created.scopes)}`,
        },
      ],
      check:
        usedAt === null
          ? { state: 'waiting', label: 'Waiting for the first call' }
          : { state: 'ok', label: 'First call', at: usedAt },
    },
  ];
  return (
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
      <Instructions label="After creating the key" steps={steps} zone={zone} />
    </RevealPanel>
  );
}
