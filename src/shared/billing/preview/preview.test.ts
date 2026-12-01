import { describe, expect, it } from 'vitest';
import { CATALOG_V1 as catalog } from '../../catalog/v1.ts';
import { autoUpCheck } from '../rate/auto-up.ts';
import { rateMonth } from '../rate/rate-month.ts';
import type { HeldAddonLine, RateInput } from '../rate/types.ts';
import { estimate, planNudge, previewChange, previewPurchase } from './index.ts';

const usage = (live: number, issued = 0, emails = 0) => ({
  live_passes: live,
  passes_issued: issued,
  emails,
});
const held = (...ids: string[]): HeldAddonLine[] =>
  ids.map((id) => ({ id, quantity: 1, plan: 'starter' }));
const input = (x: Partial<RateInput>): RateInput => ({
  catalog,
  plan: 'starter',
  interval: 'month',
  days: 31,
  usage: usage(0),
  ...x,
});
const off = { autoUpOn: false };
const G = held('desk-approvals', 'self-check-in');
const firstNudge = (x: Partial<RateInput>): number => {
  let n = 0;
  while (!planNudge(input({ ...x, usage: usage(n) }), off)) n += 50;
  while (planNudge(input({ ...x, usage: usage(n - 1) }), off)) n -= 1;
  return n;
};

describe('planNudge', () => {
  it('extras: fires one block past the tie, with both actions', () => {
    const n = firstNudge({});
    expect(n).toBe(4351);
    expect(planNudge(input({ usage: usage(4350) }), off)).toBeNull();
    expect(planNudge(input({ usage: usage(n) }), off)).toMatchObject({
      plan: 'standard',
      reason: 'extras',
      actions: ['turn_on_autoup', 'upgrade'],
    });
  });

  it('add-ons: case G with $68 saves $3 at 2,151, a tie at 2,150, $27 at 3,000', () => {
    expect(planNudge(input({ addons: G, usage: usage(2150) }), off)).toBeNull();
    expect(planNudge(input({ addons: G, usage: usage(2151) }), off)).toMatchObject({
      reason: 'addons',
      savesMinor: 300,
    });
    expect(planNudge(input({ addons: G, usage: usage(3000) }), off)).toMatchObject({
      plan: 'standard',
      reason: 'addons',
      savesMinor: 2700,
    });
    expect(firstNudge({ addons: G })).toBe(2151);
  });

  it('is unchanged by an add-on both plans sell at one price', () => {
    const both = held('kiosk-walk-ins');
    expect(firstNudge({ addons: both })).toBe(4351);
    expect(planNudge(input({ addons: both, usage: usage(5000) }), off)?.reason).toBe('extras');
  });

  it('is null while AutoUp is on, on All Access and on an overlay-free top plan', () => {
    expect(planNudge(input({ addons: G, usage: usage(3000) }), { autoUpOn: true })).toBeNull();
    expect(planNudge(input({ plan: 'premium', usage: usage(900000) }), off)).toBeNull();
  });

  it('offers only the upgrade when AutoUp is not offered on the plan', () => {
    const cat = {
      ...catalog,
      switches: { ...catalog.switches, autoUp: { on: false, listed: false, plans: [] } },
    };
    expect(planNudge(input({ catalog: cat, usage: usage(5000) }), off)?.actions).toEqual([
      'upgrade',
    ]);
  });

  it('never rates the month', () => {
    const x = input({ addons: G, usage: usage(3000) });
    const before = JSON.stringify(x);
    planNudge(x, off);
    expect(JSON.stringify(x)).toBe(before);
  });

  it('its saving equals the difference of two rated months', () => {
    const x = input({ addons: G, usage: usage(3000) });
    const own = rateMonth(x).total;
    const next = rateMonth(input({ ...x, changes: [{ kind: 'auto_up', to: 'standard' }] })).total;
    expect(own - next).toBe(planNudge(x, off)?.savesMinor);
  });
});

