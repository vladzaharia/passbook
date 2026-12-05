import { describe, expect, it } from 'vitest';
import { isolatedKeysetDatabase } from '../../../../test/helpers/credential-keyset.ts';
import { makeJoinLink } from '../../../../test/helpers/join.ts';
import {
  credentialAad,
  decryptSecret,
  decryptSecretText,
  type Envelope,
  encryptSecret,
  loadKekRing,
} from '../../platform/crypto.ts';
import { all, run } from '../../platform/db.ts';
import { createBundle } from '../bundles/service.ts';
import type { ConnectionRow } from '../connections/repo.ts';
import { readConnectorSecrets } from '../connections/secrets.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { clearPushKeyCache, loadPushKey } from '../identities/push-key-store.ts';
import { openBody } from '../sandbox/captured-body.ts';
import { readSystemValue } from '../settings/repo.ts';
import { checkKeys } from '../status/checks-keys.ts';
import { setupSamsungCallbacks } from '../wallet-providers/callbacks-test-fixtures.ts';
import { googleMessageAad } from '../wallet-providers/google-message-aad.ts';
import { sealSecret } from '../webhooks/secrets.ts';
import { seedEndpoint } from '../webhooks/webhooks-test-fixtures.ts';
import { type ResealRaw, selectReseal } from './repo-reseal.ts';
import { resealEnvelopes } from './reseal.ts';
import { RESEAL_DONE } from './reseal-request.ts';
import { RESEALED_PLACES } from './rewrap-tables.ts';
import { seedGoogleMessage } from './rotation-message-test-fixtures.ts';
import { seedOAuthHistory } from './rotation-oauth-test-fixtures.ts';
import { seedPushSubscription } from './rotation-push-test-fixtures.ts';
import { seedSealPlaces } from './rotation-seals-test-fixtures.ts';
import { type Samsung, seedEnvelopes, seedTransfer } from './rotation-test-fixtures.ts';

const kek = (byte: number) => btoa(String.fromCharCode(...new Uint8Array(32).fill(byte)));
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
const u8 = (v: ArrayBuffer | number[]) =>
  v instanceof ArrayBuffer ? new Uint8Array(v) : Uint8Array.from(v);
const envelopeOf = (r: ResealRaw): Envelope => ({
  kekVersion: r.kek_version,
  iv: u8(r.iv),
  wrappedDek: u8(r.wrapped_dek),
  ciphertext: u8(r.ciphertext),
});

/** Every place's rows (envelope and AAD), and every captured email's bodies. */
async function snapshot(db: D1Database) {
  const places = new Map<string, ResealRaw[]>();
  for (const { table } of RESEALED_PLACES)
    places.set(table, await selectReseal(db, table, null, 1000));
  const captures = await all<{ id: string; org_id: string; html: string; text: string | null }>(
    db,
    "SELECT id, org_id, html, text FROM captured_emails WHERE html GLOB 'enc1:*' ORDER BY id",
  );
  return { places, captures };
}

/** The same sources rotation.test.ts seeds: every envelope place holds rows under KEK_V1. */
async function seedAll(t: Samsung) {
  const { kit } = t;
  const db = kit.env.DB;
  const org = kit.org.id;
  const kek1 = (kit.env as unknown as Record<string, string>).KEK_V1 ?? '';
  const seeded = await seedEnvelopes(t);
  await makeJoinLink(kit.fx, { orgId: org, templateId: t.pass.templateId });
  const webhook = {
    secretId: kit.ctx.ids.id(),
    orgId: org,
    endpointId: await seedEndpoint(db, { orgId: org }),
    mode: 'live' as const,
  };
  const sealed = await sealSecret(await loadKekRing(kit.env), 'whsec_reseal', webhook);
  await run(
    db,
    `INSERT INTO webhook_endpoint_secrets (id, endpoint_id, org_id, mode, kek_version, iv, wrapped_dek, ciphertext, created_at)
     VALUES (?, ?, ?, 'live', ?, ?, ?, ?, 1)`,
    [
      webhook.secretId,
      webhook.endpointId,
      org,
      sealed.kekVersion,
      sealed.iv,
      sealed.wrappedDek,
      sealed.ciphertext,
    ],
  );
  await createBundle(
    jobCtxOf(kit),
    { type: 'system', id: null },
    'live',
    { orgId: org, passIds: [t.pass.id], name: 'Reseal' },
    { kind: 'system' },
  );
  const callback = { method: 'POST' as const, query: '?cc2=gb&event=ADDED', body: '{"x":1}' };
  expect((await t.call({ ...callback, token: await t.token({ method: 'POST' }) })).status).toBe(
    200,
  );
  seeded.plain.push(await seedTransfer(t, kek1));
  seeded.plain.push(...(await seedGoogleMessage(t, kek1)));
  seeded.plain.push(await seedPushSubscription(t, kek1, seeded.staff.id));
  seeded.plain.push(await seedOAuthHistory(t, kek1));
  await seedSealPlaces(t, kek1);
  const flowId = kit.ctx.ids.id();
  const flow = await encryptSecret(
    await loadKekRing({ KEK_V1: kek1 }),
    '{"sub":"native"}',
    credentialAad(flowId, null, 'native-sign-in'),
  );
  await run(
    db,
    `INSERT INTO auth_native_flows (id, challenge, state, bind_hash, platform, provider, amr, created_at, expires_at,
       code_hash, code_expires_at, kek_version, iv, wrapped_dek, ciphertext)
     VALUES (?, 'c', 's', 'b', 'ios', 'pocketid', 'oidc', 1, 9999999999999, ?, 9999999999999, ?, ?, ?, ?)`,
    [flowId, `h-${flowId}`, flow.kekVersion, flow.iv, flow.wrappedDek, flow.ciphertext],
  );
  return { seeded, webhook };
}

