import { describe, expect, it } from 'vitest';
import {
  SCAN_HEADS_UP_REASONS,
  SCAN_REFUSED_REASONS,
} from '../../../shared/contracts/scan-reasons.ts';
import { SCAN_REASON_COPY } from '../../../shared/copy/scan.ts';
import { KIOSK_COPY } from '../../../shared/copy/scan-kiosk.ts';
import { audienceOf, projectForKiosk, type ScanAudience } from './audience.ts';

const actor = (deviceRole?: string, monitorAudience?: 'public' | 'staff') =>
  ({
    scanner: deviceRole ? { deviceRole } : null,
    settings: monitorAudience ? { monitorAudience } : {},
  }) as unknown as Parameters<typeof audienceOf>[0];

describe('audienceOf', () => {
  it.each<[string, Parameters<typeof actor>, ScanAudience]>([
    ['scan', ['scan'], 'staff'],
    ['admin, no device', [undefined], 'staff'],
    ['customer', ['customer'], 'customer'],
    ['kiosk', ['kiosk'], 'kiosk'],
    ['monitor, default', ['monitor'], 'public'],
    ['monitor, public', ['monitor', 'public'], 'public'],
    ['monitor, staff', ['monitor', 'staff'], 'staff'],
  ])('%s', (_n, args, want) => {
    expect(audienceOf(actor(...args))).toBe(want);
  });
});

const card = (title: string) => ({ title }) as never;
const reasons = [
  ...SCAN_HEADS_UP_REASONS.map((r) => ['heads_up', r] as const),
  ...SCAN_REFUSED_REASONS.map((r) => ['refused', r] as const),
];

describe('projectForKiosk', () => {
  it.each(reasons)('%s %s gives the generic hold', (kind, reason) => {
    const outcome = {
      kind,
      reason,
      card: card('Ada Lovelace'),
      flags: ['x'],
      event: { name: 'Gala', startsAt: 1 },
    } as never;
    const p = projectForKiosk(outcome);
    const json = JSON.stringify(p);
    expect(p).toEqual({
      tone: 'hold',
      headline: KIOSK_COPY.failure.seeDesk,
      help: true,
      done: true,
      view: { screen: 'see_desk' },
    });
    expect(json).not.toContain(reason);
    expect(json).not.toContain('Ada');
    expect(json).not.toContain(SCAN_REASON_COPY[reason].headline);
    expect(json).not.toContain(SCAN_REASON_COPY[reason].sub);
    expect(json).not.toContain('Gala');
  });

  it('greets an ok check-in by first name', () => {
    const p = projectForKiosk({ kind: 'ok', card: card('Ada Lovelace') });
    expect(p.view).toEqual({ screen: 'welcome', greet: 'Ada', card: { band: 'in' } });
    expect(p).toMatchObject({ tone: 'ok', headline: KIOSK_COPY.pass.in, help: false, done: true });
  });

  it('says goodbye on an ok check-out', () => {
    const p = projectForKiosk({ kind: 'ok', checkIn: { direction: 'out' } as never, card: null });
    expect(p.view).toEqual({ screen: 'goodbye', card: { band: 'out' } });
    expect(p.headline).toBe(KIOSK_COPY.pass.out);
  });

  it('sends nothing for a ready read', () => {
    expect(projectForKiosk({ kind: 'ready', card: null })).toMatchObject({
      tone: 'neutral',
      headline: null,
      view: { screen: 'welcome' },
    });
  });
});
