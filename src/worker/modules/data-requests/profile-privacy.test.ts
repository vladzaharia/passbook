import { describe, expect, it, vi } from 'vitest';
import { makeOrg, makeUser } from '../../../../test/helpers/index.ts';
import { STEP_UP_SECONDS } from '../../../shared/sign-in.ts';
import { createApp } from '../../app.ts';
import { denyAllStores } from '../../platform/auth.ts';
import { first, run } from '../../platform/db.ts';
import { createJobContext } from '../../platform/service-context.ts';
import { createSession, createSessionStore, resolveSession } from '../auth/sessions.ts';
import { setupKit } from '../passes/pass-test-fixtures.ts';
import { sharingPolicyFixture } from '../passes/profile-policies-test-fixture.ts';
import { decideProfileRequest, profileDecisionNotice } from '../people/decision.ts';
import * as fields from '../people/fields.ts';
import { beginPortrait, sweepPortraits } from '../people/media.ts';
import { profileOwner } from '../people/profile-test-fixtures.ts';
import { prepareRelationshipRequests } from '../people/repo-requests.ts';
import * as retention from '../people/repo-retention.ts';
import { expireHistory, HISTORY_MS } from '../people/repo-retention.ts';
import { myNameHistory, myProfile, myProfileActivity, saveProfile } from '../people/service.ts';
import { enrollTestProfile, linkBeneficiary } from '../people/service-relationships.ts';
import { exportProfile, profilePrivacy, updateProfilePrivacy } from './service-profile.ts';

async function fixture() {
  const kit = await setupKit();
  const { ctx } = kit;
  const account = await profileOwner(ctx);
  const { principal, owner } = account;
  const app = createApp({
    clock: ctx.clock,
    stores: { ...denyAllStores, sessions: createSessionStore(ctx.env, ctx.clock) },
  });
  const url = 'https://wallet.test/api/v1/me/data-requests/profile';
  const get = (path = '', headers: Record<string, string> = account.headers) =>
    app.request(url + path, { headers }, ctx.env);
  const change = (
    status: 'suspended' | 'erased',
    etag: string,
    headers: Record<string, string> = account.headers,
  ) =>
    app.request(
      url,
      {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json', 'if-match': etag },
        body: JSON.stringify({ expectedUserId: owner.id, status }),
      },
      ctx.env,
    );
  return { kit, ctx, account, principal, owner, get, change };
}

async function approvedShare(f: Awaited<ReturnType<typeof fixture>>) {
  const { ctx, principal, owner, kit } = f;
  await run(
    ctx.env.DB,
    "INSERT INTO user_emails(email,user_id,verified_via,verified_at) VALUES (?,?,'oidc',?)",
    [owner.primary_email, owner.id, ctx.clock.now()],
  );
  const pass = await kit.pass({ mode: 'test', holderEmail: owner.primary_email });
  await enrollTestProfile(ctx, principal, pass.id, { expectedUserId: owner.id, optIn: true });
  const policy = {
    ...sharingPolicyFixture,
    policyId: ctx.ids.id(),
    familyId: ctx.ids.id(),
    recipientId: ctx.ids.id(),
  };
  const terms = JSON.stringify(policy);
  await run(
    ctx.env.DB,
    `INSERT INTO profile_sharing_policies(org_id,mode,policy_id,version,terms_json,approved_by,approved_at)
    VALUES (?,'test',?,1,?,?,?)`,
    [pass.orgId, policy.policyId, terms, owner.id, ctx.clock.now()],
  );
  await run(
    ctx.env.DB,
    `INSERT INTO pass_profile_policies(id,org_id,mode,pass_id,release_id,policy_id,
    policy_version,family_id,action,required,ask_at,terms_json,created_at)
    VALUES (?,?,'test',?,?,?,1,?,'check_in',0,'when_added',?,?)`,
    [
      ctx.ids.id(),
      pass.orgId,
      pass.id,
      pass.releaseId,
      policy.policyId,
      policy.familyId,
      terms,
      ctx.clock.now(),
    ],
  );
  await linkBeneficiary(
    ctx,
    principal,
    pass.id,
    {
      mode: 'test',
      ownerGeneration: pass.ownerGeneration,
      expectedUserId: owner.id,
      beneficiarySlot: 'self',
    },
    prepareRelationshipRequests,
  );
  const row = await first<{ id: string }>(
    ctx.env.DB,
    'SELECT id FROM profile_requests WHERE pass_id=?',
    [pass.id],
  );
  if (!row) throw new Error('Missing request.');
  const notice = await profileDecisionNotice(ctx, principal, row.id);
  await decideProfileRequest(
    ctx,
    principal,
    row.id,
    {
      operation: 'accept',
      expectedRevision: notice.revision,
      noticeDigest: notice.noticeDigest,
    },
    'private-receipt',
  );
  return row.id;
}

