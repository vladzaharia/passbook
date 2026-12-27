import { beforeAll, describe, expect, it } from 'vitest';
import type {
  CredentialOfflineScope,
  RecordPublicKey,
  RecordSnapshot,
  RecordTrustProposal,
} from '../../../shared/contracts/credential-offline.ts';
import {
  catalogInput,
  dictionaryDigest,
  snapshotInput,
  trustDigest,
  verifyRecordSnapshot,
} from '../../../shared/credential-offline.ts';
import { toBase64Url, toHex } from '../../platform/ids.ts';
import { currentTrust } from '../credential-offline/record-keys.ts';
import { keysetFixture } from './keysets-test-fixtures.ts';
import { approvedSnapshot } from './record-catalog.ts';

let f: Awaited<ReturnType<typeof keysetFixture>>;
beforeAll(async () => {
  f = await keysetFixture();
});

const alg = { name: 'ECDSA', namedCurve: 'P-256' };
const sign = async (key: CryptoKey, data: Uint8Array) =>
  toHex(
    new Uint8Array(
      await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, data as BufferSource),
    ),
  );

async function keys(scope: CredentialOfflineScope) {
  const now = f.kit.clock.now();
  const purposes = ['record', 'catalog', 'snapshot'] as const;
  const privateKeys = new Map<number, CryptoKey>();
  const proposal: RecordTrustProposal = { scope, keys: [] };
  for (const [i, purpose] of purposes.entries()) {
    const pair = await crypto.subtle.generateKey(alg, true, ['sign', 'verify']);
    const kid = (scope.epoch - 1) * 3 + i;
    privateKeys.set(kid, pair.privateKey);
    proposal.keys.push({
      kid,
      purpose,
      signerRef: `issuer-key-${kid}`,
      publicKey: toBase64Url(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))),
      validFrom: now - 1,
      validUntil: now + 86_400_000,
      retireAfter: now + 172_800_000,
    });
  }
  return { proposal, privateKeys };
}

async function issuer() {
  const now = f.kit.clock.now();
  const { org, admin } = await f.org(now);
  const second = await f.member(org.id, ['org_admin'], now);
  const scope: CredentialOfflineScope = {
    orgId: org.id,
    mode: 'test',
    profile: 'basic',
    audience: 'public-skate',
    epoch: 1,
  };
  const keyring = await keys(scope);
  const post = (path: string, body: unknown, headers = admin.headers) =>
    f.call(headers, 'POST', `/record-catalogs${path}`, body, 'test');
  const approve = async (path: string, payload: unknown) => {
    const staged = await post(path, payload);
    expect(staged.status, await staged.clone().text()).toBe(200);
    const { id, digest } = await staged.json<{ id: string; digest: string }>();
    const body = { digest, orgId: org.id };
    expect((await post(`${path}/${id}/approve`, body)).status).toBe(403);
    const answer = await post(`${path}/${id}/approve`, body, second.headers);
    expect(answer.status, await answer.clone().text()).toBe(200);
    return { body, id };
  };
  return { ...keyring, scope, post, approve, admin, second };
}

async function signed(i: Awaited<ReturnType<typeof issuer>>, rosterRequired = true) {
  const { trust } = await currentTrust(f.kit.ctx, i.scope);
  const now = f.kit.clock.now();
  const interval = { validFrom: now, validUntil: now + 3_600_000 };
  const catalog = {
    scope: i.scope,
    version: 42,
    ...interval,
    products: [
      {
        ...interval,
        product: 1,
        resource: 'rink',
        purpose: 'admission' as const,
        action: 'check-in',
        rosterRequired,
        risk: 'repeatable' as const,
        minimumProof: 'record' as const,
      },
    ],
  };
  const catalogKey = i.privateKeys.get(1);
  const snapshotKey = i.privateKeys.get(2);
  if (!catalogKey || !snapshotKey) throw new Error('Missing fixture key.');
  const catalogs = [
    { catalog, kid: 1, signature: await sign(catalogKey, catalogInput(catalog, 1)) },
  ];
  const snapshot = {
    ...trust,
    catalogs,
    kid: 2,
    issuedAt: now,
    expiresAt: now + 300_000,
    trustDigest: await trustDigest(trust),
    dictionaryDigest: await dictionaryDigest(catalogs),
    denialWatermark: 1,
    denials: [{ ordinal: 1, subjectDigest: 'a'.repeat(64), effectiveAt: now }],
    subjectsDigest: 'b'.repeat(64),
  };
  return { ...snapshot, signature: await sign(snapshotKey, snapshotInput(snapshot)) };
}

describe('offline issuer policy', () => {
  it('requires independent approval and rejects expired, foreign and malformed trust', async () => {
    const i = await issuer();
    const { proposal, scope } = i;
    const foreign = await f.org(f.kit.clock.now());
    expect((await i.post('/trust', proposal, foreign.admin.headers)).status).toBe(404);
    const live = await f.call(i.admin.headers, 'POST', '/record-catalogs/trust', proposal, 'live');
    expect(live.status).toBe(403);
    const expired = proposal.keys.map((k) => ({ ...k, validUntil: f.kit.clock.now() }));
    expect((await i.post('/trust', { scope, keys: expired })).status).toBe(422);
    const duplicate = proposal.keys.map((k) => ({ ...k, publicKey: proposal.keys[0]?.publicKey }));
    expect((await i.post('/trust', { scope, keys: duplicate })).status).toBe(422);
    await i.approve('/trust', proposal);
    const { trust } = await currentTrust(f.kit.ctx, scope);
    expect(JSON.stringify(trust)).not.toContain('signerRef');
    const next = await keys({ ...scope, epoch: 2 });
    await i.approve('/trust', next.proposal);
    await expect(currentTrust(f.kit.ctx, scope)).rejects.toThrow();
  });

  it('requires signed current dictionary, authorized subjects and all denials before publication', async () => {
    const i = await issuer();
    const revision = await i.approve('/trust', i.proposal);
    const snapshot = await signed(i);
    const { trust } = await currentTrust(f.kit.ctx, i.scope);
    const now = f.kit.clock.now();
    const fixtures: RecordSnapshot[] = [
      { ...snapshot, denials: [] },
      { ...snapshot, signature: '0'.repeat(128) },
      { ...snapshot, subjectsDigest: 'c'.repeat(64) },
      { ...snapshot, catalogs: [] },
      { ...snapshot, dictionaryDigest: '0'.repeat(64) },
    ];
    for (const candidate of fixtures)
      expect(await verifyRecordSnapshot(candidate, trust, now, 0)).toBeNull();
    expect(await verifyRecordSnapshot(snapshot, trust, now, 2)).toBeNull();
    expect(await verifyRecordSnapshot(snapshot, trust, snapshot.expiresAt, 0)).toBeNull();
    const foreign: RecordPublicKey[] = (await keys(i.scope)).proposal.keys.map(
      ({ signerRef, ...key }) => key,
    );
    expect(
      await verifyRecordSnapshot(snapshot, { scope: i.scope, keys: foreign }, now, 0),
    ).toBeNull();
    await i.approve('', snapshot);
    expect(await approvedSnapshot(f.kit.ctx, i.scope)).toEqual(snapshot);
    f.kit.clock.advance(1);
    expect((await i.post('', await signed(i, false))).status).toBe(409);
    expect(
      (await i.post(`/trust/${revision.id}/compromise`, revision.body, i.second.headers)).status,
    ).toBe(200);
    await expect(approvedSnapshot(f.kit.ctx, i.scope)).rejects.toThrow();
  });
});
