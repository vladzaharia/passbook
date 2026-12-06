import { afterEach, describe, expect, it } from 'vitest';
import { dismissStepUp, stepUpState } from '../../lib/step-up.ts';
import { sessionFixture } from '../boot/session.test-support.ts';
import {
  CHALLENGE,
  CODE,
  ok,
  PIN,
  pinRequired,
  problem,
  setup,
} from './badge-flow.test-support.ts';
import { BADGE_LISTEN_MS } from './badge-flow.ts';

describe('badge flow: input', () => {
  it('holds the input while open and releases it on a result', async () => {
    const t = setup(() => ok(sessionFixture()));
    t.open({ kind: 'sign_in' });
    expect(t.claims.held()).toBe(true);
    t.present();
    await t.flush();
    expect(t.claims.held()).toBe(false);
    expect(t.results.map((r) => r.kind)).toEqual(['session']);
  });

  it('refuses a second sheet while one holds the input', () => {
    const t = setup(() => ok(sessionFixture()));
    t.open({ kind: 'sign_in' });
    t.open({ kind: 'step_up' });
    expect(t.results).toEqual([{ kind: 'refused', code: 'INPUT_BUSY', status: 0 }]);
    expect(t.claims.held()).toBe(true);
  });

  it('releases on close', () => {
    const t = setup(() => ok(sessionFixture()));
    t.open({ kind: 'sign_in' }).cancel();
    expect(t.claims.held()).toBe(false);
    expect(t.results).toEqual([{ kind: 'cancelled' }]);
  });

  it('sends a read once; a second one while checking gets a busy notice', async () => {
    const t = setup(() => ok(sessionFixture()));
    t.open({ kind: 'sign_in' });
    t.present();
    t.present('PBR1G-OTHER-000000');
    await t.flush();
    expect(t.calls).toHaveLength(1);
    expect(t.calls[0]?.body).toEqual({ read: { code: CODE, method: 'wedge' } });
    expect(t.notices).toEqual(['busy']);
  });

  it('tells the sheet when a read cannot be a badge, and stays open', () => {
    const t = setup(() => ok(sessionFixture()));
    t.open({ kind: 'sign_in' });
    t.present('https://scan.test/p/abc');
    expect(t.notices).toEqual(['not_badge']);
    expect(t.claims.held()).toBe(true);
    expect(t.calls).toHaveLength(0);
  });
});

describe('badge flow: sign in', () => {
  it('turns the read into a challenge, sends challenge and PIN, never the read again', async () => {
    const t = setup((url) => (url.endsWith('/staff/badge') ? pinRequired() : ok(sessionFixture())));
    const flow = t.open({ kind: 'sign_in' });
    t.present();
    await t.flush();
    expect(t.steps).toEqual(['checking', 'pin']);
    expect(flow.held()).toEqual({ read: false, challenge: true, timer: true });
    t.present('PBR1G-NEXT-000000');
    expect(t.notices).toEqual(['busy']);
    flow.submitPin(PIN);
    await t.flush();
    expect(t.calls.map((c) => c.url)).toEqual([
      '/api/v1/scan/staff/badge',
      '/api/v1/scan/staff/badge/pin',
    ]);
    expect(t.calls[1]?.body).toEqual({ challenge: CHALLENGE, pin: PIN });
    expect(JSON.stringify(t.calls.slice(1))).not.toContain('SECRETREAD');
    expect(t.results.map((r) => r.kind)).toEqual(['session']);
    expect(t.claims.held()).toBe(false);
    flow.submitPin(PIN);
    await t.flush();
    expect(t.calls).toHaveLength(2);
  });

  it('a lapsed challenge ends as a timeout and releases', async () => {
    const t = setup(() => pinRequired());
    const flow = t.open({ kind: 'sign_in' });
    t.present();
    await t.flush();
    expect(t.timers.find((x) => x.live)?.ms).toBe(4_000);
    expect(t.untils).toEqual([5_000]);
    t.fire();
    expect(t.results).toEqual([{ kind: 'timeout' }]);
    expect(t.claims.held()).toBe(false);
    expect(flow.held()).toEqual({ read: false, challenge: false, timer: false });
  });
});