describe('personal profile privacy', () => {
  it('serves a private owner export and rejects a stale or different account', async () => {
    const f = await fixture();
    const initial = await myProfile(f.ctx, f.principal);
    const written = await saveProfile(f.ctx, f.principal, {
      ifMatch: initial.etag,
      key: 'first',
      body: { preferredName: 'Private member' },
    });
    const response = await f.get('/export');
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('no-store');
    const result = await response.json<{ profile: { fields: { preferredName: string } } }>();
    expect(result.profile.fields.preferredName).toBe('Private member');
    expect((await f.change('erased', initial.etag)).status).toBe(412);
    const other = await profileOwner(f.ctx);
    expect((await f.change('erased', written.etag, other.headers)).status).toBe(403);
    expect((await f.get('/export', await f.account.login('magic_link'))).status).toBe(403);
    expect((await f.get('/export', await f.account.login('oidc', 'app'))).status).toBe(403);
    expect(
      (
        await f.get(
          '/export',
          await f.account.login('oidc', 'web', f.ctx.clock.now() - (STEP_UP_SECONDS + 1) * 1000),
        )
      ).status,
    ).toBe(403);
  });

  it('discards an in-flight export if the sharing state changes without a global profile edit', async () => {
    const f = await fixture();
    const request = await approvedShare(f);
    const read = retention.sharingIndex;
    const spy = vi.spyOn(retention, 'sharingIndex').mockImplementationOnce(async (...args) => {
      const list = await read(...args);
      const notice = await profileDecisionNotice(f.ctx, f.principal, request);
      await decideProfileRequest(
        f.ctx,
        f.principal,
        request,
        {
          operation: 'withdraw',
          expectedRevision: notice.revision,
          noticeDigest: notice.noticeDigest,
        },
        'withdraw-during-export',
      );
      return list;
    });
    try {
      await expect(exportProfile(f.ctx, f.principal)).rejects.toMatchObject({ status: 412 });
      expect((await exportProfile(f.ctx, f.principal)).sharing).toMatchObject([
        { state: 'withdrawn' },
      ]);
    } finally {
      spy.mockRestore();
    }
  });

  it('discards a decrypted field when the owner closes their profile before the read returns', async () => {
    const f = await fixture();
    const initial = await myProfile(f.ctx, f.principal);
    const written = await saveProfile(f.ctx, f.principal, {
      ifMatch: initial.etag,
      key: 'before-erasure',
      body: { preferredName: 'Private member' },
    });
    const load = fields.myDetails;
    const spy = vi.spyOn(fields, 'myDetails').mockImplementationOnce(async (...args) => {
      const value = await load(...args);
      await updateProfilePrivacy(
        f.ctx,
        f.principal,
        {
          expectedUserId: f.owner.id,
          status: 'erased',
        },
        written.etag,
      );
      return value;
    });
    try {
      await expect(myProfile(f.ctx, f.principal)).rejects.toMatchObject({ status: 403 });
      await expect(myNameHistory(f.ctx, f.principal, 'preferred_name')).rejects.toMatchObject({
        status: 403,
      });
      await expect(
        saveProfile(f.ctx, f.principal, {
          ifMatch: initial.etag,
          key: 'before-erasure',
          body: { preferredName: 'Private member' },
        }),
      ).rejects.toMatchObject({ status: 403 });
    } finally {
      spy.mockRestore();
    }
  });

  it('closes approved requests and upload leases before a suspended profile can be erased', async () => {
    const f = await fixture();
    const { ctx, principal } = f;
    const request = await approvedShare(f);
    const initial = await myProfile(ctx, principal);
    const { etag } = await saveProfile(ctx, principal, {
      ifMatch: initial.etag,
      key: 'a',
      body: { preferredName: 'Owner' },
    });
    const lease = await beginPortrait(ctx, principal, etag);
    const suspended = await f.change('suspended', etag);
    expect(suspended.status, await suspended.clone().text()).toBe(200);
    const current = await suspended.json<{ etag: string }>();
    await expect(myProfile(ctx, principal)).rejects.toMatchObject({ status: 403 });
    await expect(exportProfile(ctx, principal)).rejects.toMatchObject({ status: 403 });
    expect(
      await first(ctx.env.DB, 'SELECT state FROM profile_requests WHERE id=?', [request]),
    ).toEqual({ state: 'withdrawn' });
    expect(
      await first(ctx.env.DB, 'SELECT state FROM person_media WHERE id=?', [lease.id]),
    ).toEqual({ state: 'superseded' });
    await expect(profileDecisionNotice(ctx, principal, request)).rejects.toMatchObject({
      status: 404,
    });
    expect((await f.change('erased', current.etag)).status).toBe(200);
    expect((await f.change('erased', current.etag)).status).toBe(200);
    expect((await f.change('suspended', current.etag)).status).toBe(412);
    expect(
      await first(
        ctx.env.DB,
        'SELECT count(*) AS n FROM person_fields f JOIN people p ON p.id=f.person_id WHERE p.user_id=?',
        [f.owner.id],
      ),
    ).toEqual({ n: 0 });
    expect(
      await first(ctx.env.DB, 'SELECT count(*) AS n FROM person_media WHERE id=?', [lease.id]),
    ).toEqual({ n: 0 });
    const later = { ...ctx, clock: { now: () => lease.expiresAt } };
    await sweepPortraits(later);
    await sweepPortraits(later);
    expect((await profilePrivacy(ctx, principal)).status).toBe('erased');
  });

  it.each(['suspended', 'erased'] as const)(
    'denies new Test enrollment in another organization after %s',
    async (status) => {
      const f = await fixture();
      await approvedShare(f);
      const { ctx, principal, owner, kit } = f;
      const org = await makeOrg(kit.fx);
      const pass = await kit.pass({
        mode: 'test',
        orgId: org.id,
        holderEmail: owner.primary_email,
      });
      const { etag } = await profilePrivacy(ctx, principal);
      await updateProfilePrivacy(ctx, principal, { expectedUserId: owner.id, status }, etag);
      await expect(
        enrollTestProfile(ctx, principal, pass.id, { expectedUserId: owner.id, optIn: true }),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        run(
          ctx.env.DB,
          `INSERT INTO test_people(id,org_id,mode,user_id,opted_in_at)
      VALUES (?,?,'test',?,?)`,
          [ctx.ids.id(), org.id, owner.id, ctx.clock.now()],
        ),
      ).rejects.toThrow();
      await expect(
        run(
          ctx.env.DB,
          `UPDATE test_people SET status='active',recovery_epoch=recovery_epoch+1
      WHERE user_id=?`,
          [owner.id],
        ),
      ).rejects.toThrow();
      expect(
        await first(ctx.env.DB, 'SELECT id FROM test_people WHERE user_id=? AND org_id=?', [
          owner.id,
          org.id,
        ]),
      ).toBeNull();
    },
  );

  it('allows a Test-only enrollment when no personal profile exists', async () => {
    const kit = await setupKit();
    const { ctx } = kit;
    // Model an existing user whose personal anchor has not been reconciled yet.
    const owner = await makeUser(kit.fx);
    await run(
      ctx.env.DB,
      "INSERT INTO auth_identities(provider,subject,user_id,created_at) VALUES ('pocketid',?,?,?)",
      [owner.id, owner.id, ctx.clock.now()],
    );
    const session = await createSession(ctx, {
      userId: owner.id,
      roles: ['user'],
      amr: 'oidc',
      client: 'web',
      authTime: ctx.clock.now(),
      ipPrefix: null,
      userAgent: null,
    });
    const principal = await resolveSession(ctx.env, ctx.clock, session.cookieValue);
    if (!principal) throw new Error('Missing personal browser session.');
    expect(await first(ctx.env.DB, 'SELECT id FROM people WHERE user_id=?', [owner.id])).toBeNull();
    const pass = await kit.pass({ mode: 'test', holderEmail: owner.primaryEmail });
    expect(
      await enrollTestProfile(ctx, principal, pass.id, { expectedUserId: owner.id, optIn: true }),
    ).toEqual({ ok: true });
  });

  it('bounds the two owner history reads, then deletes expired copies while retaining the head', async () => {
    const { ctx, principal } = await fixture();
    let { etag } = await myProfile(ctx, principal);
    for (let n = 1; n <= 8; n++) {
      ({ etag } = await saveProfile(ctx, principal, {
        ifMatch: etag,
        key: `save-${n}`,
        body: { preferredName: `Name ${n}` },
      }));
    }
    expect(
      (await myNameHistory(ctx, principal, 'preferred_name')).items.map((row) => row.revision),
    ).toEqual([8, 7, 6, 5, 4, 3]);
    expect((await myProfileActivity(ctx, principal, { limit: 20 })).items).toHaveLength(6);
    await expireHistory(
      createJobContext(ctx.env, 'cron', { clock: { now: () => ctx.clock.now() } }),
    );
    await expireHistory(
      createJobContext(ctx.env, 'cron', { clock: { now: () => ctx.clock.now() + HISTORY_MS } }),
    );
    expect(
      (await myNameHistory(ctx, principal, 'preferred_name')).items.map((row) => row.revision),
    ).toEqual([8]);
    expect((await myProfile(ctx, principal)).fields.preferredName).toBe('Name 8');
    await updateProfilePrivacy(
      ctx,
      principal,
      { expectedUserId: principal.userId, status: 'erased' },
      etag,
    );
  });
});
