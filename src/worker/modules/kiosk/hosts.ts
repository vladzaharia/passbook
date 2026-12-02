import type { z } from 'zod';
import type { Mode } from '../../../shared/contracts/common.ts';
import type {
  KioskHostSchema,
  ScanHost,
  ScanHostCreateSchema,
  ScanHostPatchSchema,
  ScanHostQuerySchema,
} from '../../../shared/contracts/scan-hosts.ts';
import { normalizeEmail } from '../../../shared/email.ts';
import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { recordAudit } from '../audit/service.ts';
import {
  type HostRow,
  hostById,
  insertHost,
  listHostRows,
  pickerRows,
  updateHost,
} from './repo-hosts.ts';

export interface HostActor {
  type: 'user' | 'api_key';
  id: string;
}

export const noHost = () => new NotFoundError('Host not found.', 'HOST_NOT_FOUND');

const dto = (h: HostRow): ScanHost => ({
  id: h.id,
  mode: h.mode,
  displayName: h.displayName,
  email: h.email,
  notify: h.notify,
  active: h.active,
  createdAt: h.createdAt,
});

/** A host of this org and mode, else 404: another org's and the other mode's rows do not exist. */
export async function requireHost(
  ctx: ServiceContext,
  id: string,
  orgId: string,
  mode: Mode,
): Promise<HostRow> {
  const row = await hostById(ctx.env.DB, id);
  if (!row || row.orgId !== orgId || row.mode !== mode) throw noHost();
  return row;
}

// The audit detail names the fields that changed, never the address.
const audit = (
  ctx: ServiceContext,
  actor: HostActor,
  orgId: string,
  id: string,
  action: 'scan_host.create' | 'scan_host.update',
  fields: string[],
) =>
  recordAudit(ctx, {
    orgId,
    actorType: actor.type,
    actorId: actor.id,
    action,
    targetType: 'scan_host',
    targetId: id,
    detail: { fields },
  });

export async function listHosts(
  ctx: ServiceContext,
  q: { orgId: string; mode: Mode } & z.infer<typeof ScanHostQuerySchema>,
) {
  const rows = await listHostRows(ctx.env.DB, q);
  const page = rows.slice(0, q.limit);
  return {
    items: page.map(dto),
    nextCursor: rows.length > q.limit ? (page.at(-1)?.id ?? null) : null,
  };
}

export async function createHost(
  ctx: ServiceContext,
  actor: HostActor,
  orgId: string,
  mode: Mode,
  input: z.infer<typeof ScanHostCreateSchema>,
): Promise<ScanHost> {
  const row: HostRow = {
    id: ctx.ids.id(),
    orgId,
    mode,
    displayName: input.displayName,
    email: normalizeEmail(input.email),
    notify: input.notify,
    active: true,
    createdAt: ctx.clock.now(),
  };
  await insertHost(ctx.env.DB, row);
  await audit(ctx, actor, orgId, row.id, 'scan_host.create', ['displayName', 'email', 'notify']);
  return dto(row);
}

export async function updateHostRow(
  ctx: ServiceContext,
  actor: HostActor,
  row: HostRow,
  patch: z.infer<typeof ScanHostPatchSchema>,
): Promise<ScanHost> {
  const next: HostRow = {
    ...row,
    displayName: patch.displayName ?? row.displayName,
    email: patch.email === undefined ? row.email : normalizeEmail(patch.email),
    notify: patch.notify ?? row.notify,
    active: patch.active ?? row.active,
  };
  await updateHost(ctx.env.DB, next);
  await audit(ctx, actor, row.orgId, row.id, 'scan_host.update', Object.keys(patch));
  return dto(next);
}

export const pickHosts = (
  ctx: ServiceContext,
  q: { orgId: string; mode: Mode; q: string },
): Promise<{ items: z.infer<typeof KioskHostSchema>[] }> =>
  pickerRows(ctx.env.DB, q).then((items) => ({ items }));
