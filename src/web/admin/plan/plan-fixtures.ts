import type { z } from 'zod';
import type { OrgOwnEntitlementsSchema } from '@/shared/contracts/entitlement-admin.ts';
import type { OrgPlanDto } from '@/shared/contracts/org-plan.ts';
import type { Usage, UsageDaily } from '@/shared/contracts/usage.ts';

export const planFixture = (over: Partial<OrgPlanDto> = {}): OrgPlanDto => ({
  orgId: 'o1',
  preset: 'standard',
  label: 'Standard',
  limits: [
    { key: 'passes.live', limit: 5000, used: 3214 },
    { key: 'templates', limit: 25, used: 4 },
    { key: 'scanning.devices', limit: 20, used: 19 },
    { key: 'members', limit: null, used: 2 },
    { key: 'email.perDay', limit: 500, used: null },
  ],
  meters: [
    {
      key: 'passes.issuedPerMonth',
      meter: 'passes_issued',
      limit: 2000,
      used: 1450,
      period: '2026-11',
      resetsAt: 1796025600000,
    },
    {
      key: 'ai.credits',
      meter: 'ai_credits',
      limit: 400,
      used: 380,
      period: '2026-11',
      resetsAt: 1796025600000,
    },
  ],
  features: [
    { key: 'apple', level: null },
    { key: 'wallet.google', level: null },
    { key: 'nfc', level: 'basic' },
    { key: 'api', level: 'read' },
  ],
  footer: 'quiet',
  rateTier: 't600',
  subscription: {
    planId: 'standard',
    interval: 'month',
    catalogVersion: 1,
    startsOn: '2026-09-01',
    priceMinor: 14900,
    meters: {
      passes_issued: { kind: 'blocks', included: 2000, blockSize: 1000, blockMinor: 1500 },
    },
  },
  ...over,
});

export const usageFixture = (meters: Record<string, number> = {}): Usage => ({
  orgId: 'o1',
  period: '2026-11',
  startMs: 1793520000000,
  endMs: 1796025600000,
  timeZone: 'America/Los_Angeles',
  meters: Object.entries(meters).map(([meter, value]) => ({
    meter: meter as Usage['meters'][number]['meter'],
    kind: meter === 'live_passes' ? ('peak' as const) : ('total' as const),
    value,
  })),
});

export const dailyFixture = (values: number[] = [10, 40, 25]): UsageDaily => ({
  orgId: 'o1',
  meter: 'live_passes',
  period: '2026-11',
  startMs: 1793520000000,
  endMs: 1796025600000,
  timeZone: 'America/Los_Angeles',
  days: values.map((value, i) => ({ day: `2026-11-${String(i + 1).padStart(2, '0')}`, value })),
});

export const ownFixture = (
  items: { key: string; value: unknown }[] = [],
): z.input<typeof OrgOwnEntitlementsSchema> => ({
  orgId: 'o1',
  preset: 'standard',
  label: 'Season Pass',
  items: items.map((i) => ({ ...i, source: 'preset' as const })) as never,
  usage: {},
});
