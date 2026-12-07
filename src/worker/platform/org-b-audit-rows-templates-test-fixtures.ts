import type { AuditCase } from './org-b-audit-test-fixtures.ts';

const ID = '019b76da-0000-7000-8000-000000000001';

/** Every templates route against template `tplId`, naming `orgId` in the body or query. */
export const templateRows = (orgId: string, tplId: string, brandId: string): AuditCase[] => {
  const p = `/api/v1/templates/${tplId}`;
  const scope = { orgId, mode: 'live', provider: 'apple' };
  const release = { orgId, version: '1', modes: ['live'], expected: { live: 0 } };
  const q = `?orgId=${orgId}`;
  return [
    { method: 'PUT', path: `${p}/brand`, body: { brandId } },
    { method: 'PUT', path: `${p}/brand${q}`, body: { brandId: null } },
    {
      method: 'POST',
      path: `${p}/ops`,
      body: { baseVersion: '1', ops: [{ op: 'noop' }] },
      ownRowMissing: 'TEMPLATE_VERSION_NOT_FOUND',
    },
    { method: 'POST', path: `${p}/use`, body: { orgId, name: 'Copy' } },
    {
      method: 'POST',
      path: `${p}/scan-setup`,
      body: { orgId },
      ownRowMissing: 'TEMPLATE_NOT_FOUND',
    },
    {
      method: 'POST',
      path: `${p}/candidates`,
      body: { ...scope, version: '1' },
      ownRowMissing: 'TEMPLATE_VERSION_NOT_FOUND',
    },
    {
      method: 'POST',
      path: `${p}/candidates/${ID}/approve`,
      body: { ...scope, candidateHash: 'h' },
      ownRowMissing: 'TEMPLATE_CANDIDATE_NOT_FOUND',
    },
    {
      method: 'POST',
      path: `${p}/releases`,
      body: {
        ...scope,
        candidateId: ID,
        approvalId: ID,
        candidateHash: 'h',
        expectedGeneration: 0,
      },
      ownRowMissing: 'TEMPLATE_CANDIDATE_NOT_FOUND',
    },
    { method: 'POST', path: `${p}/release`, body: release },
    { method: 'POST', path: `${p}/review-requests`, body: release },
    {
      method: 'POST',
      path: `${p}/review`,
      body: { orgId, version: '1' },
      ownRowMissing: 'TEMPLATE_VERSION_NOT_FOUND',
    },
  ];
};
