import { beforeAll, describe, expect, it } from 'vitest';
import { isTestWaivable } from '../../../shared/contracts/entitlements/test-waivable.ts';
import { run } from '../../platform/db.ts';
import { entitlementsOf } from '../../platform/entitlements.ts';
import { insertType } from '../scan/tags-policy-test-fixtures.ts';
import { bindPolicy } from './policy.ts';
import { passFacts } from './repo-tag-bindings.ts';
import { tagTarget } from './repo-tags.ts';
import { bindTag } from './tags.ts';
import { restoreTag, retireTag } from './tags-admin.ts';
import { place } from './tags-rebind.ts';
import { tagFixture } from './tags-test-fixtures.ts';

let f: Awaited<ReturnType<typeof tagFixture>>;
beforeAll(async () => {
  f = await tagFixture();
});

const override = (orgId: string, key: string, value: unknown) =>
  run(
    f.kit.env.DB,
    `INSERT OR REPLACE INTO org_entitlement_overrides (org_id, key, value, updated_at)
     VALUES (?, ?, ?, 1)`,
    [orgId, key, JSON.stringify(value)],
  );
const preset = (orgId: string, value: string) =>
  run(f.kit.env.DB, 'UPDATE org_entitlements SET preset = ? WHERE org_id = ?', [value, orgId]);
const bind = async (t: Awaited<ReturnType<typeof f.org>>, mode: 'live' | 'test' = 'live') => {
  const pass = await f.pass(t.org.id, { mode });
  return bindTag(f.kit.ctx, await t.authority(mode), {
    uid: f.nextUid(),
    passId: pass.id,
    scope: 'pass',
  });
};
const cap = { status: 403, code: 'FEATURE_LIMIT_REACHED', feature: 'nfc.tags' };

describe('nfc.tags', () => {
  it('refuses a new tag at the cap, and lets a retired slot be reused', async () => {
    const t = await f.org();
    await override(t.org.id, 'nfc.tags', 2);
    await bind(t);
    const second = await bind(t);
    await expect(bind(t)).rejects.toMatchObject({ ...cap, limit: 2, used: 2 });
    await retireTag(f.kit.ctx, await t.authority(), second.tag.id);
    expect((await bind(t)).status).toBe('bound');
  });

  it('a plan with no tags refuses the first one', async () => {
    const t = await f.org();
    await override(t.org.id, 'nfc.tags', 0);
    await expect(bind(t)).rejects.toMatchObject({ ...cap, limit: 0 });
  });

  it('no limit means no cap', async () => {
    const t = await f.org();
    await override(t.org.id, 'nfc.tags', null);
    await bind(t);
    await bind(t);
  });

  it('after a downgrade enrolled tags keep working; only a new one is refused', async () => {
    const t = await f.org();
    const authority = await t.authority();
    const pass = await f.pass(t.org.id);
    const uid = f.nextUid();
    const req = { uid, passId: pass.id, scope: 'pass' as const };
    await bindTag(f.kit.ctx, authority, req);
    await override(t.org.id, 'nfc.tags', 0);
    expect((await bindTag(f.kit.ctx, authority, req)).status).toBe('already_bound');
    await expect(bind(t)).rejects.toMatchObject(cap);
  });

  it('a Test org below the plan is refused: no nfc key is waivable', async () => {
    const t = await f.org();
    await override(t.org.id, 'nfc.tags', 0);
    await expect(bind(t, 'test')).rejects.toMatchObject(cap);
    for (const key of ['nfc', 'nfc.tags', 'nfc.lending', 'nfc.wallet'])
      expect(isTestWaivable(key)).toBe(false);
  });
});

