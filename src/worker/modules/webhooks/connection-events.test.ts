import { beforeAll, describe, expect, it } from 'vitest';
import { makeOrg, makePass, makeTemplate } from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import { createDemo, type Kit, makeKit } from '../connections/test-kit.ts';
import { buildEnvelope } from './payload.ts';
import { feedRowOf } from './repo-feed.ts';
import { deliveriesOf, type FeedRowOut, seedEndpoint } from './webhooks-test-fixtures.ts';

let kit: Kit;
let connId: string;
let all: string;
let passOnly: string;
const db = () => kit.env.DB;

const connFeed = (type: string) =>
  first<FeedRowOut>(
    db(),
    `SELECT * FROM event_feed WHERE connection_id = ? AND type = ? ORDER BY seq DESC LIMIT 1`,
    [connId, type],
  );
const feedCount = async () =>
  (await first<{ n: number }>(db(), 'SELECT count(*) AS n FROM event_feed'))?.n ?? 0;

async function insertRun(id: string, trigger = 'schedule') {
  await run(
    db(),
    `INSERT INTO connection_runs (id, connection_id, trigger, started_at) VALUES (?, ?, ?, 1000)`,
    [id, connId, trigger],
  );
}
const failRun = (id: string) =>
  run(
    db(),
    `UPDATE connection_runs SET outcome = 'error', finished_at = 2000, error_code = 'UPSTREAM',
       http_status = 502, error_detail = 'secret detail' WHERE id = ?`,
    [id],
  );

beforeAll(async () => {
  kit = await makeKit();
  connId = (await createDemo(kit)).id;
  all = await seedEndpoint(db(), {
    orgId: kit.org.id,
    eventTypes: [
      'connection.run_failed',
      'connection.health_changed',
      'connection.conflict',
      'connection.op_failed',
    ],
  });
  passOnly = await seedEndpoint(db(), { orgId: kit.org.id, eventTypes: ['pass.issued'] });
});

describe('connection.run_failed', () => {
  it('is written with the failing run, allowlisted, and fanned out', async () => {
    await insertRun('r1');
    await failRun('r1');
    const row = await connFeed('connection.run_failed');
    expect(row).toMatchObject({
      event_id: 'cev-run-r1',
      org_id: kit.org.id,
      mode: 'live',
      pass_id: null,
      template_id: null,
    });
    expect(JSON.parse(row?.data ?? '')).toEqual({
      runId: 'r1',
      trigger: 'schedule',
      errorCode: 'UPSTREAM',
      httpStatus: 502,
      recordsFailed: null,
      opsFailed: null,
      opsDead: null,
    });
    expect(row?.data).not.toContain('secret');
    const delivered = await deliveriesOf(db(), all);
    expect(delivered.map((d) => d.event_seq)).toContain(row?.seq);
    expect((await deliveriesOf(db(), passOnly)).map((d) => d.event_seq)).not.toContain(row?.seq);
  });

  it('does not repeat for the same run, and skips test runs', async () => {
    const before = await feedCount();
    await run(db(), "UPDATE connection_runs SET outcome = 'error' WHERE id = 'r1'");
    await insertRun('r2', 'test');
    await failRun('r2');
    expect(await feedCount()).toBe(before);
  });

  it('writes neither the run change nor the event when the batch fails', async () => {
    await insertRun('r3');
    const before = await feedCount();
    await expect(
      db().batch([
        db().prepare("UPDATE connection_runs SET outcome = 'error' WHERE id = 'r3'"),
        db().prepare('INSERT INTO connection_runs (id) VALUES (NULL)'),
      ]),
    ).rejects.toThrow();
    expect(await feedCount()).toBe(before);
    const r = await first<{ outcome: string }>(
      db(),
      "SELECT outcome FROM connection_runs WHERE id = 'r3'",
    );
    expect(r?.outcome).toBe('running');
  });
});

describe('connection.health_changed', () => {
  it('is written on a change only', async () => {
    await run(db(), "UPDATE connections SET health = 'healthy', updated_at = 5 WHERE id = ?", [
      connId,
    ]);
    const before = await feedCount();
    await run(db(), "UPDATE connections SET health = 'healthy', updated_at = 6 WHERE id = ?", [
      connId,
    ]);
    expect(await feedCount()).toBe(before);
    await run(
      db(),
      "UPDATE connections SET health = 'failing', last_error_code = 'AUTH', updated_at = 7 WHERE id = ?",
      [connId],
    );
    const row = await connFeed('connection.health_changed');
    expect(JSON.parse(row?.data ?? '')).toEqual({
      from: 'healthy',
      to: 'failing',
      errorCode: 'AUTH',
    });
    expect(row?.at).toBe(7);
  });

  it('names the pass only when it is Live', async () => {
    const template = makeTemplate({ id: kit.templateId, orgId: kit.org.id }).resolved;
    const live = await makePass(kit, { orgId: kit.org.id, template });
    const test = await makePass(kit, { orgId: kit.org.id, template, mode: 'test' });
    for (const [id, pass] of [
      ['op-live', live.id],
      ['op-test', test.id],
    ] as const) {
      await run(
        db(),
        `INSERT INTO connection_ops (id, org_id, connection_id, op_key, event_seq, object, kind, pass_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, 7, 'member', 'update', ?, 1, 1)`,
        [id, kit.org.id, connId, `k-${id}`, pass],
      );
      await run(db(), "UPDATE connection_ops SET state = 'dead' WHERE id = ?", [id]);
    }
    const passIdOf = async (id: string) =>
      JSON.parse(
        (
          await first<FeedRowOut>(db(), 'SELECT * FROM event_feed WHERE event_id = ?', [
            `cev-op-${id}`,
          ])
        )?.data ?? '{}',
      ).passId;
    expect(await passIdOf('op-live')).toBe(live.id);
    expect(await passIdOf('op-test')).toBeNull();
    await run(db(), "DELETE FROM event_feed WHERE event_id LIKE 'cev-op-op-%'");
  });

  it('rolls back with its batch', async () => {
    const before = await feedCount();
    await expect(
      db().batch([
        db()
          .prepare("UPDATE connections SET health = 'healthy', updated_at = 9 WHERE id = ?")
          .bind(connId),
        db().prepare('INSERT INTO connection_runs (id) VALUES (NULL)'),
      ]),
    ).rejects.toThrow();
    expect(await feedCount()).toBe(before);
    const c = await first<{ health: string }>(db(), 'SELECT health FROM connections WHERE id = ?', [
      connId,
    ]);
    expect(c?.health).toBe('failing');
  });
});

