import type { OrgPlanDto } from '@/shared/contracts/org-plan.ts';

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
