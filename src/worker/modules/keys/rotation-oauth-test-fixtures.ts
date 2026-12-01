import { credentialAad, encryptSecret, loadKekRing } from '../../platform/crypto.ts';
import { run } from '../../platform/db.ts';
import type { Samsung, Seeded } from './rotation-test-fixtures.ts';

/** A replaced OAuth envelope under `kek1`; its row id is the connection id the tokens are sealed under. */
export async function seedOAuthHistory(t: Samsung, kek1: string): Promise<Seeded['plain'][number]> {
  const { kit } = t;
  const ring = await loadKekRing({ KEK_V1: kek1 });
  const org = kit.org.id;
  const connection = { id: kit.ctx.ids.id() };
  await run(
    kit.env.DB,
    'INSERT INTO connections (id, org_id, connector_type, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    [connection.id, org, 'demo', 'Rotation', kit.clock.now(), kit.clock.now()],
  );
  const kind = 'connector';
  const text = '{"type":"oauth","access":"a","refresh":"r","expiresAt":null}';
  const e = await encryptSecret(ring, text, credentialAad(connection.id, org, kind));
  const now = kit.clock.now();
  await run(
    kit.env.DB,
    `INSERT INTO connection_oauth_history
     (id, connection_id, org_id, kek_version, iv, wrapped_dek, ciphertext, retired_at, purge_after)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      connection.id,
      connection.id,
      org,
      e.kekVersion,
      e.iv,
      e.wrappedDek,
      e.ciphertext,
      now,
      now + 1,
    ],
  );
  return { table: 'connection_oauth_history', id: connection.id, org, kind, text };
}

/** A live native sign-in flow sealed under `kek1`, AAD-bound to its id with no org. */
export async function seedNativeFlow(t: Samsung, kek1: string): Promise<Seeded['plain'][number]> {
  const { kit } = t;
  const ring = await loadKekRing({ KEK_V1: kek1 });
  const id = kit.ctx.ids.id();
  const kind = 'native-sign-in';
  const text = '{"sub":"native"}';
  const e = await encryptSecret(ring, text, credentialAad(id, null, kind));
  await run(
    kit.env.DB,
    `INSERT INTO auth_native_flows (id, challenge, state, bind_hash, platform, provider, amr, created_at, expires_at,
       code_hash, code_expires_at, kek_version, iv, wrapped_dek, ciphertext)
     VALUES (?, 'c', 's', 'b', 'ios', 'pocketid', 'oidc', ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      kit.clock.now(),
      kit.clock.now() + 3_600_000,
      `h-${id}`,
      kit.clock.now() + 3_600_000,
      e.kekVersion,
      e.iv,
      e.wrappedDek,
      e.ciphertext,
    ],
  );
  return { table: 'auth_native_flows', id, org: null, kind, text };
}
