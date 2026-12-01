import { beforeAll, describe, expect, it } from 'vitest';
import { makeUser } from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { type BadgeKit, badgeKit } from './badge-storage-test-fixtures.ts';
import { startScanCredentialTransfer } from './test-kit.ts';

let t: BadgeKit;
beforeAll(async () => {
  t = await badgeKit();
});

const HOLDER = 'holder@example.test';
async function linked() {
  const staff = await t.kit.staff('door');
  const pass = await t.pass({ holderEmail: HOLDER });
  expect(await t.link(staff.id, pass.id)).toEqual({ ok: true });
  const [row] = await t.badgeRows('pass_id = ?', [pass.id]);
  return { staff, pass, row };
}
const linkOf = async (passId: string) => (await t.badgeRows('pass_id = ?', [passId]))[0];

// Holder fields on a pass only move through a credential transfer (trigger pass_credential_transfer_required).
describe('a holder change ends the link', () => {
  it('holder_email changes', async () => {
    const { staff, pass, row } = await linked();
    const before = await t.marks(staff.id);
    await startScanCredentialTransfer(t.kit, pass.id, {
      target: { holderEmail: 'new@example.test', ownerUserId: null },
    });
    const after = await linkOf(pass.id);
    expect(after).toMatchObject({ id: row?.id, end_cause: 'holder_changed' });
    expect(after?.ended_at).toBeGreaterThanOrEqual(row?.created_at ?? Number.MAX_SAFE_INTEGER);
    expect((await t.marks(staff.id)).epoch).toBeGreaterThan(before.epoch);
  });

  it('owner_user_id changes', async () => {
    const { pass, row } = await linked();
    const user = await makeUser(t.kit.fx);
    await startScanCredentialTransfer(t.kit, pass.id, {
      target: { holderEmail: user.primaryEmail, ownerUserId: user.id },
    });
    expect(await linkOf(pass.id)).toMatchObject({ id: row?.id, end_cause: 'holder_changed' });
  });

  it('ends only that pass link, leaves the person other links, and keeps an ended link as it was', async () => {
    const staff = await t.kit.staff('door');
    const [a, b, c] = [
      await t.pass({ holderEmail: HOLDER }),
      await t.pass({ holderEmail: HOLDER }),
      await t.pass({ holderEmail: HOLDER }),
    ];
    for (const p of [a, b, c]) await t.link(staff.id, p.id);
    await run(
      t.db,
      "UPDATE scan_staff_badges SET ended_at = 77, end_cause = 'unlinked' WHERE pass_id = ?",
      [c.id],
    );
    await startScanCredentialTransfer(t.kit, a.id);
    await startScanCredentialTransfer(t.kit, c.id);
    expect((await linkOf(a.id))?.end_cause).toBe('holder_changed');
    expect((await linkOf(b.id))?.ended_at).toBeNull();
    expect(await linkOf(c.id)).toMatchObject({ ended_at: 77, end_cause: 'unlinked' });
  });
});

describe('a change that keeps the holder leaves the link', () => {
  it.each([
    ['a credential transfer to the same holder (rotation, new serial and codes)', HOLDER],
    ['the same address in other case', HOLDER.toUpperCase()],
  ])('%s', async (_name, email) => {
    const { staff, pass, row } = await linked();
    const before = await t.marks(staff.id);
    await startScanCredentialTransfer(t.kit, pass.id, {
      target: { holderEmail: email, ownerUserId: null },
    });
    expect(await linkOf(pass.id)).toMatchObject({ id: row?.id, ended_at: null, end_cause: null });
    expect(await t.marks(staff.id)).toEqual(before);
  });

  it.each([
    ['the same holder_email written again', 'holder_email = holder_email'],
    ['modified_at touched', 'modified_at = modified_at + 1'],
    ['status written', 'status = status'],
  ])('%s', async (_name, set) => {
    const { staff, pass, row } = await linked();
    const before = await t.marks(staff.id);
    await run(t.db, `UPDATE passes SET ${set} WHERE id = ?`, [pass.id]);
    expect(await linkOf(pass.id)).toMatchObject({ id: row?.id, ended_at: null, end_cause: null });
    expect(await t.marks(staff.id)).toEqual(before);
  });
});
