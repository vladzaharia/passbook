import { beforeAll, describe, expect, it } from 'vitest';
import { run } from './db.ts';
import {
  type AuditCase,
  type AuditWorld,
  asSso,
  auditWorld,
  expectRefusedInOrgB,
} from './org-b-audit-test-fixtures.ts';

// Layer 3 by route, data-requests group: the org comes from ?orgId=. Org B named directly is refused by the
// org fence; org B's request id under ?orgId=A is not found by the org-scoped read. Both: 404, no write.
let w: AuditWorld;
let reqB: string;
beforeAll(async () => {
  w = await auditWorld();
  reqB = crypto.randomUUID();
  const now = 1_700_000_000_000;
  await run(
    w.env.DB,
    `INSERT INTO data_requests (id, org_id, kind, state, subject_key, verified_by, created_at, due_at, row_version)
     VALUES (?, ?, 'erasure', 'open', ?, 'in_person', ?, ?, 0)`,
    [reqB, w.orgB, `sk-${reqB}`, now, now + 1000],
  );
}, 60_000);

const cases = (orgQ: string): AuditCase[] => {
  const q = `?orgId=${orgQ}`;
  const p = `/api/v1/data-requests`;
  return [
    { method: 'GET', path: `${p}/${reqB}${q}` },
    { method: 'POST', path: `${p}/${reqB}/approve${q}`, body: { rowVersion: 0 } },
    {
      method: 'POST',
      path: `${p}/${reqB}/decline${q}`,
      body: { reason: 'other', message: 'No.' },
    },
    { method: 'POST', path: `${p}/${reqB}/extend${q}`, body: { message: 'More time.', days: 1 } },
    { method: 'POST', path: `${p}/${reqB}/withdraw${q}`, body: {} },
    { method: 'GET', path: `${p}/${reqB}/receipt${q}` },
  ];
};

describe('data-requests refuse org B', () => {
  it('names org B directly: 404, no write', async () => {
    const list: AuditCase[] = [
      { method: 'GET', path: `/api/v1/data-requests?orgId=${w.orgB}` },
      {
        method: 'POST',
        path: `/api/v1/data-requests?orgId=${w.orgB}`,
        body: { kind: 'export', contactEmail: 'x@x.test', verifiedBy: 'in_person' },
      },
      ...cases(w.orgB),
    ];
    for (const c of list) await expectRefusedInOrgB(w, c);
  });

  it("org B's request id under org A: 404, no write", async () => {
    for (const c of cases(w.orgA)) await expectRefusedInOrgB(w, c);
  });

  it('org A lists its own requests', async () => {
    const res = await asSso(w, { method: 'GET', path: `/api/v1/data-requests?orgId=${w.orgA}` });
    expect(res.status).toBe(200);
  });
});
