import { env } from 'cloudflare:workers';
import { expect } from 'vitest';
import schema from '../../../../test/carrier-programmer/custody.sql?raw';
import { credentialAad, encryptSecret, loadKekRing } from '../../platform/crypto.ts';
import { run } from '../../platform/db.ts';
import { randomBytes, sha256Hex, toBase64 } from '../../platform/ids.ts';
import { addSeal } from '../nfc/carrier-programmer/repo.ts';
import { type Custody, exchange } from '../nfc/carrier-programmer/service.ts';
import { qualifyStation } from '../nfc/carrier-programmer/station.ts';
import { publishTestStock } from '../nfc/carrier-programmer/test-stock.ts';
import { ISO_FILE_NDEF, selectFile, selectNdefApp, splitResponse } from '../nfc/ntag424/apdu.ts';
import { sunTemplate } from '../nfc/ntag424/sdm-layout.ts';
import { Ntag424Sim } from '../nfc/ntag424/sim/tag.ts';
import { hex, unhex } from '../nfc/program-seal.ts';
import { verifySunTap } from '../nfc/systems/sun.ts';
import { tagRef } from '../nfc/tag-ref.ts';
import { grantKitMembership } from '../passes/apple-release-test-fixtures.ts';
import { type TenantPassWrite, tenantAuthorityOf } from '../passes/http.ts';
import type { Kit } from '../passes/pass-test-fixtures.ts';
import { profileOwner } from '../people/profile-test-fixtures.ts';
import { sunKeyset } from '../scan/sun-test-fixtures.ts';

const privateDb = (env as unknown as Record<string, D1Database>).KEYSET_TEST_DB_31 as D1Database;
let created = false;

/** The test-only originality key signs a simulated factory chip. No physical station is qualified. */
export async function preparePrivateStock(kit: Kit, orgId: string) {
  if (!created) {
    await privateDb.prepare(schema).run();
    created = true;
  }
  const { ctx } = kit;
  const admin = await profileOwner(ctx);
  await grantKitMembership(kit, orgId, admin.owner.id, ['org_admin']);
  const authority = await tenantAuthorityOf(
    ctx,
    { ...admin.principal, mode: 'test' },
    orgId,
    'org:manage',
  );
  if (authority.kind !== 'session') throw new Error('Missing issuer session.');
  const keyset = await sunKeyset(kit, orgId, { mode: 'test', perTag: true });
  const custody: Custody = {
    inventory: ctx.env.DB,
    privateDb,
    clock: ctx.clock,
    ring: await loadKekRing({ KEK_V1: toBase64(randomBytes(32)) }),
    referenceRoot: ctx.env,
    issuer: orgId,
    host: new URL(ctx.env.PUBLIC_BASE_URL).host,
    testStock: true,
  };
  const sim = new Ntag424Sim({ uid: Uint8Array.of(4, ...randomBytes(6)), isoInSession: 'refuse' });
  const uid = hex(sim.tag.uid);
  const { ref } = await tagRef(ctx.env, orgId, 'test', uid);
  const station = {
    job: ctx.ids.id(),
    station: 'simulator',
    operator: admin.owner.id,
    lease: hex(randomBytes(32)),
  };
  const metaId = [orgId, keyset.id, 1].join(':');
  const meta = await encryptSecret(
    custody.ring,
    keyset.meta,
    credentialAad(metaId, null, 'carrier:meta:0'),
  );
  await addSeal(privateDb, metaId, 'meta', 0, meta);
  await run(
    ctx.env.DB,
    `INSERT INTO carrier_programs
    (id,issuer_ref,lot_ref,station_ref,operator_ref,target_ref,keyset_ref,key_version,slug,lease_digest,expires_at,test_stock)
    VALUES(?,?,?,?,?,?,?,1,?,?,?,1)`,
    [
      station.job,
      orgId,
      ctx.ids.id(),
      station.station,
      station.operator,
      ref,
      keyset.id,
      keyset.slug,
      await sha256Hex(station.lease),
      ctx.clock.now() + 300_000,
    ],
  );
  async function complete() {
    let step = await exchange(custody, {
      ...station,
      operation: 'discover',
      revision: 0,
      replies: [],
    });
    while ('apdus' in step) {
      if (step.state === 'image') sim.reattach();
      const replies = [];
      for (const command of step.apdus) replies.push(hex(await sim.transceive(unhex(command))));
      step = await exchange(custody, {
        ...station,
        operation: step.state === 'discover' ? 'start' : 'continue',
        revision: step.revision,
        replies,
      });
    }
    expect(step.state).toBe('commissioned');
  }
  async function verify() {
    sim.reattach();
    await sim.transceive(selectNdefApp());
    await sim.transceive(selectFile(ISO_FILE_NDEF));
    const size = sunTemplate(custody.host, keyset.slug).file.length;
    const image = splitResponse(await sim.transceive(Uint8Array.of(0, 0xb0, 0, 0, size)));
    const url = `https://${new TextDecoder().decode(image.data.slice(7))}`;
    const tap = await verifySunTap(ctx, orgId, 'test', {
      source: 'reader',
      tech: 'isodep',
      uid,
      ndef: { type: 'U', value: url },
    });
    expect(tap).toMatchObject({
      ok: true,
      proof: { ref, uidFixed: true, keysetId: keyset.id, ctr: 2 },
    });
  }
  return {
    authority,
    station,
    keyset,
    complete,
    verify,
    publish: (actor: TenantPassWrite = authority) => publishTestStock(ctx, custody, actor, station),
    qualify: () =>
      qualifyStation(custody, station, {
        source: 'simulation',
        model: 'sim',
        firmware: 'sim',
        driver: 'sim',
        host: custody.host,
        settings: 'a'.repeat(64),
        outcome: 'passed',
      }),
  };
}
