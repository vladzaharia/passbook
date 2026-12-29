import { expect, it } from 'vitest';
import { all, first, run } from '../../platform/db.ts';
import { runOrgPurge } from '../../workflows/org-purge.ts';
import { sharedFixture } from '../carriers/verify-presentation-test-fixtures.ts';
import { partyFixture } from '../scan/party-admission-test-fixtures.ts';
import { fakeStep } from './lifecycle-test-fixtures.ts';

it('keeps used guest rights immutable through a hold, then erases them with the closed organization', async () => {
  const f = await partyFixture();
  const { clock, env, org } = f.kit;
  const { id } = await f.confirm();
  const otherIssuer = f.ctx.ids.id();
  for (const issuer of [org.id, otherIssuer]) {
    await run(
      f.db,
      `INSERT INTO carrier_programs
        (id,issuer_ref,lot_ref,station_ref,operator_ref,target_ref,keyset_ref,key_version,slug,lease_digest,expires_at,test_stock)
        VALUES(?,?,'lot','station','operator',?,'key',1,'stock',?,100,1)`,
      [f.ctx.ids.id(), issuer, '0'.repeat(64), '1'.repeat(64)],
    );
  }
  expect((await f.redeem(id)).status).toBe(200);
  const evidence = () =>
    first(f.db, 'SELECT count(*) AS n FROM admission_visits WHERE org_id=?', [org.id]);
  expect(await evidence()).toEqual({ n: 3 });
  await expect(run(f.db, 'DELETE FROM admission_visits WHERE org_id=?', [org.id])).rejects.toThrow(
    'visit evidence cannot be removed',
  );
  await run(f.db, "UPDATE orgs SET status='deleted',closed_at=1,purge_after=2 WHERE id=?", [
    org.id,
  ]);
  const holdId = f.ctx.ids.id();
  await run(
    f.db,
    `INSERT INTO retention_holds(id,org_id,placed_by_kind,placed_by,reason,created_at)
      VALUES(?,?,'platform','test','retain',3)`,
    [holdId, org.id],
  );
  const purge = () =>
    runOrgPurge(env, { orgId: org.id }, fakeStep(undefined, clock), undefined, clock, 2);
  expect((await purge()).state).toBe('held');
  expect(await evidence()).toEqual({ n: 3 });
  await run(f.db, "UPDATE retention_holds SET released_at=4,released_by='test' WHERE id=?", [
    holdId,
  ]);
  expect((await purge()).state).toBe('purged');
  expect(await evidence()).toEqual({ n: 0 });
  expect(
    await all(f.db, 'SELECT issuer_ref FROM carrier_programs WHERE issuer_ref IN (?,?)', [
      org.id,
      otherIssuer,
    ]),
  ).toEqual([{ issuer_ref: otherIssuer }]);
  for (const table of [
    'test_people',
    'credential_subjects',
    'admission_parties',
    'admission_units',
    'admission_unit_debits',
  ]) {
    expect(await first(f.db, `SELECT 1 FROM ${table} WHERE org_id=?`, [org.id]), table).toBeNull();
  }
  expect(
    await first(f.db, 'SELECT id FROM users WHERE id=?', [f.member.principal.userId]),
  ).toBeTruthy();
});

it('retiring a shared issuer target closes links and preserves the held claim of another tenant', async () => {
  const f = await sharedFixture();
  await f.register();
  const pair = await f.paired();
  const { a, b } = await pair.activate();
  const proof = () =>
    first(f.db, 'SELECT id,org_id,target_id FROM shared_sun_claims WHERE media_id=?', [f.mediaId]);
  const held = await proof();
  expect(held).toBeTruthy();
  await run(
    f.db,
    `INSERT INTO retention_holds (id,org_id,pass_id,placed_by_kind,placed_by,reason,created_at)
    SELECT ?,org_id,pass_id,'platform','test','retain',? FROM shared_sun_claims WHERE media_id=?`,
    [f.ctx.ids.id(), f.clock.now(), f.mediaId],
  );
  const links = () =>
    all<{ ended_at: number | null }>(
      f.db,
      'SELECT ended_at FROM shared_sun_handles WHERE pass_id IN (?,?)',
      [a.tenant.pass.id, b.tenant.pass.id],
    );
  expect(await links()).toEqual([{ ended_at: null }, { ended_at: null }]);
  await run(f.db, 'DELETE FROM nfc_tags WHERE id=?', [f.tagId]);
  expect(await links()).toEqual([
    { ended_at: expect.any(Number) },
    { ended_at: expect.any(Number) },
  ]);
  expect(await first(f.db, 'SELECT state FROM shared_sun_media WHERE id=?', [f.mediaId])).toEqual({
    state: 'lost',
  });
  expect(await proof()).toEqual(held);
  await expect(f.assign()).rejects.toThrow();
});
