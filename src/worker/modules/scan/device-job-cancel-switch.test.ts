import { beforeAll, describe, expect, it } from 'vitest';
import { all, first, run } from '../../platform/db.ts';
import { kioskBody, typeSwitchFixture } from './device-type-switch-test-fixtures.ts';

const t = typeSwitchFixture();
const { fx, switchTo, deviceAs } = t;
beforeAll(() => t.setup());

let seq = 0;
async function liveJob(scannerId: string): Promise<string> {
  const id = `tj-sw-${++seq}`;
  await run(
    fx.kit.env.DB,
    `INSERT INTO nfc_tag_jobs (id, org_id, mode, kind, state, scanner_id, created_by_type, created_by_id, created_by_name,
       creator_epoch, binding, lock, target_count, created_at)
     VALUES (?, ?, 'live', 'spares', 'pending', ?, 'user', 'u', '', '{}', NULL, 'none', 1, ?)`,
    [id, fx.kit.org.id, scannerId, fx.kit.clock.now()],
  );
  return id;
}
async function expectCancelled(jobId: string, reason = 'DEVICE_TYPE_CHANGED') {
  const row = await first<{ state: string; ended_by: string; error_code: string }>(
    fx.kit.env.DB,
    'SELECT state, ended_by, error_code FROM nfc_tag_jobs WHERE id = ?',
    [jobId],
  );
  expect(row).toEqual({
    state: 'cancelled',
    ended_by: 'system',
    error_code: reason,
  });
  const audit = await all<{ action: string }>(
    fx.kit.env.DB,
    `SELECT action FROM audit_log WHERE action = 'tag.job.cancelled' AND target_id = ?`,
    [jobId],
  );
  expect(audit).toHaveLength(1);
}

describe('D15: a type switch cancels the live tag job in the same grant', () => {
  it.each([
    ['scanner', 'operator'],
    ['operator', 'scanner'],
    ['operator', 'kiosk'],
    ['scanner', 'customer'],
  ] as const)('%s to %s', async (from, to) => {
    const id = await deviceAs(from, `d15-${from}-${to}`);
    const job = await liveJob(id);
    const res = await switchTo(id, to);
    expect(res.status, await res.clone().text()).toBe(200);
    await expectCancelled(job);
  });

  it('a bulk switch cancels the live job of each device', async () => {
    const a = await deviceAs('scanner', 'd15-bulk-a');
    const b = await deviceAs('scanner', 'd15-bulk-b');
    const jobs = [await liveJob(a), await liveJob(b)];
    const res = await fx.call('POST', `/scanning-sessions/${t.sessionId}/devices/type`, {
      deviceIds: [a, b],
      type: 'kiosk',
      kiosk: kioskBody,
    });
    expect(res.status, await res.clone().text()).toBe(200);
    for (const job of jobs) await expectCancelled(job);
  });

  it('a refused switch leaves the job live', async () => {
    const id = await deviceAs('scanner', 'd15-refused');
    const job = await liveJob(id);
    const res = await fx.call('POST', `${t.path(id)}/type`, { type: 'operator', revision: 0 });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(
      (
        await first<{ state: string }>(
          fx.kit.env.DB,
          'SELECT state FROM nfc_tag_jobs WHERE id = ?',
          [job],
        )
      )?.state,
    ).toBe('pending');
  });
});

describe('D15: ending a session with its devices removed', () => {
  async function ownDevice(name: string) {
    const parent = await fx.parent(name);
    const made = await fx.device(parent.id, `${name}-dev`);
    return { sessionId: parent.id, id: made.id, job: await liveJob(made.id) };
  }

  it('ending with removeDevices cancels their live jobs', async () => {
    const d = await ownDevice('d15-end');
    const res = await fx.call('PATCH', `/scanning-sessions/${d.sessionId}`, {
      status: 'ended',
      removeDevices: true,
    });
    expect(res.status, await res.clone().text()).toBe(200);
    await expectCancelled(d.job, 'DEVICE_REVOKED');
  });

  it('archiving cancels the live jobs of the devices it signs out', async () => {
    const d = await ownDevice('d15-archive');
    await fx.call('PATCH', `/scanning-sessions/${d.sessionId}`, { status: 'ended' });
    const res = await fx.call('POST', `/scanning-sessions/${d.sessionId}/archive`);
    expect(res.status, await res.clone().text()).toBe(200);
    await expectCancelled(d.job, 'DEVICE_REVOKED');
  });
});
