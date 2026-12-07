import { TagJobAnyErrorCodeSchema } from '../../../shared/contracts/nfc-tag-jobs.ts';
import type { TagRead } from '../../../shared/contracts/nfc-tag-read.ts';
import { ApiError } from '../../lib/errors.ts';
import type { ItemSession } from './api.ts';
import type { ErrorCode, HoldCode, Perform, PerformResult } from './runner-types.ts';

/** The three G-8 keyless frames and the signature read (`blank-keying.md` §1), each its own bridge op. */
const GET_VERSION = ['9060000000', '90AF000000', '90AF000000'] as const;
const READ_SIG = '903C0000010000';
/** Auth part 1 under the zero key: the one `90 71` allowed before the lift (the lifted frame is the server's part 2). */
const AUTH_PART_1 = '9071000002000000';
const SW_OK = '9100';
const SW_MORE = '91AF';
const MAX_REAUTH = 3;

/**
 * What the bridge answers. `lost` is a `tagLost` event or a refused frame, the tag is gone either way
 * (`partial` holds the answers that came before a mid-script tear). `refused` is a hold the shell would not act on.
 */
export type BridgeStep<T> =
  | { type: 'ok'; value: T }
  | { type: 'lost'; partial?: string[] }
  /** `partial` is what answered before a refusal part way through a batch (the page keeps it for the script). */
  | { type: 'refused'; code: HoldCode; partial?: string[] }
  /** The shell's allow-list stopped a frame (`APDU_REFUSED`): a relay failure, not a lost tag. */
  | { type: 'relay'; partial?: string[] };

/** The page's side of the program bridge for one tag (`tag-program-bridge.ts`), over a key transport. */
export interface KeyBridge {
  transport: 'builtin' | 'usb';
  /** `tagSession` read: waits for a tag. `aborted` is the caller's signal, `timeout` the sheet's. */
  open(o: {
    signal: AbortSignal;
  }): Promise<
    { type: 'tag'; session: string; uid: string } | { type: 'aborted' } | { type: 'timeout' }
  >;
  /** `tagSessionHold` for `hold`; the shell fetches and verifies it each time. */
  hold(session: string, hold: string, expiresAt: number): Promise<BridgeStep<true>>;
  /** `apdu`: one response per frame, status word included. */
  apdu(session: string, apdus: string[]): Promise<BridgeStep<string[]>>;
  /** The URL read back as a tap, after the script. `signal` is the job's: a cancel ends the wait for the tap. */
  readBack(session: string, signal: AbortSignal): Promise<BridgeStep<TagRead>>;
  end(session: string): void;
}

const hex = (r: string | undefined, bytes: number, sw: string): string | null => {
  const body = r?.toUpperCase();
  if (!body?.endsWith(sw)) return null;
  const data = body.slice(0, -4);
  return data.length === bytes * 2 ? data : null;
};

/**
 * The `key` job's perform: one blank tag, read to result (`blank-keying.md` §1). A tag lost after the program
 * started comes back as `tagLost` with its session; the next tap reuses the open keying for the same UID.
 * Never posts `/result` unless the whole script ran.
 */
