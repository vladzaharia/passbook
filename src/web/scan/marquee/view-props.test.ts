import { describe, expect, it } from 'vitest';
import { ScanCustomerViewReadSchema } from '../../../shared/contracts/scan-customer.ts';
import { customerDisplayDefaults } from '../../../shared/scan-screen-defaults.ts';
import { customerLook } from './display-settings.ts';
import { holdMs } from './holds.ts';
import { untilText, viewExtras, viewTitle } from './view-props.ts';

const body = (screen: string, extra: Record<string, unknown> = {}) =>
  ScanCustomerViewReadSchema.parse({
    v: 1,
    ref: 'r1',
    at: 1,
    where: 'Front door',
    screen,
    band: { headline: 'Checked in', sub: null },
    greet: null,
    chips: [],
    panel: null,
    lines: [],
    milestone: null,
    test: false,
    ...extra,
  });

describe('viewExtras', () => {
  it('is empty for a level-1 body and for no view', () => {
    expect(viewExtras(body('ok'), 'America/Chicago')).toEqual({});
    expect(viewExtras(null, 'America/Chicago')).toEqual({});
    expect(viewExtras(undefined, 'America/Chicago')).toEqual({});
  });
  it('reads a hold as the hold slot and nothing else', () => {
    expect(viewExtras(body('hold'), 'America/Chicago')).toEqual({ hold: true });
  });
  it('reads partial, until, progress, lane and the route of an ok body', () => {
    const view = body('ok', {
      partial: true,
      direction: 'in',
      route: 'ahead-left',
      lane: 'Lane 2',
      until: 'Good until 1:07 PM',
      progress: { n: 3, goal: 5 },
    });
    expect(viewExtras(view, 'America/Chicago')).toEqual({
      partial: true,
      route: 'l',
      lane: 'Lane 2',
      until: 'Good until 1:07 PM',
      progress: { n: 3, goal: 5 },
    });
  });
  it('turns a figure into the receipt value, with the band as label and note', () => {
    const view = body('ok', {
      figure: '$12.00',
      band: { headline: 'Paid', sub: 'Balance $30.50' },
    });
    expect(viewExtras(view, 'America/Chicago')).toEqual({
      receipt: { label: 'Paid', value: '$12.00', note: 'Balance $30.50' },
    });
  });
  it('keeps the verdict word apart from the receipt label', () => {
    const view = body('ok', {
      figure: '$12.00',
      band: { headline: 'Paid today', sub: 'Balance $30.50' },
    });
    expect(viewExtras(view, 'America/Chicago').receipt?.label).toBe('Paid today');
    expect(viewTitle(view)).toBeUndefined();
    expect(viewTitle(body('ok'))).toBe('Checked in');
    expect(viewTitle(body('ok', { partial: true, figure: '$1.00' }))).toBe('Checked in');
  });
  it('gives a check-out no arrow', () => {
    const view = body('ok', { direction: 'out', route: 'right' });
    expect(viewExtras(view, 'America/Chicago').route).toBeUndefined();
  });
  it('reads an unreadable level-2 field as absent', () => {
    const view = body('ok', { progress: { n: 9, goal: 2 }, route: 'sideways' });
    expect(viewExtras(view, 'America/Chicago')).toEqual({});
  });
});

describe('untilText', () => {
  it('shows a server-formatted line as it came', () => {
    expect(untilText('Good until 1:07 PM', 'America/Chicago')).toBe('Good until 1:07 PM');
  });
  it('formats a bare instant in the org zone, not the screen zone', () => {
    const at = '2026-12-06T19:07:00Z';
    expect(untilText(at, 'America/Los_Angeles')).toMatch(/^Good until 11:07\sAM$/);
    expect(untilText(at, 'America/New_York')).toMatch(/^Good until 2:07\sPM$/);
  });
});

describe('customerLook', () => {
  it('keeps the Validator and no style when the device has no settings', () => {
    expect(customerLook(undefined)).toMatchObject({ preset: 'validator', vstyle: undefined });
  });
  it('follows the window for auto with the plain style', () => {
    expect(customerLook({})).toMatchObject({ preset: undefined, vstyle: undefined });
    expect(customerLook({ preset: 'auto' })).toMatchObject({ preset: undefined });
  });
  it('takes the preset, the style and the edge from the settings', () => {
    expect(
      customerLook({ preset: 'receipt', verdict: { style: 'v5' }, readerEdge: 'left' }),
    ).toMatchObject({ preset: 'receipt', vstyle: 'v5', edge: 'left' });
  });
  it('layers the session words under the device slots, strings and {word} alike', () => {
    const words = { in: 'Hello', out: 'Bye' };
    expect(customerLook({ verdict: { slots: { in: { word: 'Hi' } } } }, words).words).toEqual({
      in: 'Hi',
      out: 'Bye',
    });
    expect(customerLook(undefined, words).words).toEqual(words);
  });
  it('draws a chosen style on the Validator when the preset is auto', () => {
    expect(customerLook({ verdict: { style: 'v3' } })).toMatchObject({
      preset: 'validator',
      vstyle: 'v3',
    });
  });
});

describe('holdMs', () => {
  it('keeps today when there are no settings', () => {
    expect(holdMs('ok')).toBe(4_000);
    expect(holdMs('heads_up')).toBe(6_000);
  });
  it('uses the shared dwell defaults for settings without dwell', () => {
    expect(holdMs('ok', {})).toBe(customerDisplayDefaults().dwell.okMs);
    expect(holdMs('refused', {})).toBe(customerDisplayDefaults().dwell.seeDeskMs);
  });
  it('uses the device dwell, and leaves a ready card and an undo alone', () => {
    const dwell = { okMs: 2_500, seeDeskMs: 9_000 };
    expect(holdMs('ok', { dwell })).toBe(2_500);
    expect(holdMs('heads_up', { dwell })).toBe(9_000);
    expect(holdMs('ready', { dwell })).toBe(60_000);
    expect(holdMs('undo', { dwell })).toBe(2_400);
  });
});
