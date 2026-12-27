import { describe, expect, it } from 'vitest';
import {
  PresentationIntentSchema,
  PresentationReceiptSchema,
} from '../../../shared/contracts/scan-credentials.ts';
import { first, run } from '../../platform/db.ts';
import { sha256Hex } from '../../platform/ids.ts';
import { tagRef } from '../nfc/tag-ref.ts';
import { reviewed } from './profile-checks-fixture.ts';
import { fixture } from './profile-checks-test-fixture.ts';
import { sunKeyset, sunTap } from './sun-test-fixtures.ts';
import { key } from './test-kit.ts';

async function protectedTap() {
  const f = await fixture(true, true);
  const { ctx, db, pass, kit, scanner, body } = f;
  const orgId = pass.orgId;
  const uid = '04AABBCCDDEE01';
  const { ref, hint } = await tagRef(ctx.env, orgId, 'test', uid);
  const keyset = await sunKeyset(kit, orgId, { mode: 'test' });
  const now = ctx.clock.now();
  const tagId = ctx.ids.id(),
    lot = ctx.ids.id(),
    program = ctx.ids.id(),
    carrier = ctx.ids.id();
  const credential = ctx.ids.id(),
    handoff = ctx.ids.id(),
    assignment = ctx.ids.id();
  await run(
    db,
    `INSERT INTO nfc_tags(id,org_id,mode,tag_ref,system,hint,created_at)
    VALUES(?,?,'test',?,'sun',?,?)`,
    [tagId, orgId, ref, hint, now],
  );
  await run(
    db,
    `INSERT INTO nfc_tag_sun(tag_id,keyset_id,key_version,ctr,ctr_at,uid_fixed)
    VALUES(?,?,1,1,?,1)`,
    [tagId, keyset.id, now],
  );
  await run(
    db,
    `INSERT INTO carrier_programs(id,issuer_ref,lot_ref,station_ref,operator_ref,target_ref,keyset_ref,key_version,slug,lease_digest,expires_at)
    VALUES(?,?,?,'station','operator',?,?,1,?,?,?)`,
    [program, orgId, lot, ref, keyset.id, keyset.slug, 'a'.repeat(64), now + 60000],
  );
  await run(
    db,
    `UPDATE carrier_programs SET state='quarantined',revision=1,attempts=1 WHERE id=?`,
    [program],
  );
  await run(
    db,
    `UPDATE carrier_programs SET state='commissioned',revision=2,counter=1,receipt_digest=? WHERE id=?`,
    ['b'.repeat(64), program],
  );
  await run(
    db,
    `INSERT INTO carriers(id,org_id,mode,lot_id,inventory_ref,profile,custody_state,created_at)
    VALUES(?,?,'test',?,?,'sun','commissioned',?)`,
    [carrier, orgId, lot, ref, now],
  );
  await run(
    db,
    `INSERT INTO carrier_environments(id,org_id,mode,carrier_id,slot,system,program_id,tag_id,state)
    VALUES(?,?,'test',?,1,'sun',?,?,'commissioned')`,
    [credential, orgId, carrier, program, tagId],
  );
  await run(
    db,
    `INSERT INTO carrier_handoffs(id,org_id,mode,carrier_id,pass_id,relationship_id,relationship_generation,
    owner_generation,credential_generation,expected_generation,token_hash,expires_at,used_at)
    SELECT ?,p.org_id,p.mode,?,p.id,r.id,r.relationship_generation,p.owner_generation,p.credential_generation,0,?,?,?
    FROM passes p JOIN profile_relationships r ON r.pass_id=p.id WHERE p.id=?`,
    [handoff, carrier, await sha256Hex(handoff), now + 60000, now, pass.id],
  );
  await run(
    db,
    `INSERT INTO carrier_assignments(id,org_id,mode,carrier_id,generation,kind,handoff_id,test_person_id,starts_at)
    SELECT ?,r.org_id,r.mode,?,1,'registered',?,l.test_person_id,?
    FROM profile_relationships r JOIN subject_links l ON l.id=r.subject_link_id WHERE r.pass_id=?`,
    [assignment, carrier, handoff, now, pass.id],
  );
  await run(
    db,
    `INSERT INTO credential_bindings(id,org_id,mode,carrier_id,assignment_id,assignment_generation,
    credential_id,pass_id,subject_id,owner_generation,credential_generation,state)
    SELECT ?,p.org_id,p.mode,?,?,1,?,p.id,r.subject_id,p.owner_generation,p.credential_generation,'active'
    FROM passes p JOIN profile_relationships r ON r.pass_id=p.id WHERE p.id=?`,
    [ctx.ids.id(), carrier, assignment, credential, pass.id],
  );
  const post = (path: string, input: object, headers = scanner.headers) =>
    kit.post(headers, `/presentations${path}`, input);
  const operation = { idempotencyKey: body.idempotencyKey, actionId: body.actionId };
  const reply = await post('/intent', operation);
  if (!reply.ok) throw new Error(`Intent failed: ${JSON.stringify(await reply.json())}`);
  const intent = PresentationIntentSchema.parse(await reply.json());
  const evidence = { kind: 'sun', tag: await sunTap(keyset, uid, 2) };
  const reserve = async () => {
    const response = await post('', { intent, evidence });
    if (!response.ok)
      throw new Error(`Reservation failed: ${JSON.stringify(await response.json())}`);
    return response;
  };
  const status = () => post('/status', { idempotencyKey: operation.idempotencyKey });
  const counter = () => first(db, 'SELECT ctr FROM nfc_tag_sun WHERE tag_id=?', [tagId]);
  return { ...f, operation, intent, evidence, reserve, post, counter, status, assignment };
}

