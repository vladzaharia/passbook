import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  CUSTOMER_PREVIEW_STATES,
  CustomerDisplayPreviewRequestSchema,
  CustomerDisplayPreviewSchema,
  carriesUuid,
  PREVIEW_STATES,
  ScreenPreviewRequestSchema,
  ScreenPreviewSchema,
} from './scan-settings-view.ts';

const roundTrips = (schema: z.ZodType, value: unknown) =>
  expect(schema.parse(JSON.parse(JSON.stringify(value)))).toEqual(value);

const scope = { orgId: 'o1', timeZone: 'America/Los_Angeles' };
const req = {
  scope,
  at: { level: 'session', sessionId: 's1' },
  draft: { groups: { sound: { mute: true } } },
};
const ok = (v: Record<string, unknown>) =>
  ScreenPreviewRequestSchema.safeParse({ ...req, ...v }).success;
const UUID = '0193b4a2-7c1e-7f00-8a00-123456789abc';

describe('ScreenPreviewRequestSchema', () => {
  it('takes each kind with its own states', () => {
    roundTrips(ScreenPreviewRequestSchema, { ...req, kind: 'scanner', sample: { state: 'ok' } });
    roundTrips(ScreenPreviewRequestSchema, {
      ...req,
      kind: 'operator',
      sample: { state: 'lookup' },
    });
    roundTrips(ScreenPreviewRequestSchema, { ...req, kind: 'kiosk', sample: { state: 'locked' } });
  });

  it('previews a guest route rule and a partial check-in', () => {
    roundTrips(ScreenPreviewRequestSchema, {
      ...req,
      kind: 'customer',
      sample: { state: 'in', rule: 7, partial: true },
    });
    expect(ok({ kind: 'customer', sample: { state: 'in', rule: 8 } })).toBe(false);
    expect(ok({ kind: 'customer', sample: { state: 'in', partial: false } })).toBe(false);
    expect(ok({ kind: 'scanner', sample: { state: 'ok', rule: 0 } })).toBe(false);
  });

  it('follows the read’s level rule: a device needs its session, a kiosk has no setup', () => {
    const at = (kind: string, a: Record<string, unknown>) =>
      ok({ kind, at: a, sample: { state: kind === 'kiosk' ? 'welcome' : 'in' } });
    expect(at('customer', { level: 'org' })).toBe(true);
    expect(at('customer', { level: 'setup', deviceId: 'd1' })).toBe(true);
    expect(at('customer', { level: 'device', sessionId: 's1', deviceId: 'd1' })).toBe(true);
    expect(at('customer', { level: 'device', deviceId: 'd1' })).toBe(false);
    expect(at('customer', { sessionId: 's1' })).toBe(false);
    expect(at('kiosk', { level: 'setup', deviceId: 'd1' })).toBe(false);
  });

  it('refuses another kind’s state, live ids in the sample and a bad group key', () => {
    expect(ok({ kind: 'scanner', sample: { state: 'attract' } })).toBe(false);
    expect(ok({ kind: 'kiosk', sample: { state: 'attract', templateId: 't1' } })).toBe(false);
    expect(ok({ kind: 'customer', sample: { state: 'in', firstName: 'Ana' } })).toBe(false);
    expect(
      ok({ kind: 'operator', sample: { state: 'ready' }, draft: { groups: { 'a.b': 1 } } }),
    ).toBe(false);
  });

  it('refuses a kiosk draft that carries an id anywhere', () => {
    const kiosk = (groups: Record<string, unknown>) =>
      ok({ kind: 'kiosk', sample: { state: 'welcome' }, draft: { groups } });
    expect(kiosk({ words: { welcome: 'Hi' } })).toBe(true);
    expect(kiosk({ host: { templateId: UUID } })).toBe(false);
    expect(kiosk({ host: { [UUID]: true } })).toBe(false);
    expect(kiosk({ rows: [[`pass ${UUID.toUpperCase()}`]] })).toBe(false);
  });

  it('needs the admin scope', () => {
    expect(ok({ kind: 'scanner', sample: { state: 'ok' }, scope: undefined })).toBe(false);
    expect(ok({ kind: 'scanner', sample: { state: 'ok' }, orgId: 'o1' })).toBe(false);
  });
});

describe('carriesUuid', () => {
  it('finds a uuid in a nested string or key, and nothing else', () => {
    expect(carriesUuid({ a: [{ b: UUID }] })).toBe(true);
    expect(carriesUuid([{ [UUID]: 1 }])).toBe(true);
    expect(carriesUuid({ a: ['Priya', 12, null, { b: 'front door' }] })).toBe(false);
  });
});

const customerView = {
  v: 1,
  ref: 'r1',
  at: 1,
  where: 'Front door',
  band: { headline: 'Welcome', sub: null },
  greet: 'Priya',
  chips: [],
  panel: null,
  lines: [],
  milestone: null,
  test: false,
  screen: 'ok',
  liveCode: true,
};
const marks = ['a'.repeat(64)];

describe('ScreenPreviewSchema', () => {
  const resolution = { viewport: { width: 1080, height: 1920 }, orientation: 'portrait' };
  it('round-trips the customer and kiosk branches', () => {
    roundTrips(ScreenPreviewSchema, { kind: 'customer', view: customerView, marks, resolution });
    roundTrips(ScreenPreviewSchema, {
      kind: 'kiosk',
      view: { screen: 'welcome', greet: 'Priya' },
      marks: [],
      resolution: null,
    });
    roundTrips(ScreenPreviewSchema, { kind: 'kiosk', view: null, marks: [], resolution: null });
  });

  it('takes a null staff view on Ready and refuses a customer view without one', () => {
    roundTrips(ScreenPreviewSchema, { kind: 'scanner', view: null, marks: [], resolution: null });
    expect(
      ScreenPreviewSchema.safeParse({ kind: 'customer', view: null, marks, resolution }).success,
    ).toBe(false);
  });
});

describe('S1b customer preview (deprecated, one deploy)', () => {
  const request = (sample: Record<string, unknown>) =>
    CustomerDisplayPreviewRequestSchema.safeParse({ scope, settings: {}, sample }).success;

  it('keeps the guest states under their own name', () => {
    expect(PREVIEW_STATES).toBe(CUSTOMER_PREVIEW_STATES);
    expect(CUSTOMER_PREVIEW_STATES).toContain('review');
  });

  it('takes a route rule and a partial sample, never a name, template or zone', () => {
    expect(request({ state: 'in', rule: 2, partial: true, until: '9 pm' })).toBe(true);
    expect(request({ state: 'in', firstName: 'Priya' })).toBe(false);
    expect(request({ state: 'in', templateId: 't1' })).toBe(false);
    expect(request({ state: 'in', zoneId: 'z1' })).toBe(false);
    expect(
      CustomerDisplayPreviewRequestSchema.safeParse({
        orgId: 'o1',
        settings: {},
        sample: { state: 'in' },
      }).success,
    ).toBe(false);
  });

  it('keeps the response shape', () => {
    roundTrips(CustomerDisplayPreviewSchema, { view: customerView, marks });
  });
});
