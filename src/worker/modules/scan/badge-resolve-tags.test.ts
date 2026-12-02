import { beforeAll, describe, expect, it } from 'vitest';
import { makeUser } from '../../../../test/helpers/index.ts';
import { formatRollingCode } from '../../../shared/rolling-code.ts';
import { grantedBatch } from '../../platform/authority.ts';
import { first, run } from '../../platform/db.ts';
import type { Pass } from '../passes/repo-map.ts';
import { nextUid, type ResolveKit, resolveKit, tagRead } from './badge-resolve-test-fixtures.ts';
import { adminGrant } from './repo-admin-grant.ts';
import { enrolledSunTag, sunKeyset, sunTap } from './sun-test-fixtures.ts';
import { TABLES } from './tags-bind.ts';
import { codeOf, setPass, startScanCredentialTransfer } from './test-kit.ts';

let bk: ResolveKit;
beforeAll(async () => {
  bk = await resolveKit();
});

const refused = (cause: string) => ({ ok: false, code: 'BADGE_NOT_ACCEPTED', cause });
const now = () => bk.kit.clock.now();

/** A pass owned by a fresh user: the owner is set before any link (a holder change ends a link, BL3). */
async function ownedPass(userId?: string) {
  const user = userId ?? (await makeUser(bk.kit.fx)).id;
  const pass = await bk.pass({ holderEmail: `${user}@example.com` });
  await setPass(bk.kit, pass.id, 'owner_user_id = ?', [user]);
  return { pass, user };
}

async function secureTag(pass: Pass, ctr = 5) {
  const ks = await sunKeyset(bk.kit, bk.kit.org.id);
  const uid = nextUid('04c3');
  await enrolledSunTag(bk.kit, ks, uid, pass, ctr);
  return { ks, uid };
}

describe('H1: a tag counts only if bound before the link', () => {
  it('a tag bound before the link is accepted at its level', async () => {
    const pass = await bk.pass();
    const { uid } = await bk.basicTag(pass, { boundAt: now() });
    await bk.linkTo(pass);
    expect(await bk.resolve(tagRead(uid))).toMatchObject({ ok: true, factor: 'basic-nfc' });
  });

  it('a tag bound after the link, or in the same instant, is refused', async () => {
    const { pass } = await bk.linked();
    const same = await bk.basicTag(pass, { boundAt: now() });
    expect(await bk.resolve(tagRead(same.uid))).toEqual(refused('tag_after_link'));
    const { pass: other } = await bk.linked();
    const later = await bk.basicTag(other, { boundAt: now() + 1 });
    expect(await bk.resolve(tagRead(later.uid))).toEqual(refused('tag_after_link'));
  });

  it('a tag re-pointed onto the linked pass after the link is refused', async () => {
    const old = await bk.pass();
    const { uid, tagId, bindingId } = await bk.basicTag(old, { boundAt: 1 });
    const pass = await bk.pass();
    await bk.linkTo(pass);
    await run(
      bk.db,
      "UPDATE tag_bindings SET ended_at = ?, ended_by_type = 'user', ended_by = 'admin-1', end_cause = 'moved' WHERE id = ?",
      [now(), bindingId],
    );
    await run(
      bk.db,
      `INSERT INTO tag_bindings (id, tag_id, scope, pass_id, source, bound_at, bound_by_type, bound_by, holder_generation)
       VALUES (?, ?, 'pass', ?, 'admin', ?, 'user', 'admin-1', 1)`,
      [bk.kit.fx.ids.id(), tagId, pass.id, now()],
    );
    expect(await bk.resolve(tagRead(uid))).toEqual(refused('tag_after_link'));
  });

  it('a person-scoped tag follows the same rule', async () => {
    const { pass, user } = await ownedPass();
    const before = await bk.basicTag(pass, { userId: user, boundAt: now() });
    await bk.linkTo(pass);
    expect(await bk.resolve(tagRead(before.uid))).toMatchObject({ ok: true, passId: pass.id });
    await run(
      bk.db,
      "UPDATE tag_bindings SET ended_at = ?, ended_by_type = 'user', ended_by = 'admin-1', end_cause = 'admin' WHERE id = ?",
      [now(), before.bindingId],
    );
    const after = await bk.basicTag(pass, { userId: user, boundAt: now() + 1 });
    expect(await bk.resolve(tagRead(after.uid))).toEqual(refused('tag_after_link'));
  });

  it('a tag an API key binds after the link is refused', async () => {
    const { pass } = await bk.linked();
    const { uid } = await bk.basicTag(pass, { source: 'remote', boundAt: now() + 1 });
    expect(await bk.resolve(tagRead(uid))).toEqual(refused('tag_after_link'));
  });
});

