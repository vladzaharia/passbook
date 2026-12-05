import type { z } from 'zod';
import type { TagProgramStepSchema } from '../../../shared/contracts/nfc-tag-programs.ts';
import { loadKekRing } from '../../platform/crypto.ts';
import { randomBytes } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { SW, splitResponse } from './ntag424/apdu.ts';
import { authFinish, authFirstApdu, authPart2 } from './ntag424/ev2.ts';
import { endHold, type Hold, nfcChecks, scopeOf } from './program-hold.ts';
import { mapNtag, programError } from './program-recover.ts';
import { hex, openIntended, type SessionState, sealSession, unhex } from './program-seal.ts';
import { type ProgramAuthority, programGrant } from './repo-programs.ts';
import { changed, moveProgram } from './repo-programs-write.ts';

type Step = z.infer<typeof TagProgramStepSchema>;

/** Proofs a hold asks for: a relay that fails them has no more tries. */
const PROVE_TRIES = 3;

/** Moves the scripted row on with a new session; a call that lost the race to another gets a refusal and no answer. */
async function save(
  ctx: ServiceContext,
  a: ProgramAuthority,
  hold: Hold,
  state: SessionState,
): Promise<void> {
  const { row } = hold;
  const g = programGrant(ctx, a, nfcChecks());
  const move = moveProgram(g, row.id, {
    from: ['scripted'],
    step: 'result',
    to: 'scripted',
    toStep: 'result',
    now: ctx.clock.now(),
    session: await sealSession(await loadKekRing(ctx.env), scopeOf(row), row.id, state),
    fence: row.session,
  });
  if (!changed(await g.commit(), g, move)) throw programError('TAG_PROGRAM_FAILED');
}

/**
 * A rekey's script ends on ChangeKey 0, which the tag answers with a bare 9100 that nothing in it proves: a relay
 * can answer it and leave the tag on the old K0. So before the new keys are committed the tag must open a fresh
 * authentication under the new K0. This asks for it: the device sends auth part 1 and gets part 2 from `/reauth`,
 * then repeats `/result` with the tag's part 3.
 */
export async function askProve(
  ctx: ServiceContext,
  a: ProgramAuthority,
  hold: Hold,
): Promise<Step> {
  const { row, session } = hold;
  // A repeat of the bare result while a proof is owed counts as a try, so it cannot re-ask without limit.
  const tries = session.prove ? session.prove.tries + 1 : 0;
  if (tries >= PROVE_TRIES) return endHold(ctx, a, row, 'TAG_PROGRAM_FAILED');
  await save(ctx, a, hold, { ...session, prove: { tries } });
  return { next: 'reauth', apdus: [hex(authFirstApdu(0))] };
}

/** Auth part 2 under the intended K0 for the proof's part 1, with a fresh RndA that stays here. */
export async function proveReauth(
  ctx: ServiceContext,
  a: ProgramAuthority,
  hold: Hold,
  answer: string,
): Promise<{ apdus: string[] }> {
  const { row, session } = hold;
  const prove = session.prove;
  if (!prove || !row.intended) throw programError('TAG_PROGRAM_FAILED');
  if (prove.auth1 === answer && prove.part2) return { apdus: [prove.part2] };
  if (prove.tries >= PROVE_TRIES) return endHold(ctx, a, row, 'TAG_PROGRAM_FAILED');
  const keys = await openIntended(await loadKekRing(ctx.env), scopeOf(row), row.id, row.intended);
  const rndA = randomBytes(16);
  let part2: Awaited<ReturnType<typeof authPart2>>;
  try {
    const response = splitResponse(unhex(answer));
    if (response.sw !== SW.more) return endHold(ctx, a, row, 'TAG_PROGRAM_FAILED');
    part2 = await authPart2(keys[0] as Uint8Array, response.data, rndA);
  } catch (error) {
    return endHold(ctx, a, row, mapNtag(error).code as 'TAG_PROGRAM_FAILED');
  }
  const proof = {
    tries: prove.tries + 1,
    auth1: answer,
    rndA: hex(rndA),
    rndB: hex(part2.rndB),
    part2: hex(part2.apdu),
  };
  await save(ctx, a, hold, { ...session, prove: proof });
  return { apdus: [proof.part2] };
}

/**
 * The tag's part 3 must verify under the intended K0 with this hold's own RndA: only a tag that holds the new K0
 * can make it. Anything else ends the hold, intended keys kept, so the stored K0 stays the old one.
 */
export async function verifyProof(
  ctx: ServiceContext,
  a: ProgramAuthority,
  hold: Hold,
  part3: string,
): Promise<void> {
  const { row, session } = hold;
  const prove = session.prove;
  if (!prove?.rndA || !prove.rndB || !row.intended) throw programError('TAG_PROGRAM_FAILED');
  const keys = await openIntended(await loadKekRing(ctx.env), scopeOf(row), row.id, row.intended);
  try {
    const response = splitResponse(unhex(part3));
    if (response.sw !== SW.ok) throw programError('TAG_PROGRAM_FAILED');
    await authFinish(keys[0] as Uint8Array, 0, unhex(prove.rndA), unhex(prove.rndB), response.data);
  } catch {
    return endHold(ctx, a, row, 'TAG_PROGRAM_FAILED');
  }
}
