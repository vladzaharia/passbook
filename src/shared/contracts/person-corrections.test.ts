import { describe, expect, it } from 'vitest';
import {
  NativeShellEventSchema,
  NativeShellFeatureSchema,
  NativeShellOpSchema,
} from './native-shell.ts';
import {
  CorrectionReviewSchema,
  correctionFields,
  RequestCorrectionSchema,
  ReviewSubjectSchema,
} from './person-corrections.ts';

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
describe('owner-selected document fields', () => {
  it('allows only explicit, unique import fields and an exact proposed date', () => {
    for (const body of [
      { importFields: ['full_name'] },
      { birthDate: '2000-02-29', importFields: ['address', 'mailing_address'] },
    ])
      expect(RequestCorrectionSchema.parse(body)).toEqual(body);
    for (const body of [
      {},
      { importFields: [] },
      { importFields: ['address', 'address'] },
      { importFields: ['email'] },
      { importFields: ['birth_date'] },
      { importFields: ['preferred_name'] },
      { importFields: ['full_name'], birthDate: '2001-02-29' },
      { importFields: ['full_name'], observedFullName: 'Unreviewed' },
    ])
      expect(RequestCorrectionSchema.safeParse(body).success).toBe(false);
  });

  it('keeps raw fields, identifiers and unsupported assertions out of profile writes', () => {
    const observed = {
      decision: 'approve',
      source: 'government_id',
      expectedUserId: 'subject',
      expectedRevision: 0,
      evidenceExpiresAt: 2000000000000,
      holderMatched: true,
      originalReviewed: true,
    };
    const address = { line1: '1 Example', city: 'Ottawa', country: 'CA' };
    const body = { ...observed, observedFullName: 'Test Example', observedAddress: address };
    expect(CorrectionReviewSchema.parse(body)).toEqual(body);
    expect(CorrectionReviewSchema.safeParse(observed).success).toBe(false);
    for (const extra of [
      { source: 'attended_review' },
      { verified: true },
      { fields: [] },
      { documentNumber: 'TEST' },
      { nationality: 'CAN' },
      { observedEmail: 'test@example.test' },
      { observedAddress: { ...address, dl: 'TEST' } },
      { observedMailingAddress: { country: 'CA' } },
      { observedFullName: 'First\nSecond' },
      { observedDate: '0000-01-01' },
    ])
      expect(CorrectionReviewSchema.safeParse({ ...body, ...extra }).success).toBe(false);
    expect(correctionFields({})).toEqual(['birth_date']);
    expect(correctionFields({ fields: ['full_name'] })).toEqual(['full_name']);
  });
});
