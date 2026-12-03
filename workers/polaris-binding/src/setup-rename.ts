import { assertNotFrozen } from './freeze.ts';
import { adoptable, type GroupDto, parseGroup } from './group-dto.ts';
import { exactHit } from './group-find.ts';
import type { Meta } from './ledger.ts';
import { failure, ok, type Req } from './pocket-http.ts';
import { sameSet } from './policy.ts';
import type { Registry } from './registry.ts';
import type { Rename } from './registry-renames.ts';
import type { GroupPlanRow } from './setup-types.ts';
import type { Shared } from './shared.ts';
import { recordRoleGroup, setGroupLive, takeIntent } from './store-groups.ts';
import { IdpError, type Role } from './types.ts';

/** A legacy group the plan found renamable: the id is re-read and re-checked at apply. */
export interface RenamePlan {
  role: Role;
  id: string;
  from: string;
  to: string;
}

const PROTECTED: readonly Role[] = ['platform_admin', 'users'];
const isProtected = (role: Role) => PROTECTED.includes(role);

/** Why this group may not be renamed, or null. The plan and the apply ask the same question. */
export function renameRefusal(
  g: GroupDto,
  role: Role,
  clientId: string,
  recordedIds: readonly string[],
): string | null {
  if (g.ldap) return 'rename_ldap';
  const others = g.clients.filter((c) => c !== clientId).length;
  if (others) return `rename_shared:${others}`;
  if (recordedIds.includes(g.id)) return 'rename_recorded';
  if (!isProtected(role) && !adoptable(g, clientId)) return 'rename_unadoptable';
  return null;
}

/**
 * What one configured rename needs. Only `rename`, `keep` and `blocked` are decided here; a role whose new name
 * is recorded, exists, or has no old group falls through to the ordinary placement, so `null`.
 */
export async function planRename(
  s: Shared,
  req: Req,
  registry: Registry,
  rn: Rename,
): Promise<{ row: GroupPlanRow; ready?: RenamePlan } | null> {
  if (registry.entries.some((e) => e.name === rn.to)) return null;
  const row = { role: rn.role, name: rn.to, from: rn.from };
  const [toId, fromId] = [await exactHit(s.r, req, rn.to), await exactHit(s.r, req, rn.from)];
  if (fromId === null) return null;
  if (toId !== null) return { row: { ...row, action: 'keep' } };
  const res = await req('GET', s.r.group(fromId));
  if (!ok(res)) throw failure(res);
  const why = renameRefusal(
    parseGroup(res.body),
    rn.role,
    s.env.PASSBOOK_CLIENT_ID,
    registry.allIds,
  );
  // A blocked writable role still gets its new group made, so the row says create; a protected role keeps using the old one.
  if (why)
    return { row: { ...row, action: isProtected(rn.role) ? 'blocked' : 'create', reason: why } };
  return { row: { ...row, action: 'rename' }, ready: { ...rn, id: fromId } };
}

/**
 * Renames one group in place. Re-reads it and checks every precondition again, then sends a name-only PUT (the
 * friendly name is sent back as read) and reads it back: members, allowed clients, claims and the LDAP flag
 * must be as before. No member endpoint is ever called. Records the group under its new name.
 */
export async function applyRename(
  s: Shared,
  req: Req,
  p: RenamePlan,
  x: { registry: Registry; m: Meta; ref: string },
): Promise<void> {
  const res = await req('GET', s.r.group(p.id));
  if (!ok(res)) throw failure(res);
  const g = parseGroup(res.body);
  if (g.name !== p.from)
    throw new IdpError('IDP_CONFLICT', 'The group changed in Polaris ID since the plan.');
  const why = renameRefusal(g, p.role, s.env.PASSBOOK_CLIENT_ID, x.registry.allIds);
  if (why || (await exactHit(s.r, req, p.to)) !== null)
    throw new IdpError('IDP_CONFLICT', 'The group changed in Polaris ID since the plan.');
  await assertNotFrozen(s.db, x.m, s.deps.now());
  const friendlyName = g.friendlyName;
  const put = await req('PUT', s.r.group(p.id), { name: p.to, friendlyName });
  if (!ok(put)) throw failure(put);
  const back = await req('GET', s.r.group(p.id));
  if (!ok(back)) throw failure(back);
  const after = parseGroup(back.body);
  if (
    after.id !== p.id ||
    after.name !== p.to ||
    after.friendlyName !== friendlyName ||
    after.users.length !== g.users.length ||
    after.ldap !== g.ldap ||
    !sameSet(after.clients, g.clients) ||
    !sameSet(after.claimKeys, g.claimKeys)
  )
    throw new IdpError('IDP_DRIFT', 'The group did not come back as renamed.');
  const key = isProtected(p.role) ? `${p.role}:${p.to}` : p.role;
  // An intent left on this key (pending, or abandoned) is the same group: it goes live instead of a second row.
  if (await takeIntent(s.db, { key, name: p.to, friendly: null, ref: x.ref }))
    await setGroupLive(s.db, key, p.id);
  else
    await recordRoleGroup(s.db, {
      key,
      groupId: p.id,
      name: p.to,
      ref: x.ref,
      at: s.deps.now(),
    });
}
