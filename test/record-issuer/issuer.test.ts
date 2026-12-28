import { expect, it } from 'vitest';
import type { RecordPin, ReservedRecord } from '../../src/shared/contracts/record-custody.ts';
import { ALG_P256, encodeRecordBody, issuedFromMs } from '../../src/shared/tag-record.ts';
import { recordId, recordSignedInput, TAG_TECH } from '../../src/shared/tag-record-sign.ts';
import { toBase64Url } from '../../src/worker/platform/ids.ts';
import entrypoint from '../../workers/record-issuer/src/index.ts';
import { issuer } from '../../workers/record-issuer/src/issuer.ts';

const now = Date.UTC(2026, 10, 18);
const scope = {
  orgId: '019a0000-0000-7000-8000-000000000001',
  mode: 'test',
  audience: 'skate',
  profile: 'basic',
  epoch: 1,
} as const;
const uid = '04112233445566';
const context = { orgId: scope.orgId, mode: scope.mode, tech: TAG_TECH.type2, uid };

async function fixture() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
    'verify',
  ]);
  if (!('publicKey' in pair)) throw new Error('Expected a pair.');
  const point = await crypto.subtle.exportKey('raw', pair.publicKey);
  const bytes = await crypto.subtle.exportKey('pkcs8', pair.privateKey);
  if (!(point instanceof ArrayBuffer) || !(bytes instanceof ArrayBuffer))
    throw new Error('Expected raw public point and private PKCS8.');
  const pin: RecordPin = {
    scope,
    signerRef: 'west-entry',
    kid: 1,
    validFrom: now - 3_600_000,
    validUntil: now + 3_600_000 * 4,
    publicKey: toBase64Url(new Uint8Array(point)),
  };
  const key = {
    ...pin,
    purpose: 'record',
    retireAfter: pin.validUntil + 3_600_000,
    privateKey: toBase64Url(new Uint8Array(bytes)),
  };
  const secret = JSON.stringify([key]);
  const header = {
    alg: ALG_P256,
    issued: issuedFromMs(now),
    kid: pin.kid,
    ttlHours: 1,
    serial: 1,
    handle: '0102030405060708',
    entries: [{ catalog: 2, product: 8, unit: 1, startHours: 0, durationHours: 1 }],
  };
  const body = new Uint8Array(encodeRecordBody(header));
  const job: ReservedRecord = {
    ...pin,
    jobId: 'job',
    step: 1,
    uid,
    body,
    digest: await recordId(context, body),
  };
  return { pin, key, header, secret, job, verify: pair.publicKey };
}

it('signs only a reserved Basic v1 input and has no HTTP surface', async () => {
  const { pin, secret, job, verify } = await fixture();
  expect(entrypoint.fetch().status).toBe(404);
  const signer = issuer(secret, now);
  expect(await signer.ready(pin)).toBe(true);
  const signature = await signer.sign(job);
  expect(signature).toHaveLength(64);
  expect(
    await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      verify,
      new Uint8Array(signature),
      new Uint8Array(recordSignedInput(context, job.body)),
    ),
  ).toBe(true);
});

it('fails closed before reservation on unconfigured custody or a policy mismatch', async () => {
  const { key, pin, secret } = await fixture();
  for (const bad of [
    undefined,
    'invalid',
    JSON.stringify([{ ...key, purpose: 'snapshot' }]),
    JSON.stringify([{ ...key, privateKey: 'missing' }]),
    JSON.stringify([key, { ...key, signerRef: 'other' }]),
  ])
    expect(await issuer(bad, now).ready(pin)).toBe(false);
  const signer = issuer(secret, now);
  for (const mismatch of [
    { signerRef: 'other' },
    { validUntil: pin.validUntil - 1 },
    { kid: 2 },
    { scope: { ...scope, epoch: 2 } },
    { scope: { ...scope, audience: 'different' } },
    { scope: { ...scope, profile: 'sun' as const } },
  ])
    expect(await signer.ready({ ...pin, ...mismatch })).toBe(false);
  expect(await issuer(secret, pin.validUntil).ready(pin)).toBe(false);
  expect(await issuer(secret, pin.validFrom - 1).ready(pin)).toBe(false);
});

it('rechecks context, exact digest, bounded lifetime and key at signing', async () => {
  const { job, header, secret } = await fixture();
  const signer = issuer(secret, now);
  const refused = (request: ReservedRecord) =>
    expect(signer.sign(request)).rejects.toThrow('Record issuer unavailable.');
  await refused({ ...job, digest: '0'.repeat(64) });
  await refused({ ...job, step: 2 });
  await refused({ ...job, uid: '04112233445577' });
  await refused({ ...job, body: job.body.slice(1) });
  await refused({ ...job, scope: { ...job.scope, audience: 'second' } });
  for (const change of [
    { issued: header.issued - 2 },
    { issued: header.issued + 1 },
    { kid: 2 },
    { serial: 0 },
    { ttlHours: 5 },
    { ttlHours: 9 },
  ]) {
    const body = new Uint8Array(encodeRecordBody({ ...header, ...change }));
    await refused({ ...job, body, digest: await recordId(context, body) });
  }
});
