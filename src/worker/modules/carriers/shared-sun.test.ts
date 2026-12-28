import { describe, expect, it } from 'vitest';
import { makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import { createUser } from '../auth/account-claims.ts';
import { resolveSession } from '../auth/sessions.ts';
import { recogniseTag } from '../nfc/systems/registry.ts';
import { verifySunTap } from '../nfc/systems/sun.ts';
import { tagFixture } from '../nfc/tags-test-fixtures.ts';
import { prepareRelationshipRequests } from '../people/repo-requests.ts';
import { enrollTestProfile, linkBeneficiary } from '../people/service-relationships.ts';
import {
  addSharedHandle,
  assignSharedStock,
  importSharedStock,
  loseSharedStock,
  removeSharedHandle,
  sharedPass,
} from './shared-sun.ts';

const input = { issuer: 'passbook-test', slug: 'pb-inventory', digest: 'a'.repeat(64) };

async function fixture() {
  const { kit, org } = await tagFixture({ releases: true });
  const { ctx } = kit;
  const account = async (admin = false) => {
    const user = admin
      ? await makeUser(kit.fx)
      : await createUser(ctx, `${ctx.ids.id()}@example.test`, null);
    const email = 'primary_email' in user ? user.primary_email : user.primaryEmail;
    if (!admin)
      await run(
        ctx.env.DB,
        "INSERT INTO user_emails(email,user_id,verified_via,verified_at) VALUES (?,?,'oidc',?)",
        [email, user.id, ctx.clock.now()],
      );
    const token = await makeSession(kit.fx, {
      userId: user.id,
      roles: admin ? ['admin', 'user'] : ['user'],
      amr: 'oidc',
      authTime: ctx.clock.now(),
    });
    const session = await resolveSession(ctx.env, kit.clock, token.cookieValue);
    if (!session) throw new Error('Missing login');
    return { session, user, email };
  };
  const admin = (await account(true)).session;
  const holder = await account();
  const join = async (owner: typeof holder) => {
    const tenant = await org();
    const operator = await tenant.authority('test');
    const reader = { ...operator, capability: 'passes:read' as const };
    const pass = await kit.pass({
      orgId: tenant.org.id,
      mode: 'test',
      holderEmail: owner.email,
    });
    const expectedUserId = owner.user.id;
    await enrollTestProfile(ctx, owner.session, pass.id, { expectedUserId, optIn: true });
    const linked = await linkBeneficiary(
      ctx,
      owner.session,
      pass.id,
      {
        expectedUserId,
        mode: 'test',
        ownerGeneration: pass.ownerGeneration,
        beneficiarySlot: 'self',
      },
      prepareRelationshipRequests,
    );
    return { pass, linked, operator, reader };
  };
  return { ctx, admin, holder, account, join };
}

describe('private Test physical issuer', () => {
  it('isolates independent tenant handles and ends only the named link until physical loss', async () => {
    const { ctx, admin, holder, join, account } = await fixture();
    const { mediaId } = await importSharedStock(ctx, admin, input);
    const { assignmentId } = await assignSharedStock(ctx, admin, holder.session, mediaId);
    const a = await join(holder);
    const b = await join(holder);
    const other = await account();
    const unrelated = await join(other);
    await expect(
      addSharedHandle(ctx, admin, other.session, assignmentId, unrelated.linked.relationshipId),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      addSharedHandle(ctx, admin, holder.session, assignmentId, unrelated.linked.relationshipId),
    ).rejects.toMatchObject({ status: 404 });
    const firstLink = await addSharedHandle(
      ctx,
      admin,
      holder.session,
      assignmentId,
      a.linked.relationshipId,
    );
    const secondLink = await addSharedHandle(
      ctx,
      admin,
      holder.session,
      assignmentId,
      b.linked.relationshipId,
    );
    expect(firstLink.handle).not.toBe(secondLink.handle);
    const aView = await sharedPass(ctx, a.reader, firstLink.handle);
    const bView = await sharedPass(ctx, b.reader, secondLink.handle);
    expect(aView).toEqual({ passId: a.pass.id, subjectId: expect.any(String) });
    expect(bView).toEqual({ passId: b.pass.id, subjectId: expect.any(String) });
    expect(aView?.subjectId).not.toEqual(bView?.subjectId);
    expect(await sharedPass(ctx, a.reader, secondLink.handle)).toBeNull();
    expect(await sharedPass(ctx, b.reader, firstLink.handle)).toBeNull();
    await expect(removeSharedHandle(ctx, a.operator, secondLink.handle)).rejects.toMatchObject({
      status: 404,
    });
    await removeSharedHandle(ctx, a.operator, firstLink.handle);
    expect(await sharedPass(ctx, a.reader, firstLink.handle)).toBeNull();
    expect(await sharedPass(ctx, b.reader, secondLink.handle)).toEqual(bView);
    const replacement = await addSharedHandle(
      ctx,
      admin,
      holder.session,
      assignmentId,
      a.linked.relationshipId,
    );
    await loseSharedStock(ctx, admin, mediaId);
    expect(await sharedPass(ctx, a.reader, replacement.handle)).toBeNull();
    expect(await sharedPass(ctx, b.reader, secondLink.handle)).toBeNull();
    expect(
      await first(
        ctx.env.DB,
        'SELECT count(*) AS n FROM shared_sun_assignments WHERE media_id = ?',
        [mediaId],
      ),
    ).toEqual({ n: 1 });
  });

  it('rejects tenant and Live imports and keeps the shared slug out of both tenant key lookup and UID fallback', async () => {
    const { ctx, admin, holder } = await fixture();
    const stock = { ...input, slug: 'pb-second', digest: 'b'.repeat(64) };
    await expect(importSharedStock(ctx, holder.session, stock)).rejects.toMatchObject({
      status: 403,
    });
    await expect(importSharedStock(ctx, admin, { ...stock, issuer: 'live' })).rejects.toMatchObject(
      { status: 403 },
    );
    await expect(
      importSharedStock(ctx, admin, { ...stock, slug: 'abcd1234' }),
    ).rejects.toMatchObject({ status: 403 });
    const { mediaId } = await importSharedStock(ctx, admin, stock);
    await expect(
      importSharedStock(ctx, admin, { ...stock, slug: 'pb-other' }),
    ).rejects.toMatchObject({ status: 409 });
    await assignSharedStock(ctx, admin, holder.session, mediaId);
    await expect(assignSharedStock(ctx, admin, holder.session, mediaId)).rejects.toMatchObject({
      status: 409,
    });
    const host = new URL(ctx.env.PUBLIC_BASE_URL).host;
    const read = {
      tech: 'isodep' as const,
      source: 'native' as const,
      uid: '04000000000000',
      ndef: {
        type: 'U' as const,
        value: `https://${host}/t/${stock.slug}?p=${'a'.repeat(32)}&m=${'b'.repeat(16)}`,
      },
    };
    expect(recogniseTag(read, ctx.env)).toEqual({ system: 'sun' });
    expect(await verifySunTap(ctx, ctx.ids.id(), 'test', read)).toEqual({
      ok: false,
      code: 'TAG_SUN_KEYSET',
      reason: 'tag_invalid',
    });
  });
});
