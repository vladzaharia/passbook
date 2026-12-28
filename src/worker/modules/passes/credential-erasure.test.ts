import { expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { createJobContext, type ServiceContext } from '../../platform/service-context.ts';
import { erasureHeld, loadPass } from '../data-requests/repo-erase.ts';
import { keysetFixture } from '../nfc/keysets-test-fixtures.ts';
import { catalogFixture } from '../nfc/record-catalog-test-fixtures.ts';
import { readyIssue } from '../nfc/record-issue-test-fixtures.ts';
import { compactJob } from '../nfc/record-write-test-fixtures.ts';
import { deniedRecordIds } from '../nfc/repo-record-denials.ts';
import { deleteOne, voidOne } from '../org-lifecycle/purge-pass.ts';
import { assign } from '../people/card-only-test-fixtures.ts';
import { partyFixture } from '../scan/party-admission-test-fixtures.ts';
import { fixture } from '../scan/profile-checks-test-fixtures.ts';
import { requireCredentialRefKeyset } from './credential-keyset.ts';
import { softDeletePass } from './repo-pass-trusted.ts';

async function erase(
  source: ServiceContext,
  orgId: string,
  passId: string,
  beforeDelete?: (attempt: () => Promise<number | null>) => Promise<void>,
) {
  const ctx = createJobContext(source.env, 'data_request.erase', { clock: source.clock });
  const db = ctx.env.DB;
  await voidOne(ctx, { id: passId });
  const pass = await loadPass(db, orgId, passId);
  if (!pass) throw new Error('Missing pass');
  expect(await softDeletePass(db, pass, ctx.clock.now(), true)).toBe(true);
  const deleted = await loadPass(db, orgId, passId);
  if (!deleted) throw new Error('Missing tombstone');
  const keyset = await requireCredentialRefKeyset(db, ctx.env);
  const attempt = () => deleteOne(ctx, deleted, keyset);
  await beforeDelete?.(attempt);
  expect(await attempt()).not.toBeNull();
  expect(await loadPass(db, orgId, passId)).toBeNull();
}

it('retires the registered card and removes holder links without erasing the personal profile', async () => {
  const f = await fixture(false);
  const { db, pass, ctx } = f;
  const assignment = await assign(f, '04AABBCCDDEE01');
  await run(
    db,
    `INSERT INTO carrier_holder_actions(id,org_id,mode,profile_id,pass_id,assignment_id,generation,
      binding_id,expected_revision,operation,created_at)
    SELECT ?,b.org_id,b.mode,a.test_person_id,b.pass_id,a.id,a.generation,b.id,0,'primary',?
    FROM credential_bindings b JOIN carrier_assignments a ON a.id=b.assignment_id WHERE a.id=?`,
    [ctx.ids.id(), ctx.clock.now(), assignment],
  );
  await expect(
    run(db, 'UPDATE credential_bindings SET pass_id=NULL WHERE assignment_id=?', [assignment]),
  ).rejects.toThrow();
  await erase(ctx, pass.orgId, pass.id);
  expect(
    await first(
      db,
      `SELECT b.pass_id,b.subject_id,b.state,a.handoff_id,a.test_person_id,c.custody_state
      FROM credential_bindings b JOIN carrier_assignments a ON a.id=b.assignment_id
      JOIN carriers c ON c.id=a.carrier_id WHERE a.id=? AND a.closed_at IS NOT NULL`,
      [assignment],
    ),
  ).toEqual({
    pass_id: null,
    subject_id: null,
    state: 'ended',
    handoff_id: null,
    test_person_id: null,
    custody_state: 'quarantined',
  });
  expect(
    await first(db, 'SELECT id FROM carrier_holder_actions WHERE assignment_id=?', [assignment]),
  ).toBeNull();
  expect(await first(db, 'SELECT status FROM people WHERE user_id=?', [f.owner.owner.id])).toEqual({
    status: 'active',
  });
  await expect(
    run(db, "UPDATE credential_bindings SET state='active' WHERE assignment_id=?", [assignment]),
  ).rejects.toThrow();
});

it('keeps an activated Basic record denied and charged after its anonymous pass is erased', async () => {
  const f = await keysetFixture();
  const { issuer, signed } = catalogFixture(f);
  const data = await readyIssue(
    f,
    await issuer(),
    (who, _roster, digest, resource) => signed(who, false, digest, resource, 1),
    true,
  );
  const job = await compactJob(f, data);
  await (await job.start()).finish();
  const { ctx, admin, req, pass } = data;
  const db = ctx.env.DB;
  await erase(ctx, admin.orgId, pass.id);
  expect(await deniedRecordIds(db, req.scope, ctx.clock.now())).toEqual([job.record.id]);
  expect(
    await first(
      db,
      `SELECT i.state,i.signature,a.loan_ref,b.pass_id,e.cap
      FROM tag_record_issues i JOIN tag_record_exposures e ON e.issue_id=i.id
      JOIN carrier_assignments a ON a.id=i.assignment_id
      JOIN credential_bindings b ON b.id=i.binding_id WHERE i.id=?`,
      [job.record.id],
    ),
  ).toEqual({ state: 'revoked', signature: null, loan_ref: null, pass_id: null, cap: 1 });
});

it.each(['guest', 'member'])(
  'respects a late hold on the other pass and preserves spending when erasing the %s',
  async (role) => {
    const f = await partyFixture();
    const { approval, paid, reservation, invitation } = await f.mixed();
    const response = await f.redeem(approval.id);
    expect(response.status).toBe(200);
    const { receiptId } = await response.json<{ receiptId: string }>();
    const { db, ctx, selection } = f;
    const removed = role === 'guest' ? paid.id : selection.passId;
    const adjacent = role === 'guest' ? selection.passId : paid.id;
    const orgId = f.kit.org.id;
    await erase(ctx, orgId, removed, async (attempt) => {
      expect(await erasureHeld(db, orgId, removed)).toBe(false);
      const hold = ctx.ids.id();
      await run(
        db,
        `INSERT INTO retention_holds(id,org_id,pass_id,placed_by_kind,placed_by,reason,created_at)
        VALUES(?,?,?,'platform','test','retain',?)`,
        [hold, orgId, adjacent, ctx.clock.now()],
      );
      expect(await erasureHeld(db, orgId, removed)).toBe(true);
      expect(await erasureHeld(db, orgId, (await f.pass()).id)).toBe(false);
      expect(await attempt()).toBeNull();
      expect(
        await first(
          db,
          `SELECT i.id FROM admission_guest_invites i
        JOIN admission_preselections a ON a.invite_id=i.id WHERE i.id=?`,
          [invitation.id],
        ),
      ).toEqual({ id: invitation.id });
      await run(db, "UPDATE retention_holds SET released_at=?, released_by='test' WHERE id=?", [
        ctx.clock.now(),
        hold,
      ]);
      expect(await erasureHeld(db, orgId, removed)).toBe(false);
    });
    expect(await loadPass(db, f.kit.org.id, adjacent)).toMatchObject({ status: 'active' });
    expect(
      await first(db, 'SELECT id FROM admission_preselections WHERE pass_id=?', [removed]),
    ).toBeNull();
    expect(
      await first(db, 'SELECT id FROM admission_guest_invites WHERE id=?', [invitation.id]),
    ).toBeNull();
    expect(
      await first(db, 'SELECT count(*) AS n FROM admission_party_lines WHERE party_id=?', [
        receiptId,
      ]),
    ).toEqual({ n: 3 });
    expect(
      await first(db, 'SELECT state FROM ticket_reservations WHERE id=?', [reservation]),
    ).toEqual({
      state: 'used',
    });
    expect(
      await first(db, 'SELECT used FROM membership_allowances WHERE id=?', [f.allowance]),
    ).toEqual({
      used: 1,
    });
    expect(await f.totals()).toMatchObject([
      { committed: 3, counted: 3 },
      { committed: 3, counted: 3 },
    ]);
  },
);
