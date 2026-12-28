import { describe, expect, it } from 'vitest';
import { RecordTrustSchema } from '../../src/shared/contracts/credential-offline.ts';
import { recordPublicKey, verifyRecordSnapshot } from '../../src/shared/credential-offline.ts';
import { subjectsDigest } from '../../src/shared/credential-offline-subjects.ts';
import { prepareRecordFiles, prepareRecordJob } from './test-record-files.ts';

const now = Date.UTC(2026, 11, 27);
const hour = 3_600_000;
const orgId = '00000000-0000-4000-8000-000000000001';
function assignment(id: number, templateId = 'entry') {
  return {
    orgId,
    passId: `pass-${id}`,
    templateId,
    hint: '123A',
    bindingId: `binding-${id}`,
    assignmentId: `assignment-${id}`,
    assignmentGeneration: 1,
    credentialId: `credential-${id}`,
    ownerGeneration: 2,
    credentialGeneration: 3,
  };
}

const files = () =>
  prepareRecordFiles([assignment(3), assignment(2, 'day'), assignment(1)], 'gate', 2, now);
const job = {
  bindingId: 'binding-1',
  jobId: 'write-1',
  uid: '04ABCDEF010203',
  chip: 'ntag213',
} as const;

describe('Basic Test record files', () => {
  it('pins ordered assignments to the signed catalog and exports only the record signer', async () => {
    const { trust, snapshot, subjects, recordKey } = await files();
    expect(trust.scope).toEqual({
      orgId,
      mode: 'test',
      audience: 'gate',
      profile: 'basic',
      epoch: 2,
    });
    expect(trust.keys.map((key) => key.kid)).toEqual([3, 4, 5]);
    expect(
      trust.keys.every(
        (key) =>
          key.validFrom === now &&
          key.validUntil === now + 24 * hour &&
          key.retireAfter === now + 48 * hour,
      ),
    ).toBe(true);
    expect(new Set(trust.keys.map((key) => key.signerRef)).size).toBe(3);
    expect(snapshot.expiresAt).toBe(now + 8 * hour);
    const anchor = RecordTrustSchema.parse({
      scope: trust.scope,
      keys: trust.keys.map(({ signerRef, ...key }) => key),
    });
    expect(await verifyRecordSnapshot(snapshot, anchor, now, 0)).toEqual(snapshot);
    expect(snapshot.subjectsDigest).toBe(await subjectsDigest(trust.scope, subjects));
    expect(snapshot.catalogs[0]?.catalog.products).toEqual(
      ['day', 'entry'].map((resource, index) => ({
        product: index + 1,
        resource,
        purpose: 'admission',
        action: 'check-in',
        minimumProof: 'record',
        rosterRequired: true,
        risk: 'repeatable',
        validFrom: now,
        validUntil: now + 24 * hour,
      })),
    );
    expect(subjects.map((subject) => subject.bindingId)).toEqual([
      'binding-1',
      'binding-2',
      'binding-3',
    ]);
    expect(subjects.map((subject) => subject.units)).toEqual(
      [2, 1, 2].map((product, index) => [
        {
          catalog: 2,
          product,
          unit: index + 1,
          startHours: 0,
          durationHours: 1,
        },
      ]),
    );
    expect(subjects[0]).not.toHaveProperty('passId');
    expect(subjects[0]).not.toHaveProperty('hint');
    expect(recordKey.extractable).toBe(true);
    const algorithm = { name: 'ECDSA', hash: 'SHA-256' };
    const data = new TextEncoder().encode('Test key');
    const signature = await crypto.subtle.sign(algorithm, recordKey, data);
    const matches = await Promise.all(
      anchor.keys.map(async (key) =>
        crypto.subtle.verify(algorithm, await recordPublicKey(key), signature, data),
      ),
    );
    expect(matches).toEqual([true, false, false]);
  });

  it('rejects mixed organizations, duplicate subjects and exhausted limits', async () => {
    for (const rows of [
      [],
      [assignment(1), assignment(1)],
      [assignment(1), { ...assignment(2), orgId: 'other' }],
      Array.from({ length: 129 }, (_, i) => assignment(i)),
      Array.from({ length: 33 }, (_, i) => assignment(i, `template-${i}`)),
    ]) {
      await expect(prepareRecordFiles(rows, 'gate', 1, now)).rejects.toThrow();
    }
    await expect(prepareRecordFiles([assignment(1)], 'gate', 86, now)).rejects.toThrow();
  });

  it('prepares fitting jobs for each Basic layout with the full signed subject list', async () => {
    const { trust, snapshot, subjects } = await files();
    for (const chip of ['ntag213', 'ntag215', 'ntag216'] as const) {
      const result = await prepareRecordJob({ trust, snapshot, subjects, ...job, chip }, now);
      expect(result).toEqual({
        bindingId: job.bindingId,
        jobId: job.jobId,
        uid: job.uid.toLowerCase(),
        scope: trust.scope,
        subjects,
        step: 1,
        kid: 3,
        layout: {
          chip,
          linkBytes: 45,
          preservedBytes: chip === 'ntag213' ? 5 : 0,
          availableBytes: { ntag213: 144, ntag215: 496, ntag216: 872 }[chip],
        },
      });
    }
  });

  it('rejects tampering, a foreign trust root, missing assignments and stale jobs', async () => {
    const { trust, snapshot, subjects } = await files();
    const input = { trust, snapshot, subjects, ...job };
    const other = await files();
    const changed = structuredClone(snapshot);
    changed.catalogs[0]?.catalog.products.forEach((product) => {
      product.rosterRequired = false;
    });
    for (const patch of [
      { trust: other.trust },
      { snapshot: changed },
      { snapshot: { ...snapshot, signature: '0'.repeat(128) } },
      { subjects: subjects.slice(0, 1) },
      { bindingId: 'missing' },
      { uid: '08ABCDEF010203' },
    ]) {
      await expect(prepareRecordJob({ ...input, ...patch }, now)).rejects.toThrow();
    }
    await expect(prepareRecordJob(input, now + 7 * hour + 60_000)).rejects.toThrow();
  });
});
