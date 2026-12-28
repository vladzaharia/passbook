import { expect } from 'vitest';
import { fakeRateLimiter } from '../../../../test/helpers/fakes.ts';
import { first, run } from '../../platform/db.ts';
import { sha256Hex } from '../../platform/ids.ts';
import { tagRef } from '../nfc/tag-ref.ts';
import type { fixture } from '../scan/profile-checks-test-fixtures.ts';
import { key } from '../scan/test-kit.ts';
import { authorizeDeskHandoff, previewDeskHandoff } from './desk-proof.ts';

export const policy = { cardOnly: { maxDurationSeconds: 600, notAfter: 4102444800000 } };
export const uid = '04AABBCCDDEE01';
export const values = { full_name: 'Sample A' };

export async function assign(f: Awaited<ReturnType<typeof fixture>>, uid: string) {
  const { ctx, db, pass } = f;
  const orgId = pass.orgId;
  const { ref, hint } = await tagRef(ctx.env, orgId, 'test', uid);
  const now = ctx.clock.now();
  const tagId = ctx.ids.id(),
    lot = ctx.ids.id(),
    carrier = ctx.ids.id();
  const credential = ctx.ids.id(),
    handoff = ctx.ids.id(),
    assignment = ctx.ids.id();
  await run(
    db,
    `INSERT INTO nfc_tags(id,org_id,mode,tag_ref,system,hint,created_at)
    VALUES(?,?,'test',?,'uid',?,?)`,
    [tagId, orgId, ref, hint, now],
  );
  await run(
    db,
    `INSERT INTO carriers(id,org_id,mode,lot_id,inventory_ref,profile,custody_state,created_at)
    VALUES(?,?,'test',?,?,'basic','commissioned',?)`,
    [carrier, orgId, lot, ref, now],
  );
  await run(
    db,
    `INSERT INTO carrier_environments(id,org_id,mode,carrier_id,slot,system,tag_id,state)
    VALUES(?,?,'test',?,1,'uid',?,'commissioned')`,
    [credential, orgId, carrier, tagId],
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

  return assignment;
}

export async function desk(f: Awaited<ReturnType<typeof fixture>>) {
  const { ctx, db, owner, request, scanner, kit, pass } = f;
  ctx.env.RL_REFRESH = fakeRateLimiter({ limit: 8 });
  const post = (path: string, input: object) =>
    kit.post(scanner.headers, `/profile-desk/${path}`, input);
  const permission = await first<{ staff_id: string }>(
    db,
    'SELECT staff_id FROM scanners WHERE id=?',
    [scanner.id],
  );
  if (!permission) throw new Error('Missing manager');
  await run(
    db,
    `INSERT OR IGNORE INTO profile_desk_permissions(org_id,mode,staff_id,may_open,may_reset,may_skip,may_card,revision)
    VALUES (?,'test',?,1,0,0,1,1)`,
    [pass.orgId, permission.staff_id],
  );
  const operation = { admissionOperationKey: key(), actionId: 'check_in' };
  const challenge = await post('challenge', {
    ...operation,
    selectedPassId: pass.id,
    idempotencyKey: key(),
  });
  expect(challenge.status, JSON.stringify(await challenge.clone().json())).toBe(200);
  const { locator, challengeId } = (await challenge.json()) as {
    locator: string;
    challengeId: string;
  };
  const preview = await previewDeskHandoff(ctx, owner.principal, request.id, locator);
  await authorizeDeskHandoff(ctx, owner.principal, request.id, {
    locator,
    challengeId,
    expectedRevision: preview.requestRevision,
    noticeDigest: preview.noticeDigest,
  });
  const open = await post('open', { challengeId, idempotencyKey: key() });
  expect(open.status, JSON.stringify(await open.clone().json())).toBe(200);
  const receipt = (await open.json()) as {
    caseId: string;
    presentationId: string;
    revision: number;
    choices: string[];
  };
  const input = {
    caseId: receipt.caseId,
    presentationId: receipt.presentationId,
    expectedRevision: receipt.revision,
    idempotencyKey: key(),
    evidence: { kind: 'basic', uid },
  };
  const card = (path: string, body: object) => post(`card-only/${path}`, body);
  const previewCard = async (body: object = input) => {
    const res = await card('preview', body);
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(200);
    expect(res.headers.get('cache-control')).toContain('no-store');
    return (await res.json()) as { presentation: string; existing: boolean };
  };
  const save = async () => {
    const notice = await previewCard();
    expect(notice.existing).toBe(false);
    const response = await card('save', {
      ...input,
      presentation: notice.presentation,
      values,
      volunteered: true,
    });
    expect(response.status, JSON.stringify(await response.clone().json())).toBe(200);
    return (await response.json()) as { continuation: string };
  };
  const act = (continuation: string, operationKey = operation.admissionOperationKey) =>
    kit.post(scanner.headers, '/actions', {
      input: { method: 'manual', passId: pass.id },
      actionId: operation.actionId,
      idempotencyKey: operationKey,
      clientTs: kit.clock.now(),
      continuation,
    });
  return { receipt, input, card, previewCard, save, act };
}
