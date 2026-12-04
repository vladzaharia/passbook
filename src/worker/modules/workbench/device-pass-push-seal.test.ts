import { beforeAll, describe, expect, it } from 'vitest';
import { makeUser } from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import { type Kit, setupKit } from '../passes/pass-test-fixtures.ts';
import {
  devicePassPushMac,
  envelopeOf,
  openDevicePassPush,
  sealDevicePassPush,
} from './device-pass-push-seal.ts';
import { sealLegacyDevicePassPush } from './device-pass-push-sweep.ts';
import { addDevice, devicesOf } from './repo-device-pass-devices.ts';

let kit: Kit;
let devicePassId: string;
beforeAll(async () => {
  kit = await setupKit();
  const pass = await kit.pass({ mode: 'test' });
  const user = await makeUser(kit.fx);
  devicePassId = kit.ctx.ids.id();
  await run(
    kit.env.DB,
    `INSERT INTO device_passes (id, org_id, pass_id, user_id, state, auth_nonce, source_version, updated_at, created_at, expires_at)
     VALUES (?, ?, ?, ?, 'active', 'n', 1, 1, 1, 9999999999999)`,
    [devicePassId, kit.org.id, pass.id, user.id],
  );
});

const TOKEN = 'ab'.repeat(32);
const stored = (deviceId: string) =>
  first<{
    push_token: string;
    kek_version: number | null;
    iv: ArrayBuffer | null;
    wrapped_dek: ArrayBuffer | null;
    ciphertext: ArrayBuffer | null;
  }>(
    kit.env.DB,
    'SELECT push_token, kek_version, iv, wrapped_dek, ciphertext FROM device_pass_devices WHERE device_pass_id = ? AND device_id = ?',
    [devicePassId, deviceId],
  );

describe('workbench phone push tokens', () => {
  it('seals on write: the column holds the digest, the envelope opens to the token', async () => {
    const sealed = await sealDevicePassPush(kit.env, devicePassId, 'phone-a', TOKEN);
    const r = { devicePassId, deviceId: 'phone-a', pushToken: sealed, now: 1, max: 3 };
    expect(await addDevice(kit.env.DB, r)).toBe('added');
    const row = await stored('phone-a');
    expect(row?.push_token).toBe(await devicePassPushMac(kit.env, TOKEN));
    expect(row?.push_token).not.toContain(TOKEN);
    const env = envelopeOf(row as NonNullable<typeof row>);
    expect(env).not.toBeNull();
    expect(
      await openDevicePassPush(kit.env, devicePassId, 'phone-a', row?.push_token ?? '', env),
    ).toBe(TOKEN);
    // The envelope is bound to its row: another device id does not open it.
    await expect(
      openDevicePassPush(kit.env, devicePassId, 'phone-b', row?.push_token ?? '', env),
    ).rejects.toMatchObject({ code: 'PUSH_TOKEN_UNSEALABLE' });
  });

  it('reseals a legacy row on re-register', async () => {
    await run(
      kit.env.DB,
      'INSERT INTO device_pass_devices (device_pass_id, device_id, push_token, created_at) VALUES (?, ?, ?, 1)',
      [devicePassId, 'phone-c', 'cd'.repeat(32)],
    );
    const sealed = await sealDevicePassPush(kit.env, devicePassId, 'phone-c', TOKEN);
    expect(
      await addDevice(kit.env.DB, {
        devicePassId,
        deviceId: 'phone-c',
        pushToken: sealed,
        now: 2,
        max: 3,
      }),
    ).toBe('known');
    expect((await stored('phone-c'))?.kek_version).not.toBeNull();
  });

  it('seals a legacy plain row in the sweep and still reads it before', async () => {
    const plain = 'ef'.repeat(32);
    await run(
      kit.env.DB,
      'INSERT INTO device_pass_devices (device_pass_id, device_id, push_token, created_at) VALUES (?, ?, ?, 1)',
      [devicePassId, 'phone-d', plain],
    );
    const before = (await devicesOf(kit.env.DB, devicePassId)).find(
      (d) => d.device_id === 'phone-d',
    );
    expect(envelopeOf(before as NonNullable<typeof before>)).toBeNull();
    expect(await sealLegacyDevicePassPush(kit.ctx)).toBe(1);
    const row = await stored('phone-d');
    expect(row?.push_token).toBe(await devicePassPushMac(kit.env, plain));
    const env = envelopeOf(row as NonNullable<typeof row>);
    expect(
      await openDevicePassPush(kit.env, devicePassId, 'phone-d', row?.push_token ?? '', env),
    ).toBe(plain);
    expect(await sealLegacyDevicePassPush(kit.ctx)).toBe(0);
  });

  it('does not take a part-written envelope for a plain token', async () => {
    const sealed = await sealDevicePassPush(kit.env, devicePassId, 'phone-e', TOKEN);
    const r = { devicePassId, deviceId: 'phone-e', pushToken: sealed, now: 1, max: 9 };
    expect(await addDevice(kit.env.DB, r)).toBe('added');
    await run(
      kit.env.DB,
      'UPDATE device_pass_devices SET ciphertext = NULL WHERE device_pass_id = ? AND device_id = ?',
      [devicePassId, 'phone-e'],
    );
    const row = await stored('phone-e');
    const env = envelopeOf(row as NonNullable<typeof row>);
    expect(env).not.toBeNull();
    await expect(
      openDevicePassPush(kit.env, devicePassId, 'phone-e', row?.push_token ?? '', env),
    ).rejects.toMatchObject({ code: 'PUSH_TOKEN_UNSEALABLE' });
  });
});
