import { describe, expect, it } from 'vitest';
import { all, first, run } from '../../platform/db.ts';
import {
  admin,
  clock,
  consoleCall,
  cookieOf,
  create,
  env,
  orgId,
  pairCall,
  setupScannerFixture,
} from './scanners-split-test-fixtures.ts';

setupScannerFixture();

let seq = 0;
async function liveJob(scannerId: string): Promise<string> {
  const id = `tj-d15-${++seq}`;
  await run(
    env.DB,
    `INSERT INTO nfc_tag_jobs (id, org_id, mode, kind, state, scanner_id, created_by_type, created_by_id, created_by_name,
       creator_epoch, binding, lock, target_count, created_at)
     VALUES (?, ?, 'live', 'spares', 'pending', ?, 'user', 'u', '', '{}', NULL, 'none', 1, ?)`,
    [id, orgId, scannerId, clock.now()],
  );
  return id;
}
async function expectCancelled(jobId: string, reason: string) {
  const row = await first<{ state: string; ended_by: string; error_code: string }>(
    env.DB,
    'SELECT state, ended_by, error_code FROM nfc_tag_jobs WHERE id = ?',
    [jobId],
  );
  expect(row).toEqual({ state: 'cancelled', ended_by: 'system', error_code: reason });
  const audit = await all<{ action: string }>(
    env.DB,
    `SELECT action FROM audit_log WHERE action = 'tag.job.cancelled' AND target_id = ?`,
    [jobId],
  );
  expect(audit).toHaveLength(1);
}
async function pairNew() {
  const { body } = await create();
  const paired = await pairCall('', body.pairing?.code ?? '');
  expect(paired.status, await paired.clone().text()).toBe(200);
  return { id: body.id, token: cookieOf(paired).token };
}
const mint = async (id: string, replaces?: string) => {
  const res = await consoleCall(
    'POST',
    `/${id}/pairing`,
    replaces ? { replaces } : undefined,
    admin(),
  );
  expect(res.status).toBe(200);
  return ((await res.json()) as { code: string }).code;
};

describe('D15: a device change cancels the live tag job in the same grant', () => {
  it('revoke', async () => {
    const d = await pairNew();
    const job = await liveJob(d.id);
    const res = await consoleCall('POST', `/${d.id}/revoke`);
    expect(res.status).toBe(200);
    await expectCancelled(job, 'DEVICE_REVOKED');
  });

  it('re-pair, which keeps the scanner id', async () => {
    const d = await pairNew();
    const job = await liveJob(d.id);
    const paired = await pairCall('', await mint(d.id));
    expect(paired.status, await paired.clone().text()).toBe(200);
    await expectCancelled(job, 'DEVICE_REPAIRED');
  });

  it('replace cancels the replaced device job, and pairing the new device cancels its own', async () => {
    const old = await pairNew();
    const fresh = await create();
    const oldJob = await liveJob(old.id);
    const freshJob = await liveJob(fresh.body.id);
    const paired = await pairCall('', await mint(fresh.body.id, old.id));
    expect(paired.status, await paired.clone().text()).toBe(200);
    await expectCancelled(oldJob, 'DEVICE_REPLACED');
    // The new device was never paired: pairing it is a first pairing of its own id, which also ends a job (re-pair rule).
    expect(
      (
        await first<{ state: string }>(env.DB, 'SELECT state FROM nfc_tag_jobs WHERE id = ?', [
          freshJob,
        ])
      )?.state,
    ).toBe('cancelled');
  });

  it('a device with no live job changes nothing and audits nothing', async () => {
    const d = await pairNew();
    expect((await consoleCall('POST', `/${d.id}/revoke`)).status).toBe(200);
    expect(
      (
        await first<{ n: number }>(
          env.DB,
          `SELECT count(*) AS n FROM audit_log WHERE action = 'tag.job.cancelled'`,
        )
      )?.n,
    ).toBe(0);
  });

  it('pair here, which keeps the scanner id, cancels and audits the job', async () => {
    const d = await pairNew();
    const job = await liveJob(d.id);
    const res = await consoleCall('POST', `/${d.id}/pair-here`);
    expect(res.status, await res.clone().text()).toBe(200);
    await expectCancelled(job, 'DEVICE_REPAIRED');
  });

  it('a job that appears between the read and the commit refuses the pair here', async () => {
    const d = await pairNew();
    const before = await first<{ credential_epoch: number }>(
      env.DB,
      'SELECT credential_epoch FROM scanners WHERE id = ?',
      [d.id],
    );
    await run(
      env.DB,
      `CREATE TRIGGER d15_race AFTER INSERT ON authority_grants
       WHEN NEW.purpose = 'org_mode.scan.pairing.here' AND NEW.target_id = '${d.id}'
       BEGIN
         INSERT INTO nfc_tag_jobs (id, org_id, mode, kind, state, scanner_id, created_by_type, created_by_id,
           created_by_name, creator_epoch, binding, lock, target_count, created_at)
         VALUES ('tj-d15-race', NEW.org_id, 'live', 'spares', 'pending', NEW.target_id, 'user', 'u', '', '{}', NULL,
           'none', 1, 0);
       END`,
    );
    try {
      const res = await consoleCall('POST', `/${d.id}/pair-here`);
      expect(res.status, await res.clone().text()).toBe(409);
      const after = await first<{ credential_epoch: number }>(
        env.DB,
        'SELECT credential_epoch FROM scanners WHERE id = ?',
        [d.id],
      );
      expect(after).toEqual(before);
    } finally {
      await run(env.DB, 'DROP TRIGGER d15_race');
    }
  });
});
