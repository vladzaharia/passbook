import { describe, expect, it, vi } from 'vitest';
import { createScanApi } from '../api/scan-api.ts';
import { sessionFixture } from '../boot/session.test-support.ts';
import {
  type BadgePurpose,
  type BadgeResult,
  type BadgeStep,
  openBadgeFlow,
} from './badge-flow.ts';
import { createInputClaims } from './claim.ts';

const CODE = 'PBR1G-SECRETREAD-123456';
const PIN = '4821';
const CHALLENGE = 'chal-0001';
const origins = ['https://scan.test'];
const problem = (status: number, body: object, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });
const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const pinRequired = () =>
  problem(401, {
    code: 'BADGE_PIN_REQUIRED',
    title: 'PIN',
    challenge: CHALLENGE,
    expiresAt: 5_000,
  });

function setup(handler: (url: string, body: unknown) => Response | Promise<Response>) {
  const calls: { url: string; body: unknown; method: string }[] = [];
  const fetchFn = vi.fn(async (url: string, init: RequestInit) => {
    const body = init.body ? JSON.parse(init.body as string) : undefined;
    calls.push({ url, body, method: init.method ?? 'GET' });
    return handler(url, body);
  });
  const api = createScanApi({
    fetch: fetchFn as unknown as typeof fetch,
    csrf: () => 'c',
    sleep: async () => {},
    refreshConfig: async () => {},
  });
  const timers: { fn: () => void; ms: number; live: boolean }[] = [];
  const clock = {
    now: () => 1_000,
    setTimeout: (fn: () => void, ms: number) => timers.push({ fn, ms, live: true }) - 1,
    clearTimeout: (h: unknown) => {
      const t = timers[h as number];
      if (t) t.live = false;
    },
  };
  const claims = createInputClaims({ origins });
  const steps: BadgeStep[] = [];
  const results: BadgeResult[] = [];
  const open = (purpose: BadgePurpose) =>
    openBadgeFlow({ api, claims, clock }, purpose, {
      step: (s) => steps.push(s),
      result: (r) => results.push(r),
    });
  const present = (code = CODE) => {
    claims.route({ method: 'wedge', code });
  };
  const flush = () => new Promise<void>((r) => setTimeout(r, 0));
  return { calls, claims, steps, results, open, present, flush, timers };
}

/** Nothing the flow reported, and nothing sent in a later call, may carry the read or the PIN. */
const leaked = (results: BadgeResult[]) => JSON.stringify(results);

describe('badge flow: input', () => {
  it('holds the input while open and releases it on a result', async () => {
    const t = setup(() => ok(sessionFixture()));
    t.open({ kind: 'sign_in' });
    expect(t.claims.held()).toBe(true);
    t.present();
    await t.flush();
    expect(t.claims.held()).toBe(false);
    expect(t.claims.route({ method: 'wedge', code: CODE })).toBe(false);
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
    const flow = t.open({ kind: 'sign_in' });
    flow.cancel();
    expect(t.claims.held()).toBe(false);
    expect(t.results).toEqual([{ kind: 'cancelled' }]);
  });

  it('sends a read once, never a second while one is checking', async () => {
    const t = setup(() => ok(sessionFixture()));
    t.open({ kind: 'sign_in' });
    t.present();
    t.present('PBR1G-OTHER-000000');
    await t.flush();
    expect(t.calls).toHaveLength(1);
    expect(t.calls[0]?.body).toEqual({ read: { code: CODE, method: 'wedge' } });
  });
});

describe('badge flow: sign in', () => {
  it('holds a challenge for the PIN step, then wipes it with the result', async () => {
    const t = setup((url) => (url.endsWith('/staff/badge') ? pinRequired() : ok(sessionFixture())));
    const flow = t.open({ kind: 'sign_in' });
    t.present();
    await t.flush();
    expect(t.steps).toEqual(['checking', 'pin']);
    expect(t.claims.held()).toBe(true);
    t.present('PBR1G-NEXT-000000');
    flow.submitPin(PIN);
    await t.flush();
    expect(t.calls.map((c) => c.url)).toEqual([
      '/api/v1/scan/staff/badge',
      '/api/v1/scan/staff/badge/pin',
    ]);
    // The PIN call names the challenge and the PIN, not the read.
    expect(t.calls[1]?.body).toEqual({ challenge: CHALLENGE, pin: PIN });
    expect(t.results.map((r) => r.kind)).toEqual(['session']);
    expect(t.claims.held()).toBe(false);
    flow.submitPin(PIN);
    await t.flush();
    expect(t.calls).toHaveLength(2);
  });

  it('a lapsed challenge ends as a timeout and releases', async () => {
    const t = setup(() => pinRequired());
    t.open({ kind: 'sign_in' });
    t.present();
    await t.flush();
    const timer = t.timers.find((x) => x.live);
    expect(timer?.ms).toBe(4_000);
    timer?.fn();
    expect(t.results).toEqual([{ kind: 'timeout' }]);
    expect(t.claims.held()).toBe(false);
  });
});

