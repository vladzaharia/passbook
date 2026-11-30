import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fixtures, makeOrg } from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { harness, type TestHarness } from '../auth/test-support.ts';
import { brandedOrg } from './brand-layer.ts';
import { getOrg } from './repo-read-issuance.ts';

let h: TestHarness;
beforeEach(async () => {
  h = await harness();
});
afterEach(() => {
  vi.restoreAllMocks();
  h.restore();
});

describe('brandedOrg', () => {
  it('logs a coded warning and keeps the org look when the brand look does not parse', async () => {
    const f = fixtures(h.env, h.clock);
    const made = await makeOrg(f, { name: 'Acme' });
    const brandId = f.ids.id();
    await run(
      h.env.DB,
      `INSERT INTO brands (id, org_id, name, branding, status, revision, created_at, updated_at)
       VALUES (?, ?, 'Acme Kids', '{"marker":1}', 'active', 1, 1, 1)`,
      [brandId, made.id],
    );
    const org = await getOrg(h.env.DB, made.id);
    const warn = vi.fn();
    const parse = JSON.parse;
    vi.spyOn(JSON, 'parse').mockImplementation((text, reviver) => {
      if (String(text).includes('"marker"')) throw new SyntaxError('bad');
      return parse(text, reviver);
    });
    const out = await brandedOrg(h.env.DB, org as NonNullable<typeof org>, brandId, { warn });
    expect(out.name).toBe('Acme Kids');
    expect(warn).toHaveBeenCalledWith('brand.look_invalid', {
      orgId: made.id,
      brandId,
      code: 'BRAND_LOOK_PARSE',
    });
  });
});
