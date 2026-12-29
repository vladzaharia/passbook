import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import schema from '../../../../test/carrier-programmer/custody.sql?raw';
import { makeSession } from '../../../../test/helpers/index.ts';
import { loadKekRing } from '../../platform/crypto.ts';
import { run } from '../../platform/db.ts';
import { resolveSession } from '../auth/sessions.ts';
import { sealTagKey } from '../nfc/keyset-seal.ts';
import { keysetFixture } from '../nfc/keysets-test-fixtures.ts';
import { sunStoredByRef, sunTagKeyByRef } from '../nfc/repo-sun.ts';
import { verifySun } from '../nfc/sun.ts';
import { sunTapOf, verifySunTap } from '../nfc/systems/sun.ts';
import { tagRef } from '../nfc/tag-ref.ts';
import { tenantAuthorityOf } from '../passes/http.ts';
import { sunKeyset, sunTap } from '../scan/sun-test-fixtures.ts';
import { delegateSun, freezeSun, type LocalVerifier, localTap, returnSun } from './local-sun.ts';

const journal = (env as unknown as Record<string, D1Database>).KEYSET_TEST_DB_31 as D1Database;
let kit: Awaited<ReturnType<typeof keysetFixture>>;
beforeAll(async () => {
  kit = await keysetFixture();
  await journal.prepare(schema).run();
});

