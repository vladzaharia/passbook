import type { Grant, GrantedStatement } from '../../platform/authority.ts';
import { type Check, exactlyOne } from '../../platform/authority-checks.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { programError } from './program-recover.ts';
import { unhex } from './program-seal.ts';
import { bindKeying, keyingByProgram, moveKeying } from './repo-keying.ts';
import { keyingsBelowCap, noStationKey } from './repo-keying-checks.ts';
import {
  type ProgramAuthority,
  type ProgramKeyset,
  type ProgramRow,
  programGrant,
} from './repo-programs.ts';

/** The tables a program grant writes: a `key` job's also moves its keying row. */
export const programTables = (a: ProgramAuthority): readonly string[] =>
  a.keying ? ['nfc_tag_programs', 'nfc_tag_keying'] : ['nfc_tag_programs'];

/**
 * A `key` job's program runs only while its keying row is still `started`, of this job and keyset. A `bind` (a start or
 * a resume, which builds part 2) also pins the row's program, takes the 3-builds-per-tag budget of the job from the
 * tag's rows together, and re-checks that no station key is bound to the keyset, all in the batch that writes the bind.
 */
export function keyingChecks(a: ProgramAuthority, bind = false): Check[] {
  if (!a.keying || !a.jobId || !a.keysetId) return [];
  return [
    exactlyOne(
      'nfc_tag_keying',
      {
        id: a.keying.id,
        status: 'started',
        job_id: a.jobId,
        keyset_id: a.keysetId,
        ...(bind ? { program_id: a.keying.programId } : {}),
      },
      undefined,
      'stale',
    ),
    ...(bind ? [keyingsBelowCap(a.keying.id), noStationKey(a.keysetId)] : []),
  ];
}

/**
 * The grant of a start or a resume. The keying bind's refusals answer their own codes, and only on a key job's call:
 * a refusal is translated by its reason alone, so the codes are set only where the bind checks run. No check in
 * `a.checks` or `base` may use `limit` or `config` while they are, or it would answer with these codes.
 */
export function bindGrant(ctx: ServiceContext, a: ProgramAuthority, base: Check[]): Grant {
  const keyed = keyingChecks(a, true);
  return programGrant(
    ctx,
    a,
    [...base, ...keyed],
    programTables(a),
    keyed.length > 0 ? { limit: 'TAG_JOB_TAG_RETRIES', config: 'KEYSET_NOT_PROGRAMMABLE' } : {},
  );
}

/** A blank on a page-keying keyset is for a `key` job alone; that job keys on its own keyset and nothing else. */
export function refuseKeyFence(a: ProgramAuthority, rekey: boolean, keyset: ProgramKeyset): void {
  if (rekey) return;
  if (keyset.pageKeying !== (a.jobKind === 'key')) throw programError('KEYSET_NOT_PROGRAMMABLE');
  if (a.jobKind === 'key' && !a.keying) throw programError('TAG_PROGRAM_FAILED');
}

/**
 * The one thing an `nfc:keys` station may do on a page-keying keyset: finish a blank a key job tore (its keying row
 * is still `started`). Never a fresh start, so a station still keys no blank on that keyset itself.
 */
export async function finishesTornKey(
  ctx: ServiceContext,
  a: ProgramAuthority,
  open: ProgramRow | null,
  keyset: ProgramKeyset,
): Promise<boolean> {
  if (open?.purpose !== 'blank' || !keyset.pageKeying) return false;
  // An `nfc:keys` key is never bound to a keyset; a station key (`nfc:program`) always is, and may not finish.
  if (a.jobKind || a.actor.type !== 'api_key' || a.keysetId) return false;
  return (await keyingByProgram(ctx.env.DB, a.orgId, a.mode, open.id)) !== null;
}

const TRANSPORTS = ['builtin', 'usb', 'bluetooth'] as const;
/** The relay transport as the column holds it, or none. */
export const programTransport = (t: string | undefined): 'builtin' | 'usb' | 'bluetooth' | null =>
  TRANSPORTS.find((x) => x === t) ?? null;

/**
 * The bind of a `key` program's hold, written with the attempt that carries it: the auth1 challenge and the hash of
 * the 32 bytes of auth part 2 (the APDU `90 AF 00 00 20 <32> 00`), so the shell checks what it relays. A keying that
 * takes over a program another keying held fails that one in the same grant.
 */
export async function bindKeyingHold(
  ctx: ServiceContext,
  g: Grant,
  a: ProgramAuthority,
  programId: string,
  hold: { auth1: string; part2: string },
  expiresAt: number,
): Promise<GrantedStatement | null> {
  if (!a.keying) return null;
  const prior = await keyingByProgram(ctx.env.DB, a.orgId, a.mode, programId);
  if (prior && prior.id !== a.keying.id) moveKeying(g, prior.id, { status: 'failed' });
  return bindKeying(
    g,
    a.keying.id,
    {
      programId,
      challenge: hold.auth1.toLowerCase(),
      part2Sha256: await sha256Hex(unhex(hold.part2).slice(5, 37)),
      expiresAt,
    },
    a.keying.programId,
  );
}