describe('keys.reseal over every envelope place', () => {
  it('leaves no ciphertext that the old KEK or an old data key opens', async () => {
    const db = await isolatedKeysetDatabase();
    const t = await setupSamsungCallbacks({ db });
    const { kit } = t;
    const env = kit.env as unknown as Record<string, unknown>;
    const { seeded, webhook } = await seedAll(t);
    const ring1 = await loadKekRing({ KEK_V1: env.KEK_V1 });
    const before = await snapshot(db);
    const plain = new Map<string, string>();
    for (const place of RESEALED_PLACES) {
      const rows = before.places.get(place.table) ?? [];
      expect(rows.length, place.table).toBeGreaterThan(0);
      for (const r of rows)
        plain.set(
          `${place.table}/${r.pk}`,
          hex(await decryptSecret(ring1, envelopeOf(r), place.aad(r))),
        );
    }
    expect(before.captures.length).toBeGreaterThan(0);

    // The compromise path: a new KEK, then the reseal asked for it.
    env.KEK_V2 = kek(2);
    env.KEK_RESEAL = '2';
    for (let i = 0; i < 80 && !(await readSystemValue(db, RESEAL_DONE)); i++)
      await resealEnvelopes(jobCtxOf(kit));
    expect(await readSystemValue(db, RESEAL_DONE)).toMatchObject({ failed: 0, kekVersion: 2 });

    const after = await snapshot(db);
    const ring2 = await loadKekRing({ KEK_V2: kek(2) });
    for (const place of RESEALED_PLACES) {
      const old = new Map((before.places.get(place.table) ?? []).map((r) => [r.pk, r]));
      const rows = after.places.get(place.table) ?? [];
      expect(rows.map((r) => r.pk).sort(), place.table).toEqual([...old.keys()].sort());
      for (const r of rows) {
        const was = envelopeOf(old.get(r.pk) as ResealRaw);
        const now = envelopeOf(r);
        const aad = place.aad(r);
        expect(now.kekVersion, place.table).toBe(2);
        expect(hex(now.iv), place.table).not.toBe(hex(was.iv));
        expect(hex(now.wrappedDek), place.table).not.toBe(hex(was.wrappedDek));
        expect(hex(now.ciphertext), place.table).not.toBe(hex(was.ciphertext));
        expect(hex(await decryptSecret(ring2, now, aad)), place.table).toBe(
          plain.get(`${place.table}/${r.pk}`),
        );
        // Neither the old KEK nor the old data key (opened with it) opens the new ciphertext.
        await expect(decryptSecret(ring1, now, aad), place.table).rejects.toThrow();
        const oldDek = { ...now, kekVersion: 1, wrappedDek: was.wrappedDek };
        await expect(decryptSecret(ring1, oldDek, aad), place.table).rejects.toThrow();
      }
    }
    for (const [i, c] of after.captures.entries()) {
      const was = before.captures[i];
      expect(c.id).toBe(was?.id);
      expect(c.html.startsWith('enc1:2.')).toBe(true);
      expect(c.html).not.toBe(was?.html);
      expect(await openBody({ KEK_V2: kek(2) }, c.id, c.org_id, c.html)).toBe(
        await openBody({ KEK_V1: env.KEK_V1 }, c.id, c.org_id, was?.html ?? ''),
      );
      await expect(openBody({ KEK_V1: env.KEK_V1 }, c.id, c.org_id, c.html)).rejects.toThrow();
    }

    // Real readers open what their writers sealed, and rows with no reader open with the writer's AAD.
    const ctx = jobCtxOf(kit);
    expect(
      await readConnectorSecrets(ctx, {
        orgId: kit.org.id,
        credentialId: seeded.connectorId,
      } as ConnectionRow),
    ).toEqual({ apiKey: 'connector-secret' });
    clearPushKeyCache();
    expect((await loadPushKey(kit.env, seeded.team))?.keyId).toBe('KEYID12345');
    for (const p of seeded.plain) {
      const row = (after.places.get(p.table as never) ?? []).find((r) => r.pk === p.id);
      expect(row, `${p.table}/${p.id}`).toBeDefined();
      const aad =
        p.table === 'wallet_google_messages'
          ? googleMessageAad(p.kind, p.id)
          : credentialAad(p.id, p.org, p.kind);
      expect(await decryptSecretText(ring2, envelopeOf(row as ResealRaw), aad), p.table).toBe(
        p.text,
      );
    }
    expect(await checkKeys(ctx)).toMatchObject({
      data: { resealState: 'done', resealFailed: 0, resealKek: 2 },
    });

    // The immutability triggers still refuse a reseal-shaped write that the reseal did not mark.
    const forged = await encryptSecret(ring2, 'forged', 'x');
    await expect(
      run(
        db,
        'UPDATE webhook_endpoint_secrets SET kek_version = ?, iv = ?, wrapped_dek = ?, ciphertext = ? WHERE id = ?',
        [2, forged.iv, forged.wrappedDek, forged.ciphertext, webhook.secretId],
      ),
    ).rejects.toThrow();
  });
});
