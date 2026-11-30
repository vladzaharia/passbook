import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { formatCell } from './format.ts';
import {
  addonAnnualMinor,
  addonSaving,
  addonsFor,
  effectiveValue,
  includedOnPlan,
  nextPlan,
} from './offers.ts';
import { LADDER } from './types.ts';
import { CATALOG_V1 as c } from './v1.ts';

const addon = (id: string) => {
  const a = c.addons.find((x) => x.id === id);
  if (!a) throw new Error(id);
  return a;
};

const held = (...ids: string[]) => ids.map((id) => ({ id, quantity: 1 }));

describe('door add-ons', () => {
  it('lists their grants, inclusion and needs', () => {
    expect(addon('desk-approvals').grants.map((g) => g.key)).toEqual([
      'scanning.desk',
      'scanning.approvals',
    ]);
    expect(addon('kiosk-walk-ins').requires).toEqual(['scanning.selfCheckIn']);
    const from = Object.fromEntries(c.addons.map((a) => [a.id, a.includedFrom]));
    expect(from).toMatchObject({
      'desk-approvals': 'standard',
      'customer-screen': 'standard',
      'self-check-in': 'standard',
      'capacity-rules': 'business',
      'staff-views': 'business',
      'kiosk-walk-ins': 'business',
      'remove-footer': 'business',
      'own-pass-type-id': 'business',
      'advanced-roles': 'business',
      'copy-proof-nfc': 'premium',
      'wallet-tap': 'premium',
      'priority-support': 'premium',
      'staging-org': 'premium',
      'team-sync': 'enterprise',
      'audit-7y': 'enterprise',
      'scanners-5': null,
      'managed-pass-type-id': null,
      'web-address': null,
      'extra-org': null,
    });
  });

  it('keeps the two kiosk add-ons unsold and unlisted until their features ship', () => {
    for (const id of ['self-check-in', 'kiosk-walk-ins']) {
      expect(addon(id)).toMatchObject({ sellable: false, listed: false });
    }
  });

  it('annual is 10 times monthly', () => {
    const annual = (id: string) => addonAnnualMinor(addon(id).plans.starter?.priceMinor ?? 0);
    expect(annual('desk-approvals')).toBe(29000);
    expect(annual('customer-screen')).toBe(19000);
    expect(annual('self-check-in')).toBe(39000);
    expect(annual('capacity-rules')).toBe(19000);
    expect(annual('staff-views')).toBe(19000);
    expect(annual('kiosk-walk-ins')).toBe(29000);
  });

  it('formats an add-on over a base level', () => {
    const cell = c.rows.find((r) => r.label === 'Design what staff see for each pass')?.cells
      .starter;
    expect(cell && formatCell(c, 'starter', cell)).toBe('Presets · add-on $19');
    const plain = c.rows.find((r) => r.label === 'Desk console')?.cells.starter;
    expect(plain && formatCell(c, 'starter', plain)).toBe('add-on $29');
  });
});

describe('addonsFor', () => {
  it('returns walk-ins with the self check-in kiosk on Admit One, $68', () => {
    const o = addonsFor(c, 'starter', 'scanning.kioskWalkIn');
    expect(o?.addon.id).toBe('kiosk-walk-ins');
    expect(o?.needs.map((a) => a.id)).toEqual(['self-check-in']);
    expect(o?.totalMinor).toBe(6800);
  });

  it('needs nothing on Season Pass, which includes self check-in', () => {
    const o = addonsFor(c, 'standard', 'scanning.kioskWalkIn');
    expect(o?.needs).toEqual([]);
    expect(o?.totalMinor).toBe(2900);
  });

  it('returns null where nothing sells the key', () => {
    expect(addonsFor(c, 'business', 'scanning.kioskWalkIn')).toBeNull();
    expect(addonsFor(c, 'trial', 'scanning.display')).toBeNull();
  });
});

