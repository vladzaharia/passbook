import type { SharedPresentation } from '../../../shared/contracts/shared-sun-presentation.ts';
import { run } from '../../platform/db.ts';
import { fromBase64Url, sha256Hex, toBase64Url } from '../../platform/ids.ts';
import { tagRef } from '../nfc/tag-ref.ts';
import { profileOwner } from '../people/profile-test-fixtures.ts';
import { scannerActor, withRole } from '../scan/actor.ts';
import { issueIntent } from '../scan/presentations.ts';
import { fixture } from '../scan/profile-checks-test-fixtures.ts';
import { profileActorDigest } from '../scan/profile-scanner.ts';
import { getScanner } from '../scan/repo-device.ts';
import { readScannerScope } from '../scan/repo-scope.ts';
import { getStaff } from '../scan/repo-staff.ts';
import { configEpochOf, credentialEpochOfActor } from '../scan/scan-epochs.ts';
import { bindScanningSession } from '../scan/scanning-workspace.ts';
import { boundStaff } from '../scan/staff-binding.ts';
import { sunKeyset, sunTap } from '../scan/sun-test-fixtures.ts';
import { proofedScanActor, setupScanKit } from '../scan/test-kit.ts';
import { claim } from './service.ts';
import { claimSharedRpc, prepareSharedClaim } from './shared-claim.ts';
import {
  type ReaderAuthority,
  readerContext,
  readerPayload,
  readerSealKey,
} from './shared-reader.ts';
import {
  addSharedHandle,
  assignSharedStock,
  importSharedStock,
  registerSharedTarget,
} from './shared-sun.ts';
import { verifyRpc } from './verifier-service.ts';
import type { IssuerVerifier } from './verify-presentation.ts';

const ecdh = { name: 'ECDH', namedCurve: 'P-256' } as const;
const signing = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const utf8 = new TextEncoder();
async function pair(algorithm: typeof ecdh | typeof signing) {
  const key = await crypto.subtle.generateKey(
    algorithm,
    false,
    algorithm.name === 'ECDH' ? ['deriveBits'] : ['sign', 'verify'],
  );
  if (!('publicKey' in key)) throw new Error('Missing test key pair');
  return key;
}
type Tenant = Awaited<ReturnType<typeof fixture>>;

async function actorOf(f: Tenant) {
  const row = await getScanner(f.db, f.scanner.id);
  if (!row) throw new Error('Missing device');
  const scope = await readScannerScope(f.db, row, null);
  const actor = scannerActor(f.ctx, row, 'test', 'cookie', scope);
  await bindScanningSession(f.ctx, actor);
  const staff = row.staffId ? await getStaff(f.db, row.orgId, row.staffId) : null;
  return proofedScanActor(f.ctx, withRole(actor, await boundStaff(f.ctx, row, staff, false)), {
    keysetPolicy: 'defer',
  });
}

