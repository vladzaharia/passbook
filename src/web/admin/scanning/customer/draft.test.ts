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
  settle,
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

  it('setup: sound is sent with the display block, a reset removes the key', () => {
    const view = viewOf('setup', [group('sound', 'setup', false, false)]);
    const set = setupBody(SETUP, view, edit(['sound', true]), {}, 5);
    expect(set.settings).toMatchObject({ sound: true });
    const unchanged = setupBody(SETUP, view, edit(['sound', false]), {}, 5);
    expect(unchanged.settings).not.toHaveProperty('sound');
    const reset = setupBody(SETUP, view, resetGroup(view, EMPTY_DRAFT, 'sound'), {}, 5);
    expect(reset.settings).toMatchObject({ sound: null });
    expect(UpdateScannerSetupSchema.safeParse(set).error?.issues).toBeUndefined();
    expect(UpdateScannerSetupSchema.safeParse(reset).error?.issues).toBeUndefined();
  });

  it('a reset removes sound with a null parent, at setup and session, and leaves it out at the device', () => {
    const at = (level: string) => viewOf(level, [group('sound', level, true, null)]);
    const setup = setupBody(
      SETUP,
      at('setup'),
      resetGroup(at('setup'), EMPTY_DRAFT, 'sound'),
      {},
      1,
    );
    expect(setup.settings).toMatchObject({ sound: null });
    const session = sessionBody(
      SESSION,
      at('session'),
      resetGroup(at('session'), EMPTY_DRAFT, 'sound'),
      {},
      1,
    );
    expect(session.settings).toMatchObject({ sound: null });
    expect(UpdateScanningSessionSchema.safeParse(session).error?.issues).toBeUndefined();
    const dv = at('device');
    const device = deviceBody(
      AT,
      dv,
      resetGroup(dv, EMPTY_DRAFT, 'sound'),
      { sound: true, follows: ['d2'] },
      1,
    );
    expect(device.overrides).toEqual({ follows: ['d2'], display: { customer: {} } });
    expect(UpdateScanningDeviceSchema.safeParse(device).error?.issues).toBeUndefined();
  });

  it('device: sound is written into the overrides and parses', () => {
    const dv = viewOf('device', [group('sound', 'org', false)]);
    const body = deviceBody(AT, dv, edit(['sound', true]), { follows: ['d2'] }, 1);
    expect(body.overrides).toMatchObject({ follows: ['d2'], sound: true });
    expect(UpdateScanningDeviceSchema.safeParse(body).error?.issues).toBeUndefined();
  });

  it('session: Screen keys go to settings.display.customer per key, a reset is null', () => {
    const sv = viewOf('session', [
      group('buddy', 'session', true),
      group('scenes', 'session', 'idle'),
      group('brightness', 'session', { mode: 'fixed', fixed: 50 }),
    ]);
    const written = sessionBody(SESSION, sv, edit(['buddy', false], ['sound', true]), {}, 2);
    expect(written.settings).toMatchObject({
      display: { customer: { buddy: false } },
      sound: true,
    });
    let reset = EMPTY_DRAFT;
    for (const key of ['buddy', 'scenes', 'brightness']) reset = resetGroup(sv, reset, key);
    const body = sessionBody(SESSION, sv, reset, {}, 2);
    expect(body.settings).toMatchObject({
      display: { customer: { buddy: null, scenes: null, brightness: null } },
    });
    expect(UpdateScanningSessionSchema.safeParse(body).error?.issues).toBeUndefined();
    const same = sessionBody(SESSION, sv, edit(['scenes', 'idle']), {}, 2);
    expect(same.settings).not.toHaveProperty('display');
  });

  it.each([
    ['setup', SETUP],
    ['device', AT],
  ] as const)(
    '%s: a reset of buddy, scenes and brightness removes the stored keys',
    (level, at) => {
      const v = viewOf(level, [
        group('buddy', level, false),
        group('scenes', level, 'idle'),
        group('brightness', level, { mode: 'fixed', fixed: 50 }),
      ]);
      let draft = EMPTY_DRAFT;
      for (const key of ['buddy', 'scenes', 'brightness']) draft = resetGroup(v, draft, key);
      const stored = {
        buddy: false,
        scenes: 'idle',
        brightness: { mode: 'fixed', fixed: 50 },
        dwell: { okMs: 3000 },
      };
      const out = mergeCustomer(at, v, draft, stored);
      expect(out).toEqual({ dwell: { okMs: 3000 } });
    },
  );

  it('turning Buddy off drops a pending scenes draft', () => {
    const v = viewOf('device', [group('buddy', 'org', true), group('scenes', 'org', 'off')]);
    const pending = edit(['scenes', 'lively']);
    expect(settle(v, pending).groups).toHaveProperty('scenes');
    const off = settle(v, setGroup(pending, 'buddy', false));
    expect(off.groups).toEqual({ buddy: false });
  });
});