describe('protected secure presentation', () => {
  it('moves the counter once, recovers a lost response and burns the reference on cancel', async () => {
    const f = await protectedTap();
    const receipts = await Promise.all([f.reserve(), f.reserve()]);
    const firstReceipt = PresentationReceiptSchema.parse(await receipts[0]?.json());
    expect(await receipts[1]?.json()).toEqual(firstReceipt);
    expect(await (await f.status()).json()).toEqual(firstReceipt);
    expect(await f.counter()).toEqual({ ctr: 2 });
    expect(
      (await f.post('', { intent: { ...f.intent, actionId: 'other' }, evidence: f.evidence }))
        .status,
    ).toBe(409);
    expect(
      (
        await f.post('', {
          intent: f.intent,
          evidence: { ...f.evidence, tag: { ...f.evidence.tag, uid: '04AABBCCDDEE02' } },
        })
      ).status,
    ).toBe(409);
    const cancel = await f.post('/cancel', { presentation: firstReceipt.presentation });
    expect(await cancel.json()).toMatchObject({ state: 'cancelled' });
    expect(
      (
        await f.preflight(f.scanner.headers, {
          ...f.operation,
          input: { presentation: firstReceipt.presentation },
        })
      ).status,
    ).toBe(409);
    const another = await f.device();
    expect(
      (await f.post('/status', { idempotencyKey: f.operation.idempotencyKey }, another.headers))
        .status,
    ).toBe(409);
    expect(await f.counter()).toEqual({ ctr: 2 });
  });

  it('does not accept the same tap in another operation or a changed assignment', async () => {
    const f = await protectedTap();
    const receipt = PresentationReceiptSchema.parse(await (await f.reserve()).json());
    const another = await (
      await f.post('/intent', { ...f.operation, idempotencyKey: key() })
    ).json();
    expect((await f.post('', { intent: another, evidence: f.evidence })).status).toBe(409);
    await run(f.db, 'UPDATE carrier_assignments SET closed_at=? WHERE id=?', [
      f.ctx.clock.now(),
      f.assignment,
    ]);
    expect(
      (
        await f.preflight(f.scanner.headers, {
          ...f.operation,
          input: { presentation: receipt.presentation },
        })
      ).status,
    ).toBe(409);
    expect(await f.counter()).toEqual({ ctr: 2 });
  });

  it('expires a reservation without a new counter or extended receipt', async () => {
    const f = await protectedTap();
    const receipt = PresentationReceiptSchema.parse(await (await f.reserve()).json());
    f.kit.clock.advance(90_000);
    expect(await (await f.status()).json()).toEqual({ ...receipt, state: 'expired' });
    expect(await (await f.reserve()).json()).toEqual({ ...receipt, state: 'expired' });
    expect(
      (
        await f.preflight(f.scanner.headers, {
          ...f.operation,
          input: { presentation: receipt.presentation },
        })
      ).status,
    ).toBe(409);
    expect(await f.counter()).toEqual({ ctr: 2 });
  });

  it('admits the matched review once, without resubmitting the original URL', async () => {
    const f = await protectedTap();
    const receipt = PresentationReceiptSchema.parse(await (await f.reserve()).json());
    const body = { ...f.operation, input: { presentation: receipt.presentation } };
    const check = await reviewed({ ...f, preflight: () => f.preflight(f.scanner.headers, body) });
    expect((await check.outcome()).status).toBe(200);
    const redeem = () =>
      f.post('/redeem', {
        idempotencyKey: f.operation.idempotencyKey,
        presentation: receipt.presentation,
        continuation: check.attemptId,
      });
    const act = await redeem();
    expect(act.status).toBe(200);
    const result = await act.json<{ scanId: string }>();
    expect(result).toMatchObject({ kind: 'ok', replay: false });
    expect(await (await redeem()).json()).toMatchObject({
      kind: 'ok',
      scanId: result.scanId,
      replay: true,
    });
    expect(await (await f.status()).json()).toMatchObject({ state: 'used' });
    expect(await f.counter()).toEqual({ ctr: 2 });
    expect(
      await first(f.db, 'SELECT count(*) AS n FROM scans WHERE pass_id=?', [f.pass.id]),
    ).toEqual({ n: 1 });
  });
});
