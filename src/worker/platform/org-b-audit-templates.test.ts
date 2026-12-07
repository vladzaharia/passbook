import { beforeAll, describe, expect, it } from 'vitest';
import { makeTemplate, persistTemplate } from '../../../test/helpers/index.ts';
import { templateRows } from './org-b-audit-rows-templates-test-fixtures.ts';
import {
  type AuditWorld,
  asSso,
  auditWorld,
  expectRefusedInOrgB,
} from './org-b-audit-test-fixtures.ts';
import { expectTwins } from './org-b-audit-twin-test-fixtures.ts';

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

describe('templates refuse org B', () => {
  it('org B named in the body: 404, no write', async () => {
    for (const c of templateRows(w.orgB, tplB, w.b.brandId)) await expectRefusedInOrgB(w, c);
  });

  it("org B's template under org A: 404, no write", async () => {
    for (const c of templateRows(w.orgA, tplB, w.b.brandId)) await expectRefusedInOrgB(w, c);
  });

  it('org A twins: the same rows for org A and its template are not 404', async () => {
    await expectTwins(w, templateRows(w.orgA, tplA, w.a.brandId));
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
