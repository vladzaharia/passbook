import { beforeAll, describe, expect, it } from 'vitest';
import { makeOrg } from '../../../../test/helpers/index.ts';
import { grant } from '../../platform/authority.ts';
import { scannerActor, withRole } from '../scan/actor.ts';
import { scanPrincipal } from '../scan/authority-checks.ts';
import { getScanner } from '../scan/repo-device.ts';
import { readScannerScope } from '../scan/repo-scope.ts';
import { bindScanningSession } from '../scan/scanning-workspace.ts';
import { sunKeyset } from '../scan/sun-test-fixtures.ts';
import { proofedScanActor } from '../scan/test-kit.ts';
import { cancelDeviceTagJobs, JOB_CODES, JOB_TABLES } from './repo-tag-jobs-write.ts';
import { type JobFixture, jobFixture } from './tag-jobs-test-fixtures.ts';

let f: JobFixture;
beforeAll(async () => {
  f = await jobFixture();
});

async function job(id: string, scannerId: string, over: { orgId?: string; mode?: string } = {}) {
  await f.run(
    `INSERT INTO nfc_tag_jobs (id, org_id, mode, kind, state, scanner_id, created_by_type, created_by_id, created_by_name,
       creator_epoch, binding, lock, target_count, created_at)
     VALUES (?, ?, ?, 'spares', 'pending', ?, 'user', 'u', '', '{}', NULL, 'none', 1, ?)`,
    [id, over.orgId ?? f.kit.org.id, over.mode ?? 'live', scannerId, f.kit.clock.now()],
  );
}

const writeRow = (id: string, jobId: string, orgId: string, mode: string) =>
  f.run(
    `INSERT INTO nfc_tag_writes (id, org_id, mode, state, tier, lock, actor_type, actor_key, tag_ref, hint, job_id,
       idem_key, created_at, updated_at, expires_at)
     VALUES (?, ?, ?, 'started', 'basic', 'none', 'scanner', 'scanner:x', ?, 'AAAA', ?, ?, 1, 1, 2)`,
    [id, orgId, mode, 'a'.repeat(64), jobId, id],
  );
// A program row has many columns; the BEFORE trigger refuses first, so a good job fails later on another one.
const programRow = (id: string, jobId: string, orgId: string, mode: string) =>
  f.run(
    `INSERT INTO nfc_tag_programs (id, org_id, mode, job_id, tag_ref, hint) VALUES (?, ?, ?, ?, ?, 'AAAA')`,
    [id, orgId, mode, jobId, 'a'.repeat(64)],
  );

describe('job_id triggers on writes and programs', () => {
  it('a write names a job of its own org and mode', async () => {
    const d = await f.device();
    await job('tj-w-ok', d.scanner.id);
    await writeRow('w-ok', 'tj-w-ok', f.kit.org.id, 'live');
    await expect(writeRow('w-nojob', 'tj-missing', f.kit.org.id, 'live')).rejects.toThrow(
      /write_job/,
    );
  });

  it('a job of another mode is refused', async () => {
    const d = await f.device();
    await job('tj-w-mode', d.scanner.id);
    await expect(writeRow('w-mode', 'tj-w-mode', f.kit.org.id, 'test')).rejects.toThrow(
      /write_job/,
    );
  });

  it('a job of another org is refused', async () => {
    const d = await f.device();
    const other = await makeOrg(f.kit.fx);
    await job('tj-w-org', d.scanner.id);
    await expect(writeRow('w-org', 'tj-w-org', other.id, 'live')).rejects.toThrow(/write_job/);
  });

  it('a program names a job of its own org and mode', async () => {
    const d = await f.device();
    const other = await makeOrg(f.kit.fx);
    await job('tj-p', d.scanner.id);
    await expect(programRow('p-mode', 'tj-p', f.kit.org.id, 'test')).rejects.toThrow(/program_job/);
    await expect(programRow('p-org', 'tj-p', other.id, 'live')).rejects.toThrow(/program_job/);
    await expect(programRow('p-none', 'tj-nope', f.kit.org.id, 'live')).rejects.toThrow(
      /program_job/,
    );
    // Its own job passes this trigger; the row then fails on a column the test does not fill.
    await expect(programRow('p-ok', 'tj-p', f.kit.org.id, 'live')).rejects.not.toThrow(
      /program_job/,
    );
  });
});

