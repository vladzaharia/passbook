import type { AuditRow } from '../../platform/authority-audit.ts';
import type { Actor } from '../../platform/context.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { FileRow } from './repo-files.ts';
import { auditActor } from './service-shared.ts';

/** The audit row of a file write, for the grant batch that makes the write. */
export const auditFile = (
  ctx: ServiceContext,
  actor: Actor,
  orgId: string,
  action: 'connection.file_upload' | 'connection.file_apply' | 'connection.file_discard',
  targetId: string | null,
  row: FileRow,
): AuditRow => ({
  at: ctx.clock.now(),
  orgId,
  ...auditActor(actor),
  action,
  targetType: 'connection',
  targetId,
  requestId: ctx.requestId ?? null,
  ipPrefix: null,
  detail: JSON.stringify({
    fileId: row.id,
    format: row.format,
    rows: row.rows,
    bytes: row.bytes,
    ...(ctx.via ? { via: ctx.via } : {}),
  }),
});
