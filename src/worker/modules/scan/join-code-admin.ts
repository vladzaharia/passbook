import type {
  ScanJoinCode,
  ScanJoinCodeCreate,
  ScanJoinCodeListItem,
} from '../../../shared/contracts/scanning-sessions-doors.ts';
import { grantedBatchWith } from '../../platform/authority-batch.ts';
import { ConflictError, NotFoundError, ValidationError } from '../../platform/errors.ts';
import type { Settle } from '../../platform/repo-idempotency.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { hashJoinCode, JOIN_CODE_TTL_MS, JOIN_CODES_PER_DOOR, newJoinCode } from './join-code.ts';
import {
  adminActorOf,
  adminGrant,
  audited,
  createdByOf,
  sessionEpoch,
} from './repo-admin-grant.ts';
import {
  addJoinCodeInsert,
  type JoinCodeRow,
  joinCodeRow,
  liveJoinCodeCount,
  liveJoinCodes,
  revokeJoinCodeUpdate,
} from './repo-join-codes.ts';
import type { ScanningSessionRow } from './repo-scanning-sessions.ts';

const TABLES = ['scan_join_codes'];
const gone = () => new NotFoundError('Join code not found.', 'SCAN_JOIN_CODE_NOT_FOUND');

const itemOf = (r: JoinCodeRow): ScanJoinCodeListItem => ({
  id: r.id,
  family: r.family,
  expiresAt: r.expires_at,
  createdAt: r.created_at,
});

/** The code and its link are returned here and nowhere else; only the hash is stored. */
export async function mintJoinCode(
  ctx: ServiceContext,
  userId: string,
  session: ScanningSessionRow,
  input: ScanJoinCodeCreate,
  origin: string,
  authority: TenantPassWrite,
  ip: string | null,
  settle?: Settle<ScanJoinCode>,
  committed?: () => void,
): Promise<ScanJoinCode> {
  // A guest code needs its own screen and setup rows, which a staff door join does not create.
  if (input.family !== 'staff')
    throw new ValidationError(
      'Only staff join codes are available.',
      [],
      'SCAN_JOIN_FAMILY_UNSUPPORTED',
    );
  const now = ctx.clock.now();
  if ((await liveJoinCodeCount(ctx.env.DB, session.org_id, session.id, now)) >= JOIN_CODES_PER_DOOR)
    throw new ConflictError(
      'This door has 20 live join codes. Revoke one or wait for it to expire.',
      'SCAN_JOIN_CODE_LIMIT',
    );
  const id = ctx.ids.id();
  const code = newJoinCode();
  const expiresAt = now + JOIN_CODE_TTL_MS;
  const g = adminGrant(
    ctx,
    'org_mode.scan.join_code.create',
    userId,
    authority,
    session.org_id,
    [sessionEpoch(session.id, session.config_epoch)],
    undefined,
    id,
    TABLES,
  );
  addJoinCodeInsert(g, {
    id,
    sessionId: session.id,
    hash: await hashJoinCode(ctx.env, code),
    family: input.family,
    createdBy: createdByOf(authority, userId),
    now,
    expiresAt,
  });
  g.add(
    audited(g, ctx, {
      orgId: session.org_id,
      ...adminActorOf(authority, userId, ip),
      action: 'scan.join_code.create',
      targetType: 'scanning_session',
      targetId: session.id,
      detail: { codeId: id, family: input.family, expiresAt },
    }),
  );
  const made = { id, code, url: `${origin}/scan#join=${code}`, expiresAt };
  await grantedBatchWith(ctx.env.DB, [g], [], settle ? [settle(made)] : []);
  committed?.();
  return made;
}

export async function listJoinCodes(
  ctx: ServiceContext,
  session: ScanningSessionRow,
): Promise<ScanJoinCodeListItem[]> {
  const rows = await liveJoinCodes(ctx.env.DB, session.org_id, session.id, ctx.clock.now());
  return rows.map(itemOf);
}

/** Revoking a code that is already revoked or expired changes nothing. */
export async function revokeJoinCode(
  ctx: ServiceContext,
  userId: string,
  session: ScanningSessionRow,
  codeId: string,
  authority: TenantPassWrite,
  ip: string | null,
): Promise<void> {
  const row = await joinCodeRow(ctx.env.DB, session.org_id, session.id, codeId);
  if (!row) throw gone();
  if (row.revoked_at !== null) return;
  const g = adminGrant(
    ctx,
    'org_mode.scan.join_code.revoke',
    userId,
    authority,
    session.org_id,
    [],
    undefined,
    codeId,
    TABLES,
  );
  revokeJoinCodeUpdate(g, codeId, ctx.clock.now());
  g.add(
    audited(g, ctx, {
      orgId: session.org_id,
      ...adminActorOf(authority, userId, ip),
      action: 'scan.join_code.revoke',
      targetType: 'scanning_session',
      targetId: session.id,
      detail: { codeId },
    }),
  );
  await grantedBatchWith(ctx.env.DB, [g], []);
}
