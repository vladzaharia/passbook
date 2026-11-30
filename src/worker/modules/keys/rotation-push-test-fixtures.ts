import { makeScanner } from '../../../../test/helpers/index.ts';
import { credentialAad, encryptSecret, loadKekRing } from '../../platform/crypto.ts';
import { run } from '../../platform/db.ts';
import type { Samsung, Seeded } from './rotation-test-fixtures.ts';

/** A push subscription sealed under `kek1` alone, as scan/push.ts seals it. */
export async function seedPushSubscription(
  t: Samsung,
  kek1: string,
  staffId: string,
): Promise<Seeded['plain'][number]> {
  const { kit } = t;
  const org = kit.org.id;
  const ring = await loadKekRing({ KEK_V1: kek1 });
  const scanner = await makeScanner(kit.fx, { orgId: org, staffId });
  const id = kit.ctx.ids.id();
  const text = '{"endpoint":"https://push.example.test/x","keys":{"p256dh":"p","auth":"a"}}';
  const e = await encryptSecret(ring, text, credentialAad(id, org, 'scan_push'));
  await run(
    kit.env.DB,
    `INSERT INTO scan_push_subscriptions (id, org_id, mode, scanner_id, staff_id, kek_version, iv, wrapped_dek, ciphertext, created_at)
     VALUES (?, ?, 'live', ?, ?, ?, ?, ?, ?, 1)`,
    [id, org, scanner.id, staffId, e.kekVersion, e.iv, e.wrappedDek, e.ciphertext],
  );
  return { table: 'scan_push_subscriptions', id, org, kind: 'scan_push', text };
}