describe('includedOnPlan', () => {
  it('ends an add-on at the plan that includes it', () => {
    expect(includedOnPlan(c, 'starter', 'starter', addon('desk-approvals'))).toBe(false);
    expect(includedOnPlan(c, 'starter', 'standard', addon('desk-approvals'))).toBe(true);
    expect(includedOnPlan(c, 'starter', 'premium', addon('desk-approvals'))).toBe(true);
    expect(includedOnPlan(c, 'standard', 'standard', addon('kiosk-walk-ins'))).toBe(false);
    expect(includedOnPlan(c, 'standard', 'business', addon('kiosk-walk-ins'))).toBe(true);
  });

  it('counts a pack when the next preset meets the effective value (D4)', () => {
    // Admit One 5 scanners + one pack = 10; Season Pass preset is 10.
    expect(
      effectiveValue(c, 'starter', 'scanning.devices', [{ id: 'scanners-5', quantity: 1 }]),
    ).toBe(10);
    expect(includedOnPlan(c, 'starter', 'standard', addon('scanners-5'))).toBe(true);
    // Three packs make 20, more than Season Pass's 10.
    const three = [{ id: 'scanners-5', quantity: 3 }];
    expect(includedOnPlan(c, 'starter', 'standard', addon('scanners-5'), three)).toBe(false);
    expect(includedOnPlan(c, 'starter', 'business', addon('scanners-5'), three)).toBe(true);
  });

  it('counts NFC tags only against the plan allowance, not a pricing row', () => {
    expect(includedOnPlan(c, 'starter', 'standard', addon('nfc-tags-50'))).toBe(true);
    const many = [{ id: 'nfc-tags-50', quantity: 30 }];
    expect(includedOnPlan(c, 'starter', 'standard', addon('nfc-tags-50'), many)).toBe(false);
    expect(addonSaving(c, 'starter', many)).toBe(30 * 500 - 2500); // 1,500 held vs 1,000 on Season Pass: one 1,000 pack there
  });
});

describe('addonSaving', () => {
  it('case G: $68 for the Season Pass door add-ons ($87 with the screen)', () => {
    expect(addonSaving(c, 'starter', held('desk-approvals', 'self-check-in'))).toBe(6800);
    expect(
      addonSaving(c, 'starter', held('desk-approvals', 'self-check-in', 'customer-screen')),
    ).toBe(8700);
  });

  it('case H: $29 for walk-ins that Backstage includes', () => {
    expect(addonSaving(c, 'standard', held('kiosk-walk-ins'))).toBe(2900);
  });

  it('case I: $112 with 5 more scanners, which Season Pass covers (5 + 5 = 10)', () => {
    const all = held('desk-approvals', 'customer-screen', 'self-check-in', 'scanners-5');
    expect(addonSaving(c, 'starter', all)).toBe(11200);
  });

  it('three 5-scanner packs keep two on Season Pass: the saving is $25', () => {
    expect(addonSaving(c, 'starter', [{ id: 'scanners-5', quantity: 3 }])).toBe(2500);
  });

  it('is never negative for any v1 add-on held alone, or all of them, on a plan with a next plan', () => {
    for (const p of c.plans) {
      if (!nextPlan(c, p.id)) continue;
      const offered = c.addons.filter((a) => a.plans[p.id]).map((a) => a.id);
      for (const id of offered) expect(addonSaving(c, p.id, held(id))).toBeGreaterThanOrEqual(0);
      expect(addonSaving(c, p.id, held(...offered))).toBeGreaterThanOrEqual(0);
    }
    expect(LADDER).toContain('starter');
  });

  it('is zero at the top and for an add-on the plan does not sell', () => {
    expect(addonSaving(c, 'premium', held('audit-7y'))).toBe(0);
    expect(addonSaving(c, 'starter', held('audit-7y'))).toBe(0);
  });
});

describe('catalog files', () => {
  it('keeps every catalog file under 300 lines', () => {
    for (const f of readdirSync(import.meta.dirname).filter((n) => n.endsWith('.ts'))) {
      const lines = readFileSync(join(import.meta.dirname, f), 'utf8').split('\n').length;
      expect({ f, ok: lines <= 300 }).toEqual({ f, ok: true });
    }
  });
});
