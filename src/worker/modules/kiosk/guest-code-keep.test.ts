import { beforeAll, describe, expect, it } from 'vitest';
import { all, first } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { GUEST_CODE_SENTINEL } from '../passes/guest-code-seal.ts';
import { publishPass } from '../passes/publish.ts';
import { ACCESS } from '../scan/access-test-fixtures.ts';
import { CHECK_IN } from '../scan/act-test-fixtures.ts';
import { ORIGIN, type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { guestCodeDigest } from './guest-code.ts';
import { guestCodeOf } from './guest-code-test-fixtures.ts';

let kit: ScanKit;
let tpl: string;
beforeAll(async () => {
  kit = await setupScanKit();
  tpl = await kit.scanTemplate('Guest card', {
    actions: [CHECK_IN],
    access: ACCESS,
    roles: { guestCode: 'memberNo' },
  });
}, 30_000);

const stored = async (passId: string) => {
  const row = await first<{ personalization: string }>(
    kit.env.DB,
    'SELECT personalization FROM passes WHERE id = ?',
    [passId],
  );
  const mark = JSON.parse(row?.personalization ?? '{}').memberNo as string | undefined;
  const code =
    mark === GUEST_CODE_SENTINEL
      ? await guestCodeOf(kit.env, { id: passId, orgId: kit.org.id })
      : mark;
  const rows = await all<{ code_digest: string }>(
    kit.env.DB,
    'SELECT code_digest FROM pass_guest_codes WHERE pass_id = ?',
    [passId],
  );
  return { code, digests: rows.map((r) => r.code_digest) };
};
const agree = async (passId: string, was: string | undefined) => {
  const now = await stored(passId);
  expect(now.code).toBe(was);
  expect(now.digests).toEqual([await guestCodeDigest(kit.env, kit.org.id, 'live', was ?? '')]);
};

// Import, import undo, bulk change and connection sync all write through publishPass with a `mutate` that
// derives the new personalization from the row; these are the shapes they hand it.
describe('a write from any caller keeps the guest code', () => {
  const write = (passId: string, mutate: Parameters<typeof publishPass>[1]['mutate']) =>
    publishPass(jobCtxOf(kit), {
      passId,
      orgScope: kit.org.id,
      cause: 'api',
      actor: { type: 'system', id: null },
      dispatch: false,
      ...(mutate ? { mutate } : {}),
    });

  it('when a file or feed row carries another value (import, sync)', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    const was = (await stored(pass.id)).code;
    await write(pass.id, (c) => ({
      personalization: { ...c.personalization, memberNo: 'FROMCSV', memberName: 'Renamed' },
    }));
    await agree(pass.id, was);
    expect(
      (
        await first<{ personalization: string }>(
          kit.env.DB,
          'SELECT personalization FROM passes WHERE id = ?',
          [pass.id],
        )
      )?.personalization,
    ).toContain('Renamed');
  });

  it('when the field is cleared or the whole input replaced (feed, bulk change)', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    const was = (await stored(pass.id)).code;
    await write(pass.id, (c) => {
      const { memberNo: _gone, ...rest } = c.personalization;
      return { personalization: rest };
    });
    await agree(pass.id, was);
    await write(pass.id, () => ({ personalization: { memberName: 'Only', plan: 'guest' } }));
    await agree(pass.id, was);
  });

  it('when an undo restores the values the import replaced', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    const earlier = { ...(await kit.scanPass(tpl, { plan: 'guest' })).personalization };
    const was = (await stored(pass.id)).code;
    await write(pass.id, () => ({ personalization: { ...earlier, memberName: 'Restored' } }));
    await agree(pass.id, was);
  });
});

void ORIGIN;