async function specimen() {
  const { ctx, fx } = kit.kit;
  const { org, admin: member } = await kit.org(ctx.clock.now());
  const orgId = org.id;
  const db = ctx.env.DB;
  const token = await makeSession(fx, {
    userId: member.user.id,
    roles: ['user'],
    amr: 'oidc',
    authTime: ctx.clock.now(),
  });
  const session = await resolveSession(ctx.env, ctx.clock, token.cookieValue);
  if (!session) throw new Error('Missing session.');
  const admin = await tenantAuthorityOf(ctx, { ...session, mode: 'test' }, orgId, 'org:manage');
  if (admin.kind !== 'session') throw new Error('Missing administrator.');
  const now = ctx.clock.now();
  const keyset = await sunKeyset(kit.kit, orgId, { mode: 'test', perTag: true });
  const uid = '04aabbccddeeff';
  const { ref, hint } = await tagRef(ctx.env, orgId, 'test', uid);
  const tagId = ctx.ids.id();
  const pass = await kit.pass(orgId, { mode: 'test' });
  const carrier = ctx.ids.id();
  const job = ctx.ids.id();
  const environment = ctx.ids.id();
  const assignment = ctx.ids.id();
  const binding = ctx.ids.id();
  const digest = 'a'.repeat(64);
  const e = await sealTagKey(
    await loadKekRing(ctx.env),
    { orgId, mode: 'test', keysetId: keyset.id },
    tagId,
    keyset.file,
  );
  await run(
    db,
    `INSERT INTO nfc_tags(id,org_id,mode,tag_ref,system,hint,created_at)
    VALUES(?,?,'test',?,'sun',?,?)`,
    [tagId, orgId, ref, hint, now],
  );
  await run(
    db,
    `INSERT INTO nfc_tag_sun(tag_id,keyset_id,key_version,kek_version,iv,wrapped_dek,ciphertext,ctr,ctr_at,uid_fixed)
    VALUES(?,?,1,?,?,?,?,3,?,1)`,
    [tagId, keyset.id, e.kekVersion, e.iv, e.wrappedDek, e.ciphertext, now],
  );
  await run(
    db,
    `INSERT INTO carrier_programs(id,issuer_ref,lot_ref,station_ref,operator_ref,target_ref,keyset_ref,key_version,slug,lease_digest,expires_at)
    VALUES(?,?,?,'station','operator',?,?,1,?,?,?)`,
    [job, orgId, carrier, ref, keyset.id, keyset.slug, digest, now + 600000],
  );
  await run(
    db,
    "UPDATE carrier_programs SET revision=1,state='quarantined',attempts=1 WHERE id=?",
    [job],
  );
  await run(
    db,
    "UPDATE carrier_programs SET revision=2,state='commissioned',receipt_digest=?,counter=3 WHERE id=?",
    [digest, job],
  );
  await run(
    db,
    `INSERT INTO carriers(id,org_id,mode,lot_id,inventory_ref,profile,custody_state,created_at)
    VALUES(?,?,'test',?,?,'sun','commissioned',?)`,
    [carrier, orgId, carrier, ref, now],
  );
  await run(
    db,
    `INSERT INTO carrier_environments(id,org_id,mode,carrier_id,slot,system,program_id,tag_id,state)
    VALUES(?,?,'test',?,1,'sun',?,?,'commissioned')`,
    [environment, orgId, carrier, job, tagId],
  );
  await run(
    db,
    `INSERT INTO carrier_assignments(id,org_id,mode,carrier_id,generation,kind,loan_ref,starts_at,ends_at)
    VALUES(?,?,'test',?,1,'loan',?,?,?)`,
    [assignment, orgId, carrier, ctx.ids.id(), now, now + 900000],
  );
  await run(
    db,
    `INSERT INTO credential_bindings(id,org_id,mode,carrier_id,assignment_id,assignment_generation,credential_id,
    pass_id,owner_generation,credential_generation,state)
    SELECT ?,?,'test',?,?,1,?,p.id,p.owner_generation,p.credential_generation,'active' FROM passes p WHERE p.id=?`,
    [binding, orgId, carrier, assignment, environment, pass.id],
  );
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, [
    'sign',
    'verify',
  ]);
  if (!('publicKey' in pair)) throw new Error('Missing verifier.');
  const verifier: LocalVerifier = {
    id: ctx.ids.id(),
    issuer: orgId,
    journal,
    signingKey: pair.privateKey,
    publicKey: pair.publicKey,
    now: () => ctx.clock.now(),
    async verify(read) {
      const tap = sunTapOf(read, ctx.env);
      if (!tap || tap.slug !== keyset.slug) return null;
      const proof = await verifySun(
        { metaKey: keyset.meta, fileKey: keyset.file, diversified: false },
        tap.p,
        tap.m,
      );
      if (!proof.ok || proof.read.uid !== read.uid?.toLowerCase() || proof.read.uid !== uid)
        return null;
      return { tagId, keysetId: keyset.id, keyVersion: 1, counter: proof.read.counter };
    },
  };
  const read = async (counter: number) => ({
    ...(await sunTap(keyset, uid, counter)),
    type: 'type4' as const,
  });
  const delegate = (generation = 1) =>
    delegateSun(ctx, admin, verifier, tagId, generation, ctx.clock.now() + 60000);
  const stored = () => sunStoredByRef(db, orgId, 'test', ref);
  return {
    ctx,
    admin,
    db,
    trust: keyset,
    verifier,
    read,
    delegate,
    stored,
    tagId,
    orgId,
    ref,
    environment,
    binding,
  };
}

