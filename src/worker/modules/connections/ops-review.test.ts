import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { connectors } from '../../connectors/registry.ts';
import type { AnyConnector } from '../../connectors/types.ts';
import { all, first, run } from '../../platform/db.ts';
import { runFeed, runFeeds } from './feed.ts';
import { dailyConnections, OPS_RETENTION_MS, reconcileConnections } from './jobs.ts';
import { runOps } from './ops.ts';
import {
  addEvent,
  advance,
  installWriter,
  outboundConnection,
  resetOps,
  seedOps,
  type Upstream,
} from './ops-test-fixtures.ts';
import { getConnection } from './repo.ts';
import { commitFeed, getOutbound, type OutboundRow } from './repo-ops.ts';
import { tombstoneLink } from './repo-ops-links.ts';
import { claimOp, settleOp } from './repo-ops-queue.ts';
import { prepare } from './runtime.ts';
import { applyChanges } from './sync-apply.ts';
import { createDemo, type Kit, linkedPass, makeKit, withWorkflow } from './test-kit.ts';

let kit: Kit;
let upstream: Upstream;
beforeEach(async () => {
  kit = await makeKit();
  await resetOps(kit);
  upstream = installWriter();
});
afterEach(() => vi.restoreAllMocks());

const opRows = () =>
  all<{ state: string; fields: string; last_error_code: string | null }>(
    kit.env.DB,
    'SELECT state, fields, last_error_code FROM connection_ops ORDER BY event_seq',
  );
const logWith = (sink: unknown[], level: 'warn' | 'error' | 'info') =>
  ({
    ...kit.sctx,
    log: {
      ...kit.sctx.log,
      [level]: (_e: string, data?: Record<string, unknown>) => sink.push(data?.code),
    },
  }) as typeof kit.sctx;

/** Replaces the demo connector's mapper for the test. */
function mapWith(fields: Record<string, number | string>) {
  const get = connectors.get.bind(connectors) as (t: string) => AnyConnector | undefined;
  const base = get('demo') as AnyConnector;
  vi.spyOn(connectors, 'get').mockImplementation((type) =>
    type === 'demo'
      ? ({
          ...base,
          mapEvent: (_cc: unknown, _e: unknown, link: { externalId: string } | null) => [
            {
              object: 'member',
              kind: 'update',
              ...(link ? { externalId: link.externalId } : {}),
              fields,
            },
          ],
        } as unknown as AnyConnector)
      : get(type),
  );
}

