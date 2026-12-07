import { TagJobAnyErrorCodeSchema } from '../../../shared/contracts/nfc-tag-jobs.ts';
import type { TagRead } from '../../../shared/contracts/nfc-tag-read.ts';
import { ApiError } from '../../lib/errors.ts';
import type { ItemSession } from './api.ts';
import type { ErrorCode, Perform, PerformResult } from './runner-types.ts';

/** The three G-8 keyless frames and the signature read (`blank-keying.md` §1), each its own bridge op. */
const GET_VERSION = ['9060000000', '90AF000000', '90AF000000'] as const;
const READ_SIG = '903C0000010000';
/** Auth part 1 under the zero key: the one frame the shell lifts for a `blank` hold. */
const AUTH_PART_1 = '9071000002000000';
const SW_OK = '9100';
const MAX_REAUTH = 3;

/** What the bridge answers; `lost` is a `tagLost` event or a refused frame, the tag is gone either way. */
export type BridgeStep<T> = { type: 'ok'; value: T } | { type: 'lost' };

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
  /** The URL read back as a tap, after the script. */
  readBack(session: string): Promise<BridgeStep<TagRead>>;
  end(session: string): void;
}

const hex = (r: string | undefined, bytes: number): string | null => {
  const body = r?.toUpperCase();
  if (!body?.endsWith(SW_OK) && !body?.endsWith('91AF')) return null;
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
    const lost = (): PerformResult => ({
      type: 'tagLost',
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
    try {
      const frames: string[] = [];
      for (const f of [...GET_VERSION, READ_SIG]) {
        const r = await bridge.apdu(session, [f]);
        if (r.type === 'lost') return lost();
        frames.push(r.value[0] ?? '');
      }
      // GetVersion answers 7, 7 and 14 bytes: 28 in all.
      const version = [7, 7, 14].map((n, i) => hex(frames[i], n)).join('');
      const sig = hex(frames[3], 56);
      if (version.length !== 56 || !sig) return fail('TAG_NOT_GENUINE');
      const transport = bridge.transport;
      const keying = await ctx.api.startTagJobKeying(job.id, {
        idem: ctx.id(),
        uid,
        version,
        sig,
        transport,
      });
      const hold = () => bridge.hold(session, keying.holdId, keying.expiresAt);
      if ((await hold()).type === 'lost') return lost();
      const p1 = await bridge.apdu(session, [AUTH_PART_1]);
      if (p1.type === 'lost') return lost();
      const auth1 = hex(p1.value[0], 16);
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
      if ((await hold()).type === 'lost') return lost();
      let part2 = started.apdus;
      let step: Awaited<ReturnType<typeof ctx.api.tagProgramAuth>> | undefined;
      for (let tries = 0; tries <= MAX_REAUTH; tries++) {
        const sent = await bridge.apdu(session, part2);
        if (sent.type === 'lost') return lost();
        step = await ctx.api.tagProgramAuth(program.id, sent.value.slice(0, 1));
        while (step.next === 'probe') {
          const probed = await bridge.apdu(session, step.apdus);
          if (probed.type === 'lost') return lost();
          step = await ctx.api.tagProgramProbe(program.id, probed.value);
        }
        if (step.next !== 'reauth') break;
        const again = await bridge.apdu(session, step.apdus);
        if (again.type === 'lost') return lost();
        part2 = (await ctx.api.tagProgramReauth(program.id, again.value.slice(0, 1))).apdus;
      }
      if (step?.next !== 'script') return fail('TAG_PROGRAM_FAILED');
      const ran = await bridge.apdu(session, step.apdus);
      if (ran.type === 'lost') return lost();
      responses = ran.value;
      const clean =
        responses.length === step.apdus.length &&
        responses.every((r) => r.toUpperCase().endsWith(SW_OK));
      if (!clean) return fail('TAG_PROGRAM_FAILED');
      const readback = await bridge.readBack(session);
      if (readback.type === 'lost') return lost();
      const done = await ctx.api.tagProgramResult(program.id, {
        jobId: job.id,
        responses,
        readback: readback.value,
      });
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
