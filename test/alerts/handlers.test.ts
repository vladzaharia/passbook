import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker, { Alerts } from '../../workers/alerts/src/index.ts';
import type { AlertsEnv, Hit } from '../../workers/alerts/src/types.ts';
import { trace } from './harness.ts';

const line = (code: string) => trace({ lines: [['error', JSON.stringify({ code })]] });

function rig() {
  const calls = {
    ingest: [] as { hits: Hit[]; beats: string[] }[],
    digest: [] as number[],
    recipients: [] as string[][],
  };
  const env = {
    STATE: {
      getByName: () => ({
        ingest: async (hits: Hit[], beats: string[]) => void calls.ingest.push({ hits, beats }),
        digest: async (now: number) => void calls.digest.push(now),
        setRecipients: async (emails: string[]) => void calls.recipients.push(emails),
        health: () => ({ recipients: 1 }),
      }),
    },
  } as unknown as AlertsEnv;
  const waits: Promise<unknown>[] = [];
  const ctx = {
    waitUntil: (p: Promise<unknown>) => void waits.push(p),
  } as unknown as ExecutionContext;
  return { calls, env, ctx, waits };
}

beforeEach(() => vi.useFakeTimers({ now: Date.UTC(2026, 11, 3, 14, 0, 0) }));
afterEach(() => vi.useRealTimers());

describe('alerts handlers', () => {
  it('tail sends the first hit and the day heartbeat at once, then batches the rest', async () => {
    const { calls, env, ctx, waits } = rig();
    await worker.tail?.([line('BREAKGLASS_USED')], env, ctx);
    expect(calls.ingest).toHaveLength(1);
    expect(calls.ingest[0]?.beats).toEqual(['wallet']);
    for (let i = 0; i < 20; i++) await worker.tail?.([line('BREAKGLASS_USED')], env, ctx);
    expect(calls.ingest).toHaveLength(1);
    expect(waits).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(6000);
    await Promise.all(waits);
    expect(calls.ingest).toHaveLength(2);
    expect(calls.ingest[1]?.hits).toMatchObject([{ code: 'BREAKGLASS_USED', n: 20 }]);
    expect(calls.ingest[1]?.beats).toEqual([]);
  });

  it('tail makes no object call for a quiet line from a producer already seen today', async () => {
    const { calls, env, ctx } = rig();
    await worker.tail?.([trace({})], env, ctx);
    const before = calls.ingest.length;
    await worker.tail?.([trace({})], env, ctx);
    expect(calls.ingest).toHaveLength(before);
  });

  it('scheduled runs the digest at the scheduled time', async () => {
    const { calls, env } = rig();
    await worker.scheduled?.({ scheduledTime: 123 } as ScheduledController, env);
    expect(calls.digest).toEqual([123]);
  });

  it('the Alerts RPC passes setRecipients and health to the object', async () => {
    const { calls, env } = rig();
    const rpc = new Alerts({} as ExecutionContext, env);
    await rpc.setRecipients(['a@example.test']);
    expect(calls.recipients).toEqual([['a@example.test']]);
    expect(await rpc.health()).toEqual({ recipients: 1 });
  });
});