describe('tags', () => {
  it('a person with an active and an inactive linked pass is ambiguous', async () => {
    const { pass, user } = await ownedPass();
    const { pass: second } = await ownedPass(user);
    const { uid } = await bk.basicTag(pass, { userId: user });
    await bk.linkTo(pass);
    await bk.linkTo(second);
    await setPass(bk.kit, second.id, "status = 'voided'", []);
    expect(await bk.resolve(tagRead(uid))).toEqual(refused('tag_ambiguous'));
  });

  it('a person-scoped tag with no linked pass is not linked', async () => {
    const { pass, user } = await ownedPass();
    const { uid } = await bk.basicTag(pass, { userId: user });
    expect(await bk.resolve(tagRead(uid))).toEqual(refused('not_linked'));
  });

  it('an inactive user, a lost tag and an expired binding are inactive', async () => {
    const { pass, user } = await ownedPass();
    const person = await bk.basicTag(pass, { userId: user });
    await bk.linkTo(pass);
    await run(bk.db, "UPDATE users SET status = 'disabled' WHERE id = ?", [user]);
    expect(await bk.resolve(tagRead(person.uid))).toEqual(refused('tag_inactive'));
    const { pass: p2 } = await bk.linked();
    const lost = await bk.basicTag(p2);
    await run(bk.db, "UPDATE nfc_tags SET lost_at = 1, lost_by = 'admin-1' WHERE id = ?", [
      lost.tagId,
    ]);
    expect(await bk.resolve(tagRead(lost.uid))).toEqual(refused('tag_inactive'));
    const { pass: p3 } = await bk.linked();
    // A binding cannot change in place (tag_binding_immutable): bind it already expired.
    const expired = await bk.basicTag(p3, { expiresAt: 2 });
    expect(await bk.resolve(tagRead(expired.uid))).toEqual(refused('tag_inactive'));
  });

  it('a tag is inactive while the org turns tags off', async () => {
    const pass = await bk.pass();
    const { uid } = await bk.basicTag(pass);
    await bk.linkTo(pass);
    const org = `org:${bk.kit.org.id}`;
    await run(
      bk.db,
      `INSERT OR REPLACE INTO settings (scope, key, value, updated_at) VALUES (?, 'nfc.tags', '{"enabled":false}', 1)`,
      [org],
    );
    try {
      expect(await bk.resolve(tagRead(uid))).toEqual(refused('tag_inactive'));
    } finally {
      await run(bk.db, "DELETE FROM settings WHERE scope = ? AND key = 'nfc.tags'", [org]);
    }
  });

  it('a Secure read without the Secure entitlement, with a bad MAC, or as a bare UID is refused', async () => {
    const pass = await bk.pass();
    const { ks, uid } = await secureTag(pass);
    await bk.linkTo(pass);
    await run(
      bk.db,
      `INSERT OR REPLACE INTO org_entitlement_overrides (org_id, key, value, updated_at) VALUES (?, 'nfc', '"basic"', 1)`,
      [bk.kit.org.id],
    );
    try {
      expect(await bk.resolve({ tag: await sunTap(ks, uid, 6), method: 'nfc' })).toEqual(
        refused('tag_refused'),
      );
    } finally {
      await run(bk.db, "DELETE FROM org_entitlement_overrides WHERE org_id = ? AND key = 'nfc'", [
        bk.kit.org.id,
      ]);
    }
    const bad = await sunTap(ks, uid, 7, { m: '0000000000000000' });
    expect(await bk.resolve({ tag: bad, method: 'nfc' })).toEqual(refused('tag_refused'));
    expect(await bk.resolve(tagRead(uid))).toMatchObject({ ok: false });
    expect(await bk.resolve({ tag: await sunTap(ks, uid, 8), method: 'nfc' })).toMatchObject({
      ok: true,
      factor: 'secure-nfc',
    });
  });

  it('a W code inside NDEF text or a URI is the portal code; an embedded G code is not a badge', async () => {
    const W = formatRollingCode('W', 'A'.repeat(26), '12345678');
    const G = formatRollingCode('G', 'A'.repeat(26), '12345678');
    const ndef = (type: string, value: string) => ({
      tag: { tech: 'a', source: 'native', ndef: { type, value } },
      method: 'nfc',
    });
    expect(await bk.resolve(ndef('T', W))).toEqual(refused('portal_code'));
    expect(await bk.resolve(ndef('U', `https://passbook.mobile/w?c=${W}`))).toMatchObject({
      ok: false,
      code: 'BADGE_NOT_ACCEPTED',
    });
    expect(await bk.resolve({ code: `id ${G} end`, method: 'camera' })).toEqual(
      refused('not_badge'),
    );
  });
});

