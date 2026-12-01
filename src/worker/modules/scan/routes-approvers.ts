import type { OpenAPIHono } from '@hono/zod-openapi';
import {
  ScanApproversQuerySchema,
  ScanApproversSchema,
} from '../../../shared/contracts/scan-help.ts';
import { isKioskRole } from '../../../shared/scan-roles.ts';
import type { AppBindings } from '../../platform/context.ts';
import { register } from '../../platform/openapi.ts';
import { type ServiceContext, serviceContext } from '../../platform/service-context.ts';
import { scopeSessionId } from './actor.ts';
import { approvalPinMode } from './approval-pin.ts';
import { requireScanActor, type ScanActor, scanActorOf } from './guard.ts';
import { responderOf } from './help-claim.ts';
import { requireApprovalsReach } from './help-gate.ts';
import { helpError } from './help-raise-errors.ts';
import { liveRequestFor, onShiftStaff } from './repo-approvers.ts';

const firstName = (name: string): string => name.trim().split(/\s+/)[0] ?? name;
const lastInitial = (name: string): string => {
  const parts = name.trim().split(/\s+/);
  return parts.length > 1 ? ` ${(parts[parts.length - 1] ?? '').charAt(0)}.` : '';
};

/** Who can approve in the requester's name (`never` mode, Desk-level requests only). */
export async function listApprovers(ctx: ServiceContext, actor: ScanActor, requestHash: string) {
  if (isKioskRole(actor.scanner?.deviceRole))
    throw helpError('KIOSK_NOT_ALLOWED', 'A kiosk does not approve.');
  const who = responderOf(actor);
  if (who.userId || !who.staffId || !who.scannerId)
    throw helpError('STAFF_NOT_BOUND', 'Sign in to ask for approval.');
  await requireApprovalsReach(ctx, actor);
  if ((await approvalPinMode(ctx.env.DB, actor.orgId)) !== 'never')
    throw helpError('APPROVE_AS_NOT_ALLOWED', 'Approve as is off for this organization.');
  const sessionId = scopeSessionId(actor);
  if (!sessionId) return { items: [] };
  const live = await liveRequestFor(
    ctx.env.DB,
    actor.orgId,
    actor.mode,
    who.scannerId,
    requestHash,
  );
  if (!live || live.needs === 'manager') return { items: [] };
  const all = await onShiftStaff(ctx.env.DB, {
    orgId: actor.orgId,
    mode: actor.mode,
    sessionId,
    exceptScannerId: who.scannerId,
    exceptStaffId: who.staffId,
    now: ctx.clock.now(),
  });
  const rows = all.filter((r, i) => all.findIndex((x) => x.id === r.id) === i);
  const seen = new Map<string, number>();
  for (const r of rows) seen.set(firstName(r.name), (seen.get(firstName(r.name)) ?? 0) + 1);
  return {
    items: rows.map((r) => ({
      staffId: r.id,
      firstName:
        firstName(r.name) + ((seen.get(firstName(r.name)) ?? 0) > 1 ? lastInitial(r.name) : ''),
      role: r.role,
    })),
  };
}

export function registerScanApproverRoutes(scanRoutes: OpenAPIHono<AppBindings>): void {
  scanRoutes.use(
    '/approvers',
    requireScanActor({ capability: 'passes:operate', staffOptional: true, help: true }),
  );
  register(
    scanRoutes,
    'scan',
    {
      method: 'get',
      path: '/approvers',
      summary: 'People on shift who can approve in the requester name',
      query: ScanApproversQuerySchema,
      response: ScanApproversSchema,
    },
    async (c) =>
      c.json(
        await listApprovers(serviceContext(c), scanActorOf(c), c.req.valid('query').requestHash),
      ),
  );
}
