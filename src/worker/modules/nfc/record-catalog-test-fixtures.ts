import { expect } from 'vitest';
import { makeScanner } from '../../../../test/helpers/index.ts';
import type {
  CredentialOfflineScope,
  RecordSnapshot,
  RecordTrustProposal,
} from '../../../shared/contracts/credential-offline.ts';
import {
  catalogInput,
  dictionaryDigest,
  snapshotInput,
  trustDigest,
} from '../../../shared/credential-offline.ts';
import { toBase64Url, toHex } from '../../platform/ids.ts';
import { currentTrust } from '../credential-offline/record-keys.ts';
import type { keysetFixture } from './keysets-test-fixtures.ts';
export function catalogFixture(f: Awaited<ReturnType<typeof keysetFixture>>) {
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
      if (!('publicKey' in pair)) throw new Error('Expected a key pair.');
      const point = await crypto.subtle.exportKey('raw', pair.publicKey);
      if (!(point instanceof ArrayBuffer)) throw new Error('Expected a raw point.');
      const kid = (scope.epoch - 1) * 3 + i;
      privateKeys.set(kid, pair.privateKey);
      proposal.keys.push({
        kid,
        purpose,
        signerRef: `issuer-key-${kid}`,
        publicKey: toBase64Url(new Uint8Array(point)),
        validFrom: now - 1,
        validUntil: now + 86_400_000,
        retireAfter: now + 172_800_000,
      });
    }
    return { proposal, privateKeys };
  }

  async function issuer(scanner = false) {
    const now = f.kit.clock.now();
    const { org, admin } = await f.org(now);
    const second = await f.member(org.id, ['org_admin'], now);
    const scope: CredentialOfflineScope = {
      orgId: org.id,
      mode: 'test',
      profile: 'basic',
      audience: scanner
        ? (
            await makeScanner(f.kit.fx, {
              orgId: org.id,
              mode: 'test',
              settings: { offline: true, whenOffline: 'list', tags: { confirmBasic: 'none' } },
            })
          ).id
        : 'public-skate',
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

  async function signed(
    i: Awaited<ReturnType<typeof issuer>>,
    rosterRequired = true,
    digest = 'b'.repeat(64),
    resource = 'rink',
    exposureCap?: number,
    validFor = 3_600_000,
    mixed = false,
  ) {
    const { trust } = await currentTrust(f.kit.ctx, i.scope);
    const now = f.kit.clock.now();
    const interval = { validFrom: now, validUntil: now + validFor };
    const catalog = {
      scope: i.scope,
      version: 42,
      ...interval,
      products: [
        {
          ...interval,
          product: 1,
          resource,
          purpose: 'admission' as const,
          action: 'check-in',
          rosterRequired,
          ...(exposureCap === undefined ? {} : { exposureCap }),
          risk: 'repeatable' as const,
          minimumProof: 'record' as const,
        },
        ...(mixed
          ? [
              {
                ...interval,
                product: 2,
                resource,
                purpose: 'admission' as const,
                action: 'check-in',
                rosterRequired: false,
                exposureCap: 1,
                risk: 'repeatable' as const,
                minimumProof: 'record' as const,
              },
            ]
          : []),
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
      subjectsDigest: digest,
    };
    return { ...snapshot, signature: await sign(snapshotKey, snapshotInput(snapshot)) };
  }

  async function renew(
    i: Awaited<ReturnType<typeof issuer>>,
    previous: RecordSnapshot,
    deny?: string,
  ) {
    const key = i.privateKeys.get(previous.kid);
    if (!key) throw new Error('Missing fixture key.');
    const issuedAt = f.kit.clock.now();
    const denials = [...previous.denials];
    if (deny)
      denials.push({ ordinal: denials.length + 1, subjectDigest: deny, effectiveAt: issuedAt });
    const snapshot = {
      ...previous,
      issuedAt,
      expiresAt: issuedAt + 300_000,
      denials,
      denialWatermark: denials.length,
    };
    return { ...snapshot, signature: await sign(key, snapshotInput(snapshot)) };
  }
  return { keys, issuer, signed, renew };
}
