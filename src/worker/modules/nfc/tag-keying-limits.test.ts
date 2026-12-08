import { beforeAll, describe, expect, it, vi } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { createJobContext } from '../../platform/service-context.ts';
import { type RelayHarness, relayHarness } from './program-relay-test-fixtures.ts';
import { sweepPrograms } from './program-retention.ts';
import { keyingDevice, keyJob, startKeying } from './tag-keying-test-fixtures.ts';

vi.mock('./ntag424/originality.ts', () => import('./program-originality-test-fixtures.ts'));

let h: RelayHarness;
beforeAll(async () => {
  h = await relayHarness({ pageKeying: true });
});

async function seedKeyings(scannerId: string, jobId: string, n: number) {
  const now = h.f.kit.clock.now();
  for (let i = 0; i < n; i++) {
    await run(
      h.db(),
      `INSERT INTO nfc_tag_keying (id, org_id, mode, tag_ref, hint, via, scanner_id, transport, job_id, creator_id,
         keyset_id, attempts, status, started_at, expires_at)
       VALUES (?, ?, 'live', ?, '0000', 'device', ?, 'builtin', ?, 'c', ?, 0, 'started', ?, ?)`,
      [
        `seed-${scannerId}-${i}`,
        h.f.kit.org.id,
        i.toString(16).padStart(64, '0'),
        scannerId,
        jobId,
        h.f.keyset.id,
        now,
        now + 1,
      ],
    );
  }
  await run(h.db(), "UPDATE nfc_tag_keying SET status = 'failed' WHERE id LIKE ?", [
    `seed-${scannerId}-%`,
  ]);
}

describe('keying limits', () => {
  it('refuses the 201st keying of a device in 24 hours', async () => {
    const d = await keyingDevice(h);
    const jobId = await keyJob(h, d.scanner.id);
    await seedKeyings(d.scanner.id, jobId, 200);
    const r = await startKeying(h, d.scanner.headers, jobId, h.sim());
    expect(r.status).toBe(409);
    expect(((await r.json()) as { code: string }).code).toBe('TAG_KEY_CAP_REACHED');
  });

  it('sweeps a keying whose window passed with no program', async () => {
    const d = await keyingDevice(h);
    const jobId = await keyJob(h, d.scanner.id);
    const r = await startKeying(h, d.scanner.headers, jobId, h.sim());
    const { holdId } = (await r.json()) as { holdId: string };
    h.f.kit.clock.advance(15 * 60_000);
    await sweepPrograms(createJobContext(h.f.kit.env, 'nfc.programs', { clock: h.f.kit.clock }));
    const row = await first<{ status: string }>(
      h.db(),
      'SELECT status FROM nfc_tag_keying WHERE id = ?',
      [holdId],
    );
    expect(row?.status).toBe('failed');
  });
});
