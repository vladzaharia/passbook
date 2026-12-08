import { beforeAll, describe, expect, it } from 'vitest';
import { all, first, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { publishPass } from '../passes/publish.ts';
import { ACCESS } from '../scan/access-test-fixtures.ts';
import { CHECK_IN } from '../scan/act-test-fixtures.ts';
import { ORIGIN, type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { mintGuest } from './guest-test-fixtures.ts';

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
  const code = JSON.parse(row?.personalization ?? '{}').memberNo as string | undefined;
  const rows = await all<{ id: string }>(
    kit.env.DB,
    "SELECT id FROM pass_quad_codes WHERE pass_id = ? AND source = 'guest' AND retired_at IS NULL",
    [passId],
  );
  return { code, digests: rows.map((r) => r.id) };
};
const agree = async (passId: string, was: { code: string | undefined; digests: string[] }) => {
  const now = await stored(passId);
  expect(now.code).toBe(was.code);
  expect(now.digests).toEqual(was.digests);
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

  it('refuses a file or feed row that carries a value over a stored code (import, sync)', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    await mintGuest(kit, pass);
    const was = await stored(pass.id);
    await expect(
      write(pass.id, (c) => ({
        personalization: { ...c.personalization, memberNo: 'FROMCSV', memberName: 'Renamed' },
      })),
    ).rejects.toMatchObject({ code: 'GUEST_CODE_RESERVED' });
    await agree(pass.id, was);
  });

  it('refuses a value for the field when none is stored yet', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    await run(
      kit.env.DB,
      "UPDATE passes SET personalization = json_set(personalization, '$.memberNo', '') WHERE id = ?",
      [pass.id],
    );
    await expect(
      write(pass.id, (c) => ({ personalization: { ...c.personalization, memberNo: 'FROMCSV' } })),
    ).rejects.toMatchObject({ code: 'GUEST_CODE_RESERVED' });
    expect((await stored(pass.id)).code).toBe('');
  });

  it('when the field is cleared or the whole input replaced (feed, bulk change)', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    await mintGuest(kit, pass);
    const was = await stored(pass.id);
    await write(pass.id, (c) => {
      const { memberNo: _gone, ...rest } = c.personalization;
      return { personalization: rest };
    });
    await agree(pass.id, was);
    await write(pass.id, () => ({ personalization: { memberName: 'Only', plan: 'guest' } }));
    await agree(pass.id, was);
    await write(pass.id, (c) => ({ personalization: { ...c.personalization, memberNo: '' } }));
    await agree(pass.id, was);
  });

  it('when an undo restores the values the import replaced', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    const { memberNo: _other, ...earlier } = (await kit.scanPass(tpl, { plan: 'guest' }))
      .personalization;
    await mintGuest(kit, pass);
    const was = await stored(pass.id);
    await write(pass.id, () => ({ personalization: { ...earlier, memberName: 'Restored' } }));
    await agree(pass.id, was);
  });
});

void ORIGIN;