describe('previewPurchase', () => {
  const door = held('desk-approvals', 'customer-screen', 'self-check-in');
  const buy = [{ id: 'scanners-5', quantity: 1, fromDay: 0 }];

  it('case I: off offers Upgrade now, $2 less', () => {
    const p = previewPurchase(input({ addons: door }), buy, off);
    expect(p.nudge).toMatchObject({ plan: 'standard', reason: 'addons', savesMinor: 200 });
    expect(p.autoUpInstead).toBeNull();
    expect(p.totalMinor).toBe(
      rateMonth(input({ addons: [...door, { ...buy[0]!, plan: 'starter' }] })).total,
    );
  });

  it('case I: on becomes the move, $110', () => {
    const p = previewPurchase(input({ addons: door }), buy, { autoUpOn: true });
    expect(p.nudge).toBeNull();
    expect(p.autoUpInstead).toEqual({ plan: 'standard', gapMinor: 11000 });
  });

  it('does not tip when the trigger already held or the add-on is sold on both plans', () => {
    const p = previewPurchase(input({}), [{ id: 'kiosk-walk-ins', quantity: 1, fromDay: 0 }], {
      autoUpOn: true,
    });
    expect(p.autoUpInstead).toBeNull();
    expect(autoUpCheck(input({})).fires).toBe(false);
  });
});

describe('previewChange', () => {
  const at = Date.UTC(2026, 10, 30, 20);
  it('equals the rated month after the upgrade', () => {
    const x = input({ addons: G, usage: usage(3000) });
    const p = previewChange(
      x,
      { kind: 'upgrade', to: 'standard', day: 9 },
      { at, zone: 'America/Los_Angeles' },
    );
    const r = rateMonth({ ...x, changes: [{ kind: 'upgrade', to: 'standard', day: 9 }] });
    expect(p.lines).toEqual(r.lines);
    expect(p.totalMinor).toBe(r.total);
    expect(p.deltaMinor).toBe(r.total - rateMonth(x).total);
    expect(p.prorationMinor).toBe(r.lines.find((l) => l.kind === 'proration')?.amountMinor);
    expect(p.ends.map((e) => e.addonId)).toEqual(['desk-approvals', 'self-check-in']);
    expect(p.holdEnds).toBe('2027-02-28');
    expect(p.allowances[0]?.from).toBeLessThan(p.allowances[0]?.to ?? 0);
  });

  it('an AutoUp move has no hold and bills the whole gap', () => {
    const x = input({ addons: G, usage: usage(3000) });
    const p = previewChange(x, { kind: 'auto_up', to: 'standard' }, { at, zone: 'UTC' });
    expect(p.holdEnds).toBeNull();
    expect(p.totalMinor).toBe(14900);
  });

  it('a downgrade rates the next month on the lower plan and lists excess objects', () => {
    const x = input({ plan: 'standard', usage: usage(10) });
    const p = previewChange(
      x,
      { kind: 'downgrade', to: 'trial', addons: [] },
      {
        at,
        zone: 'UTC',
        counts: { passes: 60, scanners: 1 },
        limits: { passes: 50, scanners: null },
      },
    );
    expect(p.totalMinor).toBe(0);
    expect(p.holdEnds).toBeNull();
    expect(p.overLimit).toEqual([{ key: 'passes', count: 60, limit: 50 }]);
  });
});

describe('estimate', () => {
  it('equals rateMonth and carries the nudge', () => {
    const e = estimate(catalog, 'starter', usage(5000));
    expect(e.totalMinor).toBe(rateMonth(input({ days: 30, usage: usage(5000) })).total);
    expect(e.nudge?.plan).toBe('standard');
    expect(
      estimate(catalog, 'starter', usage(0), { addons: [{ id: 'desk-approvals', quantity: 1 }] })
        .totalMinor,
    ).toBe(3900 + 2900);
  });
});
