import { beforeAll, describe, expect, it } from 'vitest';
import { makeOrg } from '../../../../test/helpers/index.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';
import { handleBillingLinkage } from './jobs-linkage.ts';
import { LINKAGE_SLICE } from './linkage-detect.ts';

let rk: RetentionKit;
beforeAll(async () => {
  rk = await retentionKit();
}, 30_000);

describe('billing.linkage job', () => {
  it('queues the next slice with the same since until the pass is done', async () => {
    for (let i = 0; i < LINKAGE_SLICE + 1; i++) await makeOrg(rk.kit.fx, { preset: 'standard' });
    const ctx = jobCtxOf(rk.kit);
    const sent: { kind: string; since?: number; after?: string }[] = [];
    const jobs = {
      send: async (m: { kind: string; since?: number; after?: string }) => void sent.push(m),
    };
    const env = { ...ctx.env, JOBS: jobs } as unknown as typeof ctx.env;
    let job: { kind: 'billing.linkage'; since?: number; after?: string } = {
      kind: 'billing.linkage',
    };
    for (let i = 0; i < 10; i++) {
      const before = sent.length;
      await handleBillingLinkage(job, { ...ctx, env });
      if (sent.length === before) break;
      job = sent[sent.length - 1] as typeof job;
    }
    expect(sent.length).toBeGreaterThanOrEqual(1);
    expect(sent[0]?.after).toBeTruthy();
    expect(new Set(sent.map((m) => m.since)).size).toBe(1);
    expect(sent.length).toBeLessThan(10);
  });
});
