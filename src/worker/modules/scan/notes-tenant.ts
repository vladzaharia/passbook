import type { z } from 'zod';
import {
  PASS_NOTE_CAP,
  type PassNote,
  type PassNoteRequestSchema,
  type PassNotes,
} from '../../../shared/contracts/scan-history.ts';
import type { AuthContext } from '../../platform/auth.ts';
import { grant } from '../../platform/authority.ts';
import { exists } from '../../platform/authority-cond.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { ConflictError, ForbiddenError, NotFoundError } from '../../platform/errors.ts';
import { enforceRateLimit } from '../../platform/rate-limit.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import { tenantAuthorityOf } from '../passes/http.ts';
import { capabilityChecks, tenantPrincipal } from '../passes/repo-authority.ts';
import { getPass } from '../passes/repo-read-pass.ts';
import { passIs } from './notes.ts';
import { auditPassRead } from './repo-read-audit.ts';
import { type NoteRow, noteById, noteByKey, underCap } from './repo-notes.ts';
import { keyHasTerminals, listPassNotes } from './repo-notes-tenant.ts';

type KeyAuth = Extract<AuthContext, { kind: 'api_key' }>;

const keyNote = (row: NoteRow): PassNote => ({
  id: row.id,
  at: row.created_at,
  body: row.body,
  by: row.author_name,
  own: false,
  edited: row.edited_at !== null,
});

/** The pass as a missing one unless it is the key's org's, in the key's mode and live. */
async function passOfKey(ctx: ServiceContext, orgId: string, mode: string, passId: string) {
  const pass = await getPass(ctx.env.DB, passId, orgId);
  if (
    !pass ||
    pass.orgId !== orgId ||
    pass.mode !== mode ||
    pass.deletedAt !== null ||
    pass.removedAt !== null ||
    pass.testDataQuarantined
  )
    throw new NotFoundError('Pass not found.', 'PASS_NOT_FOUND');
  return pass;
}

/** `GET /scans/passes/{passId}/notes` for an org key with `scans:read`. */
export async function keyNotes(
  ctx: ServiceContext,
  auth: KeyAuth,
  orgId: string,
  passId: string,
): Promise<PassNotes> {
  await enforceRateLimit(ctx.env, 'RL_SCAN_LOOKUP', `note:key:read:${auth.keyId}`);
  const authority = await tenantAuthorityOf(ctx, auth, orgId, 'scanning:read');
  const pass = await passOfKey(ctx, orgId, authority.mode, passId);
  const rows = await listPassNotes(ctx.env.DB, {
    orgId,
    mode: authority.mode,
    passId,
    generation: pass.credentialGeneration,
    limit: PASS_NOTE_CAP,
  });
  await auditPassRead(
    ctx,
    { orgId, actor: { type: 'api_key', id: auth.keyId } },
    passId,
    'scan.note.read',
    rows.length,
  );
  return { items: rows.map(keyNote) };
}

/** `POST /scans/passes/{passId}/notes` for an org key with `scans:write`. The audit row never holds the text. */
export async function keyAddNote(
  ctx: ServiceContext,
  auth: KeyAuth,
  orgId: string,
  passId: string,
  input: z.infer<typeof PassNoteRequestSchema>,
): Promise<PassNote> {
  await enforceRateLimit(ctx.env, 'RL_SCAN_LOOKUP', `note:key:${auth.keyId}`);
  // `scans:write` is the terminal scope, so only an org key (no terminals) passes, and only then as a desk-level caller.
  if (await keyHasTerminals(ctx.env.DB, auth.keyId))
    throw new ForbiddenError('A terminal key cannot add notes.', 'NOTE_ROLE');
  const authority = await tenantAuthorityOf(ctx, auth, orgId, 'passes:operate', { tillKey: true });
  const pass = await passOfKey(ctx, orgId, authority.mode, passId);
  const scope = { orgId, mode: authority.mode, passId, generation: pass.credentialGeneration };
  const earlier = await noteByKey(ctx.env.DB, scope, input.idempotencyKey);
  if (earlier) return keyNote(earlier);
  const now = ctx.clock.now();
  const id = ctx.ids.ordered(now);
  const g = grant(ctx, {
    purpose: 'org_mode.scan.note',
    principal: tenantPrincipal(authority),
    checks: [...capabilityChecks(authority), passIs(passId, pass)],
    tables: ['pass_notes'],
  });
  const inserted = g.insertSelect(
    'pass_notes',
    [
      'id',
      'pass_id',
      'credential_generation',
      'body',
      'author_name',
      'author_staff_id',
      'scanner_id',
      'idempotency_key',
      'created_at',
    ],
    [
      id,
      passId,
      pass.credentialGeneration,
      input.body,
      'API key',
      null,
      null,
      input.idempotencyKey,
      now,
    ],
    { returning: ['id'], when: [underCap(passId)] },
  );
  grantedAudit(
    g,
    ctx,
    {
      orgId,
      actorType: 'api_key',
      actorId: auth.keyId,
      action: 'scan.note.add',
      targetType: 'pass',
      targetId: passId,
      detail: { via: 'api', chars: input.body.length },
    },
    [exists('pass_notes', { id })],
  );
  let results: Awaited<ReturnType<typeof g.commit>>;
  try {
    results = await g.commit();
  } catch (error) {
    if (classifyD1Error(error)?.kind !== 'unique') throw error;
    const twin = await noteByKey(ctx.env.DB, scope, input.idempotencyKey);
    if (!twin) throw error;
    return keyNote(twin);
  }
  if (!(results[g.indexOf(inserted)]?.results ?? []).length) {
    await passOfKey(ctx, orgId, authority.mode, passId);
    throw new ConflictError('This pass has all the notes it can hold.', 'NOTE_CAP');
  }
  const row = await noteById(ctx.env.DB, scope, id);
  if (!row) throw new NotFoundError('Pass not found.', 'PASS_NOT_FOUND');
  return keyNote(row);
}
