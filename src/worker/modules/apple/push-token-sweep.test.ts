import { beforeAll, describe, expect, it } from 'vitest';
import { first } from '../../platform/db.ts';
import { type Kit, setupKit } from '../passes/pass-test-fixtures.ts';
import {
  envelopeOf,
  openPushToken,
  pushTokenMac,
  sealRegistrationTokens,
} from './push-token-seal.ts';
import { sealLegacyPushTokens } from './push-token-sweep.ts';
import { addRegistration } from './repo.ts';

let kit: Kit;
beforeAll(async () => {
  kit = await setupKit();
});

describe('legacy sweep', () => {
  it('seals plain tokens on devices and registrations and leaves the rest alone', async () => {
    const pass = await kit.pass();
    const token = 'cd'.repeat(32);
    await kit.env.DB.prepare(
      'INSERT INTO devices (device_id, identity_id, push_token, updated_at) VALUES (?, ?, ?, 1)',
    )
      .bind('legacy-dev', pass.identityId, token)
      .run();
    await kit.env.DB.prepare(
      `INSERT INTO registrations (device_id, identity_id, pass_id, push_token, created_at, credential_generation)
       VALUES (?, ?, ?, ?, 1, ?)`,
    )
      .bind('legacy-dev', pass.identityId, pass.id, token, pass.credentialGeneration)
      .run();
    expect(await sealLegacyPushTokens(kit.ctx)).toBe(2);
    for (const [table, passId] of [
      ['devices', ''],
      ['registrations', pass.id],
    ] as const) {
      const row = await first<{
        push_token: string;
        kek_version: number | null;
        iv: ArrayBuffer | null;
        wrapped_dek: ArrayBuffer | null;
        ciphertext: ArrayBuffer | null;
      }>(
        kit.env.DB,
        `SELECT push_token, kek_version, iv, wrapped_dek, ciphertext FROM ${table} WHERE device_id = 'legacy-dev'`,
        [],
      );
      expect(row?.push_token).toBe(await pushTokenMac(kit.env, token));
      const env = envelopeOf(row as NonNullable<typeof row>);
      expect(env).not.toBeNull();
      expect(
        await openPushToken(
          kit.env,
          'legacy-dev',
          pass.identityId,
          passId,
          row?.push_token ?? '',
          env,
        ),
      ).toBe(token);
    }
    expect(await sealLegacyPushTokens(kit.ctx)).toBe(0);
  });

  it('seals a legacy device row when a registration upserts over it', async () => {
    const pass = await kit.pass();
    const token = 'ef'.repeat(32);
    await kit.env.DB.prepare(
      'INSERT INTO devices (device_id, identity_id, push_token, updated_at) VALUES (?, ?, ?, 1)',
    )
      .bind('upsert-dev', pass.identityId, token)
      .run();
    await addRegistration(kit.env.DB, {
      deviceId: 'upsert-dev',
      pass,
      pushToken: await sealRegistrationTokens(
        kit.env,
        'upsert-dev',
        pass.identityId,
        pass.id,
        token,
      ),
      now: 2,
    });
    const row = await first<{
      push_token: string;
      kek_version: number | null;
      iv: ArrayBuffer | null;
      wrapped_dek: ArrayBuffer | null;
      ciphertext: ArrayBuffer | null;
    }>(
      kit.env.DB,
      "SELECT push_token, kek_version, iv, wrapped_dek, ciphertext FROM devices WHERE device_id = 'upsert-dev'",
      [],
    );
    expect(row?.push_token).toBe(await pushTokenMac(kit.env, token));
    expect(envelopeOf(row as NonNullable<typeof row>)).not.toBeNull();
  });
});
