import { beforeAll, describe, expect, it } from 'vitest';
import { makeTemplate, persistTemplate } from '../../../test/helpers/index.ts';
import {
  type AuditCase,
  type AuditWorld,
  asSso,
  auditWorld,
  expectRefusedInOrgB,
} from './org-b-audit-test-fixtures.ts';

// Layer 3 by route, templates group: a template owned by org B, named with org B and with org A as the
// body's org. Org A's sign-on session gets 404 and no write either way.
let w: AuditWorld;
let tplB: string;
let tplA: string;
beforeAll(async () => {
  w = await auditWorld();
  tplB = `tpl-b-${crypto.randomUUID()}`;
  tplA = `tpl-a-${crypto.randomUUID()}`;
  await persistTemplate(w.f, makeTemplate({ orgId: w.orgB, id: tplB }).resolved);
  await persistTemplate(w.f, makeTemplate({ orgId: w.orgA, id: tplA }).resolved);
  // A first template write seeds the baked-template rows; digests then compare like with like.
  await asSso(w, {
    method: 'PUT',
    path: `/api/v1/templates/${tplA}/brand`,
    body: { brandId: null },
  });
}, 60_000);

const ID = '019b76da-0000-7000-8000-000000000001';

const cases = (orgId: string): AuditCase[] => {
  const p = `/api/v1/templates/${tplB}`;
  const scope = { orgId, mode: 'live', provider: 'apple' };
  const release = { orgId, version: '1', modes: ['live'], expected: { live: 0 } };
  const q = `?orgId=${orgId}`;
  return [
    { method: 'PUT', path: `${p}/brand`, body: { brandId: w.b.brandId } },
    { method: 'PUT', path: `${p}/brand${q}`, body: { brandId: null } },
    { method: 'POST', path: `${p}/ops`, body: { baseVersion: '1', ops: [{ op: 'noop' }] } },
    { method: 'POST', path: `${p}/use`, body: { orgId, name: 'Copy' } },
    { method: 'POST', path: `${p}/scan-setup`, body: { orgId } },
    { method: 'POST', path: `${p}/candidates`, body: { ...scope, version: '1' } },
    {
      method: 'POST',
      path: `${p}/candidates/${ID}/approve`,
      body: { ...scope, candidateHash: 'h' },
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
    },
    { method: 'POST', path: `${p}/release`, body: release },
    { method: 'POST', path: `${p}/review-requests`, body: release },
    { method: 'POST', path: `${p}/review`, body: { orgId, version: '1' } },
  ];
};

describe('templates refuse org B', () => {
  it('org B named in the body: 404, no write', async () => {
    for (const c of cases(w.orgB)) await expectRefusedInOrgB(w, c);
  });

  it("org B's template under org A: 404, no write", async () => {
    for (const c of cases(w.orgA)) await expectRefusedInOrgB(w, c);
  });

  it('org A sets its own template brand', async () => {
    const res = await asSso(w, {
      method: 'PUT',
      path: `/api/v1/templates/${tplA}/brand`,
      body: { brandId: null },
    });
    expect({ s: res.status, t: (await res.text()).slice(0, 300) }).toMatchObject({ s: 200 });
  });
});
