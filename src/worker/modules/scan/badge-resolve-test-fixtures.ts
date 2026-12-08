import { expect } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { tagRef } from '../nfc/tag-ref.ts';
import type { Pass } from '../passes/repo-map.ts';
import { printCodeOf, printCodeRef } from '../prints/codes.ts';
import { type BadgePolicyRead, type BadgeScope, resolveBadgeRead } from './badge-resolve.ts';
import { badgeKit } from './badge-storage-test-fixtures.ts';
import { badgeTags } from './repo-staff-badge-admin.ts';

let uidSeq = 0;
/** A fresh 7-byte UID; `prefix` keeps Basic and Secure UIDs apart. */
export const nextUid = (prefix = '04b2') => `${prefix}${(++uidSeq).toString(16).padStart(10, '0')}`;
export const tagRead = (uid: string) => ({
  tag: { uid, tech: 'a', source: 'native' },
  method: 'nfc',
});

/** The badge kit plus what the resolve tests share: a device scope, the resolver, links, prints and tags. */
export async function resolveKit() {
  const bk = await badgeKit();
  const { kit, db } = bk;
  const revision = async () =>
    (
      await first<{ r: number }>(db, 'SELECT config_revision AS r FROM orgs WHERE id = ?', [
        kit.org.id,
      ])
    )?.r ?? 0;
  const ON: BadgePolicyRead = { policy: { enabled: true }, configRevision: await revision() };

  const scope = (over: Partial<BadgeScope> = {}): BadgeScope => ({
    orgId: kit.org.id,
    mode: 'live',
    actorKey: 'device-1',
    deviceRole: 'scan',
    ...over,
  });
  const resolve = (read: unknown, over: Partial<BadgeScope> = {}, policy = ON) =>
    resolveBadgeRead(kit.ctx, scope(over), read, policy);

  /** Links a fresh staff member to the pass, a moment after anything bound so far, accepting every tag BL7 would list. */
  const linkTo = async (pass: Pass, mode: 'live' | 'test' = pass.mode) => {
    kit.clock.advance(1000);
    const staff = await kit.staff('manager');
    const accept = (await badgeTags(db, kit.org.id, mode, pass.id)).map((t) => t.id);
    expect((await bk.link(staff.id, pass.id, { mode, accept })).ok).toBe(true);
    return staff.id;
  };

  /** A pass linked to a fresh staff member. */
  const linked = async (mode: 'live' | 'test' = 'live') => {
    const pass = await bk.pass({ mode, holderEmail: 'holder@example.com' });
    return { pass, staffId: await linkTo(pass, mode) };
  };

  const printOf = async (pass: Pass): Promise<string> => {
    const id = kit.fx.ids.id();
    const code = await printCodeOf(kit.env, {
      id,
      passId: pass.id,
      orgId: pass.orgId,
      mode: pass.mode,
    });
    const hash = await printCodeRef(kit.env, pass.orgId, pass.mode, code);
    await run(
      db,
      `INSERT INTO pass_prints (id, pass_id, org_id, mode, print_code_hash, roster_hash, generation, status, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, 'active', 'test', 1)`,
      [id, pass.id, pass.orgId, pass.mode, hash, id.replace(/-/g, '').slice(0, 32)],
    );
    return code;
  };

  /** A Basic tag bound to the pass, or to `userId` as a person; bound at `boundAt` (default long ago). */
  const basicTag = async (
    pass: Pass,
    options: {
      userId?: string;
      boundAt?: number;
      expiresAt?: number;
      source?: 'admin' | 'remote' | 'scanner';
    } = {},
  ) => {
    const uid = nextUid();
    const { ref, hint } = await tagRef(kit.env, pass.orgId, pass.mode, uid);
    const tagId = kit.fx.ids.id();
    const bindingId = kit.fx.ids.id();
    await run(
      db,
      `INSERT INTO nfc_tags (id, org_id, mode, tag_ref, system, hint, created_at) VALUES (?, ?, ?, ?, 'uid', ?, 1)`,
      [tagId, pass.orgId, pass.mode, ref, hint],
    );
    await run(
      db,
      `INSERT INTO tag_bindings (id, tag_id, scope, pass_id, user_id, source, bound_at, bound_by_type, bound_by,
         holder_generation, holder_owner, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'user', 'admin-1', 1, ?, ?)`,
      [
        bindingId,
        tagId,
        options.userId ? 'user' : 'pass',
        pass.id,
        options.userId ?? null,
        options.source ?? 'admin',
        options.boundAt ?? 1,
        options.userId ?? null,
        options.expiresAt ?? null,
      ],
    );
    return { uid, tagId, bindingId };
  };

  return { ...bk, ON, revision, scope, resolve, linkTo, linked, printOf, basicTag };
}

export type ResolveKit = Awaited<ReturnType<typeof resolveKit>>;
