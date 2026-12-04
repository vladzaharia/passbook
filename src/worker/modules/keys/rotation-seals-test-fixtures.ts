import { makeUser } from '../../../../test/helpers/index.ts';
import { credentialAad, encryptSecret, loadKekRing } from '../../platform/crypto.ts';
import { run } from '../../platform/db.ts';
import { pushTokenAad } from '../apple/push-token-seal.ts';
import { devicePassPushAad } from '../workbench/device-pass-push-seal.ts';
import type { Samsung } from './rotation-test-fixtures.ts';

/**
 * A device row, a registration and a connection file key sealed under `kek1` alone, as
 * apple/push-token-seal.ts and connections/file-crypto.ts seal them. The registry's AAD builders
 * open them again in the tests, so a wrong builder fails there.
 */
export async function seedSealPlaces(t: Samsung, kek1: string): Promise<void> {
  const { kit } = t;
  const db = kit.env.DB;
  const ring = await loadKekRing({ KEK_V1: kek1 });
  const pass = await kit.pass();
  const device = `seal-${kit.ctx.ids.id()}`;
  const push = async (passId: string) =>
    encryptSecret(ring, 'ab'.repeat(32), pushTokenAad(device, pass.identityId, passId));
  const dev = await push('');
  await run(
    db,
    `INSERT INTO devices (device_id, identity_id, push_token, kek_version, iv, wrapped_dek, ciphertext, updated_at)
     VALUES (?, ?, 'mac', ?, ?, ?, ?, 1)`,
    [device, pass.identityId, dev.kekVersion, dev.iv, dev.wrappedDek, dev.ciphertext],
  );
  const reg = await push(pass.id);
  await run(
    db,
    `INSERT INTO registrations (device_id, identity_id, pass_id, push_token, kek_version, iv, wrapped_dek, ciphertext, created_at, credential_generation)
     VALUES (?, ?, ?, 'mac', ?, ?, ?, ?, 1, ?)`,
    [
      device,
      pass.identityId,
      pass.id,
      reg.kekVersion,
      reg.iv,
      reg.wrappedDek,
      reg.ciphertext,
      pass.credentialGeneration,
    ],
  );
  const fileId = kit.ctx.ids.id();
  const key = await encryptSecret(
    ring,
    crypto.getRandomValues(new Uint8Array(32)),
    credentialAad(fileId, kit.org.id, 'connection-file-key'),
  );
  await run(
    db,
    `INSERT INTO connection_file_keys (file_id, org_id, kek_version, iv, wrapped_dek, ciphertext, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 1)`,
    [fileId, kit.org.id, key.kekVersion, key.iv, key.wrappedDek, key.ciphertext],
  );
  const dpId = kit.ctx.ids.id();
  const testPass = await kit.pass({ mode: 'test' });
  const user = await makeUser(kit.fx);
  const dpPush = await encryptSecret(ring, 'ab'.repeat(32), devicePassPushAad(dpId, 'phone-1'));
  await run(
    db,
    `INSERT INTO device_passes (id, org_id, pass_id, user_id, state, auth_nonce, source_version, updated_at, created_at, expires_at)
     VALUES (?, ?, ?, ?, 'active', 'n', 1, 1, 1, 9999999999999)`,
    [dpId, kit.org.id, testPass.id, user.id],
  );
  await run(
    db,
    `INSERT INTO device_pass_devices (device_pass_id, device_id, push_token, kek_version, iv, wrapped_dek, ciphertext, created_at)
     VALUES (?, 'phone-1', 'mac', ?, ?, ?, ?, 1)`,
    [dpId, dpPush.kekVersion, dpPush.iv, dpPush.wrappedDek, dpPush.ciphertext],
  );
}
