import { describe, expect, it, vi } from 'vitest';
import { ScanApiError } from '../api/errors.ts';
import { sessionFixture } from '../boot/session.test-support.ts';
import {
  CHALLENGE,
  CODE,
  ok,
  PIN,
  pinRequired,
  problem,
  type Setup,
  setup,
} from './badge-flow.test-support.ts';
import type { BadgePurpose } from './badge-flow.ts';

const start = { kind: 'act', request: { actionId: 'a' } } as unknown as Extract<
  BadgePurpose,
  { kind: 'override' }
>['start'];
const summary = {
  action: 'Refund',
  amount: 5,
  max: 10,
  reason: null,
  holder: 'Sam K',
  device: 'D1',
};
const overrideHandler = (url: string, body: unknown) => {
  if (url.endsWith('/approvals/override'))
    return ok({ challenge: 'ov-1', summary, expiresAt: 9_000 });
  return (body as { read?: unknown }).read
    ? pinRequired()
    : ok({ overrideId: 'g1', expiresAt: 10_000 });
};

const purposes: [string, BadgePurpose][] = [
  ['sign_in', { kind: 'sign_in' }],
  ['step_up', { kind: 'step_up' }],
  ['override', { kind: 'override', start }],
];

/** Everything that went out or was handed to the screen: none of it may carry a read, PIN or challenge. */
function everything(t: Setup) {
  return JSON.stringify({ steps: t.steps, results: t.results, notices: t.notices });
}

describe('badge flow: every end wipes the read, challenge and timers', () => {
  type End = [string, (t: Setup, flow: ReturnType<Setup['open']>) => Promise<void> | void];
  const ends: End[] = [
    ['cancel', (_t, flow) => flow.cancel()],
    ['timeout', (t) => void t.fire()],
    ['claim reset', (t) => t.claims.reset()],
  ];

  it.each(
    purposes.flatMap(([p, purpose]) => ends.map(([e, end]) => [p, purpose, e, end] as const)),
  )('%s then %s', async (_p, purpose, _e, end) => {
    const t = setup(overrideHandler);
    const flow = t.open(purpose);
    await t.flush();
    await end(t, flow);
    expect(flow.held()).toEqual({ read: false, challenge: false, timer: false });
    expect(t.liveTimers()).toBe(0);
    expect(t.claims.held()).toBe(false);
    expect(t.results).toHaveLength(1);
    // The next read is the door's.
    expect(t.present()).toBe(false);
  });

  it.each(purposes)(
    '%s: a read refused with a PIN prompt, then each end, wipes the challenge',
    async (_p, purpose) => {
      const ends2: ((t: Setup, f: ReturnType<Setup['open']>) => void)[] = [
        (_t, f) => f.cancel(),
        (t) => void t.fire(),
        (t) => t.claims.reset(),
        (_t, f) => f.submitPin(PIN),
      ];
      for (const end of ends2) {
        const t = setup(overrideHandler);
        const flow = t.open(purpose);
        await t.flush();
        t.present();
        await t.flush();
        expect(t.steps.at(-1)).toBe('pin');
        expect(flow.held()).toMatchObject({ read: false, challenge: true });
        end(t, flow);
        await t.flush();
        expect(flow.held()).toEqual({ read: false, challenge: false, timer: false });
        expect(t.liveTimers()).toBe(0);
        expect(t.claims.held()).toBe(false);
        expect(everything(t)).not.toContain('SECRETREAD');
        expect(everything(t)).not.toContain(PIN);
        expect(everything(t)).not.toContain(CHALLENGE);
        // The read left the flow once; no later call carries it.
        expect(JSON.stringify(t.calls.slice(purpose.kind === 'override' ? 2 : 1))).not.toContain(
          'SECRETREAD',
        );
      }
    },
  );

  it('success, refusal and network error wipe the same way', async () => {
    const handlers = [
      () => ok(sessionFixture()),
      () => problem(403, { code: 'BADGE_NOT_ACCEPTED', title: 'No' }),
      () => {
        throw new TypeError('offline');
      },
    ];
    for (const [i, h] of handlers.entries()) {
      const t = setup(h as () => Response);
      const flow = t.open({ kind: 'sign_in' });
      t.present();
      await t.flush();
      expect(t.results.map((r) => r.kind)).toEqual([['session', 'refused', 'network'][i]]);
      expect(flow.held()).toEqual({ read: false, challenge: false, timer: false });
      expect(t.liveTimers()).toBe(0);
      expect(everything(t)).not.toContain('SECRETREAD');
      flow.submitPin(PIN);
      t.present();
      await t.flush();
      expect(t.calls).toHaveLength(1);
    }
  });

  it('cancel while a request is in flight aborts it and drops the answer', async () => {
    let release: (r: Response) => void = () => undefined;
    const t = setup(() => new Promise<Response>((r) => (release = r)));
    const flow = t.open({ kind: 'sign_in' });
    t.present();
    flow.cancel();
    release(ok(sessionFixture()));
    await t.flush();
    expect(t.results).toEqual([{ kind: 'cancelled' }]);
    expect(flow.held().read).toBe(false);
  });

  it('a 429 reports the wait and does not retry; a 409 is never replayed', async () => {
    const a = setup(() => problem(429, { code: 'RATE_LIMITED' }, { 'retry-after': '30' }));
    a.open({ kind: 'sign_in' });
    a.present();
    await a.flush();
    expect(a.results).toEqual([
      { kind: 'refused', code: 'RATE_LIMITED', status: 429, retryAfterMs: 30_000 },
    ]);
    const b = setup(() => problem(409, { code: 'SCAN_CONFIG_CHANGED' }));
    b.open({ kind: 'sign_in' });
    b.present();
    await b.flush();
    expect(b.calls).toHaveLength(1);
    expect(b.results[0]).toMatchObject({ kind: 'refused', code: 'SCAN_CONFIG_CHANGED' });
  });
});

