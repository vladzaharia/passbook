import { expect } from 'vitest';
import type { ScanManifest } from '../../../passkit/types.ts';
import { createApp } from '../../app.ts';
import { first, run } from '../../platform/db.ts';
import { sharingPolicyFixture } from '../passes/profile-policies-test-fixture.ts';
import { profileOwner } from '../people/profile-test-fixtures.ts';
import { prepareRelationshipRequests } from '../people/repo-requests.ts';
import { enrollTestProfile, linkBeneficiary } from '../people/service-relationships.ts';
import { occurrence } from './admission-units-test-fixture.ts';
import { guestTicketOptions, invitationStatus, inviteGuest } from './party-invites.ts';
import { confirmAdmission, previewAdmission } from './party-preselection.ts';
import { partyOptions } from './repo-party-options.ts';
import { key, ORIGIN } from './test-kit.ts';

export async function partyFixture(
  fromConsole = false,
  lists = false,
  protectedSponsor = false,
  protectedAskAt: 'when_added' | 'first_scan' = 'when_added',
  reentry = true,
  {
    included = 2,
    scan,
    guestInput,
  }: { included?: 0 | 1 | 2; scan?: ScanManifest; guestInput?: Record<string, unknown> } = {},
) {
  const { kit, db, event, entry, templateId, totals, pass, act } = await occurrence(
    3,
    3,
    true,
    reentry,
    scan,
  );
  const { ctx } = kit;
  const sessionId = ctx.ids.id();
  await run(
    db,
    `INSERT INTO scanning_sessions(id,org_id,mode,name,status,accepts,settings,time_zone,created_at,updated_at)
    SELECT ?,org_id,mode,name,'active',?,json_set(settings,'$.flow','choose'),time_zone,created_at,updated_at FROM scanners WHERE id=?`,
    [
      sessionId,
      JSON.stringify(lists ? { eventIds: [event.id], templateIds: [] } : { eventId: event.id }),
      entry.id,
    ],
  );
  await run(
    db,
    `INSERT INTO scanning_devices(scanner_id,session_id,org_id,mode,surface,effective_surface,overrides)
    SELECT id,?,org_id,mode,'phone','phone','{}' FROM scanners WHERE id=?`,
    [sessionId, entry.id],
  );
  const staff = await kit.staff('manager');
  expect(
    (await kit.post(entry.headers, '/staff', { staffId: staff.id, pin: staff.pin })).status,
  ).toBe(200);
  const admitMember = async (protectedPass = false, inputs: Record<string, unknown> = {}) => {
    const member = await profileOwner(ctx);
    const user = member.owner;
    await run(
      db,
      "INSERT INTO user_emails(email,user_id,verified_via,verified_at) VALUES (?,?,'oidc',?)",
      [user.primary_email, user.id, ctx.clock.now()],
    );
    const ticket = await kit.scanPass(templateId, inputs, {
      mode: 'test',
      holderEmail: user.primary_email,
    });
    if (protectedPass) {
      const policy = {
        ...sharingPolicyFixture,
        policyId: ctx.ids.id(),
        familyId: ctx.ids.id(),
        recipientId: ctx.ids.id(),
      };
      const terms = JSON.stringify(policy);
      await run(
        db,
        `INSERT INTO profile_sharing_policies(org_id,mode,policy_id,version,terms_json,approved_by,approved_at)
        VALUES (?,'test',?,1,?,?,?)`,
        [ticket.orgId, policy.policyId, terms, user.id, ctx.clock.now()],
      );
      await run(
        db,
        `INSERT INTO pass_profile_policies(id,org_id,mode,pass_id,release_id,policy_id,policy_version,
        family_id,action,required,ask_at,terms_json,created_at) VALUES (?,?,'test',?,?,?,1,?,'check_in',1,?,?,?)`,
        [
          ctx.ids.id(),
          ticket.orgId,
          ticket.id,
          ticket.releaseId,
          policy.policyId,
          policy.familyId,
          protectedAskAt,
          terms,
          ctx.clock.now(),
        ],
      );
    }
    await enrollTestProfile(ctx, member.principal, ticket.id, {
      expectedUserId: user.id,
      optIn: true,
    });
    await linkBeneficiary(
      ctx,
      member.principal,
      ticket.id,
      {
        mode: 'test',
        ownerGeneration: ticket.ownerGeneration,
        expectedUserId: user.id,
        beneficiarySlot: 'self',
      },
      prepareRelationshipRequests,
    );
    return { member, user, ticket };
  };
  const { member, user, ticket } = await admitMember(protectedSponsor);
  let allowance: string;
  if (fromConsole) {
    const app = createApp({ stores: kit.fake.stores, clock: kit.clock });
    const path = `${ORIGIN}/api/v1/scan-events/${event.id}/guest-allowances`;
    const headers = { ...kit.fake.admin({ mode: 'test' }), 'content-type': 'application/json' };
    const page = await app.request(path, { headers }, kit.env);
    expect(page.status, await page.clone().text()).toBe(200);
    const { eventRevision } = await page.json<{ eventRevision: number }>();
    const issued = await app.request(
      path,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          passId: ticket.id,
          ownerGeneration: ticket.ownerGeneration,
          included,
          eventRevision,
        }),
      },
      kit.env,
    );
    expect(issued.status, await issued.clone().text()).toBe(200);
    allowance = (await issued.json<{ id: string }>()).id;
  } else {
    const rule = ctx.ids.id();
    allowance = ctx.ids.id();
    await run(
      db,
      `INSERT INTO membership_admission_rules(id,org_id,mode,scope_id,sponsor_pass_id,visit_guest_max,period_guest_max)
    VALUES (?,?,'test',?,?,2,3)`,
      [rule, kit.org.id, event.id, ticket.id],
    );
    await run(
      db,
      `INSERT INTO membership_allowances(id,org_id,mode,scope_id,rule_id,period_ref,from_ms,until_ms,issued)
    VALUES (?,?,'test',?,?,'cycle',?,?,3)`,
      [allowance, kit.org.id, event.id, rule, ctx.clock.now() - 1000, ctx.clock.now() + 3600000],
    );
  }
  const selection = {
    scopeId: event.id,
    scannerId: entry.id,
    sessionId,
    passId: ticket.id,
    operationKey: key(),
    expectedUserId: user.id,
    role: 'member' as const,
    included,
    guestApprovals: [] as string[],
  };
  const options = await partyOptions(ctx, member.principal);
  expect(options).toMatchObject([
    {
      scopeId: event.id,
      sessionId,
      scannerId: entry.id,
      passId: ticket.id,
      maxGuests: 2,
      maxIncluded: fromConsole ? included : 2,
    },
  ]);
  const prepareGuest = async (slot: 1 | 2 = 1, afterIssue?: (passId: string) => Promise<void>) => {
    const { member: guest, ticket: paid, user: holder } = await admitMember(false, guestInput);
    const app = createApp({ stores: kit.fake.stores, clock: kit.clock });
    const path = `${ORIGIN}/api/v1/scan-events/${event.id}/guest-tickets`;
    const headers = { ...kit.fake.admin({ mode: 'test' }), 'content-type': 'application/json' };
    const list = await app.request(path, { headers }, kit.env);
    expect(list.status, await list.clone().text()).toBe(200);
    const { eventRevision } = await list.json<{ eventRevision: number }>();
    const issued = await app.request(
      path,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          passId: paid.id,
          ownerGeneration: paid.ownerGeneration,
          eventRevision,
        }),
      },
      kit.env,
    );
    expect(issued.status, await issued.clone().text()).toBe(200);
    const row = await first<{ id: string }>(
      db,
      'SELECT id FROM ticket_reservations WHERE scope_id=? AND pass_id=?',
      [event.id, paid.id],
    );
    if (!row) throw new Error('Missing Test guest ticket');
    const reservation = row.id;
    await afterIssue?.(paid.id);
    const { scopeId, scannerId, sessionId, operationKey } = selection;
    const invitation = await inviteGuest(ctx, member.principal, {
      scopeId,
      scannerId,
      sessionId,
      operationKey,
      passId: ticket.id,
      expectedUserId: user.id,
      slot,
    });
    const guestSelection = {
      code: invitation.code,
      role: 'guest' as const,
      scopeId,
      scannerId,
      sessionId,
      operationKey,
      passId: paid.id,
      expectedUserId: holder.id,
    };
    return { guest, paid, reservation, invitation, guestSelection };
  };
  const invite = async (slot: 1 | 2 = 1) => {
    const { guest, paid, reservation, invitation, guestSelection } = await prepareGuest(slot);
    const { scopeId, scannerId, sessionId, operationKey } = guestSelection;
    expect(await guestTicketOptions(ctx, member.principal, invitation.code)).toEqual([]);
    expect(await guestTicketOptions(ctx, guest.principal, invitation.code)).toMatchObject([
      { passId: paid.id, scopeId, scannerId, sessionId, operationKey },
    ]);
    expect(await invitationStatus(ctx, member.principal, invitation.id)).toEqual({
      status: 'waiting',
    });
    const guestPreview = await previewAdmission(ctx, guest.principal, guestSelection);
    const guestApproval = await confirmAdmission(ctx, guest.principal, {
      selection: guestSelection,
      digest: guestPreview.digest,
    });
    expect(await guestTicketOptions(ctx, guest.principal, invitation.code)).toEqual([]);
    expect(await invitationStatus(ctx, member.principal, invitation.id)).toEqual({
      status: 'approved',
      approvalId: guestApproval.id,
      expiresAt: guestApproval.expiresAt,
    });
    return { guest, guestApproval, paid, reservation, invitation, guestSelection };
  };
  if (included === 0) selection.guestApprovals.push((await invite()).guestApproval.id);
  const preview = await previewAdmission(ctx, member.principal, selection);
  const mixed = async () => {
    const guest = await invite();
    const mixedSelection = {
      ...selection,
      included: Math.min(included, 1),
      guestApprovals: [guest.guestApproval.id],
    };
    const result = await previewAdmission(ctx, member.principal, mixedSelection);
    const approval = await confirmAdmission(ctx, member.principal, {
      selection: mixedSelection,
      digest: result.digest,
    });
    return { ...guest, approval, result };
  };
  const confirm = () =>
    confirmAdmission(ctx, member.principal, { selection, digest: preview.digest });
  const redeem = (approvalId: string) =>
    kit.post(entry.headers, '/parties', {
      approvalId,
      idempotencyKey: selection.operationKey,
      input: { code: ticket.scanCode, method: 'camera' },
      actionId: 'check_in',
    });
  return {
    kit,
    templateId,
    db,
    event,
    entry,
    ctx,
    member,
    mixed,
    invite,
    prepareGuest,
    selection,
    allowance,
    preview,
    confirm,
    redeem,
    totals,
    pass,
    act,
  };
}
