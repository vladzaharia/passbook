import { RecordAssignmentsSchema } from '../../../shared/contracts/record-assignments.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { listAssignments } from './repo-record-assignments.ts';

export async function recordAssignments(
  ctx: ServiceContext,
  admin: TenantPassWrite,
  authority: TenantPassWrite,
  passId: string,
) {
  return RecordAssignmentsSchema.parse({
    items: await listAssignments(ctx, admin, authority, passId),
  });
}
