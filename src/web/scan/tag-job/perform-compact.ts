import type { TagRead } from '../../../shared/contracts/nfc-tag-read.ts';
import { programCompact, type Relay } from '../input/tag-write/compact-type2.ts';
import type { ItemSession } from './api.ts';
import type { Perform, PerformResult } from './runner-types.ts';

export interface CompactBridge {
  open(
    signal: AbortSignal,
  ): Promise<{ type: 'tag'; session: string; read: TagRead } | { type: 'aborted' | 'timeout' }>;
  hold(session: string, hold: string, expiresAt: number): Promise<boolean>;
  relay(session: string): Relay;
  end(session: string): void;
}

export function performCompact(bridge: CompactBridge): Perform {
  return async (job, ctx): Promise<PerformResult> => {
    const opened = await bridge.open(ctx.signal);
    if (opened.type !== 'tag') return { type: opened.type === 'aborted' ? 'cancelled' : 'timeout' };
    const { session, read } = opened;
    let write: ItemSession | undefined;
    try {
      if (ctx.signal.aborted) return { type: 'cancelled' };
      if (
        !job.compact ||
        job.kind !== 'write' ||
        read.ndef ||
        read.incomplete ||
        (read.record && read.record.state !== 'absent')
      )
        return { type: 'failed', code: 'TAG_JOB_MISMATCH' };
      ctx.onHolding();
      const image = await ctx.api.startTagJobItem(job.id, { idem: ctx.id(), read, compact: true });
      if ('linked' in image) return { type: 'failed', code: 'TAG_JOB_MISMATCH' };
      write = { kind: 'write', id: image.id };
      if (
        !image.record ||
        !image.payload ||
        ctx.signal.aborted ||
        !(await bridge.hold(session, image.id, image.expiresAt))
      )
        return { type: 'refused', code: 'HOLD_UNVERIFIED', session: write };
      const send = bridge.relay(session);
      const readback = await programCompact(read, image, (frames) =>
        ctx.signal.aborted ? Promise.resolve(null) : send(frames),
      );
      if (ctx.signal.aborted) return { type: 'cancelled', session: write };
      const body = { readback, lockApplied: 'none' as const };
      const complete = () =>
        ctx.api.completeTagWrite(image.id, body, { retry: false, signal: ctx.signal });
      // The server checks the original hold and complete image before returning a prior receipt.
      // Only recover a lost acknowledgement. Never reopen the reader or send any write frame twice.
      const done = await complete().catch((error: unknown) => {
        if (ctx.signal.aborted || (error as { status?: unknown })?.status !== 0) throw error;
        return complete();
      });
      return done.state === 'completed' && done.tag && !done.refusal
        ? { type: 'written' }
        : { type: 'failed', code: 'TAG_READBACK_MISMATCH', session: write };
    } catch {
      return {
        type: 'failed',
        code: write ? 'TAG_READBACK_MISMATCH' : 'TAG_JOB_MISMATCH',
        ...(write ? { session: write } : {}),
      };
    } finally {
      bridge.end(session);
    }
  };
}