export async function sharedFixture() {
  const issuer = await setupScanKit();
  const { ctx } = issuer;
  const db = ctx.env.DB;
  const admin = (await profileOwner(ctx, true)).principal;
  const uid = '04AABBCCDDEE01';
  const issuerOrgId = issuer.org.id;
  const { ref, hint } = await tagRef(ctx.env, issuerOrgId, 'test', uid);
  const keyset = await sunKeyset(issuer, issuerOrgId, { mode: 'test' });
  const tagId = ctx.ids.id();
  const now = ctx.clock.now();
  await run(
    db,
    `INSERT INTO nfc_tags(id,org_id,mode,tag_ref,system,hint,created_at)
    VALUES(?,?,'test',?,'sun',?,?)`,
    [tagId, issuerOrgId, ref, hint, now],
  );
  await run(
    db,
    `INSERT INTO nfc_tag_sun(tag_id,keyset_id,key_version,ctr,ctr_at,uid_fixed)
    VALUES(?,?,1,1,?,1)`,
    [tagId, keyset.id, now],
  );
  const stock = { issuer: 'passbook-test', slug: `pb-${keyset.slug}`, digest: ref };
  const { mediaId } = await importSharedStock(ctx, admin, stock);
  const target = { tagId, keysetId: keyset.id, keyVersion: 1 };
  const register = (input = target) =>
    registerSharedTarget(ctx, admin, mediaId, issuerOrgId, input);
  const a = await fixture(true, true);
  const b = await fixture(true, true, {}, a.owner);
  const verifyPair = await pair(ecdh);
  const signingKey = await crypto.subtle.generateKey({ name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ]);
  if ('publicKey' in signingKey) throw new Error('Expected symmetric Test key');
  const signer: CryptoKey = signingKey;
  async function capture(
    intent: SharedPresentation['intent'],
    authority: ReaderAuthority,
    signer: CryptoKey,
    count: number,
  ) {
    const input: SharedPresentation = {
      intent,
      sealed: {
        version: 1,
        readerId: authority.readerId,
        readerGeneration: authority.readerGeneration,
        ephemeral: '',
        iv: toBase64Url(crypto.getRandomValues(new Uint8Array(12))),
        ciphertext: '',
        signature: '',
      },
    };
    const ephem = await pair(ecdh);
    const publicPoint = await crypto.subtle.exportKey('raw', ephem.publicKey);
    if (!(publicPoint instanceof ArrayBuffer)) throw new Error('Expected a raw point');
    input.sealed.ephemeral = toBase64Url(new Uint8Array(publicPoint));
    const context = readerContext(authority, input);
    const key = await readerSealKey(ephem.privateKey, verifyPair.publicKey, context, 'encrypt');
    const tap = await sunTap({ ...keyset, slug: stock.slug }, uid, count);
    const clear = utf8.encode(JSON.stringify({ uid, url: tap.ndef.value }));
    const bytes = await crypto.subtle.encrypt(
      {
        name: 'AES-GCM',
        iv: fromBase64Url(input.sealed.iv) as BufferSource,
        additionalData: context,
      },
      key,
      clear,
    );
    input.sealed.ciphertext = toBase64Url(new Uint8Array(bytes));
    const signature = await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      signer,
      readerPayload(authority, input),
    );
    input.sealed.signature = toBase64Url(new Uint8Array(signature));
    return input;
  }
  async function prepare(f: Tenant, assignmentId: string, already = false) {
    if (!already)
      await addSharedHandle(ctx, admin, f.owner.principal, assignmentId, f.linked.relationshipId);
    const actor = await actorOf(f);
    const reader = await pair(signing);
    const verifier: IssuerVerifier = {
      signingKey: signer,
      issuerOrgId,
      authority: {
        readerId: ctx.ids.id(),
        readerGeneration: credentialEpochOfActor(actor) + 1,
        writerGeneration: configEpochOf(actor) + 1,
        orgId: actor.orgId,
        mode: 'test',
        scannerId: f.scanner.id,
        sessionId: actor.scanningSession?.id ?? '',
        actorDigest: await profileActorDigest(actor),
        readerKey: reader.publicKey,
        verifierKey: verifyPair.privateKey,
      },
    };
    const intent = await issueIntent(f.ctx, actor, {
      actionId: 'check_in',
      idempotencyKey: f.body.idempotencyKey,
    });
    const input = await capture(intent, verifier.authority, reader.privateKey, already ? 3 : 2);
    const verify = (body = input) =>
      verifyRpc(f.ctx, verifier, {
        orgId: actor.orgId,
        scannerId: f.scanner.id,
        sessionId: actor.scanningSession?.id,
        actorDigest: verifier.authority.actorDigest,
        input: body,
      });
    return { actor, input, verify, verifier, tenant: f };
  }
  const assign = async () => {
    const { assignmentId } = await assignSharedStock(ctx, admin, a.owner.principal, mediaId);
    return { a: await prepare(a, assignmentId), b: await prepare(b, assignmentId) };
  };
  async function paired() {
    const reader = await pair(signing);
    const holder = a.owner.principal;
    const verifier = {
      admin,
      holder,
      issuerOrgId,
      authority: {
        readerId: ctx.ids.id(),
        readerGeneration: 1,
        writerGeneration: 1,
        orgId: issuerOrgId,
        mode: 'test' as const,
        scannerId: ctx.ids.id(),
        sessionId: holder.sessionId,
        actorDigest: await sha256Hex(
          JSON.stringify(['handover', holder.userId, holder.sessionId, a.pass.id]),
        ),
        readerKey: reader.publicKey,
        verifierKey: verifyPair.privateKey,
      },
    };
    const turn = await prepareSharedClaim(ctx, verifier, mediaId, a.linked.relationshipId);
    const sharedProof = await capture(turn.intent, verifier.authority, reader.privateKey, 2);
    const input = { expectedUserId: holder.userId, handoff: turn.handoff, sharedProof };
    const finish = async (body = input) => {
      ctx.env.CARRIER_VERIFIER = {
        reserve: async () => {
          throw new Error('No scanner here.');
        },
        claim: (value) => claimSharedRpc(ctx, verifier, value),
      };
      try {
        return await claim(ctx, holder, a.pass.id, body);
      } finally {
        delete ctx.env.CARRIER_VERIFIER;
      }
    };
    const activate = async () => {
      const { assignmentId } = await finish();
      return { a: await prepare(a, assignmentId, true), b: await prepare(b, assignmentId) };
    };
    return { finish, activate, input, holder, verifier };
  }
  return { ctx, db, admin, mediaId, register, assign, tagId, uid, paired, clock: issuer.clock };
}