describe('nfc.lending', () => {
  it('a loaner needs the flag; a member tag does not', async () => {
    const t = await f.org();
    const visitor = await insertType(f.kit, t.org.id, { use: 'visitor', scopes: 'pass' });
    await override(t.org.id, 'nfc.lending', 0);
    const authority = await t.authority();
    const pass = await f.pass(t.org.id);
    await expect(
      bindTag(f.kit.ctx, authority, {
        uid: f.nextUid(),
        passId: pass.id,
        scope: 'pass',
        typeId: visitor,
      }),
    ).rejects.toMatchObject({ status: 403, code: 'FEATURE_NOT_INCLUDED', feature: 'nfc.lending' });
    const member = await insertType(f.kit, t.org.id, { use: 'member' });
    const memberTag = await bindTag(f.kit.ctx, authority, {
      uid: f.nextUid(),
      passId: pass.id,
      scope: 'pass',
      typeId: member,
    });
    expect(memberTag.status).toBe('bound');
    await override(t.org.id, 'nfc.lending', 1);
    const { status } = await bindTag(f.kit.ctx, authority, {
      uid: f.nextUid(),
      passId: pass.id,
      scope: 'pass',
      typeId: visitor,
    });
    expect(status).toBe('bound');
  });

  it('after a downgrade an enrolled loaner restores and rebinds; only a new lending bind is refused', async () => {
    const t = await f.org();
    const visitor = await insertType(f.kit, t.org.id, { use: 'visitor', scopes: 'pass' });
    const authority = await t.authority();
    const pass = await f.pass(t.org.id);
    const req = { uid: f.nextUid(), passId: pass.id, scope: 'pass' as const, typeId: visitor };
    const first = await bindTag(f.kit.ctx, authority, req);
    await override(t.org.id, 'nfc.lending', 0);
    expect((await bindTag(f.kit.ctx, authority, req)).status).toBe('already_bound');
    const other = await f.pass(t.org.id);
    const tag = await tagTarget(f.kit.env.DB, first.tag.id);
    const rebind = {
      orgId: t.org.id,
      passId: other.id,
      scope: 'pass' as const,
      system: 'uid' as const,
      tag,
      ending: null,
    };
    expect((await bindPolicy(f.kit.ctx, { ...rebind, existing: true })).type?.use).toBe('visitor');
    await expect(bindPolicy(f.kit.ctx, rebind)).rejects.toMatchObject({
      code: 'FEATURE_NOT_INCLUDED',
    });
    await retireTag(f.kit.ctx, authority, first.tag.id);
    expect((await restoreTag(f.kit.ctx, authority, first.tag.id)).id).toBe(first.tag.id);
    await expect(
      bindTag(f.kit.ctx, authority, { ...req, uid: f.nextUid(), passId: other.id }),
    ).rejects.toMatchObject({ status: 403, code: 'FEATURE_NOT_INCLUDED' });
  });
});

describe('nfc.lending on a rebind after a downgrade', () => {
  const setup = async () => {
    const t = await f.org();
    const visitor = await insertType(f.kit, t.org.id, { use: 'visitor', scopes: 'pass' });
    await override(t.org.id, 'nfc.lending', 1);
    const authority = await t.authority();
    const owner = await f.user();
    const first = await f.pass(t.org.id, { ownerUserId: owner.id });
    const bound = await bindTag(f.kit.ctx, authority, {
      uid: f.nextUid(),
      passId: first.id,
      scope: 'pass',
      typeId: visitor,
    });
    await override(t.org.id, 'nfc.lending', 0);
    return { t, authority, owner, bound };
  };
  const factsOf = async (id: string) => {
    const facts = await passFacts(f.kit.env.DB, id);
    if (!facts) throw new Error('pass');
    return facts;
  };

  it('replaces the same holder binding', async () => {
    const { t, authority, owner, bound } = await setup();
    const second = await f.pass(t.org.id, { ownerUserId: owner.id });
    const tag = await place(f.kit.ctx, authority, bound.tag.id, await factsOf(second.id), 'pass', {
      from: 'pass',
    });
    expect(tag.state).toBe('lent');
  });

  it('a rebind to another holder still needs lending once the loan has lapsed', async () => {
    const { t, authority, bound } = await setup();
    await run(f.kit.env.DB, 'UPDATE tag_bindings SET expires_at = bound_at + 1 WHERE tag_id = ?', [
      bound.tag.id,
    ]);
    f.kit.clock.set(f.kit.clock.now() + 60_000);
    const other = await f.pass(t.org.id, { ownerUserId: (await f.user()).id });
    await expect(
      place(f.kit.ctx, authority, bound.tag.id, await factsOf(other.id), 'pass', { from: 'pass' }),
    ).rejects.toMatchObject({ code: 'FEATURE_NOT_INCLUDED', feature: 'nfc.lending' });
  });
});

describe('plan values', () => {
  it('Admit One holds no tags, Season Pass 1,000, All Access lends and has wallet NFC', async () => {
    const t = await f.org();
    const read = async (value: string) => {
      await preset(t.org.id, value);
      return entitlementsOf(f.kit.ctx, t.org.id);
    };
    expect(await read('starter')).toMatchObject({ 'nfc.tags': 0, 'nfc.lending': 0 });
    expect(await read('standard')).toMatchObject({ 'nfc.tags': 1000, 'nfc.wallet': 0 });
    expect(await read('premium')).toMatchObject({
      'nfc.tags': 20000,
      'nfc.lending': 1,
      'nfc.wallet': 1,
    });
    expect(await read('enterprise')).toMatchObject({ 'nfc.tags': null });
  });
});
