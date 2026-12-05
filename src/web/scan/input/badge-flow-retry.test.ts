import { describe, expect, it } from 'vitest';
import { sessionFixture } from '../boot/session.test-support.ts';
import { ok, PIN, pinRequired, problem, setup } from './badge-flow.test-support.ts';
import type { BadgePurpose } from './badge-flow.ts';

const start = { kind: 'act', request: { actionId: 'a' } } as unknown as Extract<
  BadgePurpose,
  { kind: 'override' }
>['start'];
const summary = { action: 'Refund', amount: 5, max: 10, reason: null, holder: null, device: 'D1' };

describe('badge flow: a wrong PIN with retryPin', () => {
  it('keeps the override and its challenge, tells the sheet, and takes the next PIN', async () => {
    let tries = 0;
    const t = setup(
      (url, body) => {
        if (url.endsWith('/approvals/override'))
          return ok({ challenge: 'ov-1', summary, expiresAt: 9_000 });
        if ((body as { read?: unknown }).read) return pinRequired();
        return ++tries === 1
          ? problem(400, { code: 'PIN_INVALID' })
          : ok({ overrideId: 'g1', expiresAt: 10_000 });
      },
      { retryPin: true },
    );
    const flow = t.open({ kind: 'override', start });
    await t.flush();
    t.present();
    await t.flush();
    flow.submitPin(PIN);
    await t.flush();
    expect(t.results).toEqual([]);
    expect(t.notices).toEqual(['wrong_pin']);
    expect(t.steps.at(-1)).toBe('pin');
    expect(t.claims.held()).toBe(true);
    flow.submitPin(PIN);
    await t.flush();
    expect(t.results).toEqual([{ kind: 'grant', overrideId: 'g1', expiresAt: 10_000 }]);
  });

  it('a locked PIN still ends the flow', async () => {
    const t = setup(() => problem(429, { code: 'PIN_LOCKED' }), { retryPin: true });
    const flow = t.open({ kind: 'step_up' });
    flow.submitPin(PIN);
    await t.flush();
    expect(t.results[0]).toMatchObject({ kind: 'refused', code: 'PIN_LOCKED' });
  });

  it('a step-up PIN alone can be retried', async () => {
    let tries = 0;
    const t = setup(
      () => (++tries === 1 ? problem(400, { code: 'PIN_INVALID' }) : ok(sessionFixture())),
      { retryPin: true },
    );
    const flow = t.open({ kind: 'step_up' });
    flow.submitPin(PIN);
    await t.flush();
    expect(t.notices).toEqual(['wrong_pin']);
    flow.submitPin(PIN);
    await t.flush();
    expect(t.results.map((r) => r.kind)).toEqual(['session']);
  });
});

describe('badge flow: the override deadline', () => {
  it('hands the summary the server deadline, capped at the override limit', async () => {
    const t = setup((url) =>
      url.endsWith('/approvals/override')
        ? ok({ challenge: 'ov-1', summary, expiresAt: 31_000 })
        : ok({}),
    );
    t.open({ kind: 'override', start });
    await t.flush();
    expect(t.summaryUntils).toEqual([31_000]);
    expect(t.timers.some((x) => x.live && x.ms === 30_000)).toBe(true);
  });

  it('never trusts a deadline past the limit', async () => {
    const t = setup((url) =>
      url.endsWith('/approvals/override')
        ? ok({ challenge: 'ov-1', summary, expiresAt: 900_000 })
        : ok({}),
    );
    t.open({ kind: 'override', start });
    await t.flush();
    expect(t.summaryUntils).toEqual([121_000]);
  });
});
