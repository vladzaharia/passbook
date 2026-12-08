import { describe, expect, it } from 'vitest';
import { UpdateScannerSetupSchema } from '@/shared/contracts/scan-setups.ts';
import { UpdateScanningDeviceSchema } from '@/shared/contracts/scanning-sessions.ts';
import { UpdateScanningSessionSchema } from '@/shared/contracts/scanning-sessions-lifecycle.ts';
import type { SettingsView } from '@/web/ui/settings/index.ts';
import {
  type CustomerDraft,
  deviceBody,
  EMPTY_DRAFT,
  mergeCustomer,
  resetGroup,
  sessionBody,
  setGroup,
  setupBody,
} from './draft.ts';

const group = (key: string, source: string, value: unknown, parentValue: unknown = null) => ({
  key,
  source,
  value,
  parentValue,
  parentSource: 'org',
});

const viewOf = (level: string, groups: ReturnType<typeof group>[]) =>
  ({ level, revision: 3, presets: [], groups }) as unknown as SettingsView;

const MODULES = [{ kind: 'hours', on: true, position: 'auto' }];
const deviceView = viewOf('device', [
  group('modules', 'device', MODULES),
  group('verdict', 'device', { style: 'v2', layout: 'stack' }),
  group('words', 'org', { in: 'Welcome in' }),
  group('timing', 'device', { okMs: 3000, seeDeskMs: 8000 }),
]);
const sessionView = viewOf('session', [group('words', 'org', {})]);

const AT = { level: 'device', sessionId: 's', deviceId: 'd' } as const;
const SETUP = { level: 'setup', deviceId: 'd' } as const;
const SESSION = { level: 'session', sessionId: 's' } as const;

const customer = {
  brightness: { mode: 'fixed', fixed: 40 },
  modules: MODULES,
  verdict: { style: 'v2', layout: 'stack' },
  dwell: { okMs: 3000, seeDeskMs: 8000 },
};
const overrides = { follows: ['d2'], display: { customer } };
const edit = (...pairs: [string, unknown][]): CustomerDraft =>
  pairs.reduce((d, [k, v]) => setGroup(d, k, v), EMPTY_DRAFT);