describe('connection.op_failed', () => {
  it('is written when an op dies, once, without its fields', async () => {
    await run(
      db(),
      `INSERT INTO connection_ops (id, org_id, connection_id, op_key, event_seq, object, kind, fields,
         attempts, last_error_code, created_at, updated_at)
       VALUES ('op1', ?, ?, 'k1', 1, 'member', 'update', '{"ssn":"x"}', 9, 'UPSTREAM', 1, 4)`,
      [kit.org.id, connId],
    );
    expect(await connFeed('connection.op_failed')).toBeNull();
    await run(db(), "UPDATE connection_ops SET state = 'dead' WHERE id = 'op1'");
    const row = await connFeed('connection.op_failed');
    expect(row?.event_id).toBe('cev-op-op1');
    expect(JSON.parse(row?.data ?? '')).toEqual({
      opId: 'op1',
      object: 'member',
      kind: 'update',
      attempts: 9,
      code: 'UPSTREAM',
      passId: null,
    });
    expect(row?.data).not.toContain('ssn');
  });

  it('rolls back with its batch', async () => {
    await run(
      db(),
      `INSERT INTO connection_ops (id, org_id, connection_id, op_key, event_seq, object, kind, created_at, updated_at)
       VALUES ('op2', ?, ?, 'k2', 2, 'member', 'update', 1, 1)`,
      [kit.org.id, connId],
    );
    const before = await feedCount();
    await expect(
      db().batch([
        db().prepare("UPDATE connection_ops SET state = 'dead' WHERE id = 'op2'"),
        db().prepare('INSERT INTO connection_runs (id) VALUES (NULL)'),
      ]),
    ).rejects.toThrow();
    expect(await feedCount()).toBe(before);
  });
});

describe('connection.conflict and exclusions', () => {
  it('fans out a row inserted for X6, and the envelope has no pass', async () => {
    await run(
      db(),
      `INSERT INTO event_feed (event_id, org_id, mode, connection_id, type, kind, data, at)
       VALUES ('cev-x', ?, 'live', ?, 'connection.conflict', 'connection.conflict', ?, 3)`,
      [
        kit.org.id,
        connId,
        JSON.stringify({ passId: 'p1', object: 'member', field: 'name', winner: 'platform' }),
      ],
    );
    const row = await connFeed('connection.conflict');
    expect((await deliveriesOf(db(), all)).map((d) => d.event_seq)).toContain(row?.seq);
    const env = buildEnvelope(
      feedRowOf({ ...(row as FeedRowOut), connector_type: 'demo' }),
      '2026-12-02',
      false,
      [],
    );
    expect(env).toMatchObject({
      type: 'connection.conflict',
      pass: null,
      connection: { id: connId, connectorType: 'demo' },
      data: { passId: 'p1', object: 'member', field: 'name', winner: 'platform' },
    });
  });

  it('rejects a test-mode connection row and a cross-org connection', async () => {
    const other = await first<{ id: string }>(db(), 'SELECT id FROM orgs WHERE id <> ? LIMIT 1', [
      kit.org.id,
    ]);
    await expect(
      run(
        db(),
        `INSERT INTO event_feed (event_id, org_id, mode, connection_id, type, kind, data, at)
         VALUES ('cev-t', ?, 'test', ?, 'connection.conflict', 'connection.conflict', '{}', 3)`,
        [kit.org.id, connId],
      ),
    ).rejects.toThrow();
    if (other)
      await expect(
        run(
          db(),
          `INSERT INTO event_feed (event_id, org_id, mode, connection_id, type, kind, data, at)
           VALUES ('cev-o', ?, 'live', ?, 'connection.conflict', 'connection.conflict', '{}', 3)`,
          [other.id, connId],
        ),
      ).rejects.toThrow();
  });

  it('writes nothing for a developer org', async () => {
    const dev = await makeOrg(kit, { kind: 'developer' });
    const devConn = 'dev-conn';
    await run(
      db(),
      "INSERT INTO connections (id, org_id, connector_type, name, created_at, updated_at) VALUES (?, ?, 'demo', 'Dev', 1, 1)",
      [devConn, dev.id],
    );
    const before = await feedCount();
    await run(db(), "UPDATE connections SET health = 'failing', updated_at = 3 WHERE id = ?", [
      devConn,
    ]);
    expect(await feedCount()).toBe(before);
  });
});