describe('pass state and order', () => {
  it('an inactive pass with no link gives no hint (L1)', async () => {
    const pass = await bk.pass();
    await setPass(bk.kit, pass.id, "status = 'voided'", []);
    expect(await bk.resolve(codeOf(pass))).toEqual(refused('not_linked'));
  });

  it('a pass mid-transfer is refused: the holder change ends its link, and the old code is gone', async () => {
    const { pass } = await bk.linked();
    await startScanCredentialTransfer(bk.kit, pass.id);
    expect(await bk.resolve(codeOf(pass))).toEqual(refused('not_found'));
    // The transfer rotates the scan code: the current one finds no active link.
    const row = await first<{ scan_code: string }>(
      bk.db,
      'SELECT scan_code FROM passes WHERE id = ?',
      [pass.id],
    );
    expect(await bk.resolve({ code: row?.scan_code ?? '', method: 'camera' })).toEqual(
      refused('not_linked'),
    );
  });

  it('a pass whose template is deleted is inactive', async () => {
    const { pass } = await bk.linked();
    await run(bk.db, "UPDATE templates SET status = 'deleted' WHERE id = ?", [bk.templateId]);
    try {
      expect(await bk.resolve(codeOf(pass))).toMatchObject({ ok: false, cause: 'pass_inactive' });
    } finally {
      await run(bk.db, "UPDATE templates SET status = 'active' WHERE id = ?", [bk.templateId]);
    }
  });
});

describe('the commit', () => {
  it('carries the link, staff epoch, generations and policy revision', async () => {
    const { pass, staffId } = await bk.linked();
    const result = await bk.resolve(codeOf(pass));
    expect(result).toMatchObject({
      ok: true,
      hasPersonalPin: false,
      commit: {
        staffId,
        passId: pass.id,
        staffEpoch: expect.any(Number),
        credentialGeneration: expect.any(Number),
        lifecycleGeneration: expect.any(Number),
        configRevision: bk.ON.configRevision,
        sun: null,
      },
    });
  });

  it('a Secure read commits once: its counter moves in the batch and a second commit is refused', async () => {
    const pass = await bk.pass();
    const { ks, uid } = await secureTag(pass);
    await bk.linkTo(pass);
    const policy = { ...bk.ON, configRevision: await bk.revision() };
    const result = await bk.resolve({ tag: await sunTap(ks, uid, 6), method: 'nfc' }, {}, policy);
    if (!result.ok || result.factor !== 'secure-nfc') throw new Error('Expected a Secure badge.');
    const commit = async () => {
      const g = adminGrant(
        bk.kit.ctx,
        'org_mode.scan.badge.link',
        bk.adminId,
        await bk.authorityIn('live'),
        bk.kit.org.id,
        result.commit.checks,
        undefined,
        undefined,
        TABLES,
      );
      expect(result.commit.write(g, now()).statements).toHaveLength(1);
      await grantedBatch(bk.db, [g]);
    };
    await commit();
    await expect(commit()).rejects.toThrow();
    expect(await bk.resolve({ tag: await sunTap(ks, uid, 6), method: 'nfc' })).toEqual(
      refused('tag_refused'),
    );
  });
});