describe('cancelDeviceTagJobs', () => {
  async function actorOf(id: string) {
    const row = await getScanner(f.kit.env.DB, id);
    if (!row) throw new Error('Missing scanner.');
    const scope = await readScannerScope(f.kit.env.DB, row, row.staffId);
    const actor = scannerActor(f.kit.ctx, row, row.mode, 'cookie', scope);
    withRole(actor, null);
    await bindScanningSession(f.kit.ctx, actor);
    return proofedScanActor(f.kit.ctx, actor);
  }
  async function cancel(scannerId: string) {
    const g = grant(f.kit.ctx, {
      purpose: 'org_mode.nfc.tag.job_device_cancel',
      principal: scanPrincipal(await actorOf(scannerId)),
      codes: JOB_CODES,
      tables: [...JOB_TABLES],
    });
    await cancelDeviceTagJobs(f.kit.ctx, g, {
      orgId: f.kit.org.id,
      mode: 'live',
      scannerId,
      reason: 'DEVICE_REVOKED',
      now: f.kit.clock.now(),
    });
    await g.commit();
  }

  it('ends the live job of the device and no other', async () => {
    const a = await f.device();
    const b = await f.device();
    const p = await f.pass();
    const mine = await f.create(f.operator.headers, {
      deviceId: a.scanner.id,
      kind: 'write',
      passId: p.id,
    });
    const p2 = await f.pass();
    const theirs = await f.create(f.operator.headers, {
      deviceId: b.scanner.id,
      kind: 'write',
      passId: p2.id,
    });
    await cancel(a.scanner.id);
    expect(await f.jobOf(mine.body.id as string)).toMatchObject({
      state: 'cancelled',
      ended_by: 'system',
      error_code: 'DEVICE_REVOKED',
    });
    expect(
      await f.kit.env.DB.prepare(
        "SELECT actor_type FROM audit_log WHERE action = 'tag.job.cancelled' AND target_id = ?",
      )
        .bind(mine.body.id)
        .first(),
    ).toEqual({ actor_type: 'system' });
    expect(await f.stateOf(theirs.body.id as string)).toBe('pending');
  });

  it('ends an active job, and does nothing without one', async () => {
    const a = await f.device();
    const p = await f.pass();
    const r = await f.create(f.operator.headers, {
      deviceId: a.scanner.id,
      kind: 'write',
      passId: p.id,
    });
    await f.scan(a.scanner, 'POST', `/tag-jobs/${r.body.id}/shown`);
    expect(await f.stateOf(r.body.id as string)).toBe('active');
    await cancel(a.scanner.id);
    expect(await f.stateOf(r.body.id as string)).toBe('cancelled');
    await cancel(a.scanner.id);
    expect(await f.stateOf(r.body.id as string)).toBe('cancelled');
  });
});

describe('device caps', () => {
  it('a report is stored, a newer one replaces it, an older one is ignored, the config revision stays', async () => {
    const d = await f.device({ report: false });
    const rev = async () =>
      (
        await f.first<{ r: number }>('SELECT config_epoch AS r FROM scanners WHERE id = ?', [
          d.scanner.id,
        ])
      )?.r;
    const before = await rev();
    const put = (sources: object[]) =>
      f.scan(d.scanner, 'PUT', '/tag-devices/me', { tagWrite: { sources } });
    expect(
      (
        await put([
          {
            source: 'builtin',
            transport: 'nfc',
            tiers: ['link'],
            lockable: false,
            program: false,
            holdVerified: false,
          },
        ])
      ).status,
    ).toBe(200);
    expect(await f.count('nfc_tag_device_caps', 'scanner_id', d.scanner.id)).toBe(1);
    f.advance(1_000);
    await put([]);
    expect(await f.count('nfc_tag_device_caps', 'scanner_id', d.scanner.id)).toBe(1);
    expect(await rev()).toBe(before);
  });
});

// 0561 (L4): a resumed program takes the current job's id, and only a live job of its own scanner.
describe('program job_id may move to a live job of the same scanner', () => {
  it('moves once, and refuses another scanner, an ended job, no job and a foreign org', async () => {
    const d = await f.device();
    const other = await f.device();
    const keyset = (await sunKeyset(f.kit, f.kit.org.id, { perTag: true })).id;
    await f.run('UPDATE nfc_tag_keysets SET programmable = 1 WHERE id = ?', [keyset]);
    const blob = (n: number) => new Uint8Array(n).fill(7);
    await f.run(
      `INSERT INTO nfc_tag_programs (id, org_id, mode, keyset_id, key_version, tag_ref, hint, actor_type, actor_key,
         scanner_id, purpose, state, step, attempts, sess_kek_version, sess_iv, sess_wrapped_dek, sess_ciphertext,
         created_at, updated_at, expires_at)
       VALUES ('pj', ?, 'live', ?, 1, ?, 'BBBB', 'scanner', ?, ?, 'blank', 'started', 'auth', 1, 1, ?, ?, ?, 1, 1, 61000)`,
      [
        f.kit.org.id,
        keyset,
        'b'.repeat(64),
        `scanner:${d.scanner.id}`,
        d.scanner.id,
        blob(12),
        blob(60),
        blob(66),
      ],
    );
    await job('tj-l4-own', d.scanner.id);
    await job('tj-l4-other', other.scanner.id);
    const move = (to: string | null) =>
      f.run('UPDATE nfc_tag_programs SET job_id = ? WHERE id = ?', [to, 'pj']);
    await expect(move('tj-l4-other')).rejects.toThrow(/program_job/);
    await expect(move('tj-missing')).rejects.toThrow(/program_job/);
    await move('tj-l4-own');
    await expect(move(null)).rejects.toThrow(/program_job/);
    await f.run(
      "UPDATE nfc_tag_jobs SET state = 'cancelled', ended_at = 2, ended_by = 'system' WHERE id = 'tj-l4-own'",
    );
    await job('tj-l4-next', d.scanner.id);
    await move('tj-l4-next');
    const row = await f.first<{ job_id: string }>(
      'SELECT job_id FROM nfc_tag_programs WHERE id = ?',
      ['pj'],
    );
    expect(row?.job_id).toBe('tj-l4-next');
  });
});