describe('badge flow: wipe after every kind of result', () => {
  const ends: [string, (t: ReturnType<typeof setup>) => Promise<void> | void, string][] = [
    [
      'success',
      async (t) => {
        t.present();
        await t.flush();
      },
      'session',
    ],
    [
      'refusal',
      async (t) => {
        t.present();
        await t.flush();
      },
      'refused',
    ],
    [
      'network error',
      async (t) => {
        t.present();
        await t.flush();
      },
      'network',
    ],
  ];
  const handlers = [
    () => ok(sessionFixture()),
    () => problem(403, { code: 'BADGE_NOT_ACCEPTED', title: 'No' }),
    () => {
      throw new TypeError('offline');
    },
  ];

  it.each(ends.map((e, i) => [...e, i] as const))('%s', async (_name, act, kind, i) => {
    const t = setup(handlers[i] as () => Response);
    const flow = t.open({ kind: 'sign_in' });
    await act(t);
    expect(t.results.map((r) => r.kind)).toEqual([kind]);
    expect(t.claims.held()).toBe(false);
    expect(leaked(t.results)).not.toContain('SECRETREAD');
    // Nothing is retried and a second PIN or read finds a closed flow.
    flow.submitPin(PIN);
    t.present();
    await t.flush();
    expect(t.calls).toHaveLength(1);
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
  });

  it('a 429 reports the wait and does not retry', async () => {
    const t = setup(() => problem(429, { code: 'RATE_LIMITED' }, { 'retry-after': '30' }));
    t.open({ kind: 'sign_in' });
    t.present();
    await t.flush();
    expect(t.results).toEqual([
      { kind: 'refused', code: 'RATE_LIMITED', status: 429, retryAfterMs: 30_000 },
    ]);
    expect(t.calls).toHaveLength(1);
  });

  it('a 409 config change is not replayed with the read', async () => {
    const t = setup(() => problem(409, { code: 'SCAN_CONFIG_CHANGED' }));
    t.open({ kind: 'sign_in' });
    t.present();
    await t.flush();
    expect(t.calls).toHaveLength(1);
    expect(t.results[0]).toMatchObject({ kind: 'refused', code: 'SCAN_CONFIG_CHANGED' });
  });

  it('never reaches the offline queue, storage or logs', async () => {
    const spies = [
      vi.spyOn(console, 'log'),
      vi.spyOn(console, 'error'),
      vi.spyOn(console, 'warn'),
      vi.spyOn(Storage.prototype, 'setItem'),
    ];
    const t = setup(() => problem(403, { code: 'BADGE_NOT_ACCEPTED' }));
    t.open({ kind: 'sign_in' });
    t.present();
    await t.flush();
    for (const s of spies) expect(s).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});

describe('badge flow: step-up', () => {
  it('sends the PIN alone, no kind or level', async () => {
    const t = setup(() => ok(sessionFixture()));
    const flow = t.open({ kind: 'step_up' });
    flow.submitPin(PIN);
    await t.flush();
    expect(t.calls[0]).toMatchObject({ url: '/api/v1/scan/staff/step-up', body: { pin: PIN } });
    expect(t.claims.held()).toBe(false);
  });

  it('keeps the read for the PIN when asked, then wipes both', async () => {
    const t = setup((_u, body) =>
      (body as { pin?: string }).pin ? ok(sessionFixture()) : pinRequired(),
    );
    const flow = t.open({ kind: 'step_up' });
    t.present();
    await t.flush();
    expect(t.steps.at(-1)).toBe('pin');
    flow.submitPin(PIN);
    await t.flush();
    expect(t.calls[1]?.body).toEqual({ read: { code: CODE, method: 'wedge' }, pin: PIN });
    expect(t.results.map((r) => r.kind)).toEqual(['session']);
  });

  it('a wrong PIN ends the flow: the read is not kept for another try', async () => {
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

describe('badge flow: override', () => {
  const start = {
    kind: 'act',
    request: { actionId: 'a' },
  } as unknown as Extract<BadgePurpose, { kind: 'override' }>['start'];
  const summary = {
    action: 'Refund',
    amount: 5,
    max: 10,
    reason: null,
    holder: 'Sam K',
    device: 'D1',
  };

  it('ignores reads until the summary shows, then confirms with the challenge in the path', async () => {
    const t = setup((url) =>
      url.endsWith('/approvals/override')
        ? ok({ challenge: 'ov-1', summary, expiresAt: 9_000 })
        : ok({ overrideId: 'g1', expiresAt: 10_000 }),
    );
    t.open({ kind: 'override', start });
    t.present();
    expect(t.calls).toHaveLength(1);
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

  it('a refused start ends the flow and releases the input', async () => {
    const t = setup(() => problem(409, { code: 'HELP_NOT_NEEDED' }));
    t.open({ kind: 'override', start });
    await t.flush();
    expect(t.results[0]).toMatchObject({ kind: 'refused', code: 'HELP_NOT_NEEDED' });
    expect(t.claims.held()).toBe(false);
  });

  it('an invalid answer does not name the challenge in its error', async () => {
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
