import type { TagProgramErrorCode } from '../../../shared/contracts/nfc-tag-programs.ts';
import { exists } from '../../platform/authority-cond.ts';
import { entitled } from '../../platform/authority-entitled.ts';
import { loadKekRing } from '../../platform/crypto.ts';
import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import type { KeyScope } from './keyset-seal.ts';
import { Ntag424Error } from './ntag424/bytes.ts';
import { programTables } from './program-keying.ts';
import { programError } from './program-recover.ts';
import { openSession, type SessionState } from './program-seal.ts';
import { moveKeying } from './repo-keying.ts';
import {
  type ProgramAuthority,
  type ProgramRow,
  programById,
  programGrant,
} from './repo-programs.ts';
import { moveProgram } from './repo-programs-write.ts';
import { auditWho } from './tag-write-authority.ts';

export const actorKeyOf = (a: ProgramAuthority) => `${a.actor.type}:${a.actor.id}`;

export const scopeOf = (row: Pick<ProgramRow, 'orgId' | 'mode' | 'keysetId'>): KeyScope => ({
  orgId: row.orgId,
  mode: row.mode,
  keysetId: row.keysetId,
});

/** A program of the caller's tenant with its session open, for the device that holds it. */
export interface Hold {
  row: ProgramRow;
  session: SessionState;
}

export const notFound = () => new NotFoundError('Tag setup not found.', 'TAG_NOT_FOUND');

/** The audit of a program event: names the scanner or key, never the tag. */
export const programAudit = (
  a: ProgramAuthority,
  row: Pick<ProgramRow, 'id' | 'hint'>,
  action: string,
  detail: Record<string, unknown> = {},
) => ({
  orgId: a.orgId,
  actorType: (a.creator?.type ?? (a.actor.type === 'scanner' ? 'scanner' : 'api_key')) as
    | 'scanner'
    | 'api_key'
    | 'user',
  actorId: a.creator?.id ?? a.actor.id,
  action,
  targetType: 'tag_program',
  targetId: row.id,
  detail: {
    hint: row.hint,
    ...auditWho(a).detail,
    ...(a.actor.staffId ? { staffId: a.actor.staffId } : {}),
    ...(a.actor.userId ? { userId: a.actor.userId } : {}),
    ...(a.relay ? { relay: a.relay } : {}),
    ...detail,
  },
});

/**
 * Ends a hold that did not finish: back to `interrupted` when the row holds intended keys (the tag may hold
 * them too, so the next hold resumes), else `failed`. The session is cleared in the same statement. Always
 * throws the refusal for `code`.
 */
export async function endHold(
  ctx: ServiceContext,
  a: ProgramAuthority,
  row: ProgramRow,
  code: TagProgramErrorCode,
  options: { to?: 'failed' | 'interrupted'; audit?: string } = {},
): Promise<never> {
  const to = options.to ?? (row.intended ? 'interrupted' : 'failed');
  const keyed = a.keying && to === 'failed' ? a.keying : null;
  const g = programGrant(ctx, a, undefined, keyed ? programTables(a) : undefined);
  if (keyed) moveKeying(g, keyed.id, { status: 'failed' });
  moveProgram(g, row.id, {
    from: ['started', 'scripted', 'interrupted'],
    to,
    toStep: 'auth',
    now: ctx.clock.now(),
    errorCode: code,
    session: null,
    fence: row.session,
  });
  grantedAudit(
    g,
    ctx,
    programAudit(a, row, 'nfc_tag.program_failed', { code: options.audit ?? code }),
    [exists('nfc_tag_programs', { id: row.id, state: to })],
  );
  await g.commit();
  ctx.log.warn('nfc.program.ended', { orgId: row.orgId, code, programId: row.id, hint: row.hint });
  throw programError(code);
}

/**
 * First keying hands key material to the relay: a scanner credential (anything but `api`) never begins or
 * continues it, whatever the routes checked, its report says or its transport is. Only an API key relays `blank`;
 * a call that names no relay at all is refused too.
 */
export function refuseScannerBlank(
  ctx: ServiceContext,
  a: ProgramAuthority,
  purpose: string,
): void {
  // A key job's blank is the app's own keying of a page-keying keyset (BK-S1); its routes check the keying row.
  if (purpose !== 'blank' || a.relay?.platform === 'api' || a.jobKind === 'key') return;
  ctx.log.warn('nfc.program.relay_refused', {
    orgId: a.orgId,
    code: 'TAG_PROGRAM_RELAY',
    reason: 'blank',
  });
  throw programError('TAG_PROGRAM_RELAY');
}

/** Loads the hold a call continues. A row that is not live, or not this device's, reads as not found. */
export async function loadHold(
  ctx: ServiceContext,
  a: ProgramAuthority,
  id: string,
  options: { lenient?: boolean } = {},
): Promise<Hold> {
  const row = await programById(ctx.env.DB, a.orgId, a.mode, id);
  if (!row) throw notFound();
  refuseScannerBlank(ctx, a, row.purpose);
  if (!row.session || (row.state !== 'started' && row.state !== 'scripted'))
    throw programError('TAG_PROGRAM_FAILED');
  const session = await openSession(await loadKekRing(ctx.env), scopeOf(row), row.id, row.session);
  if (session.by !== actorKeyOf(a)) throw notFound();
  // The hold audits as it started; a continuation from another platform is not the relay that began it.
  if (a.relay?.platform !== session.relay?.platform) throw programError('TAG_PROGRAM_RELAY');
  if (a.relay && session.relay) a.relay = session.relay;
  if (!options.lenient && ctx.clock.now() > row.expiresAt)
    return endHold(ctx, a, row, 'TAG_PROGRAM_EXPIRED');
  return { row, session };
}

/** The nfc entitlement, still on: part of every grant that touches a tag. */
export const nfcChecks = () => [entitled('nfc', 'secure')];

/**
 * Runs a builder that parses or builds protocol messages: a refusal of the tag library (or a counter or size
 * limit) ends the hold with the code the device understands, never an unmapped error.
 */
export async function guarded<T>(
  ctx: ServiceContext,
  a: ProgramAuthority,
  row: ProgramRow,
  build: () => T | Promise<T>,
): Promise<T> {
  try {
    return await build();
  } catch (error) {
    if (error instanceof RangeError) return endHold(ctx, a, row, 'TAG_PROGRAM_FAILED');
    if (error instanceof Ntag424Error) return endHold(ctx, a, row, 'TAG_PROGRAM_FAILED');
    throw error;
  }
}