describe('badge flow: step-up', () => {
  it('sends the PIN alone, no kind or level', async () => {
    const t = setup(() => ok(sessionFixture()));
    t.open({ kind: 'step_up' }).submitPin(PIN);
    await t.flush();
    expect(t.calls[0]).toMatchObject({ url: '/api/v1/scan/staff/step-up', body: { pin: PIN } });
    expect(t.claims.held()).toBe(false);
  });

  it('a read that needs a PIN becomes a challenge: {challenge, pin}, the read is not resent', async () => {
    const t = setup((_u, body) =>
      (body as { pin?: string }).pin ? ok(sessionFixture()) : pinRequired(),
    );
    const flow = t.open({ kind: 'step_up' });
    t.present();
    await t.flush();
    expect(t.steps.at(-1)).toBe('pin');
    expect(flow.held().read).toBe(false);
    flow.submitPin(PIN);
    await t.flush();
    expect(t.calls[1]?.body).toEqual({ challenge: CHALLENGE, pin: PIN });
    expect(JSON.stringify(t.calls.slice(1))).not.toContain('SECRETREAD');
    expect(t.results.map((r) => r.kind)).toEqual(['session']);
  });

  it('a wrong PIN ends the flow and nothing is kept for another try', async () => {
    const t = setup(() => problem(403, { code: 'PIN_INVALID' }));
    const flow = t.open({ kind: 'step_up' });
    flow.submitPin(PIN);
    await t.flush();
    expect(t.results[0]).toMatchObject({ kind: 'refused', code: 'PIN_INVALID' });
    flow.submitPin(PIN);
    await t.flush();
    expect(t.calls).toHaveLength(1);
  });
});

describe('badge flow: timeout while listening', () => {
  it.each(['sign_in', 'step_up'] as const)('%s ends as timeout after the listen window', (kind) => {
    const t = setup(() => ok(sessionFixture()));
    const flow = t.open({ kind });
    expect(t.timers.filter((x) => x.live).map((x) => x.ms)).toEqual([BADGE_LISTEN_MS]);
    t.fire(BADGE_LISTEN_MS);
    expect(t.results).toEqual([{ kind: 'timeout' }]);
    expect(t.claims.held()).toBe(false);
    expect(flow.held()).toEqual({ read: false, challenge: false, timer: false });
    // The next read reaches the door.
    expect(t.present()).toBe(false);
  });
});

describe('badge flow: platform step-up', () => {
  afterEach(dismissStepUp);

  it('a STEP_UP_REQUIRED answer ends the flow as refused and opens the sheet without a retry', async () => {
    const t = setup(() =>
      problem(403, { code: 'STEP_UP_REQUIRED', signInUrl: '/auth/breakglass' }),
    );
    t.open({ kind: 'step_up' });
    t.present();
    await t.flush();
    expect(t.results).toEqual([{ kind: 'refused', code: 'STEP_UP_REQUIRED', status: 403 }]);
    expect(t.claims.held()).toBe(false);
    expect(stepUpState()).toMatchObject({ phase: 'asked', signInUrl: '/auth/breakglass' });
    expect(stepUpState().retry).toBeUndefined();
  });
});

describe('badge flow: server clock', () => {
  it('counts the PIN challenge against the server clock, not the device clock', async () => {
    // The device says 1000, the server 3000, the challenge ends at 5000 server time: 2000 ms left.
    const t = setup(() => pinRequired(), { serverOffset: 2_000 });
    t.open({ kind: 'sign_in' });
    t.present();
    await t.flush();
    expect(t.untils).toEqual([3_000]);
  });
});
