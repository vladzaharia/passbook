import { describe, expect, it } from 'vitest';
import { DisplayMessageSchema } from './customer-display-bridge.ts';
import { ScanOutcomeBaseSchema } from './scan.ts';
import { ScanCustomerViewReadSchema, ScanCustomerViewSchema } from './scan-customer.ts';
import {
  CustomerDisplaySettingsReadSchema,
  SessionCustomerSettingsReadSchema,
  VerdictSettingsReadSchema,
} from './scan-customer-display.ts';
import { ScanLiveMessageSchema } from './scan-setups.ts';

const view = {
  v: 1,
  ref: 'r1',
  at: 1,
  where: 'Door',
  screen: 'ok',
  band: { headline: 'Welcome', sub: null },
  greet: null,
  chips: [],
  panel: null,
  lines: [],
  milestone: null,
  test: false,
};
const futureIcon = {
  ...view,
  chips: [{ id: 'c', text: 'Gold', tone: 'gold', icon: 'future-icon' }],
  lines: [{ icon: 'future-icon', text: 'Hello', extra: 1 }],
  band: { headline: 'Welcome', sub: null, extra: 1 },
};

describe('customer view read parse', () => {
  it('reads an unknown icon id as info and drops unknown keys, while the strict form refuses', () => {
    expect(ScanCustomerViewSchema.safeParse(futureIcon).success).toBe(false);
    const read = ScanCustomerViewReadSchema.parse(futureIcon);
    expect(read.chips[0]?.icon).toBe('info');
    expect(read.lines[0]).toEqual({ icon: 'info', text: 'Hello' });
    expect(read.band).toEqual({ headline: 'Welcome', sub: null });
  });
  it('leaves the scan outcome parsing when the customer view cannot be read', () => {
    const field = ScanOutcomeBaseSchema.shape.customer;
    expect(field.parse({ ...view, band: 'broken' })).toBeUndefined();
    expect(field.parse(futureIcon)?.lines[0]?.icon).toBe('info');
  });
  it('leaves the bridge message parsing when the view cannot be read', () => {
    const message = { status: 'accepted', revision: 1 };
    expect(DisplayMessageSchema.parse({ ...message, view: { ...view, band: 'broken' } })).toEqual(
      message,
    );
    const parsed = DisplayMessageSchema.parse({ ...message, view: futureIcon });
    expect(parsed.view?.lines[0]?.icon).toBe('info');
  });
  it('keeps a live message with an unknown icon, in a row and in a draft', () => {
    const row = {
      id: 'scan',
      at: 100,
      scannerId: 'scanner',
      scannerName: 'Door',
      passId: null,
      holder: null,
      photoUrl: null,
      kind: 'ok',
      direction: null,
      label: 'ok',
      presented: true,
      customer: futureIcon,
    };
    const snapshot = ScanLiveMessageSchema.parse({ cursor: null, rows: [row] });
    expect('rows' in snapshot && snapshot.rows[0]?.customer?.lines[0]?.icon).toBe('info');
    const broken = ScanLiveMessageSchema.parse({
      cursor: null,
      rows: [{ ...row, customer: { ...view, band: 1 } }],
    });
    expect('rows' in broken && broken.rows).toHaveLength(1);
    const draft = ScanLiveMessageSchema.parse({
      draft: { ref: 'd', at: 1, scannerId: 's', readyAt: 1, customer: futureIcon, extra: 1 },
    });
    expect(
      'draft' in draft && 'customer' in draft.draft && draft.draft.customer.lines[0]?.icon,
    ).toBe('info');
  });
});

describe('display settings read leaves', () => {
  it('keeps the slots when a slot, a rule or a split carries an unknown key', () => {
    const parsed = VerdictSettingsReadSchema.parse({
      style: 'v1',
      slots: { in: { word: 'Welcome', future: 1 }, desk: { word: 'Desk', icon: 'bell', x: 1 } },
      routes: [{ when: { zones: ['z1'], future: 1 }, route: 'left', future: 1 }],
      split: { go: 'left', desk: 'right', words: ['Go', 'Desk'], future: 1 },
    });
    expect(parsed.slots?.in).toEqual({ word: 'Welcome' });
    expect(parsed.slots?.desk).toEqual({ word: 'Desk', icon: 'bell' });
    expect(parsed.routes?.[0]).toEqual({ when: { zones: ['z1'] }, route: 'left' });
    expect(parsed.split?.go).toBe('left');
  });
  it('keeps the known modules and dwell when one module is unknown or has an unknown key', () => {
    const parsed = CustomerDisplaySettingsReadSchema.parse({
      dwell: { okMs: 3000, future: 1 },
      modules: [
        { kind: 'hours', on: true, position: 'auto', future: 1 },
        { kind: 'hologram', on: true, position: 'auto' },
        { kind: 'help', on: false, position: 'end' },
      ],
    });
    expect(parsed.dwell).toEqual({ okMs: 3000 });
    expect(parsed.modules).toEqual([
      { kind: 'hours', on: true, position: 'auto' },
      { kind: 'help', on: false, position: 'end' },
    ]);
  });
  it('keeps the session words and settings with an unknown key', () => {
    const parsed = SessionCustomerSettingsReadSchema.parse({
      welcome: 'Hi',
      future: 1,
      verdict: { words: { in: 'Welcome', future: 'x' }, future: 1 },
    });
    expect(parsed).toEqual({ welcome: 'Hi', verdict: { words: { in: 'Welcome' } } });
  });
});
