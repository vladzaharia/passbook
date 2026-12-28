import { makeScanner, makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { credentialAad, encryptSecret, loadKekRing } from '../../platform/crypto.ts';
import { run } from '../../platform/db.ts';
import { toBase64 } from '../../platform/ids.ts';
import { pushTokenAad } from '../apple/push-token-seal.ts';
import { resolveSession } from '../auth/sessions.ts';
import { newTagPassword, sealTagPassword } from '../nfc/tag-write-seal.ts';
import { tenantAuthorityOf } from '../passes/http.ts';
import { assign, desk, policy, uid } from '../people/card-only-test-fixtures.ts';
import { profileOwner } from '../people/profile-test-fixtures.ts';
import { myProfile, saveProfile } from '../people/service.ts';
import { fixture } from '../scan/profile-checks-test-fixtures.ts';
import { insertSealKey } from '../scan/repo-offline-seal.ts';
import { provisionTagSeal } from '../scan/tag-import-seal.ts';
import { grantScanMembership } from '../scan/test-kit.ts';
import { devicePassPushAad } from '../workbench/device-pass-push-seal.ts';
import type { Samsung } from './rotation-test-fixtures.ts';

/**
 * A device row, a registration, a connection file key, a scanner's offline seal key, a Basic tag
 * write's password and an org SCIM token sealed under `kek1` alone, as apple/push-token-seal.ts, connections/file-crypto.ts,
 * scan/offline-seal.ts and nfc/tag-write-seal.ts seal them. The registry's AAD builders
 * open them again in the tests, so a wrong builder fails there.
 */
export async function seedSealPlaces(t: Samsung, kek1: string): Promise<void> {
  const { kit } = t;
  const db = kit.env.DB;
  const f = await fixture(true, true, policy, undefined, { db, env: { KEK_V1: kek1 } });
  await f.decide('decline');
  await assign(f, uid);
  await (await desk(f)).save();
  const issuer = await makeUser(f.kit.fx);
  await grantScanMembership(f.kit.fx, f.kit.org.id, issuer.id, ['org_admin']);
  const token = await makeSession(f.kit.fx, {
    userId: issuer.id,
    roles: ['user'],
    amr: 'oidc',
    authTime: f.kit.clock.now(),
  });
  const session = await resolveSession(f.ctx.env, f.kit.clock, token.cookieValue);
  if (!session) throw new Error('Missing Test issuer');
  const admin = await tenantAuthorityOf(
    f.ctx,
    { ...session, mode: 'test' },
    f.kit.org.id,
    'org:manage',
  );
  if (admin.kind !== 'session') throw new Error('Missing Test administrator');
  await provisionTagSeal(f.ctx, admin, 7, f.kit.clock.now() + 3_600_000);
  await provisionTagSeal(f.ctx, admin, 8, f.kit.clock.now() + 3_600_000, 'roster');
  const { principal } = await profileOwner(kit.ctx);
  const profile = await myProfile(kit.ctx, principal);
  await saveProfile(kit.ctx, principal, {
    key: kit.ctx.ids.id(),
    ifMatch: profile.etag,
    body: { preferredName: 'Rotation' },
  });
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
  const scanner = await makeScanner(kit.fx, { orgId: kit.org.id });
  const pair = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits',
  ])) as CryptoKeyPair;
  const sealKey = await encryptSecret(
    ring,
    JSON.stringify(await crypto.subtle.exportKey('jwk', pair.privateKey)),
    credentialAad(scanner.id, kit.org.id, 'scan-offline-seal.v1'),
  );
  await insertSealKey(
    db,
    { id: scanner.id, orgId: kit.org.id, mode: 'live' },
    {
      kid: kit.ctx.ids.token(12),
      spki: toBase64(
        new Uint8Array((await crypto.subtle.exportKey('spki', pair.publicKey)) as ArrayBuffer),
      ),
      envelope: sealKey,
      now: 1,
    },
  );
  const writeId = kit.ctx.ids.id();
  const pwd = await sealTagPassword(
    ring,
    { id: writeId, orgId: kit.org.id, mode: 'test' },
    newTagPassword(),
  );
  await run(
    db,
    `INSERT INTO nfc_tag_writes (id, org_id, mode, state, tier, lock, actor_type, actor_key, tag_ref, hint,
       idem_key, kek_version, iv, wrapped_dek, ciphertext, created_at, updated_at, expires_at)
     VALUES (?, ?, 'test', 'started', 'basic', 'password', 'user', ?, ?, 'ab12', 'seal', ?, ?, ?, ?, 1, 1, 9999999999999)`,
    [
      writeId,
      kit.org.id,
      `user:${user.id}`,
      'cd'.repeat(32),
      pwd.kekVersion,
      pwd.iv,
      pwd.wrappedDek,
      pwd.ciphertext,
    ],
  );
  const scimId = kit.ctx.ids.id();
  const scim = await encryptSecret(
    ring,
    'scim_seed',
    credentialAad(scimId, kit.org.id, 'org-scim-token'),
  );
  await run(
    db,
    `INSERT INTO org_scim_tokens (id, org_id, token_hash, kek_version, iv, wrapped_dek, ciphertext, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'system', 1)`,
    [scimId, kit.org.id, `h-${scimId}`, scim.kekVersion, scim.iv, scim.wrappedDek, scim.ciphertext],
  );
  const ssoId = kit.ctx.ids.id();
  const sso = await encryptSecret(
    ring,
    'sso_seed',
    credentialAad(ssoId, kit.org.id, 'org_sso_client'),
  );
  await run(
    db,
    `INSERT INTO org_sso_configs (id, org_id, issuer, client_id, kek_version, iv, wrapped_dek, ciphertext, created_by, created_at, updated_at)
     VALUES (?, ?, 'https://idp.example', 'client', ?, ?, ?, ?, 'system', 1, 1)`,
    [ssoId, kit.org.id, sso.kekVersion, sso.iv, sso.wrappedDek, sso.ciphertext],
  );
}
