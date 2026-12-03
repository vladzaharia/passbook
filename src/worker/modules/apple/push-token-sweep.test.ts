import { beforeAll, describe, expect, it } from 'vitest';
import { first } from '../../platform/db.ts';
import { type Kit, setupKit } from '../passes/pass-test-fixtures.ts';
import { envelopeOf, openPushToken, pushTokenMac } from './push-token-seal.ts';
import { sealLegacyPushTokens } from './push-token-sweep.ts';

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
});