describe('save bodies', () => {
  it('device: keeps brightness and the other overrides, and the body parses', () => {
    const draft = edit(['modules', [{ kind: 'hours', on: false, position: 'auto' }]]);
    const body = deviceBody(AT, deviceView, draft, overrides, 3);
    expect(body.revision).toBe(3);
    const out = body.overrides as typeof overrides;
    expect(out.follows).toEqual(['d2']);
    expect(out.display.customer.brightness).toEqual(customer.brightness);
    expect(out.display.customer.modules[0]?.on).toBe(false);
    expect(UpdateScanningDeviceSchema.safeParse(body).error?.issues).toBeUndefined();
  });

  it('device: a first word is stored as {word} and parses', () => {
    const body = deviceBody(AT, deviceView, edit(['words', { in: 'Hello' }]), overrides, 3);
    const slots = (body.overrides as typeof overrides).display.customer as unknown as {
      verdict: { slots: unknown };
    };
    expect(slots.verdict.slots).toEqual({ in: { word: 'Hello' } });
    expect(UpdateScanningDeviceSchema.safeParse(body).error?.issues).toBeUndefined();
  });

  it('setup: a first word is {word}, a stored bare string is normalised, and it parses', () => {
    const stored = { customer: { verdict: { slots: { out: 'Bye' } } } };
    const owned = viewOf('setup', [group('words', 'setup', { out: 'Bye' })]);
    const body = setupBody(SETUP, owned, edit(['words', { in: 'Hello', out: 'Bye' }]), stored, 5);
    expect(body.revision).toBe(5);
    const slots = ((body.settings?.display ?? {}) as { customer: { verdict: { slots: unknown } } })
      .customer.verdict.slots;
    expect(slots).toEqual({ in: { word: 'Hello' }, out: { word: 'Bye' } });
    expect(UpdateScannerSetupSchema.safeParse(body).error?.issues).toBeUndefined();
  });

  it('timing: a cleared field drops its key and the body parses', () => {
    const body = deviceBody(AT, deviceView, edit(['timing', { seeDeskMs: 8000 }]), overrides, 3);
    const dwell = (body.overrides as typeof overrides).display.customer.dwell;
    expect(dwell).toEqual({ seeDeskMs: 8000 });
    expect(UpdateScanningDeviceSchema.safeParse(body).error?.issues).toBeUndefined();
  });

  it('session: words are bare strings, welcome is kept, and the body parses', () => {
    const body = sessionBody(
      SESSION,
      sessionView,
      edit(['words', { in: 'Hi', welcome: 'Hello' }]),
      { greet: false },
      7,
    );
    expect(body.revision).toBe(7);
    expect(body.settings?.customer).toMatchObject({
      welcome: 'Hello',
      greet: false,
      verdict: { words: { in: 'Hi' } },
    });
    expect(UpdateScanningSessionSchema.safeParse(body).error?.issues).toBeUndefined();
  });

  it('writes only the changed verdict key and drops the keys of a reset group', () => {
    const changed = edit(['verdict', { style: 'v5', layout: 'stack' }]);
    const a = mergeCustomer(AT, deviceView, changed, customer) as typeof customer;
    expect(a.verdict).toEqual({ style: 'v5', layout: 'stack' });
    const b = mergeCustomer(
      AT,
      deviceView,
      resetGroup(deviceView, EMPTY_DRAFT, 'verdict'),
      customer,
    ) as { verdict?: unknown; brightness: unknown };
    expect(b.verdict).toBeUndefined();
    expect(b.brightness).toEqual(customer.brightness);
  });

  it('keeps an explicit None route and removes an empty one', () => {
    const routes = viewOf('device', [group('routes', 'org', {})]);
    const none = mergeCustomer(AT, routes, edit(['routes', { deskRoute: null }]), {}) as {
      verdict: { deskRoute: unknown };
    };
    expect(none.verdict.deskRoute).toBeNull();
    const gone = mergeCustomer(AT, routes, edit(['routes', { deskRoute: '' }]), none);
    expect(gone).toEqual({});
  });

  it('an empty slot word is not written', () => {
    const body = deviceBody(AT, deviceView, edit(['words', { in: '' }]), overrides, 3);
    const out = body.overrides as typeof overrides;
    expect(JSON.stringify(out.display.customer)).not.toContain('"word":""');
    expect(UpdateScanningDeviceSchema.safeParse(body).error?.issues).toBeUndefined();
  });

  it.each([
    ['modules', [{ kind: 'hours', on: false, position: 'auto' }]],
    ['verdict', { style: 'v1', layout: 'stack' }],
    ['timing', { okMs: 2000, seeDeskMs: 6000 }],
    ['words', { in: 'Hi' }],
  ])('session: the %s group leaves no key the session schema refuses', (key, value) => {
    const stored = { display: { customer } };
    const body = sessionBody(SESSION, sessionView, edit([key, value]), stored, 3);
    expect(UpdateScanningSessionSchema.safeParse(body).error?.issues).toBeUndefined();
    const out = (body.settings as { customer: Record<string, unknown> }).customer;
    for (const k of Object.keys(out)) {
      expect(['welcome', 'refusedLine', 'verdict', 'greet', 'showReady', 'showDraft']).toContain(k);
    }
  });
});

describe('screen group bodies', () => {
  const screenView = viewOf('device', [
    group('buddy', 'org', true),
    group('scenes', 'org', 'off'),
    group('brightness', 'org', null),
  ]);

  it('device: buddy, scenes and brightness land in display.customer and parse', () => {
    const draft = edit(
      ['buddy', false],
      ['scenes', 'idle'],
      ['brightness', { mode: 'fixed', fixed: 60 }],
    );
    const body = deviceBody(AT, screenView, draft, overrides, 3);
    const out = (body.overrides as typeof overrides).display.customer as Record<string, unknown>;
    expect(out.buddy).toBe(false);
    expect(out.scenes).toBe('idle');
    expect(out.brightness).toEqual({ mode: 'fixed', fixed: 60 });
    expect(UpdateScanningDeviceSchema.safeParse(body).error?.issues).toBeUndefined();
  });

  it('setup: sound is sent with the display block, a reset sends the parent value', () => {
    const view = viewOf('setup', [group('sound', 'setup', true, false)]);
    const set = setupBody(SETUP, view, edit(['sound', true]), {}, 5);
    expect(set.settings).toMatchObject({ sound: true });
    const reset = setupBody(SETUP, view, resetGroup(view, EMPTY_DRAFT, 'sound'), {}, 5);
    expect(reset.settings).toMatchObject({ sound: false });
    expect(UpdateScannerSetupSchema.safeParse(set).error?.issues).toBeUndefined();
  });
});
