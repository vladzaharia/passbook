import { expect } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { createJobContext } from '../../platform/service-context.ts';
import { fixture } from '../scan/profile-checks-test-fixtures.ts';
import { key } from '../scan/test-kit.ts';
import { handleProfileFirstUse } from './jobs.ts';
import { profileHttp } from './profile-test-fixtures.ts';
import { prepareRelationshipRequests } from './repo-requests.ts';
import { linkBeneficiary } from './service-relationships.ts';

export async function setupReceipt(askAt: 'first_scan' | 'when_added' = 'first_scan') {
  const f = await fixture(
    false,
    false,
    {
      purpose: 'visit_receipt',
      audienceId: 'beneficiary',
      audience: 'Beneficiary',
      channel: 'email_delivery',
      outputs: ['email'],
      assurance: 'endpoint',
      allowedAskAt: [askAt],
      allowedRequired: [false],
    },
    undefined,
    { askAt },
  );
  const { kit, scanner, body, pass, db, request } = f;
  const job = createJobContext(kit.env, 'profile.first_use', { clock: kit.clock });
  const deliver = () =>
    handleProfileFirstUse({ kind: 'profile.first_use', orgId: pass.orgId, passId: pass.id }, job);
  const scan = async (headers = scanner.headers, operation = key(), clientTs = kit.clock.now()) => {
    const r = await kit.post(headers, '/actions', {
      ...body,
      idempotencyKey: operation,
      clientTs,
    });
    expect(r.status).toBe(200);
    return r.json<{
      scanId: string;
      kind: string;
      receiptOffer?: true;
      receiptLocator?: string;
      replay: boolean;
    }>();
  };
  const offer = () =>
    first(db, 'SELECT scan_id,decision_id FROM profile_first_uses WHERE request_id=?', [
      request.id,
    ]);
  const receipt = () =>
    first(db, 'SELECT scan_id,status FROM profile_deliveries WHERE request_id=?', [request.id]);
  const { app, url } = await profileHttp(f.ctx);
  const preview = (locator: string | undefined, headers = f.owner.headers) =>
    app.request(
      `${url}/sharing/receipt/preview`,
      {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ locator }),
      },
      kit.env,
    );
  return { ...f, deliver, scan, offer, receipt, job, preview };
}

export async function secondReceipt(f: Awaited<ReturnType<typeof setupReceipt>>) {
  const { ctx, db, kit, owner, scanner, tpl } = f;
  const pass = await kit.scanPass(
    tpl,
    {},
    { mode: 'test', holderEmail: owner.owner.primary_email },
  );
  await run(
    db,
    `INSERT INTO pass_profile_policies(id,org_id,mode,pass_id,release_id,policy_id,policy_version,
      family_id,action,required,ask_at,terms_json,created_at)
     SELECT ?,org_id,mode,?,release_id,policy_id,policy_version,family_id,action,required,ask_at,terms_json,?
     FROM pass_profile_policies WHERE pass_id=?`,
    [ctx.ids.id(), pass.id, ctx.clock.now(), f.pass.id],
  );
  await linkBeneficiary(
    ctx,
    owner.principal,
    pass.id,
    {
      mode: 'test',
      ownerGeneration: pass.ownerGeneration,
      expectedUserId: owner.owner.id,
      beneficiarySlot: 'self',
    },
    prepareRelationshipRequests,
  );
  const request = await first<{ id: string }>(
    db,
    'SELECT id FROM profile_requests WHERE pass_id=?',
    [pass.id],
  );
  if (!request) throw new Error('Missing second request');
  const response = await kit.post(scanner.headers, '/actions', {
    ...f.body,
    input: { method: 'camera', code: await kit.codeOf(pass.id) },
    idempotencyKey: key(),
    clientTs: ctx.clock.now(),
  });
  expect(response.status).toBe(200);
  const { receiptLocator } = await response.json<{ receiptLocator: string }>();
  return { request, pass, receiptLocator };
}
