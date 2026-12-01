import { describe, expect, it } from 'vitest';
import type { AssistantStatus } from '@/shared/contracts/assistant.ts';
import { creditsLeft, gateOf } from './credits.ts';

const status = (over: Partial<AssistantStatus> & { used?: number; limit?: number | null }) =>
  ({
    available: true,
    reason: null,
    paused: false,
    banner: null,
    credits: {
      used: over.used ?? 0,
      limit: over.limit === undefined ? 300 : over.limit,
      resetsAt: 0,
      timeZone: 'UTC',
    },
    ...over,
  }) as unknown as AssistantStatus;

describe('gateOf', () => {
  it('is ok with credits left', () => {
    expect(gateOf(status({ used: 10 }))).toMatchObject({ kind: 'ok', left: 290, tone: 'ok' });
  });
  it('warns at 20% or less', () => {
    expect(gateOf(status({ used: 245 }))).toMatchObject({ kind: 'ok', tone: 'low' });
  });
  it('is out at the limit', () => {
    expect(gateOf(status({ used: 300 }))).toEqual({ kind: 'out' });
  });
  it('is paused when the budget is', () => {
    expect(gateOf(status({ reason: 'budget_paused', paused: true }))).toEqual({ kind: 'paused' });
  });
  it('has no count without a limit', () => {
    expect(gateOf(status({ limit: null }))).toMatchObject({ kind: 'ok', left: null });
    expect(creditsLeft(status({ limit: null }))).toBeNull();
  });
});
