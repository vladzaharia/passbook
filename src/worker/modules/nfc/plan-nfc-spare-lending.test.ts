import { beforeAll, describe, expect, it } from 'vitest';
import type { Tag } from '../../../shared/contracts/nfc-tags.ts';
import { run } from '../../platform/db.ts';
import { type EnrollFixture, enrollFixture } from '../scan/tags-enroll-test-fixtures.ts';
import { insertType } from '../scan/tags-policy-test-fixtures.ts';

let f: EnrollFixture;
beforeAll(async () => {
  f = await enrollFixture();
});

const body = async <T>(r: Response) => (await r.json()) as T;
const assign = (passId: string, req: object) =>
  f.nfc(f.operator.headers, 'POST', `/passes/${passId}/tags/assign`, req);
const lending = (value: number) =>
  run(
    f.kit.env.DB,
    `INSERT OR REPLACE INTO org_entitlement_overrides (org_id, key, value, updated_at)
     VALUES (?, 'nfc.lending', ?, 1)`,
    [f.kit.org.id, JSON.stringify(value)],
  );

/** A spare tag of a visitor type: assigned once, then released. */
async function spare() {
  const typeId = await insertType(f.kit, f.kit.org.id, { use: 'visitor', scopes: 'pass' });
  const uid = `04${Math.floor(Math.random() * 1e10)
    .toString(16)
    .padStart(12, '0')}`;
  await lending(1);
  const first = await body<Tag>(
    await assign((await f.pass()).pass.id, { id: uid, binding: 'pass' }),
  );
  await run(f.kit.env.DB, 'UPDATE nfc_tags SET type_id = ? WHERE id = ?', [typeId, first.id]);
  await f.nfc(f.operator.headers, 'DELETE', `/bindings/${first.binding?.id}`);
  return { tag: first, target: await f.pass() };
}

describe('nfc.lending on a spare tag', () => {
  it('is refused without the flag', async () => {
    const s = await spare();
    await lending(0);
    const res = await assign(s.target.pass.id, { tagId: s.tag.id, binding: 'pass' });
    expect(res.status).toBe(403);
    expect((await body<{ code: string }>(res)).code).toBe('FEATURE_NOT_INCLUDED');
  });
});
