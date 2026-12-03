import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeUser } from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import { createLogger } from '../../platform/log.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { pushDevicePass } from './device-pass-push.ts';
import { sealDevicePassPush } from './device-pass-push-seal.ts';
import { sweepDevicePasses } from './device-pass-sync.ts';
import { type DevicePassKit, devicePassKit } from './device-pass-test-fixtures.ts';
import { addDevice } from './repo-device-pass-devices.ts';

let t: DevicePassKit;
beforeAll(async () => {
  t = await devicePassKit();
});
afterAll(() => t.unstub());

const PUSH = (n: number) => `${'ab'.repeat(15)}${n.toString(16).padStart(2, '0')}`;

const lines: string[] = [];
const ctx = () =>
  createServiceContext(t.kit.env, {
    clock: t.kit.clock,
    log: createLogger({}, { sink: (line) => void lines.push(line) }),
  });

/** A device pass row of its own over a developer's Test pass. */
async function seeded() {
  const d = await t.developer();
  const user = await makeUser(t.kit.f);
  const org = await first<{ org_id: string }>(
    t.kit.env.DB,
    'SELECT org_id FROM passes WHERE id = ?',
    [d.passId],
  );
  const id = t.kit.f.ids.id();
  await run(
    t.kit.env.DB,
    `INSERT INTO device_passes (id, org_id, pass_id, user_id, state, auth_nonce, source_version, updated_at, created_at, expires_at)
     VALUES (?, ?, ?, ?, 'active', 'n', 1, 1, 1, 9999999999999)`,
    [id, org?.org_id, d.passId, user.id],
  );
  return id;
}

const sealed = async (id: string, device: string, token: string) =>
  addDevice(t.kit.env.DB, {
    devicePassId: id,
    deviceId: device,
    pushToken: await sealDevicePassPush(t.kit.env, id, device, token),
    now: 1,
    max: 3,
  });

describe('workbench phone push tokens: failure paths', () => {
  it('skips a corrupted row, logs its code and still pushes the other phone', async () => {
    const id = await seeded();
    await sealed(id, 'phone-ok', PUSH(1));
    await sealed(id, 'phone-bad', PUSH(2));
    await run(
      t.kit.env.DB,
      "UPDATE device_pass_devices SET ciphertext = x'0badc0de' WHERE device_pass_id = ? AND device_id = 'phone-bad'",
      [id],
    );
    t.apns.sent.length = 0;
    lines.length = 0;
    await pushDevicePass(ctx(), id);
    expect(t.apns.sent.map((s) => s.token)).toEqual([PUSH(1)]);
    const logged = lines.map((l) => JSON.parse(l) as { level: string; code?: string });
    expect(logged.some((l) => l.level === 'error' && l.code === 'PUSH_TOKEN_UNSEALABLE')).toBe(
      true,
    );
    expect(lines.join('\n')).not.toContain(PUSH(2));
  });

  it('seals a legacy plain row in the sweep while device passes are off', async () => {
    const id = await seeded();
    await run(
      t.kit.env.DB,
      'INSERT INTO device_pass_devices (device_pass_id, device_id, push_token, created_at) VALUES (?, ?, ?, 1)',
      [id, 'phone-legacy', PUSH(3)],
    );
    t.flag(false);
    lines.length = 0;
    try {
      await sweepDevicePasses(ctx());
    } finally {
      t.flag(true);
    }
    const row = await first<{ push_token: string; kek_version: number | null }>(
      t.kit.env.DB,
      "SELECT push_token, kek_version FROM device_pass_devices WHERE device_pass_id = ? AND device_id = 'phone-legacy'",
      [id],
    );
    expect(row?.kek_version).not.toBeNull();
    expect(row?.push_token).not.toBe(PUSH(3));
    expect(lines.some((l) => l.includes('device_pass.push_sealed'))).toBe(true);
  });
  it('keeps expiring passes when the legacy seal throws, and logs its code', async () => {
    const id = await seeded();
    const db = t.kit.env.DB;
    const failing = new Proxy(db, {
      get: (target, prop) =>
        prop === 'prepare'
          ? (sql: string) => {
              if (sql.includes('kek_version IS NULL')) throw new Error('d1 down');
              return target.prepare(sql);
            }
          : Reflect.get(target, prop).bind?.(target),
    });
    t.kit.clock.advance(9_999_999_999_999);
    lines.length = 0;
    await sweepDevicePasses(
      createServiceContext({ ...t.kit.env, DB: failing }, { clock: t.kit.clock, log: ctx().log }),
    );
    const state = await first<{ state: string }>(
      db,
      'SELECT state FROM device_passes WHERE id = ?',
      [id],
    );
    expect(state?.state).toBe('expired');
    expect(lines.some((l) => l.includes('DEVICE_PASS_PUSH_SEAL_FAILED'))).toBe(true);
  });
});
