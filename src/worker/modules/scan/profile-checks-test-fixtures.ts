import { expect } from 'vitest';
import { makeScanStaff } from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import { sharingPolicyFixture } from '../passes/profile-policies-test-fixture.ts';
import { decideProfileRequest, profileDecisionNotice } from '../people/decision.ts';
import { profileOwner } from '../people/profile-test-fixtures.ts';
import { prepareRelationshipRequests } from '../people/repo-requests.ts';
import { enrollTestProfile, linkBeneficiary } from '../people/service-relationships.ts';
import { key, setupScanKit } from './test-kit.ts';

export async function fixture(
  required: boolean,
  staffed = false,
  termsOverride: Record<string, unknown> = {},
  existingOwner?: Awaited<ReturnType<typeof profileOwner>>,
  options?: Parameters<typeof setupScanKit>[0] & {
    withRental?: boolean;
    repeatCheckIn?: boolean;
    askAt?: 'when_added' | 'first_scan';
  },
) {
  const { withRental, askAt, repeatCheckIn, ...args } = options ?? {};
  const kit = await setupScanKit(args);
  const rental = {
    id: 'take',
    label: 'Rent',
    kind: 'take',
    input: 'balance',
    amount: 1,
    repeat: 'always',
  } as const;
  const { ctx } = kit;
  const db = ctx.env.DB;
  const tpl = await kit.scanTemplate('Test day pass', {
    actions: [
      {
        id: 'check_in',
        label: 'Check in',
        kind: 'check_in',
        ...(repeatCheckIn ? { repeat: 'always' as const } : {}),
      },
      ...(withRental ? [rental] : []),
    ],
  });
  const owner = existingOwner ?? (await profileOwner(ctx));
  if (!existingOwner)
    await run(
      db,
      "INSERT INTO user_emails(email,user_id,verified_via,verified_at) VALUES (?,?,'oidc',?)",
      [owner.owner.primary_email, owner.owner.id, ctx.clock.now()],
    );
  const pass = await kit.scanPass(tpl, withRental ? { balance: 3 } : {}, {
    mode: 'test',
    holderEmail: owner.owner.primary_email,
  });
  const policy = {
    ...sharingPolicyFixture,
    ...termsOverride,
    policyId: ctx.ids.id(),
    familyId: ctx.ids.id(),
    recipientId: ctx.ids.id(),
  };
  const terms = JSON.stringify(policy);
  await run(
    db,
    `INSERT INTO profile_sharing_policies(org_id,mode,policy_id,version,terms_json,approved_by,approved_at)
    VALUES (?,'test',?,1,?,?,?)`,
    [pass.orgId, policy.policyId, terms, owner.owner.id, ctx.clock.now()],
  );
  await run(
    db,
    `INSERT INTO pass_profile_policies(id,org_id,mode,pass_id,release_id,policy_id,policy_version,
    family_id,action,required,ask_at,terms_json,created_at) VALUES (?,?,'test',?,?,?,1,?,'check_in',?,?,?,?)`,
    [
      ctx.ids.id(),
      pass.orgId,
      pass.id,
      pass.releaseId,
      policy.policyId,
      policy.familyId,
      required,
      askAt ?? (policy.purpose === 'visit_receipt' ? 'first_scan' : 'when_added'),
      terms,
      ctx.clock.now(),
    ],
  );
  await enrollTestProfile(ctx, owner.principal, pass.id, {
    expectedUserId: owner.owner.id,
    optIn: true,
  });
  const linked = await linkBeneficiary(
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
  if (!request) throw new Error('Missing request');
  const sessionId = ctx.ids.id();
  let staffNumber = 0;
  const device = async (siteId = sessionId) => {
    const scanner = await kit.scanner({
      templateIds: [tpl],
      mode: 'test',
      ...(staffed ? { settings: { staffSignIn: true } } : {}),
    });
    if (!(await first(db, 'SELECT id FROM scanning_sessions WHERE id=?', [siteId])))
      await run(
        db,
        `INSERT INTO scanning_sessions(id,org_id,mode,name,status,accepts,settings,time_zone,created_at,updated_at)
        SELECT ?,org_id,mode,name,'active',?,settings,time_zone,created_at,updated_at FROM scanners WHERE id=?`,
        [siteId, JSON.stringify({ templateIds: [tpl] }), scanner.id],
      );
    await run(
      db,
      `INSERT INTO scanning_devices(scanner_id,session_id,org_id,mode,surface,effective_surface,overrides)
      SELECT id,?,org_id,mode,'phone','phone','{}' FROM scanners WHERE id=?`,
      [siteId, scanner.id],
    );
    if (staffed) {
      const staff = await makeScanStaff(kit.fx, {
        orgId: kit.org.id,
        role: 'manager',
        pin: String(467258 + staffNumber++),
      });
      const signIn = await kit.post(scanner.headers, '/staff', {
        staffId: staff.id,
        pin: staff.pin,
      });
      expect(signIn.status).toBe(200);
    }
    return scanner;
  };
  const scanner = await device();
  const input = { code: await kit.codeOf(pass.id), method: 'camera' };
  const body = { idempotencyKey: key(), input, actionId: 'check_in' };
  const preflight = (headers = scanner.headers, request: object = body) =>
    kit.post(headers, '/profile-checks', request);
  const decide = async (operation: 'accept' | 'decline' | 'withdraw') => {
    const notice = await profileDecisionNotice(ctx, owner.principal, request.id);
    await decideProfileRequest(
      ctx,
      owner.principal,
      request.id,
      { operation, expectedRevision: notice.revision, noticeDigest: notice.noticeDigest },
      key(),
    );
  };
  return {
    ctx,
    kit,
    db,
    tpl,
    pass,
    owner,
    linked,
    request,
    device,
    sessionId,
    scanner,
    body,
    preflight,
    decide,
  };
}
