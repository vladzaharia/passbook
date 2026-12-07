import type { z } from 'zod';
import type { ScimGroupBodySchema } from '../../../shared/contracts/org-scim.ts';
import type { ScimCaller } from '../../jobs/scim-ingress.ts';
import { ConflictError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import * as repo from './repo.ts';

type Body = z.infer<typeof ScimGroupBodySchema>;
type Op = { op: string; path?: string | undefined; value?: unknown };

const idsOf = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.flatMap((m) =>
        m && typeof m === 'object' && typeof (m as { value?: unknown }).value === 'string'
          ? [(m as { value: string }).value]
          : [],
      )
    : [];

export async function groupOf(ctx: ServiceContext, caller: ScimCaller, id: string) {
  const link = await repo.linkById(ctx.env.DB, caller.orgId, 'group', id);
  if (!link) throw new NotFoundError('Group not found.', 'SCIM_NOT_FOUND');
  return link;
}

/** Groups only carry members for now: nothing a group holds changes anyone's roles. */
export async function createGroup(ctx: ServiceContext, caller: ScimCaller, body: Body) {
  const taken = await repo.listLinks(
    ctx.env.DB,
    caller.orgId,
    'group',
    { column: 'display_name', value: body.displayName },
    { offset: 0, limit: 1 },
  );
  if (taken[0].length > 0)
    throw new ConflictError('A group with this displayName exists.', 'SCIM_UNIQUENESS');
  const now = ctx.clock.now();
  const link: repo.LinkRow = {
    org_id: caller.orgId,
    scim_id: ctx.ids.id(),
    kind: 'group',
    external_id: body.externalId ?? null,
    email: null,
    display_name: body.displayName,
    user_id: null,
    active: 1,
    members: JSON.stringify([...new Set(body.members.map((m) => m.value))]),
    created_at: now,
    updated_at: now,
  };
  if (!(await repo.insertLink(ctx.env.DB, link)))
    throw new ConflictError('A group with this displayName exists.', 'SCIM_UNIQUENESS');
  return link;
}

export async function replaceGroup(
  ctx: ServiceContext,
  caller: ScimCaller,
  id: string,
  body: Body,
) {
  await groupOf(ctx, caller, id);
  await repo.updateLink(
    ctx.env.DB,
    caller.orgId,
    id,
    {
      display_name: body.displayName,
      members: JSON.stringify([...new Set(body.members.map((m) => m.value))]),
    },
    ctx.clock.now(),
  );
  return groupOf(ctx, caller, id);
}

export async function patchGroup(
  ctx: ServiceContext,
  caller: ScimCaller,
  id: string,
  operations: readonly Op[],
) {
  const link = await groupOf(ctx, caller, id);
  let members = new Set(JSON.parse(link.members) as string[]);
  let displayName: string | undefined;
  for (const o of operations) {
    const path = o.path ?? '';
    if (path === 'displayName' && typeof o.value === 'string') displayName = o.value.slice(0, 200);
    const one = /^members\[value eq "([A-Za-z0-9_-]{1,64})"\]$/i.exec(path);
    if (o.op === 'remove' && one?.[1]) members.delete(one[1]);
    else if (path.toLowerCase() === 'members' && o.op === 'remove')
      for (const m of o.value === undefined ? [...members] : idsOf(o.value)) members.delete(m);
    else if (path.toLowerCase() === 'members' && o.op === 'add')
      for (const m of idsOf(o.value)) members.add(m);
    else if (path.toLowerCase() === 'members' && o.op === 'replace')
      members = new Set(idsOf(o.value));
  }
  await repo.updateLink(
    ctx.env.DB,
    caller.orgId,
    id,
    {
      ...(displayName ? { display_name: displayName } : {}),
      members: JSON.stringify([...members]),
    },
    ctx.clock.now(),
  );
  return groupOf(ctx, caller, id);
}

export async function deleteGroup(ctx: ServiceContext, caller: ScimCaller, id: string) {
  await groupOf(ctx, caller, id);
  await repo.deleteLink(ctx.env.DB, caller.orgId, id);
}