describe('feed targets', () => {
  it('serves a target past idle ones that sort ahead of it by cursor', async () => {
    const plain = await createDemo(kit);
    await addEvent(kit, (await linkedPass(kit, plain.id, 'plain-ref')).id, 'pass.updated', 1);
    for (let i = 0; i < 55; i++) {
      const id = kit.ids.id();
      await run(
        kit.env.DB,
        "INSERT INTO connections (id, org_id, connector_type, name, enabled, created_at, updated_at) VALUES (?, ?, 'nocap', 'Idle', 1, 1, 1)",
        [id, kit.org.id],
      );
      await run(
        kit.env.DB,
        'INSERT INTO connection_outbound (connection_id, org_id, enabled, cursor, updated_at) VALUES (?, ?, 1, 0, ?)',
        [id, kit.org.id, kit.clock.now()],
      );
    }
    advance(kit, 1000);
    const active = await outboundConnection(kit);
    await addEvent(kit, active.passIds[0] as string, 'pass.updated', 2);
    advance(kit, 1000);
    await runFeeds(kit.sctx);
    advance(kit, 1000);
    await runFeeds(kit.sctx);
    const queued = await first<{ n: number }>(
      kit.env.DB,
      'SELECT count(*) AS n FROM connection_ops WHERE connection_id = ?',
      [active.id],
    );
    expect(queued?.n).toBe(1);
  });

  it('logs an event it cannot read instead of skipping it quietly', async () => {
    const { passIds } = await outboundConnection(kit);
    await run(
      kit.env.DB,
      `INSERT INTO event_feed (event_id, org_id, mode, pass_id, template_id, type, kind, data, at)
       VALUES (?, ?, 'live', ?, ?, 'pass.updated', 'pass', '[]', ?)`,
      [kit.ids.id(), kit.org.id, passIds[0] as string, kit.templateId, kit.clock.now()],
    );
    const codes: unknown[] = [];
    await runFeeds(logWith(codes, 'warn'));
    expect(codes).toEqual(['CONNECTION_FEED_EVENT_INVALID']);
  });

  it('sends only fields the catalog lets out, and nothing when none is left', async () => {
    const { passIds } = await outboundConnection(kit);
    mapWith({ version: 4, secret: 'x' });
    await addEvent(kit, passIds[0] as string, 'pass.updated', 1);
    await runFeeds(kit.sctx);
    mapWith({ secret: 'x' });
    await addEvent(kit, passIds[0] as string, 'pass.updated', 2);
    const codes: unknown[] = [];
    await runFeeds(logWith(codes, 'warn'));
    const rows = await opRows();
    expect(rows.map((r) => JSON.parse(r.fields))).toEqual([{ version: 4 }]);
    expect(codes).toEqual(['CONNECTION_FEED_FIELDS_REFUSED']);
  });

  it('queues each event once when two runs read the same cursor', async () => {
    const { id, passIds } = await outboundConnection(kit);
    for (const v of [1, 2]) await addEvent(kit, passIds[0] as string, 'pass.updated', v);
    const target = (await getOutbound(kit.env.DB, kit.org.id, id)) as OutboundRow;
    const moved = await Promise.all([runFeed(kit.sctx, target), runFeed(kit.sctx, target)]);
    expect(moved.sort()).toEqual([0, 2]);
    expect(await opRows()).toHaveLength(2);
  });

  it('keeps events of a paused connection and sends them once it is enabled', async () => {
    const { id, passIds } = await outboundConnection(kit);
    await run(kit.env.DB, 'UPDATE connections SET enabled = 0 WHERE id = ?', [id]);
    await addEvent(kit, passIds[0] as string, 'pass.updated', 1);
    await runFeeds(kit.sctx);
    await runOps(kit.sctx);
    expect(upstream.writes).toEqual([]);
    expect(await opRows()).toEqual([]);
    await run(kit.env.DB, 'UPDATE connections SET enabled = 1 WHERE id = ?', [id]);
    await runFeeds(kit.sctx);
    await runOps(kit.sctx);
    expect(upstream.writes.map((w) => w.fields.version)).toEqual([1]);
  });
});

describe('org scope of outbound rows', () => {
  it('does not read, claim, settle or move a cursor under another org', async () => {
    const { id } = await outboundConnection(kit);
    await seedOps(kit, id, 1);
    const op = (await first<{ id: string; org_id: string }>(
      kit.env.DB,
      'SELECT id, org_id FROM connection_ops',
    )) as { id: string; org_id: string };
    const other = { id: op.id, org_id: 'other-org', attempts: 0 };
    expect(await getOutbound(kit.env.DB, 'other-org', id)).toBeNull();
    expect(await claimOp(kit.env.DB, other, 5, 1)).toBe(false);
    expect(
      await settleOp(kit.env.DB, other, 0, { state: 'done', nextAt: 0, errorCode: null }, 5),
    ).toBe(false);
    const moved = await commitFeed(
      kit.env.DB,
      { orgId: 'other-org', connectionId: id },
      { from: 0, to: 9, knownNext: null },
      [],
      5,
    );
    expect(moved).toBe(false);
  });
});

describe('links and inbound deletes', () => {
  it('tombstones only the link of the object type named', async () => {
    const { id, passIds } = await outboundConnection(kit);
    const insert = (object: string) =>
      run(
        kit.env.DB,
        `INSERT INTO connection_links (id, org_id, connection_id, object_type, external_id, local_id, role, state, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'shared-ext', ?, 'secondary', 'active', 1, 1)`,
        [kit.ids.id(), kit.org.id, id, object, passIds[0] as string],
      );
    await insert('ticket');
    await insert('contact');
    await tombstoneLink(kit.sctx, {
      orgId: kit.org.id,
      connectionId: id,
      objectType: 'contact',
      localId: passIds[0] as string,
      externalId: 'shared-ext',
    });
    const states = await all<{ object_type: string; state: string }>(
      kit.env.DB,
      "SELECT object_type, state FROM connection_links WHERE external_id = 'shared-ext' ORDER BY object_type",
    );
    expect(states).toEqual([
      { object_type: 'contact', state: 'tombstoned' },
      { object_type: 'ticket', state: 'active' },
    ]);
  });

  it('tombstones the link when a sync run reports the record deleted', async () => {
    const { id } = await outboundConnection(kit, 1, { onMissing: 'flag' });
    const conn = (await getConnection(kit.env.DB, id)) as NonNullable<
      Awaited<ReturnType<typeof getConnection>>
    >;
    await applyChanges(
      kit.sctx,
      conn,
      await prepare(kit.sctx, conn),
      [{ ref: 'ref-0', deleted: true }],
      { kind: 'blocked', code: 'TEMPLATE_RELEASE_REQUIRED' },
      undefined,
      kit.credentialKeysetCommitment,
    );
    expect(kit.seams.missing).toHaveLength(1);
    const link = await first<{ state: string }>(
      kit.env.DB,
      "SELECT state FROM connection_links WHERE connection_id = ? AND role = 'primary'",
      [id],
    );
    expect(link?.state).toBe('tombstoned');
  });
});