describe('exclusive Test SUN authority', () => {
  it('fences the central writer until the signed contiguous journal returns, including after expiry', async () => {
    const f = await specimen();
    const { ctx, admin, verifier, db, tagId } = f;
    const lease = await f.delegate();
    expect(await f.stored()).toBeNull();
    expect(await sunTagKeyByRef(db, f.orgId, 'test', f.trust.id, f.ref)).toBeNull();
    expect((await verifySunTap(ctx, f.orgId, 'test', await f.read(4))).ok).toBe(false);
    await expect(f.delegate()).rejects.toThrow();
    await expect(run(db, 'UPDATE nfc_tag_sun SET ctr=9 WHERE tag_id=?', [tagId])).rejects.toThrow();
    await expect(
      run(db, "UPDATE credential_bindings SET state='ended' WHERE id=?", [f.binding]),
    ).rejects.toThrow();
    expect(await localTap(verifier, lease, await f.read(4), 'one')).toEqual({
      generation: 1,
      sequence: 1,
    });
    await expect(localTap(verifier, lease, await f.read(4), 'two')).rejects.toThrow();
    await expect(localTap(verifier, lease, await f.read(5), 'one')).rejects.toThrow();
    expect(await localTap(verifier, lease, await f.read(7), 'two')).toEqual({
      generation: 1,
      sequence: 2,
    });
    kit.kit.clock.advance(60000);
    await expect(localTap(verifier, lease, await f.read(8), 'three')).rejects.toThrow();
    expect(await f.stored()).toBeNull();
    const close = await freezeSun(ctx, admin, verifier, lease.id);
    await expect(
      returnSun(ctx, admin, { ...close, receipts: close.receipts.slice(1) }),
    ).rejects.toThrow();
    await expect(returnSun(ctx, admin, { ...close, generation: 2 })).rejects.toThrow();
    expect(await f.stored()).toBeNull();
    expect(await returnSun(ctx, admin, close)).toBe(7);
    expect(await returnSun(ctx, admin, close)).toBe(7);
    expect((await f.stored())?.ctr).toBe(7);
    const next = await f.delegate(2);
    await expect(localTap(verifier, lease, await f.read(8), 'three')).rejects.toThrow();
    await expect(f.delegate(3)).rejects.toThrow();
    expect(await returnSun(ctx, admin, await freezeSun(ctx, admin, verifier, next.id))).toBe(7);
  });
  it('rejects a restarted stale consumer during the next live generation', async () => {
    const f = await specimen();
    const original = await f.delegate();
    await localTap(f.verifier, original, await f.read(4), 'before-restart');
    const closing = await freezeSun(f.ctx, f.admin, f.verifier, original.id);
    await expect(f.delegate(2)).rejects.toThrow();
    await expect(
      returnSun(f.ctx, f.admin, { ...closing, signature: '0'.repeat(128) }),
    ).rejects.toThrow();
    await expect(f.delegate(2)).rejects.toThrow();
    expect(await returnSun(f.ctx, f.admin, closing)).toBe(4);
    const current = await f.delegate(2);
    const restarted = { ...f.verifier };
    await expect(localTap(restarted, original, await f.read(5), 'stale')).rejects.toThrow();
    await expect(
      localTap(
        restarted,
        { ...current, generation: original.generation },
        await f.read(5),
        'old-generation',
      ),
    ).rejects.toThrow();
    expect(await localTap(restarted, current, await f.read(5), 'fresh')).toEqual({
      generation: 2,
      sequence: 1,
    });
    expect(await f.stored()).toBeNull();
    expect(
      await returnSun(f.ctx, f.admin, await freezeSun(f.ctx, f.admin, restarted, current.id)),
    ).toBe(5);
  });

  it('rejects a shared stock reference, an unexpected verifier and a copy with a different UID', async () => {
    const f = await specimen();
    const lease = await f.delegate();
    await expect(
      localTap({ ...f.verifier, id: 'other' }, lease, await f.read(4), 'one'),
    ).rejects.toThrow();
    await expect(
      localTap(f.verifier, lease, { ...(await f.read(4)), uid: '04AAABCDEF0001' }, 'two'),
    ).rejects.toThrow();
    await expect(
      run(
        f.db,
        `INSERT INTO shared_sun_media(id,issuer_ref,mode,environment_id,target_digest,slug,created_at)
      VALUES(?,'passbook-test','test',?,?,'pb-shared',?)`,
        [f.ctx.ids.id(), f.environment, f.ref, f.ctx.clock.now()],
      ),
    ).rejects.toThrow();
    const closed = await freezeSun(f.ctx, f.admin, f.verifier, lease.id);
    await expect(localTap(f.verifier, lease, await f.read(5), 'three')).rejects.toThrow();
    expect(await returnSun(f.ctx, f.admin, closed)).toBe(3);
  });
});
