import { makePass, makeTemplate } from '../../../test/helpers/index.ts';
import { bulkKey } from '../modules/prints/pdf-store.ts';
import { run } from './db.ts';
import type { AuditCase, AuditWorld } from './org-b-audit-test-fixtures.ts';

const ID = '019b76da-0000-7000-8000-000000000001';

export type RestIds = {
  pass: string;
  import: string;
  thread: string;
  identity: string;
  log: string;
  job: string;
};

/** One org's passes, import, assistant thread, identity, request log and bulk-print job. */
export async function seedRest(w: AuditWorld, orgId: string, tag: string): Promise<RestIds> {
  const t = makeTemplate({ orgId, id: `tpl-${tag}-${crypto.randomUUID()}` });
  const pass = await makePass(w.f, { orgId, template: t.resolved, registry: t.registry });
  const ids: RestIds = {
    pass: pass.id,
    import: crypto.randomUUID(),
    thread: crypto.randomUUID(),
    identity: crypto.randomUUID(),
    log: crypto.randomUUID(),
    job: `job-${tag}-0123456789ab`,
  };
  await run(
    w.env.DB,
    `INSERT INTO pass_imports (id, org_id, mode, template_id, source_kind, source_name, state, created_by, created_at, expires_at)
     VALUES (?, ?, 'live', 'tpl', 'file', 'f.csv', 'done', ?, ?, ?)`,
    [ids.import, orgId, w.userId, 1, 9_999_999_999_999],
  );
  await run(
    w.env.DB,
    `INSERT INTO ai_threads (id, org_id, created_by, target_kind, created_at, last_activity_at)
     VALUES (?, ?, ?, 'new', 1, 1)`,
    [ids.thread, orgId, w.userId],
  );
  await run(
    w.env.DB,
    `INSERT INTO signing_identities
       (id, org_id, label, pass_type_identifier, team_identifier, source, env_prefix, is_default, created_at,
        provenance, rotation, cert_pem, brand_id, not_after, next_rotation_at, retired_at, issuing)
     VALUES (?, ?, 'X', ?, 'TEAM123456', 'env', ?, 0, 1, 'managed', 'auto', 'PEM', NULL, ?, 1, NULL, 1)`,
    [
      ids.identity,
      orgId,
      `pass.${tag}.${ids.identity}`,
      `E${ids.identity.slice(0, 6)}`,
      9_999_999_999_999,
    ],
  );
  await run(
    w.env.DB,
    `INSERT INTO request_log (id, org_id, mode, request_id, method, path, status, duration_ms, at)
     VALUES (?, ?, 'test', 'r1', 'GET', '/x', 200, 1, 1)`,
    [ids.log, orgId],
  );
  await w.env.BUCKET.put(
    bulkKey(orgId, ids.job),
    JSON.stringify({
      state: 'ready',
      parts: [],
      at: w.f.clock.now(),
      userId: w.userId,
      mode: 'live',
      passIds: [],
      count: 0,
      skipped: 0,
      lossy: false,
    }),
  );
  return ids;
}

/** Rows naming `orgId` in the query and `ids`' resources; `lists` adds the rows that name no resource. */
export const restRows = (
  orgId: string,
  ids: RestIds,
  lists: boolean,
  ownRow = false,
): AuditCase[] => {
  const q = `?orgId=${orgId}`;
  const p = '/api/v1';
  const own = (code: string) => (ownRow ? { ownRowMissing: code } : {});
  return [
    { method: 'POST', path: `${p}/passes/${ids.pass}/guest-code${q}`, scopeRefused: true },
    { method: 'GET', path: `${p}/passes/${ids.pass}/agreements${q}` },
    {
      method: 'GET',
      path: `${p}/passes/${ids.pass}/agreements/${ID}/signature${q}`,
      ...own('SIGNATURE_NOT_FOUND'),
    },
    { method: 'GET', path: `${p}/passes/bulk-print/${ids.job}${q}` },
    {
      method: 'GET',
      path: `${p}/passes/bulk-print/${ids.job}/pdf${q}`,
      ...own('PRINT_JOB_NOT_FOUND'),
    },
    { method: 'GET', path: `${p}/pass-imports/${ids.import}/results.csv${q}` },
    {
      method: 'GET',
      path: `${p}/assistant/templates/${ID}/history${q}`,
      ...own('TEMPLATE_NOT_FOUND'),
    },
    { method: 'GET', path: `${p}/assistant/threads/${ids.thread}${q}` },
    { method: 'DELETE', path: `${p}/assistant/threads/${ids.thread}${q}` },
    {
      method: 'POST',
      path: `${p}/identities/${ids.identity}/retire`,
      body: { confirm: `pass.${ownRow ? 'a' : 'b'}.${ids.identity}` },
    },
    { method: 'GET', path: `${p}/request-logs/${ids.log}${q}`, ...own('REQUEST_LOG_NOT_FOUND') },
    ...(lists
      ? [
          'assistant/status',
          'audit',
          'audit/export',
          'metrics/overview',
          'metrics/activity',
          'request-logs',
        ].map((r) => ({ method: 'GET' as const, path: `${p}/${r}${q}` }))
      : []),
  ];
};