describe('settle gap', () => {
  it('does not write again when the op could not be marked done', async () => {
    const { passIds } = await outboundConnection(kit);
    await addEvent(kit, passIds[0] as string, 'pass.updated', 1);
    await runFeeds(kit.sctx);
    await run(
      kit.env.DB,
      `CREATE TRIGGER fail_settle BEFORE UPDATE ON connection_ops WHEN NEW.state = 'done'
       BEGIN SELECT RAISE(ABORT, 'boom'); END`,
    );
    const codes: unknown[] = [];
    await runOps(logWith(codes, 'error'));
    await run(kit.env.DB, 'DROP TRIGGER fail_settle');
    expect(codes).toContain('CONNECTION_OP_SETTLE_FAILED');
    advance(kit, 3_600_000);
    const warns: unknown[] = [];
    await runOps(logWith(warns, 'warn'));
    expect(upstream.writes).toHaveLength(1);
    expect(warns).toContain('CONNECTION_OP_SETTLE_UNCONFIRMED');
    expect((await opRows()).map((o) => o.state)).toEqual(['done']);
  });
});

describe('history and step codes', () => {
  it('deletes finished ops past the retention and keeps pending and recent ones', async () => {
    const { id } = await outboundConnection(kit);
    await seedOps(kit, id, 3);
    const ids = await all<{ id: string }>(
      kit.env.DB,
      'SELECT id FROM connection_ops ORDER BY event_seq',
    );
    const old = kit.clock.now();
    await run(kit.env.DB, "UPDATE connection_ops SET state = 'done' WHERE id = ?", [ids[0]?.id]);
    await run(kit.env.DB, "UPDATE connection_ops SET state = 'dead' WHERE id = ?", [ids[1]?.id]);
    advance(kit, OPS_RETENTION_MS + 1000);
    await run(kit.env.DB, 'UPDATE connection_ops SET updated_at = ? WHERE id = ?', [
      kit.clock.now(),
      ids[1]?.id,
    ]);
    await dailyConnections(kit.sctx);
    const left = await all<{ id: string; state: string }>(
      kit.env.DB,
      'SELECT id, state FROM connection_ops ORDER BY event_seq',
    );
    expect(left.map((r) => r.state)).toEqual(['dead', 'pending']);
    expect(old).toBeLessThan(kit.clock.now());
  });

  it('keeps state in the lane index', async () => {
    const cols = await all<{ name: string }>(
      kit.env.DB,
      "SELECT name FROM pragma_index_info('connection_ops_lane')",
    );
    expect(cols.map((c) => c.name)).toContain('state');
  });

  it('gives feed and ops step failures their own codes', async () => {
    await run(kit.env.DB, 'ALTER TABLE connection_outbound RENAME TO connection_outbound_x');
    const codes: unknown[] = [];
    // Earlier cases leave due connections; the schedule step must record launches, not start real workflows.
    const { sctx } = withWorkflow(kit);
    try {
      await reconcileConnections({ ...sctx, log: logWith(codes, 'error').log });
    } finally {
      await run(kit.env.DB, 'ALTER TABLE connection_outbound_x RENAME TO connection_outbound');
    }
    expect(codes).toContain('CONNECTION_FEED_STEP_FAILED');
    expect(codes).toContain('CONNECTION_OPS_STEP_FAILED');
    expect(codes).not.toContain('RETENTION_STEP_FAILED');
  });
});
