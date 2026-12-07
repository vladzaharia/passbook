import type { z } from 'zod';
import type { LiveCodeOutcome } from './contracts/accepted-codes.ts';
import type { ScanActionKindSchema, ScanOutcomeKind } from './contracts/scan.ts';

/**
 * The one example scan every preset card and preview renders: Priya checks in and pays $12, LiveCode
 * verified. Made up on purpose: no org data, no ids, no contact details. Preview handlers build each
 * kind's view from this and nothing else, so a preview never touches a live template, holder or pass.
 */
export interface ScreenSample {
  holder: { firstName: string; initial: string };
  pass: { title: string; tier: string };
  where: string;
  outcome: Exclude<ScanOutcomeKind, 'ready'>;
  action: z.infer<typeof ScanActionKindSchema>;
  direction: 'in' | 'out';
  paid: { cents: number; currency: 'USD'; text: string };
  liveCode: LiveCodeOutcome;
  /** "Good until", already in words: previews never format a time. */
  until: string;
  /** A fixed instant (2026-01-01 18:00 UTC), so cards render the same on every run. */
  at: number;
}

function deepFreeze<T>(v: T): T {
  if (typeof v === 'object' && v !== null && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const child of Object.values(v)) deepFreeze(child);
  }
  return v;
}

export const SCREEN_SAMPLE: Readonly<ScreenSample> = deepFreeze({
  holder: { firstName: 'Priya', initial: 'P' },
  pass: { title: 'Sample membership', tier: 'Gold member' },
  where: 'Front door',
  outcome: 'ok',
  action: 'check_in',
  direction: 'in',
  paid: { cents: 1200, currency: 'USD', text: '$12' },
  liveCode: 'verified',
  until: '9:00 PM',
  at: 1_767_290_400_000,
});
