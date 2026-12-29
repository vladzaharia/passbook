import { expect, it } from 'vitest';
import { sampleDoc } from '@/web/admin/templates/designer/fixtures.ts';
import { profileChecks, setProfileChecks } from './apply-profile-checks.ts';

it('saves independent checks, rejects duplicate policies and removes them without mutating the draft', () => {
  const doc = sampleDoc();
  expect(profileChecks(doc.manifest)).toEqual([]);
  const check = {
    policyId: 'policy',
    policyVersion: 1,
    required: false,
    askAt: 'when_added' as const,
  };
  const next = setProfileChecks(doc, [check]);
  expect(profileChecks(next.manifest)).toEqual([check]);
  expect(profileChecks(doc.manifest)).toEqual([]);
  expect(setProfileChecks(next, [check, check])).toBe(next);
  expect(profileChecks(setProfileChecks(next, []).manifest)).toEqual([]);
});
