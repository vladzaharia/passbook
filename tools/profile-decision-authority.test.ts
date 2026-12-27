import { expect, it } from 'vitest';
import {
  assertProfileGrant,
  type ProfilePrincipal,
  profileBind,
} from '../src/worker/platform/authority-profile.ts';

it('limits a beneficiary decision grant to one request and one subject-family tuple', () => {
  const principal: ProfilePrincipal = {
    kind: 'profile',
    userId: 'user',
    sessionIdHash: 'session',
    orgId: 'org',
    mode: 'test',
    passId: 'pass',
    ownerGeneration: 1,
    existingRelationship: {
      id: 'rel',
      requestId: 'request',
      familyId: 'family',
      recipientId: 'recipient',
      action: 'check_in',
      generation: 1,
      subjectId: 'subject',
      linkId: 'link',
      profileId: 'profile',
    },
  };
  expect(() =>
    assertProfileGrant('org_mode', principal, {
      purpose: 'org_mode.profile.decision',
      target: 'pass',
      tables: ['profile_requests', 'profile_checks', 'profile_decisions', 'profile_grant_fields'],
    }),
  ).not.toThrow();
  const check = {
    subject_id: 'subject',
    family_id: 'family',
    recipient_id: 'recipient',
    action: 'check_in',
  };
  expect(() => profileBind(principal, 'profile_checks', check, 'updating')).not.toThrow();
  for (const changed of [
    { subject_id: 'other' },
    { family_id: 'other' },
    { recipient_id: 'other' },
    { action: 'other' },
  ])
    expect(() =>
      profileBind(principal, 'profile_checks', { ...check, ...changed }, 'updating'),
    ).toThrow();
  expect(() =>
    profileBind(principal, 'profile_requests', { id: 'request', pass_id: 'pass' }, 'updating'),
  ).not.toThrow();
  expect(() =>
    profileBind(principal, 'profile_requests', { id: 'other', pass_id: 'pass' }, 'updating'),
  ).toThrow();
  expect(() =>
    profileBind(principal, 'profile_grant_fields', { request_id: 'other', pass_id: 'pass' }, null),
  ).toThrow();
  expect(() =>
    assertProfileGrant(
      'org_mode',
      { ...principal, delegation: { id: 'd', relationshipId: 'rel', requestId: 'request' } },
      { purpose: 'org_mode.profile.decision', target: 'pass', tables: ['profile_requests'] },
    ),
  ).toThrow();
});
