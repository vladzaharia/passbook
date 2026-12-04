import { expect, it } from 'vitest';
import { makeOrg } from '../../../../test/helpers/index.ts';
import { first } from '../../platform/db.ts';
import { specStats } from './act-spec-reads.ts';
import { act, CHECK_IN, kit, mask, out, tpl } from './act-test-fixtures.ts';
import { safeDisplay } from './outcome.ts';
import { codeOf, key } from './test-kit.ts';

export function registerFailures() {
  it('a refused body for an unknown code is the same across orgs, display null included', async () => {
    const orgB = await makeOrg(kit.fx, { name: 'Other Gym' });
    const tplB = await kit.scanTemplate('Gym card', { actions: [CHECK_IN] }, { orgId: orgB.id });
    const passB = await kit.scanPass(tplB, {}, { orgId: orgB.id });
    const s = await kit.scanner({ templateIds: [tpl] });
    const random = mask(await out(await act(s.headers, { code: 'ZZZZ-NOPE', method: 'camera' })));
    const foreign = mask(await out(await act(s.headers, codeOf(passB))));
    expect(foreign).toEqual(random);
    expect(random).toMatchObject({ reason: 'not_found', display: null, card: null });
  });

  it('a display that fails to build is logged and the verdict still goes out without it', () => {
    const errors: unknown[] = [];
    const ctx = {
      ...kit.ctx,
      log: { ...kit.ctx.log, error: (_: string, data: unknown) => errors.push(data) },
    };
    const broken = {
      id: 'p',
      get displayTitle(): string {
        throw new Error('display exploded');
      },
    };
    expect(safeDisplay(ctx as never, {} as never, broken, 'ok')).toBeNull();
    expect(errors).toMatchObject([{ code: 'SCAN_DISPLAY_FAILED', screen: 'ok' }]);
    expect(safeDisplay(ctx as never, {} as never, null, 'refused')).toBeNull();
  });

  // The door fast path skips the pre-claim read, so the claim commits with its grant in batch 2 and a
  // failure there leaves no row. A scan whose claim batch pre-read the preflight (a hit) commits in
  // batch 3; one that did not (a miss: a visit-history row is not carried) reads the preflight in
  // batch 3 and commits in batch 4. A failure after the claim leaves a released, failed row. Either
  // way the same key runs again.
  it.each([
    ['a hit', 2, null],
    ['a hit', 3, 'failed'],
    ['a miss', 3, 'failed'],
    ['a miss', 4, 'failed'],
  ] as const)(
    'on %s an unexpected error in batch %i leaves row %s and the same key runs again',
    async (path, failAt, expectedState) => {
      const template =
        path === 'a hit'
          ? tpl
          : await kit.scanTemplate('Failure miss', {
              actions: [{ ...CHECK_IN, repeat: 'always' }],
              display: {
                v: 1,
                header: { title: 'Visit' },
                panels: [
                  {
                    id: 'p',
                    rows: [{ id: 'r', type: 'history', source: 'scans', show: ['action'] }],
                  },
                ],
              },
            });
      const s = await kit.scanner({ templateIds: [template] });
      const pass = await kit.scanPass(template);
      const idempotencyKey = key();
      const realBatch = kit.env.DB.batch.bind(kit.env.DB);
      let calls = 0;
      let fired = false;
      const db = new Proxy(kit.env.DB, {
        get(target, prop) {
          if (prop === 'batch')
            return (...args: Parameters<typeof realBatch>) => {
              if (++calls !== failAt) return realBatch(...args);
              fired = true;
              return Promise.reject(new Error('D1 down'));
            };
          const v = Reflect.get(target, prop, target);
          return typeof v === 'function' ? v.bind(target) : v;
        },
      });
      const original = kit.env.DB;
      const before = { ...specStats };
      Object.assign(kit.env, { DB: db });
      try {
        expect((await act(s.headers, codeOf(pass), { idempotencyKey })).status).toBe(500);
      } finally {
        Object.assign(kit.env, { DB: original });
      }
      expect(fired).toBe(true);
      // The claim batch is where the speculation is decided; a failed claim never reads it.
      if (failAt > 2)
        expect([specStats.hit - before.hit, specStats.miss - before.miss]).toEqual(
          path === 'a hit' ? [1, 0] : [0, 1],
        );
      const failed = await first<{ state: string }>(
        kit.env.DB,
        'SELECT state FROM scans WHERE idempotency_key = ?',
        [idempotencyKey],
      );
      expect(failed?.state ?? null).toBe(expectedState);
      const retry = await out(await act(s.headers, codeOf(pass), { idempotencyKey }));
      expect(retry).toMatchObject({ kind: 'ok', replay: false });
    },
  );
}
