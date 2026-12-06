import { beforeAll, describe, expect, it } from 'vitest';
import { type JobFixture, jobFixture } from './tag-jobs-test-fixtures.ts';
import { ringTagJob } from './tag-job-ring.ts';

let f: JobFixture;
beforeAll(async () => {
  f = await jobFixture();
});

const at = (scannerId: string) => ({ orgId: f.kit.org.id, mode: 'live' as const, scannerId });

describe('ringTagJob', () => {
  it('reaches the device socket and counts it', async () => {
    const d = await f.device();
    const reached = await ringTagJob(f.kit.ctx, at(d.scanner.id), { id: 'tj-r1', expiresAt: 99 });
    expect(reached).toBe(1);
    await f.wait();
    expect(d.socket?.messages).toContainEqual({ tagJob: { id: 'tj-r1', expiresAt: 99 } });
    expect(await ringTagJob(f.kit.ctx, at(d.scanner.id), { id: 'tj-r1', cancelled: true })).toBe(1);
    await f.wait();
    expect(d.socket?.messages).toContainEqual({ tagJob: { id: 'tj-r1', cancelled: true } });
  });

  it('reaches no socket for an offline device, and none for another device', async () => {
    const off = await f.device({ online: false });
    const on = await f.device();
    expect(await ringTagJob(f.kit.ctx, at(off.scanner.id), { id: 'tj-r2', cancelled: true })).toBe(
      0,
    );
    await f.wait();
    expect(on.socket?.messages).not.toContainEqual({ tagJob: { id: 'tj-r2', cancelled: true } });
  });
});
