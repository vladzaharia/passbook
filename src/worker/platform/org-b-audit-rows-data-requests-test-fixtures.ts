import { run } from './db.ts';
import type { AuditCase, AuditWorld } from './org-b-audit-test-fixtures.ts';

/** One open erasure request in `orgId`. */
export async function seedDataRequest(w: AuditWorld, orgId: string): Promise<string> {
  const id = crypto.randomUUID();
  const now = 1_700_000_000_000;
  await run(
    w.env.DB,
    `INSERT INTO data_requests (id, org_id, kind, state, subject_key, verified_by, created_at, due_at, row_version)
     VALUES (?, ?, 'erasure', 'open', ?, 'in_person', ?, ?, 0)`,
    [id, orgId, `sk-${id}`, now, now + 1000],
  );
  return id;
}

/** Every data-requests route: the org is `?orgId=` and the request is `reqId`. */
export const dataRequestRows = (orgQ: string, reqId: string, withList: boolean): AuditCase[] => {
  const q = `?orgId=${orgQ}`;
  const p = '/api/v1/data-requests';
  return [
    ...(withList
      ? [
          { method: 'GET' as const, path: `${p}${q}` },
          {
            method: 'POST' as const,
            path: `${p}${q}`,
            body: { kind: 'export', contactEmail: 'x@x.test', verifiedBy: 'in_person' },
            ownRowMissing: 'DATA_REQUEST_NO_PASSES',
          },
        ]
      : []),
    { method: 'GET', path: `${p}/${reqId}${q}` },
    { method: 'POST', path: `${p}/${reqId}/approve${q}`, body: { rowVersion: 0 } },
    {
      method: 'POST',
      path: `${p}/${reqId}/decline${q}`,
      body: { reason: 'other', message: 'No.' },
    },
    { method: 'POST', path: `${p}/${reqId}/extend${q}`, body: { message: 'More time.', days: 1 } },
    { method: 'POST', path: `${p}/${reqId}/withdraw${q}`, body: {} },
    { method: 'GET', path: `${p}/${reqId}/receipt${q}`, ownRowMissing: 'DATA_REQUEST_NO_RECEIPT' },
  ];
};
