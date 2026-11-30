import { describe, expect, it } from 'vitest';
import { addonSaving } from '../../catalog/offers.ts';
import { CATALOG_V1 as catalog } from '../../catalog/v1.ts';
import { autoUpCheck } from './auto-up.ts';
import { rateFinal, rateMonth } from './rate-month.ts';
import type { HeldAddonLine, PlanChange, RateInput, RateLine } from './types.ts';

const usage = (live: number, issued = 0, emails = 0) => ({
  live_passes: live,
  passes_issued: issued,
  emails,
});
const held = (...ids: string[]): HeldAddonLine[] => ids.map((id) => ({ id, quantity: 1 }));
const input = (x: Partial<RateInput>): RateInput => ({
  catalog,
  plan: 'starter',
  interval: 'month',
  days: 31,
  usage: usage(0),
  ...x,
});
const rate = (x: Partial<RateInput>) => rateMonth(input(x));
const kinds = (lines: RateLine[]) => lines.map((l) => [l.kind, l.amountMinor]);
const up = (...to: PlanChange['to'][]): PlanChange[] => to.map((t) => ({ kind: 'auto_up', to: t }));

const G = { addons: held('desk-approvals', 'self-check-in') };
const H = {
  plan: 'standard' as const,
  addons: held('kiosk-walk-ins'),
  usage: usage(24000, 30000, 25000),
};

describe('AutoUp month (rule 2a)', () => {
  it('G: bills the whole gap and credits the add-ons Season Pass includes, $149 against $176', () => {
    const r = rate({ ...G, usage: usage(3000), changes: up('standard') });
    expect(kinds(r.lines)).toEqual([
      ['plan', 3900],
      ['addon', 2900],
      ['addon', 3900],
      ['auto_up', 11000],
      ['addon_included', -2900],
      ['addon_included', -3900],
    ]);
    expect(r.total).toBe(14900);
    expect(r.evidence).toMatchObject({ plan: 'standard', billedOn: 'standard', extrasMinor: 0 });
    expect(r.evidence.candidates).toEqual([
      { plan: 'standard', path: ['starter', 'standard'], totalMinor: 14900, chosen: true },
      { plan: 'starter', path: ['starter'], totalMinor: 17600, chosen: false },
    ]);
    expect(rate({ ...G, usage: usage(3000) }).total).toBe(17600);
  });

  it('G: fires at busiest day 2,151, not on the 2,150 tie; the bare plan needs 4,351', () => {
    const at = (live: number, x = G) => autoUpCheck(input({ ...x, usage: usage(live) }));
    expect(at(2150)).toMatchObject({
      eligible: true,
      to: 'standard',
      diffMinor: 4200,
      gapMinor: 11000,
      savingMinor: 6800,
      effectiveGapMinor: 4200,
      fires: false,
    });
    expect(at(2151)).toMatchObject({ diffMinor: 4500, fires: true });
    expect(at(4350, { addons: [] }).fires).toBe(false);
    expect(at(4351, { addons: [] }).fires).toBe(true);
  });

  it('G, cap below: unmoved and clamped at $40', () => {
    expect(rate({ ...G, usage: usage(3000), capMinor: 4000 }).total).toBe(14700);
  });

  it('H: Backstage includes walk-ins; $389 against $543 on Season Pass unclamped', () => {
    const r = rate({ ...H, changes: up('business') });
    expect(r.total).toBe(38900);
    expect(
      r.lines.filter((l) => l.timing === 'arrears').map((l) => [l.kind, l.amountMinor]),
    ).toEqual([
      ['auto_up', 20000],
      ['addon_included', -2900],
      ['extra', 4000],
    ]);
    expect(r.evidence.candidates?.[1]).toMatchObject({ plan: 'standard', totalMinor: 54300 });
  });

  it('H: fires at 17,401, not at 17,400', () => {
    const at = (live: number) => autoUpCheck(input({ ...H, usage: usage(live, 18000, 16000) }));
    expect(at(17400)).toMatchObject({ diffMinor: 17075, savingMinor: 2900, fires: false });
    expect(at(17401)).toMatchObject({ diffMinor: 17225, effectiveGapMinor: 17100, fires: true });
  });

  it('H, both sell copy-proof NFC: it cancels out', () => {
    const addons = held('kiosk-walk-ins', 'copy-proof-nfc');
    expect(autoUpCheck(input({ ...H, addons })).savingMinor).toBe(2900);
    expect(rate({ ...H, addons, changes: up('business') }).total).toBe(38900 + 9900);
  });

  it('I: add-ons alone move it, $149 against $151', () => {
    const addons = held('desk-approvals', 'customer-screen', 'self-check-in', 'scanners-5');
    expect(autoUpCheck(input({ addons }))).toMatchObject({
      diffMinor: 0,
      savingMinor: 11200,
      effectiveGapMinor: -200,
      fires: true,
    });
    expect(rate({ addons, changes: up('standard') }).total).toBe(14900);
    expect(rate({ addons }).total).toBe(15100);
  });

  it('two moves in one month: $379', () => {
    const r = rate({ usage: usage(23000), changes: up('standard', 'business') });
    expect(r.total).toBe(37900);
    expect(r.evidence.capMinor).toBe(84900);
  });

  it('recounts on the starting plan when the moves cost more', () => {
    const r = rate({ usage: usage(800), changes: up('standard') });
    expect(r.evidence).toMatchObject({ plan: 'standard', billedOn: 'starter' });
    expect(kinds(r.lines)).toEqual([
      ['plan', 3900],
      ['extra', 300],
    ]);
  });

  it('applies the cap to the chosen path', () => {
    const r = rate({ ...H, capMinor: 3000, changes: up('business') });
    expect(r.lines.at(-1)).toMatchObject({ kind: 'over_cap', amountMinor: -1000 });
    expect(r.total).toBe(37900);
  });

  it('with the discount class: gap $150, saving $21.75', () => {
    const c = autoUpCheck(input({ ...H, discount: true }));
    expect(c).toMatchObject({ gapMinor: 15000, savingMinor: 2175, effectiveGapMinor: 12825 });
  });

  it('a move saves what addonSaving says for full-month holdings', () => {
    const sets = [
      ['starter', held('desk-approvals', 'self-check-in')],
      ['starter', held('desk-approvals', 'customer-screen', 'self-check-in', 'scanners-5')],
      ['standard', held('kiosk-walk-ins', 'copy-proof-nfc')],
      ['starter', [{ id: 'scanners-5', quantity: 3 }]],
    ] as const;
    for (const [plan, addons] of sets) {
      expect(autoUpCheck(input({ plan, addons })).savingMinor).toBe(
        addonSaving(catalog, plan, addons),
      );
    }
  });

  it('is inert on the top plan, on an overlay plan, and with AutoUp off', () => {
    expect(autoUpCheck(input({ plan: 'premium' })).eligible).toBe(false);
    const off = {
      ...catalog,
      switches: { ...catalog.switches, autoUp: { on: false, listed: false, plans: [] } },
    };
    expect(autoUpCheck(input({ catalog: off })).eligible).toBe(false);
  });

  it('refuses a move that skips a plan', () => {
    expect(() => rate({ changes: up('business') })).toThrow(RangeError);
  });
});

