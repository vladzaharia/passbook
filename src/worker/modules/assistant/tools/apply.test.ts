import { beforeAll, describe, expect, it } from 'vitest';
import { makeOrg } from '../../../../../test/helpers/index.ts';
import { run } from '../../../platform/db.ts';
import { applyCreate, assertTemplateSlot } from './apply.ts';
import { SAMPLE, STORE, type ToolKit, toolKit } from './tools-test-fixtures.ts';

let t: ToolKit;
beforeAll(async () => {
  t = await toolKit();
});

const fresh = async () => (await makeOrg(t.kit.f)).id;
const draft = {
  base: { blueprintId: STORE },
  ops: [{ op: 'sample-set', sample: SAMPLE }],
  testInput: SAMPLE,
};

describe('applyCreate', () => {
  it('proves the run authority, then refuses until the deferred apply lands', async () => {
    const s = await t.start({ draft, orgId: await fresh() });
    await expect(applyCreate(t.ctx, s.scope)).rejects.toMatchObject({ code: 'AI_APPLY_PENDING' });
  });

  it('refuses a principal demoted before apply', async () => {
    const s = await t.start({ draft, orgId: await fresh() });
    await run(t.kit.env.DB, 'UPDATE org_memberships SET revoked_at = ? WHERE user_id = ?', [
      t.kit.clock.now(),
      s.userId,
    ]);
    await expect(applyCreate(t.ctx, s.scope)).rejects.toMatchObject({
      status: 403,
      code: 'AI_PRINCIPAL_REVOKED',
    });
  });
});

describe('assertTemplateSlot', () => {
  it('passes with room and refuses a full org with FEATURE_LIMIT_REACHED', async () => {
    const orgId = t.kit.other.id;
    await assertTemplateSlot(t.ctx, orgId);
    await run(
      t.kit.env.DB,
      'INSERT INTO org_entitlement_overrides (org_id, key, value, updated_at) VALUES (?, ?, ?, ?)',
      [orgId, 'templates', '0', t.kit.clock.now()],
    );
    await expect(assertTemplateSlot(t.ctx, orgId)).rejects.toMatchObject({
      code: 'FEATURE_LIMIT_REACHED',
    });
  });
});
