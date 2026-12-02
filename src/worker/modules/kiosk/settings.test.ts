import { describe, expect, it } from 'vitest';
import type { KioskDeviceSettings } from '../../../shared/contracts/scan-kiosk.ts';
import type { ResolvedSessionScope } from '../scan/scanning-session-dto.ts';
import { KIOSK_PRESETS } from './presets.ts';
import { validateKioskSettings } from './settings.ts';

const base = (): KioskDeviceSettings => {
  const p = KIOSK_PRESETS[0];
  if (!p) throw new Error('no preset');
  return { ...p.settings, walkIn: null, presetId: p.id } as KioskDeviceSettings;
};
const open: ResolvedSessionScope = {
  accepts: null,
  event: null,
  templateIds: [],
  restricted: false,
  valid: true,
};
const walkIn = (templateId: string): KioskDeviceSettings => ({
  ...base(),
  entries: { ...base().entries, walkIn: true },
  walkIn: {
    templateId,
    fields: [
      { key: 'firstName', required: true },
      { key: 'email', required: true },
    ],
    agreementIds: [],
    emailHost: false,
    handoff: 'qr',
  },
});
const refused = (fn: () => void) => {
  try {
    fn();
  } catch (e) {
    return e as { code: string; issues?: { path: string }[] };
  }
  return null;
};

describe('validateKioskSettings', () => {
  it('accepts settings with no network list and a valid one', () => {
    expect(refused(() => validateKioskSettings(base(), open))).toBeNull();
    const s = { ...base(), network: { cidrs: ['203.0.113.0/24', '2001:db8::/48'] } };
    expect(refused(() => validateKioskSettings(s, open))).toBeNull();
  });

  it.each(['203.0.113.7/24', '999.1.1.0/24', '10.0.0.0/33', 'not-a-range'])(
    'refuses the unreadable range %s on network.cidrs',
    (entry) => {
      const e = refused(() =>
        validateKioskSettings({ ...base(), network: { cidrs: [entry] } }, open),
      );
      expect(e?.code).toBe('KIOSK_CIDR_INVALID');
      expect(e?.issues?.[0]?.path).toBe('network.cidrs');
    },
  );

  it('refuses a list too broad to restrict anything', () => {
    const e = refused(() =>
      validateKioskSettings({ ...base(), network: { cidrs: ['0.0.0.0/0'] } }, open),
    );
    expect(e?.code).toBe('KIOSK_CIDR_TOO_BROAD');
    expect(e?.issues?.[0]?.path).toBe('network.cidrs');
  });

  it('wants walk-in settings exactly when walk-in is on', () => {
    expect(
      refused(() => validateKioskSettings({ ...walkIn('t1'), walkIn: null }, open))?.code,
    ).toBe('KIOSK_WALK_IN_MISSING');
    const off = { ...walkIn('t1'), entries: { ...base().entries, walkIn: false } };
    expect(refused(() => validateKioskSettings(off, open))?.code).toBe('KIOSK_WALK_IN_OFF');
  });

  it('takes a walk-in pass only from those the session accepts (K-D17)', () => {
    const scoped = { ...open, restricted: true, templateIds: ['t1'] };
    expect(refused(() => validateKioskSettings(walkIn('t1'), scoped))).toBeNull();
    const e = refused(() => validateKioskSettings(walkIn('t2'), scoped));
    expect(e?.code).toBe('KIOSK_WALK_IN_TEMPLATE');
    expect(e?.issues?.[0]?.path).toBe('walkIn.templateId');
    expect(refused(() => validateKioskSettings(walkIn('t2'), open))).toBeNull();
  });
});
