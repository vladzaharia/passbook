import { PresentationIntentSchema } from '../../../shared/contracts/scan-credentials.ts';
import { first, run } from '../../platform/db.ts';
import { sha256Hex } from '../../platform/ids.ts';
import { tagRef } from '../nfc/tag-ref.ts';
import { fixture } from './profile-checks-test-fixtures.ts';
import { sunKeyset, sunTap } from './sun-test-fixtures.ts';

export async function protectedTap(terms: Record<string, unknown> = {}) {
  const f = await fixture(true, true, terms);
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
  const nextEvidence = async (counter: number) => ({
    kind: 'sun',
    tag: await sunTap(keyset, uid, counter),
  });
  return {
    ...f,
    nextEvidence,
    keyset,
    uid,
    operation,
    intent,
    evidence,
    reserve,
    post,
    counter,
    status,
    assignment,
  };
}
