import { beforeAll, describe, expect, it } from 'vitest';
import { makePass, makeTemplate } from '../../../test/helpers/index.ts';
import { bulkKey } from '../modules/prints/pdf-store.ts';
import { run } from './db.ts';
import {
  type AuditCase,
  type AuditWorld,
  asSso,
  auditWorld,
  expectRefusedInOrgB,
} from './org-b-audit-test-fixtures.ts';

// Layer 3 by route, passes and imports, assistant, identities, audit, metrics and request-logs: each resource
// lives in org B. Org B named with ?orgId=, and org B's id under ?orgId=A: 404 and no write.
let w: AuditWorld;
const ID = '019b76da-0000-7000-8000-000000000001';
const JOB = 'job-b-0123456789ab';
const ids = { passB: '', importB: '', importA: '', threadB: '', identityB: '', logB: '' };

const insertImport = (id: string, orgId: string) =>
  run(
    w.env.DB,
    `INSERT INTO pass_imports (id, org_id, mode, template_id, source_kind, source_name, state, created_by, created_at, expires_at)
     VALUES (?, ?, 'live', 'tpl', 'file', 'f.csv', 'done', ?, ?, ?)`,
    [id, orgId, w.userId, 1, 9_999_999_999_999],
  );

beforeAll(async () => {
  w = await auditWorld();
  const t = makeTemplate({ orgId: w.orgB, id: `tpl-b-${crypto.randomUUID()}` });
  const pass = await makePass(w.f, { orgId: w.orgB, template: t.resolved, registry: t.registry });
  ids.passB = pass.id;
  ids.importB = crypto.randomUUID();
  ids.importA = crypto.randomUUID();
  await insertImport(ids.importB, w.orgB);
  await insertImport(ids.importA, w.orgA);
  ids.threadB = crypto.randomUUID();
  await run(
    w.env.DB,
    `INSERT INTO ai_threads (id, org_id, created_by, target_kind, created_at, last_activity_at)
     VALUES (?, ?, ?, 'new', 1, 1)`,
    [ids.threadB, w.orgB, w.userId],
  );
  ids.identityB = crypto.randomUUID();
  await run(
    w.env.DB,
    `INSERT INTO signing_identities
       (id, org_id, label, pass_type_identifier, team_identifier, source, env_prefix, is_default, created_at,
        provenance, rotation, cert_pem, brand_id, not_after, next_rotation_at, retired_at, issuing)
     VALUES (?, ?, 'B', ?, 'TEAM123456', 'env', ?, 0, 1, 'managed', 'auto', 'PEM', NULL, ?, 1, NULL, 1)`,
    [
      ids.identityB,
      w.orgB,
      `pass.b.${ids.identityB}`,
      `E${ids.identityB.slice(0, 6)}`,
      9_999_999_999_999,
    ],
  );
  ids.logB = crypto.randomUUID();
  await run(
    w.env.DB,
    `INSERT INTO request_log (id, org_id, mode, request_id, method, path, status, duration_ms, at)
     VALUES (?, ?, 'test', 'r1', 'GET', '/x', 200, 1, 1)`,
    [ids.logB, w.orgB],
  );
  await w.env.BUCKET.put(
    bulkKey(w.orgB, JOB),
    JSON.stringify({
      state: 'ready',
      parts: [],
      at: w.f.clock.now(),
      userId: w.userId,
      mode: 'live',
      passIds: [],
    }),
  );
  // Settle lazily seeded rows (the first request of a family) so the digests compare like with like.
  for (const path of [
    `/api/v1/audit?orgId=${w.orgA}`,
    `/api/v1/metrics/overview?orgId=${w.orgA}`,
    `/api/v1/request-logs?orgId=${w.orgA}`,
    `/api/v1/assistant/status?orgId=${w.orgA}`,
    `/api/v1/pass-imports/${ids.importA}/results.csv?orgId=${w.orgA}`,
  ])
    await asSso(w, { method: 'GET', path });
}, 60_000);

const cases = (orgId: string): AuditCase[] => {
  const q = `?orgId=${orgId}`;
  const p = '/api/v1';
  return [
    { method: 'POST', path: `${p}/passes/${ids.passB}/guest-code${q}`, scopeRefused: true },
    { method: 'GET', path: `${p}/passes/${ids.passB}/agreements${q}` },
    { method: 'GET', path: `${p}/passes/${ids.passB}/agreements/${ID}/signature${q}` },
    { method: 'GET', path: `${p}/passes/bulk-print/${JOB}${q}` },
    { method: 'GET', path: `${p}/passes/bulk-print/${JOB}/pdf${q}` },
    { method: 'GET', path: `${p}/pass-imports/${ids.importB}/results.csv${q}` },
    { method: 'GET', path: `${p}/assistant/templates/${ID}/history${q}` },
    { method: 'GET', path: `${p}/assistant/threads/${ids.threadB}${q}` },
    { method: 'DELETE', path: `${p}/assistant/threads/${ids.threadB}${q}` },
    {
      method: 'POST',
      path: `${p}/identities/${ids.identityB}/retire`,
      body: { confirm: `pass.b.${ids.identityB}` },
    },
    { method: 'GET', path: `${p}/request-logs/${ids.logB}${q}` },
    // These name no row: with org A in the query they are org A's own, so only the org B query is a case.
    ...(orgId === w.orgA
      ? []
      : [
          'assistant/status',
          'audit',
          'audit/export',
          'metrics/overview',
          'metrics/activity',
          'request-logs',
        ].map((r) => ({ method: 'GET' as const, path: `${p}/${r}${q}` }))),
  ];
};

describe('passes, imports, assistant, identities, audit, metrics, logs refuse org B', () => {
  it('org B named with ?orgId=: 404, no write', async () => {
    for (const c of cases(w.orgB)) await expectRefusedInOrgB(w, c);
  });

  it("org B's ids under ?orgId=A: 404, no write", async () => {
    // The identity route has no org parameter: the row's own org is checked, so it repeats as above.
    for (const c of cases(w.orgA)) await expectRefusedInOrgB(w, c);
  });

  it('org A gets its own', async () => {
    for (const path of [
      `/api/v1/audit?orgId=${w.orgA}`,
      `/api/v1/metrics/overview?orgId=${w.orgA}`,
      `/api/v1/request-logs?orgId=${w.orgA}`,
      `/api/v1/assistant/status?orgId=${w.orgA}`,
    ]) {
      const res = await asSso(w, { method: 'GET', path });
      expect({ path, s: res.status }).toMatchObject({ s: 200 });
    }
    // The import is org A's own, so the org check passes; the state decides the rest (not 404).
    const csv = await asSso(w, {
      method: 'GET',
      path: `/api/v1/pass-imports/${ids.importA}/results.csv?orgId=${w.orgA}`,
    });
    expect(csv.status).not.toBe(404);
  });
});
