import { describe, expect, it } from 'vitest';
import { KioskViewSchema } from '../../../shared/contracts/scan-kiosk.ts';
import { ScanReasonSchema } from '../../../shared/contracts/scan-reasons.ts';
import { SCAN_REASON_COPY } from '../../../shared/copy/scan.ts';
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
    ['unknown role fails closed', ['mystery'], 'kiosk'],
  ])('%s', (_n, args, want) => {
    expect(audienceOf(actor(...args))).toBe(want);
  });
});

const card = (title: string) => ({ title }) as never;
const reasons = ScanReasonSchema.options.flatMap((r) =>
  (['heads_up', 'refused', 'choose', 'bogus'] as const).map((k) => [k, r] as const),
);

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
    expect(KioskViewSchema.strict().parse(p)).toEqual({ screen: 'see_desk' });
    expect(json).not.toContain(reason);
    expect(json).not.toContain('Ada');
    expect(json).not.toContain(SCAN_REASON_COPY[reason].headline);
    expect(json).not.toContain(SCAN_REASON_COPY[reason].sub);
    expect(json).not.toContain('Gala');
  });

  it('greets an ok check-in by first name', () => {
    const p = projectForKiosk({ kind: 'ok', card: card('Ada Lovelace') });
    expect(KioskViewSchema.strict().parse(p)).toEqual({
      screen: 'welcome',
      greet: 'Ada',
      card: { band: 'in' },
    });
  });

  it.each(['ada@x.io', '12345678', '+15551234567', 'Lovelace, Ada', 'Refused', 'Ada\u202E'])(
    'shows no name for %s',
    (title) => {
      const p = projectForKiosk({ kind: 'ok', card: card(title) });
      expect(KioskViewSchema.strict().parse(p)).toEqual({
        screen: 'welcome',
        card: { band: 'in' },
      });
    },
  );

  it('says goodbye on an ok check-out', () => {
    const p = projectForKiosk({ kind: 'ok', checkIn: { direction: 'out' } as never, card: null });
    expect(KioskViewSchema.strict().parse(p)).toEqual({ screen: 'goodbye', card: { band: 'out' } });
  });

  it('sends nothing for a ready read', () => {
    expect(projectForKiosk({ kind: 'ready', card: null })).toEqual({ screen: 'welcome' });
  });
});
