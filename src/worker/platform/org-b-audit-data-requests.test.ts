import { beforeAll, describe, expect, it } from 'vitest';
import {
  dataRequestRows,
  seedDataRequest,
} from './org-b-audit-rows-data-requests-test-fixtures.ts';
import {
  type AuditWorld,
  asSso,
  auditWorld,
  expectRefusedInOrgB,
} from './org-b-audit-test-fixtures.ts';
import { expectTwins } from './org-b-audit-twin-test-fixtures.ts';

// Layer 3 by route, data-requests group: the org comes from ?orgId=. Org B named directly is refused by the
// org fence; org B's request id under ?orgId=A is not found by the org-scoped read. Both: 404, no write.
// The org A twin of every row is not a 404.
let w: AuditWorld;
let reqA: string;
let reqB: string;
beforeAll(async () => {
  w = await auditWorld();
  reqA = await seedDataRequest(w, w.orgA);
  reqB = await seedDataRequest(w, w.orgB);
}, 60_000);

describe('data-requests refuse org B', () => {
  it('names org B directly: 404, no write', async () => {
    for (const c of dataRequestRows(w.orgB, reqB, true)) await expectRefusedInOrgB(w, c);
  });

  it("org B's request id under org A: 404, no write", async () => {
    for (const c of dataRequestRows(w.orgA, reqB, false)) await expectRefusedInOrgB(w, c);
  });

  it('org A twins: the same rows for org A are not 404', async () => {
    await expectTwins(w, dataRequestRows(w.orgA, reqA, true));
  });

  it('org A lists its own requests', async () => {
    const res = await asSso(w, { method: 'GET', path: `/api/v1/data-requests?orgId=${w.orgA}` });
    expect(res.status).toBe(200);
  });
});