export function createKeyPerform(bridge: KeyBridge): Perform {
  return async (job, ctx) => {
    const opened = await bridge.open({ signal: ctx.signal });
    if (opened.type === 'aborted') return { type: 'cancelled' };
    if (opened.type === 'timeout') return { type: 'timeout' };
    const { session, uid } = opened;
    ctx.onHolding();
    let program: ItemSession | undefined;
    let responses: string[] | undefined;
    const lost = (partial?: string[]): PerformResult => ({
      type: 'tagLost',
      tag: uid,
      ...(program ? { session: program } : {}),
      ...(partial?.length ? { responses: partial } : {}),
    });
    const refused = (code: HoldCode): PerformResult => ({
      type: 'refused',
      code,
      tag: uid,
      ...(program ? { session: program } : {}),
    });
    const fail = (code: ErrorCode): PerformResult => ({
      type: 'failed',
      code,
      tag: uid,
      ...(program ? { session: program } : {}),
      ...(responses ? { responses } : {}),
    });
    const stop = (
      r:
        | { type: 'lost'; partial?: string[] }
        | { type: 'refused'; code: HoldCode }
        | { type: 'relay'; partial?: string[] },
    ): PerformResult =>
      r.type === 'refused'
        ? refused(r.code)
        : r.type === 'relay'
          ? fail('TAG_PROGRAM_RELAY')
          : lost(r.partial);
    try {
      const frames: string[] = [];
      for (const f of [...GET_VERSION, READ_SIG]) {
        const r = await bridge.apdu(session, [f]);
        if (r.type !== 'ok') return stop(r);
        frames.push(r.value[0] ?? '');
      }
      // GetVersion answers 7, 7 and 14 bytes: 28 in all.
      const parts = [7, 7, 14].map((n, i) => hex(frames[i], n, i < 2 ? SW_MORE : SW_OK));
      const version = parts.join('');
      const sig = hex(frames[3], 56, SW_OK);
      if (parts.some((x) => x === null) || version.length !== 56 || !sig) {
        return fail('TAG_NOT_GENUINE');
      }
      const transport = bridge.transport;
      const keying = await ctx.api.startTagJobKeying(job.id, {
        idem: ctx.id(),
        uid,
        version,
        sig,
        transport,
      });
      const hold = () => bridge.hold(session, keying.holdId, keying.expiresAt);
      const held1 = await hold();
      if (held1.type !== 'ok') return stop(held1);
      const p1 = await bridge.apdu(session, [AUTH_PART_1]);
      if (p1.type !== 'ok') return stop(p1);
      const auth1 = hex(p1.value[0], 16, SW_MORE);
      if (!auth1) return fail('TAG_PROGRAM_RELAY');
      const started = await ctx.api.startTagProgram({
        jobId: job.id,
        keyingId: keying.holdId,
        idem: ctx.id(),
        uid,
        version,
        sig,
        auth1,
        transport,
      });
      program = { kind: 'program', id: started.id };
      // The second fetch carries `challenge` and `part2Sha256`: the shell sends part 2 only if both match.
      const held2 = await hold();
      if (held2.type !== 'ok') return stop(held2);
      let part2 = started.apdus;
      let step: Awaited<ReturnType<typeof ctx.api.tagProgramAuth>> | undefined;
      for (let tries = 0; tries <= MAX_REAUTH; tries++) {
        const sent = await bridge.apdu(session, part2);
        if (sent.type !== 'ok') return stop(sent);
        step = await ctx.api.tagProgramAuth(program.id, sent.value.slice(0, 1));
        while (step.next === 'probe') {
          const probed = await bridge.apdu(session, step.apdus);
          if (probed.type !== 'ok') return stop(probed);
          step = await ctx.api.tagProgramProbe(program.id, probed.value);
        }
        if (step.next !== 'reauth') break;
        const again = await bridge.apdu(session, step.apdus);
        if (again.type !== 'ok') return stop(again);
        part2 = (await ctx.api.tagProgramReauth(program.id, again.value.slice(0, 1))).apdus;
      }
      if (step?.next !== 'script') return fail('TAG_PROGRAM_FAILED');
      const ran = await bridge.apdu(session, step.apdus);
      if (ran.type !== 'ok') {
        if (ran.type === 'relay' && ran.partial?.length) responses = ran.partial;
        return stop(ran);
      }
      responses = ran.value;
      const clean =
        responses.length === step.apdus.length &&
        responses.every((r) => r.toUpperCase().endsWith(SW_OK));
      if (!clean) return fail('TAG_PROGRAM_FAILED');
      const readback = await bridge.readBack(session, ctx.signal);
      if (readback.type !== 'ok') {
        if (ctx.signal.aborted) return { type: 'cancelled', tag: uid, session: program, responses };
        return readback.type === 'lost' ? lost(responses) : stop(readback);
      }
      const pid = program.id;
      const body = { jobId: job.id, responses, readback: readback.value };
      const done = await ctx.api.tagProgramResult(pid, body).catch((error: unknown) => {
        // The answer never came: the server may have keyed and counted this tag. A repeat gets the first answer.
        if ((error as { status?: unknown }).status !== 0) throw error;
        return ctx.api.tagProgramResult(pid, body);
      });
      // Blank keying never asks to prove (`askProve` is rekey only); a step here is a failure the abort keeps recoverable.
      if (!('state' in done)) return fail('TAG_PROGRAM_FAILED');
      return { type: 'written', tag: uid };
    } catch (error) {
      const code = TagJobAnyErrorCodeSchema.safeParse(
        error instanceof ApiError ? error.code : null,
      );
      return fail(code.success ? code.data : 'TAG_PROGRAM_RELAY');
    } finally {
      bridge.end(session);
    }
  };
}
