import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ScreenAct } from '../../../shared/contracts/scan-screen-act.ts';
import { json, problem } from '../../lib/test-utils.tsx';
import { createScanApi } from '../api/scan-api.ts';
import { badgeClock } from '../boot/use-badge-input.ts';
import { createInputClaims } from '../input/claim.ts';
import { createScreenActApi } from './screen-act-api.ts';
import { type ActResult, type ActStep, openScreenAct } from './screen-act-flow.ts';

const GRANT = '01900000-0000-7000-8000-0000000000a1';
const GRANT2 = '01900000-0000-7000-8000-0000000000a2';
const PATH = '/api/v1/scan/screen/act';

afterEach(() => vi.unstubAllGlobals());

/** Stubs fetch by path; every request is recorded as `path body`. */
function server(handlers: Record<string, () => Response>) {
  const seen: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input), 'http://localhost').pathname;
      seen.push(`${path} ${String(init?.body)}`);
      const h = handlers[path];
      return h ? h() : problem(404, 'not_found', 'Not found.');
    }),
  );
  return seen;
}

function start(act: ScreenAct) {
  const claims = createInputClaims({
    origins: [],
    clock: badgeClock,
    ids: { id: () => 'salt' },
  });
  const api = createScreenActApi(createScanApi({ csrf: () => undefined }));
  const steps: ActStep[] = [];
  const results: ActResult[] = [];
  let wrong = 0;
  const flow = openScreenAct({ api, claims, clock: badgeClock }, act, {
    step: (s) => steps.push(s),
    wrongPin: () => wrong++,
    result: (r) => results.push(r),
  });
  const badge = () => claims.route({ method: 'wedge', code: 'BADGE-CODE-1' });
  return { flow, badge, steps, results, wrong: () => wrong, claims };
}

const settle = () => vi.waitFor(() => undefined);

describe('one staff act by grant', () => {
  it.each(['pause', 'sound', 'reload'] as const)('does %s only after the redeem', async (act) => {
    const seen = server({
      [`${PATH}/read`]: () => json({ grant: GRANT, expiresAt: Date.now() + 20_000 }),
      [PATH]: () => json({ ok: true, act }),
    });
    const t = start(act);
    t.badge();
    await vi.waitFor(() => expect(t.results).toEqual([{ kind: 'done', act }]));
    expect(seen).toHaveLength(2);
    expect(seen[0]).toContain(`"act":"${act}"`);
    expect(seen[1]).toContain(`"grant":"${GRANT}"`);
    expect(t.claims.held()).toBe(false);
  });

  it('asks for the PIN, then redeems the grant the PIN returns', async () => {
    const seen = server({
      [`${PATH}/read`]: () => json({ grant: GRANT, expiresAt: 1, needsPin: true }),
      [`${PATH}/pin`]: () => json({ grant: GRANT2, expiresAt: 2 }),
      [PATH]: () => json({ ok: true, act: 'pause' }),
    });
    const t = start('pause');
    t.badge();
    await vi.waitFor(() => expect(t.steps).toContain('pin'));
    expect(t.results).toEqual([]);
    t.flow.submitPin('123456');
    await vi.waitFor(() => expect(t.results).toEqual([{ kind: 'done', act: 'pause' }]));
    expect(seen.map((l) => l.split(' ')[0])).toEqual([`${PATH}/read`, `${PATH}/pin`, PATH]);
    expect(seen[1]).toContain(`"grant":"${GRANT}"`);
    expect(seen[2]).toContain(`"grant":"${GRANT2}"`);
  });

  it('stays on the PIN step after a wrong PIN', async () => {
    server({
      [`${PATH}/read`]: () => json({ grant: GRANT, expiresAt: 1, needsPin: true }),
      [`${PATH}/pin`]: () => problem(401, 'PIN_INVALID', 'Wrong PIN.'),
    });
    const t = start('sound');
    t.badge();
    await vi.waitFor(() => expect(t.steps).toContain('pin'));
    t.flow.submitPin('000000');
    await vi.waitFor(() => expect(t.wrong()).toBe(1));
    expect(t.results).toEqual([]);
    expect(t.steps.at(-1)).toBe('pin');
  });

  it('ends refused, with no act, when the grant is expired or used', async () => {
    server({
      [`${PATH}/read`]: () => json({ grant: GRANT, expiresAt: 1 }),
      [PATH]: () => problem(400, 'BADGE_CHALLENGE_INVALID', 'Scan the badge again.'),
    });
    const t = start('reload');
    t.badge();
    await vi.waitFor(() => expect(t.results).toHaveLength(1));
    expect(t.results).toEqual([{ kind: 'refused', code: 'BADGE_CHALLENGE_INVALID' }]);
  });

  it('ends refused when the badge is not accepted', async () => {
    server({ [`${PATH}/read`]: () => problem(403, 'BADGE_NOT_ACCEPTED', 'No.') });
    const t = start('pause');
    t.badge();
    await vi.waitFor(() =>
      expect(t.results).toEqual([{ kind: 'refused', code: 'BADGE_NOT_ACCEPTED' }]),
    );
    await settle();
  });

  it('cancels without a request and frees the input', () => {
    const seen = server({});
    const t = start('pause');
    t.flow.cancel();
    expect(t.results).toEqual([{ kind: 'cancelled' }]);
    expect(seen).toEqual([]);
    expect(t.claims.held()).toBe(false);
  });
});
