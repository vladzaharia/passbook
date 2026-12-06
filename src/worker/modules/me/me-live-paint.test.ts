import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fixtures,
  makeOrg,
  makePass,
  makeTemplate,
  makeUser,
} from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { harness, type TestHarness } from '../auth/test-support.ts';

const paint = vi.hoisted(() => ({ calls: 0 }));
const PAINT = {
  light: { ring: ['#111111', '#222222', '#333333'], head: '#444444' },
  dark: { ring: ['#aaaaaa', '#bbbbbb', '#cccccc'], head: '#dddddd' },
};
vi.mock('../orgs/live-code-paint.ts', () => ({
  orgLiveCodePaint: async () => {
    paint.calls += 1;
    return PAINT;
  },
}));

import { listMyPasses } from './service.ts';

let h: TestHarness;
beforeEach(async () => {
  h = await harness();
  paint.calls = 0;
});
afterEach(() => h.restore());

describe('holder pass list livePaint', () => {
  it('paints rolling items once per org and leaves the others without it', async () => {
    const f = fixtures(h.env, h.clock);
    const user = await makeUser(f);
    const org = await makeOrg(f, { name: 'Acme' });
    const template = makeTemplate();
    const make = () =>
      makePass(f, { orgId: org.id, template: template.resolved, ownerUserId: user.id });
    const [a, b, plain] = [await make(), await make(), await make()];
    for (const p of [a, b]) {
      await run(
        h.env.DB,
        `INSERT INTO pass_rolling (pass_id, org_id, mode, kek_version, iv, wrapped_dek, ciphertext, key_version, handle_ref, interval_s, created_at)
         SELECT id, org_id, mode, 1, 'iv', 'dek', 'ct', 1, 'h1:' || id, 1800, 1 FROM passes WHERE id = ?`,
        [p.id],
      );
    }
    const ctx = createServiceContext(h.env, { clock: h.clock });
    const page = await listMyPasses(ctx, user.id, { limit: 10 });
    const by = (id: string) => page.items.find((i) => i.id === id);
    expect(by(a.id)?.livePaint).toEqual(PAINT);
    expect(by(b.id)?.livePaint).toEqual(PAINT);
    expect(by(plain.id)?.livePaint).toBeUndefined();
    expect(paint.calls).toBe(1);
  });
});
