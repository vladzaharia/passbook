import { beforeAll, describe, expect, it } from 'vitest';
import { type RestIds, restRows, seedRest } from './org-b-audit-rows-rest-test-fixtures.ts';
import {
  type AuditWorld,
  asSso,
  auditWorld,
  expectRefusedInOrgB,
} from './org-b-audit-test-fixtures.ts';
import { expectTwins } from './org-b-audit-twin-test-fixtures.ts';

// Layer 3 by route, passes and imports, assistant, identities, audit, metrics, request-logs: each resource
// lives in org B. Org B named with ?orgId=, and org B's id under ?orgId=A: 404 and no write. Org A's
// twin of every row (its own resources, ?orgId=A) is not a 404.
let w: AuditWorld;
let a: RestIds;
let b: RestIds;
beforeAll(async () => {
  w = await auditWorld();
  a = await seedRest(w, w.orgA, 'a');
  b = await seedRest(w, w.orgB, 'b');
  // Settle lazily seeded rows (the first request of a family) so the digests compare like with like.
  for (const path of [
    `/api/v1/audit?orgId=${w.orgA}`,
    `/api/v1/metrics/overview?orgId=${w.orgA}`,
    `/api/v1/request-logs?orgId=${w.orgA}`,
    `/api/v1/assistant/status?orgId=${w.orgA}`,
    `/api/v1/pass-imports/${a.import}/results.csv?orgId=${w.orgA}`,
  ])
    await asSso(w, { method: 'GET', path });
}, 60_000);

describe('passes, imports, assistant, identities, audit, metrics, logs refuse org B', () => {
  it('org B named with ?orgId=: 404, no write', async () => {
    for (const c of restRows(w.orgB, b, true)) await expectRefusedInOrgB(w, c);
  });

  it("org B's ids under ?orgId=A: 404, no write", async () => {
    // The identity route has no org parameter: the row's own org is checked, so it repeats as above.
    for (const c of restRows(w.orgA, b, false)) await expectRefusedInOrgB(w, c);
  });

  it('org A twins: the same rows for org A are not 404', async () => {
    await expectTwins(w, restRows(w.orgA, a, true, true));
  });

  it('org A lists its own', async () => {
    for (const path of [
      `/api/v1/audit?orgId=${w.orgA}`,
      `/api/v1/metrics/overview?orgId=${w.orgA}`,
      `/api/v1/request-logs?orgId=${w.orgA}`,
      `/api/v1/assistant/status?orgId=${w.orgA}`,
    ]) {
      const res = await asSso(w, { method: 'GET', path });
      expect({ path, s: res.status }).toMatchObject({ s: 200 });
    }
    const csv = await asSso(w, {
      method: 'GET',
      path: `/api/v1/pass-imports/${a.import}/results.csv?orgId=${w.orgA}`,
    });
    expect(csv.status).not.toBe(404);
  });
});