describe('AutoUp: annual', () => {
  const E = {
    plan: 'standard' as const,
    interval: 'year' as const,
    term: { starts: false, days: 365, daysLeft: 200 },
    usage: usage(24000, 30000, 25000),
  };

  it('E: the firing month bills $166.67 and Backstage extras, $206.67', () => {
    const r = rate({ ...E, changes: up('business') });
    expect(kinds(r.lines)).toEqual([
      ['auto_up', 16667],
      ['extra', 4000],
    ]);
    expect(r.total).toBe(20667);
    expect(autoUpCheck(input({ ...E, usage: usage(17101, 18000, 16000) }))).toMatchObject({
      gapMinor: 16667,
      fires: true,
    });
    expect(autoUpCheck(input({ ...E, usage: usage(16000, 18000, 16000) })).fires).toBe(false);
  });

  it('bills $166.67 a month on the moved term until it ends', () => {
    const r = rate({
      ...E,
      plan: 'business',
      term: { ...E.term, paidPlan: 'standard' },
      usage: usage(0),
    });
    expect(r.lines).toEqual([
      { kind: 'auto_up', amountMinor: 16667, timing: 'arrears', plan: 'standard', to: 'business' },
    ]);
  });
});

describe('chosen upgrades (D3)', () => {
  it('J: prorates the price and credits the included add-on, $17.77', () => {
    const r = rate({
      addons: held('desk-approvals'),
      changes: [{ kind: 'upgrade', to: 'standard', day: 12 }],
    });
    expect(kinds(r.lines)).toEqual([
      ['plan', 3900],
      ['addon', 2900],
      ['proration', 6742],
      ['addon_included', -1777],
    ]);
    expect(r.total).toBe(11765);
  });

  it('rates the last 7 local days on blended allowances', () => {
    const late = (day: number) =>
      rate({ usage: usage(4000), changes: [{ kind: 'upgrade', to: 'standard', day }] });
    const early = late(20).evidence.meters[0]?.included ?? 0;
    const last = late(24).evidence.meters[0]?.included ?? 0;
    expect(last).toBeLessThan(early);
    expect(last).toBeGreaterThan(750);
  });
});

describe('final statements and downgrades', () => {
  it('H closes with its arrears: $211', () => {
    expect(rateFinal(input({ ...H, changes: up('business') })).total).toBe(21100);
  });

  it('G closes with its arrears: $42', () => {
    expect(rateFinal(input({ ...G, usage: usage(3000), changes: up('standard') })).total).toBe(
      4200,
    );
  });

  it('K: January on Admit One with all three kept is $136, $39 bare', () => {
    const kept = held('self-check-in', 'kiosk-walk-ins', 'desk-approvals');
    expect(rate({ addons: kept }).total).toBe(13600);
    expect(rate({}).total).toBe(3900);
  });
});
