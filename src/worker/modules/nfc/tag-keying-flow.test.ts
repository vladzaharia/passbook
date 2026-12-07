import { beforeAll, describe, expect, it, vi } from 'vitest';
import { all, first, run } from '../../platform/db.ts';
import { type RelayHarness, relayHarness } from './program-relay-test-fixtures.ts';
import { keyingDevice, keyJob, keyTag, startKeying } from './tag-keying-test-fixtures.ts';

vi.mock('./ntag424/originality.ts', () => import('./program-originality-test-fixtures.ts'));
vi.mock('./tag-jobs-authority.ts', async (orig) => {
  const m = await orig<typeof import('./tag-jobs-authority.ts')>();
  return { ...m, jobTagAuthority: vi.fn(m.jobTagAuthority) };
});

let h: RelayHarness;
beforeAll(async () => {
  h = await relayHarness({ pageKeying: true });
});

describe('a device keys a blank tag under a key job', () => {
  it('makes the tag, records the device, counts the item and audits it', async () => {
    const d = await keyingDevice(h);
    const jobId = await keyJob(h, d.scanner.id);
    const sim = h.sim();
    const keyingId = await keyTag(h, d, jobId, sim);
    await h.f.expectKeysMatch(sim);
    const rec = await first<{ status: string; via: string; tag_id: string | null }>(
      h.db(),
      'SELECT status, via, tag_id FROM nfc_tag_keying WHERE id = ?',
      [keyingId],
    );
    expect(rec).toMatchObject({ status: 'keyed', via: 'device' });
    expect(rec?.tag_id).toBeTruthy();
    const job = await first<{ done_count: number; state: string }>(
      h.db(),
      'SELECT done_count, state FROM nfc_tag_jobs WHERE id = ?',
      [jobId],
    );
    expect(job).toMatchObject({ done_count: 1, state: 'done' });
    const audit = await all<{ action: string }>(
      h.db(),
      "SELECT action FROM audit_log WHERE action = 'tag.keyed_on_device'",
    );
    expect(audit).toHaveLength(1);
  });

  it('refuses a tag the org already has', async () => {
    const d = await keyingDevice(h);
    const sim = h.sim();
    await keyTag(h, d, await keyJob(h, d.scanner.id), sim);
    const again = await startKeying(h, d.scanner.headers, await keyJob(h, d.scanner.id), sim);
    expect(again.status).toBe(409);
    expect(((await again.json()) as { code: string }).code).toBe('TAG_KNOWN');
  });

  it('refuses without a keying transport or with Bluetooth', async () => {
    const d = await keyingDevice(h);
    const jobId = await keyJob(h, d.scanner.id);
    const r = await startKeying(h, d.scanner.headers, jobId, h.sim(), 'bluetooth');
    expect(r.status).toBeGreaterThanOrEqual(400);
  });

  it('is off under the kill switch', async () => {
    const d = await keyingDevice(h);
    const jobId = await keyJob(h, d.scanner.id);
    const env = h.f.kit.env as { DEVICE_BLANK_KEYING_ENABLED?: string };
    env.DEVICE_BLANK_KEYING_ENABLED = '0';
    try {
      const r = await startKeying(h, d.scanner.headers, jobId, h.sim());
      expect(r.status).toBe(403);
    } finally {
      env.DEVICE_BLANK_KEYING_ENABLED = '1';
    }
  });

  it('refuses the 4th keying of one tag in a job', async () => {
    const d = await keyingDevice(h);
    const jobId = await keyJob(h, d.scanner.id);
    const sim = h.sim();
    const codes: number[] = [];
    for (let i = 0; i < 4; i++) {
      const r = await startKeying(h, d.scanner.headers, jobId, sim);
      codes.push(r.status);
      await run(h.db(), "UPDATE nfc_tag_keying SET status = 'failed' WHERE job_id = ?", [jobId]);
    }
    expect(codes.slice(0, 3).every((s) => s === 200)).toBe(true);
    expect(codes[3]).toBe(409);
  });
});

describe('a station and the keying record', () => {
  it('refuses a station program on a page-keying keyset', async () => {
    await keyingDevice(h);
    const r = await h.call((await h.key()).headers, '/tag-programs', await h.hello(h.sim(), 'usb'));
    expect(r.status).toBeGreaterThanOrEqual(400);
  });
});