describe('badge flow: a failing screen never strands the claim (L6)', () => {
  it.each(purposes)(
    '%s: ui callbacks throwing still end, release and let the next read through',
    async (_p, purpose) => {
      const t = setup(overrideHandler, { uiThrows: true });
      const flow = t.open(purpose);
      await t.flush();
      t.present();
      await t.flush();
      flow.submitPin(PIN);
      await t.flush();
      flow.cancel();
      await t.flush();
      expect(t.claims.held()).toBe(false);
      expect(flow.held()).toEqual({ read: false, challenge: false, timer: false });
      expect(t.present('PBR1G-OTHER-000000')).toBe(false);
    },
  );

  it('a throwing step in the first read still releases on success', async () => {
    const t = setup(() => ok(sessionFixture()), { uiThrows: true });
    t.open({ kind: 'sign_in' });
    t.present();
    await t.flush();
    expect(t.claims.held()).toBe(false);
    expect(t.present('PBR1G-OTHER-000000')).toBe(false);
  });
});

describe('badge flow: override', () => {
  it('ignores reads until the summary shows, then confirms with the challenge in the path', async () => {
    const t = setup((url) =>
      url.endsWith('/approvals/override')
        ? ok({ challenge: 'ov-1', summary, expiresAt: 9_000 })
        : ok({ overrideId: 'g1', expiresAt: 10_000 }),
    );
    t.open({ kind: 'override', start });
    t.present();
    expect(t.calls).toHaveLength(1);
    expect(t.notices).toEqual(['busy']);
    await t.flush();
    expect(t.steps).toEqual(['listening']);
    t.present();
    await t.flush();
    expect(t.calls[1]).toMatchObject({
      url: '/api/v1/scan/approvals/override/ov-1',
      body: { read: { code: CODE, method: 'wedge' } },
    });
    expect(t.results).toEqual([{ kind: 'grant', overrideId: 'g1', expiresAt: 10_000 }]);
    expect(t.claims.held()).toBe(false);
  });

  it('a PIN prompt sends {challenge, pin} to the same override path, never the read', async () => {
    const t = setup(overrideHandler);
    const flow = t.open({ kind: 'override', start });
    await t.flush();
    t.present();
    await t.flush();
    flow.submitPin(PIN);
    await t.flush();
    expect(t.calls[2]).toMatchObject({
      url: '/api/v1/scan/approvals/override/ov-1',
      body: { challenge: CHALLENGE, pin: PIN },
    });
    expect(t.results).toEqual([{ kind: 'grant', overrideId: 'g1', expiresAt: 10_000 }]);
  });

  it('a refused start ends the flow and releases the input', async () => {
    const t = setup(() => problem(409, { code: 'HELP_NOT_NEEDED' }));
    t.open({ kind: 'override', start });
    await t.flush();
    expect(t.results[0]).toMatchObject({ kind: 'refused', code: 'HELP_NOT_NEEDED' });
    expect(t.claims.held()).toBe(false);
  });

  it('an invalid answer names neither the challenge nor the path in its error', async () => {
    const t = setup((url) =>
      url.endsWith('/approvals/override')
        ? ok({ challenge: 'ov-secret', summary, expiresAt: 9_000 })
        : ok({ nope: true }),
    );
    t.open({ kind: 'override', start });
    await t.flush();
    t.present();
    await t.flush();
    expect(JSON.stringify(t.results)).not.toContain('ov-secret');
    expect(t.results[0]).toMatchObject({ code: 'invalid_response' });
  });
});

describe('badge api: errors and storage', () => {
  it('a sensitive invalid_response error does not carry the challenge', async () => {
    const { createScanApi } = await import('../api/scan-api.ts');
    const api = createScanApi({
      fetch: (async () => ok({ nope: true })) as unknown as typeof fetch,
      csrf: () => 'c',
    });
    const caught = await api
      .overrideConfirm('ov-secret', { read: { code: CODE, method: 'wedge' } })
      .catch((e) => e);
    expect(caught).toBeInstanceOf(ScanApiError);
    expect(JSON.stringify([caught.detail, caught.message, caught.code])).not.toContain('ov-secret');
  });

  it('BADGE_PIN_REQUIRED without its fields is a plain error, not a PIN step', async () => {
    const t = setup(() => problem(401, { code: 'BADGE_PIN_REQUIRED', title: 'PIN' }));
    const flow = t.open({ kind: 'sign_in' });
    t.present();
    await t.flush();
    expect(t.steps).not.toContain('pin');
    expect(t.results[0]).toMatchObject({ kind: 'refused', code: 'BADGE_PIN_REQUIRED' });
    expect(flow.held().challenge).toBe(false);
  });

  it('never reaches logs, local, session or indexed storage', async () => {
    const spies = [
      vi.spyOn(console, 'log'),
      vi.spyOn(console, 'error'),
      vi.spyOn(console, 'warn'),
      vi.spyOn(console, 'info'),
      vi.spyOn(Storage.prototype, 'setItem'),
    ];
    const idb = (globalThis as { indexedDB?: { open: (...a: unknown[]) => unknown } }).indexedDB;
    const idbOpen = idb ? vi.spyOn(idb, 'open') : undefined;
    const t = setup((url) =>
      url.endsWith('/staff/badge') ? pinRequired() : problem(403, { code: 'PIN_INVALID' }),
    );
    const flow = t.open({ kind: 'sign_in' });
    t.present();
    await t.flush();
    flow.submitPin(PIN);
    await t.flush();
    for (const s of spies) expect(s).not.toHaveBeenCalled();
    if (idbOpen) expect(idbOpen).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});
