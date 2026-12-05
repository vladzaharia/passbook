import { describe, expect, it } from 'vitest';
import { ScanDraftRequestSchema } from './scan-draft.ts';
import { UpdateSettingsSchema } from './settings-list.ts';
import {
  ApproveTemplateCandidateSchema,
  CreateTemplateCandidateSchema,
  PublishTemplateReleaseSchema,
  RollbackTemplateReleaseSchema,
} from './template-releases.ts';

const scope = { orgId: 'org', mode: 'live', provider: 'apple' } as const;
const long = 'x'.repeat(129);

describe('admin request bounds', () => {
  it('bounds the scan draft amount', () => {
    const base = { ref: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b', actionId: 'pay' };
    expect(ScanDraftRequestSchema.safeParse({ ...base, amount: 5 }).success).toBe(true);
    for (const amount of [-1, 1e12, Number.NaN, Number.POSITIVE_INFINITY])
      expect(ScanDraftRequestSchema.safeParse({ ...base, amount }).success, `${amount}`).toBe(
        false,
      );
  });

  it('bounds release hashes, versions and generations', () => {
    expect(
      CreateTemplateCandidateSchema.safeParse({ ...scope, version: 'v'.repeat(65) }).success,
    ).toBe(false);
    expect(
      ApproveTemplateCandidateSchema.safeParse({ ...scope, candidateHash: long }).success,
    ).toBe(false);
    expect(
      ApproveTemplateCandidateSchema.safeParse({ ...scope, candidateHash: 'a'.repeat(64) }).success,
    ).toBe(true);
    const ids = { candidateId: 'c', approvalId: 'a', candidateHash: 'h' };
    expect(
      PublishTemplateReleaseSchema.safeParse({ ...scope, ...ids, expectedGeneration: 1e300 })
        .success,
    ).toBe(false);
    expect(
      RollbackTemplateReleaseSchema.safeParse({
        ...scope,
        releaseId: 'r',
        candidateHash: long,
        expectedGeneration: 1,
        reason: 'x',
      }).success,
    ).toBe(false);
  });

  it('bounds settings scope, keys and count', () => {
    expect(UpdateSettingsSchema.safeParse({ values: { 'a.b': 1 } }).success).toBe(true);
    expect(
      UpdateSettingsSchema.safeParse({ scope: `org:${'x'.repeat(100)}`, values: {} }).success,
    ).toBe(false);
    expect(UpdateSettingsSchema.safeParse({ values: { [long]: 1 } }).success).toBe(false);
    const many = Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`k${i}`, 1]));
    expect(UpdateSettingsSchema.safeParse({ values: many }).success).toBe(false);
    expect(UpdateSettingsSchema.safeParse({ values: {}, configRevision: -1 }).success).toBe(false);
  });
});
