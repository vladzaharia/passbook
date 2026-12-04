import { beforeAll, describe, expect, it } from 'vitest';
import { grantedBatch } from '../../platform/authority.ts';
import { run } from '../../platform/db.ts';
import type { Pass } from '../passes/repo-map.ts';
import { type BadgeCommit, type BadgeCommitted, badgeCommitGrant } from './badge-commit.ts';
import { nextUid, type ResolveKit, resolveKit, tagRead } from './badge-resolve-test-fixtures.ts';
import { adminGrant } from './repo-admin-grant.ts';
import { enrolledSunTag, sunKeyset, sunTap } from './sun-test-fixtures.ts';
import { TABLES } from './tags-bind.ts';
import { codeOf } from './test-kit.ts';

let bk: ResolveKit;
beforeAll(async () => {
  bk = await resolveKit();
});

/** Commits through the one entry point under an admin grant, as BL5 will under its own. */
async function commitOf(commit: BadgeCommit): Promise<BadgeCommitted> {
  const authority = await bk.authorityIn('live');
  const done = badgeCommitGrant(
    commit,
    (checks) =>
      adminGrant(
        bk.kit.ctx,
        'org_mode.scan.badge.link',
        bk.adminId,
        authority,
        bk.kit.org.id,
        checks,
        undefined,
        undefined,
        TABLES,
      ),
    bk.kit.clock.now(),
  );
  await grantedBatch(bk.db, [done.g]);
  return done;
}

async function resolved(read: unknown) {
  const result = await bk.resolve(read, {}, { ...bk.ON, configRevision: await bk.revision() });
  if (!result.ok) throw new Error(`Expected a badge, got ${result.cause}.`);
  return result;
}

async function secureTag(pass: Pass) {
  const ks = await sunKeyset(bk.kit, bk.kit.org.id);
  const uid = nextUid('04c3');
  await enrolledSunTag(bk.kit, ks, uid, pass, 5);
  return { ks, uid };
}

describe('the commit', () => {
  it('carries the link, staff epoch, generations, policy revision and binding', async () => {
    const { pass, staffId } = await bk.linked();
    expect(await bk.resolve(codeOf(pass))).toMatchObject({
      ok: true,
      hasPersonalPin: false,
      commit: {
        staffId,
        passId: pass.id,
        staffEpoch: expect.any(Number),
        credentialGeneration: expect.any(Number),
        lifecycleGeneration: expect.any(Number),
        configRevision: bk.ON.configRevision,
        bindingId: null,
        sun: null,
      },
    });
  });

  it('a static read commits while nothing changed', async () => {
    const { pass } = await bk.linked();
    const done = await commitOf((await resolved(codeOf(pass))).commit);
    expect(done.statements).toEqual([]);
  });

  it('L5: a Secure read commits once through the entry point; the replay is refused', async () => {
    const pass = await bk.pass();
    const { ks, uid } = await secureTag(pass);
    await bk.linkTo(pass);
    const tap = await sunTap(ks, uid, 6);
    const result = await resolved({ tag: tap, method: 'nfc' });
    expect(result.factor).toBe('secure-nfc');
    expect((await commitOf(result.commit)).statements).toHaveLength(1);
    await expect(commitOf(result.commit)).rejects.toThrow();
    expect(await bk.resolve({ tag: tap, method: 'nfc' })).toMatchObject({ ok: false });
  });

  it('L6: a pass whose template is deleted after the read does not commit', async () => {
    const { pass } = await bk.linked();
    const { commit } = await resolved(codeOf(pass));
    await run(bk.db, "UPDATE templates SET status = 'deleted' WHERE id = ?", [bk.templateId]);
    try {
      await expect(commitOf(commit)).rejects.toThrow();
    } finally {
      await run(bk.db, "UPDATE templates SET status = 'active' WHERE id = ?", [bk.templateId]);
    }
    await commitOf(commit);
  });

  it('L7: a tag unbound after the read does not commit', async () => {
    const pass = await bk.pass();
    const { uid, bindingId } = await bk.basicTag(pass);
    await bk.linkTo(pass);
    const { commit } = await resolved(tagRead(uid));
    expect(commit.bindingId).toBe(bindingId);
    await run(
      bk.db,
      "UPDATE tag_bindings SET ended_at = ?, ended_by_type = 'user', ended_by = 'admin-1', end_cause = 'admin' WHERE id = ?",
      [bk.kit.clock.now(), bindingId],
    );
    await expect(commitOf(commit)).rejects.toThrow();
  });
});
