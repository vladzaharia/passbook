import { type Grant, jobGrant } from '../../platform/authority.ts';
import { inList } from '../../platform/authority-expr.ts';
import { chunk } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ItemRow, OutboxRow } from './repo-scrub-find.ts';

const CODES = { lineage: 'DATA_REQUEST_STALE', stale: 'DATA_REQUEST_STALE' } as const;
/** `inList` takes at most this many values. */
const IN = 20;

const TABLES = [
  'data_requests',
  'pass_import_rows',
  'connection_links',
  'pass_guest_code_seals',
  'bundles',
  'outbox',
  'captured_emails',
  'sandbox_forwards',
  'webhook_captures',
  'connection_webhook_items',
] as const;

/** The scrub's grant: the request's org, the tables the phase writes, one step per purpose. */
function scrubGrant(ctx: ServiceContext, orgId: string, requestId: string, step: string): Grant {
  return jobGrant(ctx, {
    job: 'data-request-erase',
    purpose: `org.job.data_request.${step}`,
    orgId,
    target: requestId,
    codes: CODES,
    tables: [...TABLES],
  });
}

const total = (results: { meta: { changes?: number } }[]) =>
  results.reduce((n, r) => n + (r.meta.changes ?? 0), 0);

/** The guarded rows of one deleted pass: its import rows lose their person, its connection links and guest-code seal go. */
export async function scrubPassGuarded(
  ctx: ServiceContext,
  orgId: string,
  requestId: string,
  passId: string,
): Promise<number> {
  const g = scrubGrant(ctx, orgId, requestId, 'scrub_pass');
  g.joined('pass_import_rows', {
    where: { pass_id: passId },
    set: { holder_email: null, external_id: null, input: '{}', before: '{}', problems: null },
  });
  g.delete('connection_links', { where: { local_id: passId } });
  g.delete('pass_guest_code_seals', { where: { pass_id: passId } });
  return total(await g.commit());
}

/** Import rows that name one of the addresses lose their person. */
export async function scrubImportEmails(
  ctx: ServiceContext,
  orgId: string,
  requestId: string,
  stored: string[],
): Promise<number> {
  let n = 0;
  for (const part of chunk(stored, IN)) {
    const g = scrubGrant(ctx, orgId, requestId, 'scrub_import');
    g.joined('pass_import_rows', {
      where: { holder_email: inList(part) },
      set: { holder_email: null, external_id: null, input: '{}', before: '{}', problems: null },
    });
    n += total(await g.commit());
  }
  return n;
}

type Table = 'captured_emails' | 'sandbox_forwards' | 'webhook_captures';

/** Deletes rows by id; the grant keeps them inside the org. */
export async function deleteRows(
  ctx: ServiceContext,
  orgId: string,
  requestId: string,
  table: Table,
  ids: string[],
): Promise<number> {
  let n = 0;
  for (const part of chunk(ids, IN)) {
    const g = scrubGrant(ctx, orgId, requestId, `scrub_${table}`);
    g.delete(table, { where: { id: inList(part) } });
    n += total(await g.commit());
  }
  return n;
}

/** Bundles with no passes go; the others lose the address and the name. */
export async function scrubBundles(
  ctx: ServiceContext,
  orgId: string,
  requestId: string,
  empty: string[],
  used: string[],
): Promise<number> {
  let n = 0;
  for (const part of chunk(empty, IN)) {
    const g = scrubGrant(ctx, orgId, requestId, 'scrub_bundles');
    g.delete('bundles', { where: { id: inList(part) } });
    n += total(await g.commit());
  }
  for (const part of chunk(used, IN)) {
    const g = scrubGrant(ctx, orgId, requestId, 'scrub_bundles');
    g.update('bundles', { where: { id: inList(part) }, set: { holder_email: null, name: '' } });
    n += total(await g.commit());
  }
  return n;
}

/** Unsent mail goes; mail already out keeps its row with an empty payload. */
export async function scrubOutbox(
  ctx: ServiceContext,
  orgId: string,
  requestId: string,
  rows: OutboxRow[],
): Promise<number> {
  const drop = rows.filter((r) => r.state === 'pending' || r.state === 'enqueued').map((r) => r.id);
  // `findOutbox` reports a `processing` row whose lease ran out as `failed`.
  const clear = rows
    .filter((r) => ['sent', 'partial', 'failed', 'cancelled'].includes(r.state))
    .map((r) => r.id);
  let n = 0;
  for (const part of chunk(drop, IN)) {
    const g = scrubGrant(ctx, orgId, requestId, 'scrub_outbox');
    g.delete('outbox', { where: { id: inList(part) } });
    n += total(await g.commit());
  }
  for (const part of chunk(clear, IN)) {
    const g = scrubGrant(ctx, orgId, requestId, 'scrub_outbox');
    g.update('outbox', { where: { id: inList(part) }, set: { payload: '{}' } });
    n += total(await g.commit());
  }
  return n;
}

/** Retained webhook items that claim an erased pass. */
export async function deleteItems(
  ctx: ServiceContext,
  orgId: string,
  requestId: string,
  items: ItemRow[],
): Promise<number> {
  let n = 0;
  for (const part of chunk(items, IN)) {
    const g = scrubGrant(ctx, orgId, requestId, 'scrub_items');
    for (const i of part)
      g.joined('connection_webhook_items', {
        where: { retention_id: i.retention_id, ordinal: i.ordinal },
        delete: true,
      });
    n += total(await g.commit());
  }
  return n;
}

/** Forgets the export files' keys on finished requests; the files are removed by the caller. */
export async function clearExports(
  ctx: ServiceContext,
  orgId: string,
  target: string,
  ids: string[],
): Promise<number> {
  let n = 0;
  for (const part of chunk(ids, IN)) {
    const g = scrubGrant(ctx, orgId, target, 'scrub_exports');
    g.update('data_requests', { where: { id: inList(part) }, set: { export_key: null } });
    n += total(await g.commit());
  }
  return n;
}
