import type { Actor } from '../../platform/context.ts';
import type { AuditEntry } from '../audit/types.ts';
import type { FileRow } from './repo-files.ts';
import { auditActor } from './service-shared.ts';

/** The audit entry of a file write, for the grant batch that makes the write. */
export const auditFile = (
  actor: Actor,
  orgId: string,
  action:
    | 'connection.file_upload'
    | 'connection.file_reparse'
    | 'connection.file_apply'
    | 'connection.file_discard',
  targetId: string | null,
  row: FileRow,
): AuditEntry => ({
  orgId,
  ...auditActor(actor),
  action,
  targetType: 'connection',
  targetId,
  detail: { fileId: row.id, format: row.format, rows: row.rows, bytes: row.bytes },
});
