import { describe, expect, it } from 'vitest';
import {
  NativeShellEventSchema,
  NativeShellFeatureSchema,
  NativeShellOpSchema,
} from './native-shell.ts';
import { CorrectionReviewSchema, ReviewSubjectSchema } from './person-corrections.ts';

describe('private passport review boundary', () => {
  it('does not grant chip access to a scanner shell or ordinary NFC capability', () => {
    for (const feature of ['nfcReaders', 'passportChip', 'passportNfc', 'passportMrz']) {
      expect(NativeShellFeatureSchema.safeParse(feature).success).toBe(false);
    }
    const input = { id: 'synthetic', version: 2, caseId: 'test', revision: 1 };
    expect(NativeShellOpSchema.safeParse({ ...input, op: 'readPassport' }).success).toBe(false);
    expect(NativeShellEventSchema.safeParse({ ...input, event: 'passportVerified' }).success).toBe(
      false,
    );
  });

  it('rejects chip evidence, untrusted issuer assertions and partial captures', () => {
    const manual = {
      decision: 'approve',
      source: 'passport',
      observedDate: '2000-02-29',
      expectedRevision: 1,
      expectedUserId: 'test',
      holderMatched: true,
      originalReviewed: true,
      evidenceExpiresAt: 2_000_000_000_000,
    };
    expect(CorrectionReviewSchema.safeParse(manual).success).toBe(true);
    for (const untrusted of [
      { source: 'passport_chip' },
      { source: 'passport_mrz' },
      { originalReviewed: false },
      { holderMatched: false },
      { chip: { roots: [], signer: 'unknown', verdict: 'verified' } },
      { capture: { interrupted: true, changed: true } },
      { mrz: 'synthetic' },
      { image: 'synthetic' },
      { issuerVerified: true },
    ]) {
      expect(CorrectionReviewSchema.safeParse({ ...manual, ...untrusted }).success).toBe(false);
    }
    expect(
      ReviewSubjectSchema.safeParse({
        designation: 'designated',
        request: null,
        chipAccess: true,
      }).success,
    ).toBe(false);
  });
});
