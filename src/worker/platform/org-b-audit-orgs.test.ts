import { beforeAll, describe, expect, it } from 'vitest';
import { orgsRows } from './org-b-audit-rows-orgs-test-fixtures.ts';
import {
  type AuditWorld,
  asSso,
  auditWorld,
  expectRefusedInOrgB,
} from './org-b-audit-test-fixtures.ts';
import { expectTwin, fakeWorkflows } from './org-b-audit-twin-test-fixtures.ts';

// Layer 3 by route, orgs group: org A's sign-on session names org B (path or resource of B): 404 and no write.
let w: AuditWorld;
beforeAll(async () => {
  w = await auditWorld(fakeWorkflows());
}, 60_000);

describe('org B audit: orgs routes', () => {
  it('refuses org B on every route and writes nothing', async () => {
    const failures: string[] = [];
    for (const c of orgsRows(w, w.orgB, w.b)) {
      try {
        await expectRefusedInOrgB(w, c);
      } catch (error) {
        failures.push(`${c.method} ${c.path}: ${(error as Error).message.slice(0, 160)}`);
      }
    }
    expect(failures).toEqual([]);
  });

  it('org A twins: the same rows for org A are routes that exist', async () => {
    const failures: string[] = [];
    for (const c of orgsRows(w, w.orgA, w.a)) {
      try {
        await expectTwin(w, c);
      } catch (error) {
        failures.push(`${c.method} ${c.path}: ${(error as Error).message.slice(0, 160)}`);
      }
    }
    expect(failures).toEqual([]);
  });

  it('serves org A', async () => {
    const o = `/api/v1/orgs/${w.orgA}`;
    for (const path of [`${o}/memberships`, `${o}/roles`, `${o}/brands`, `${o}/entitlements`]) {
      expect((await asSso(w, { method: 'GET', path })).status, path).toBe(200);
    }
  });
});
