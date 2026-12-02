import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { connectors } from '../../connectors/registry.ts';
import { type AnyConnector, ConnectorError } from '../../connectors/types.ts';
import { countQueries } from '../../jobs/query-counter.ts';
import { all, run } from '../../platform/db.ts';
import { runFeeds } from './feed.ts';
import { OP_QUERY_RESERVE, runOps, WRITE_TIMEOUT_MS } from './ops.ts';
import { OP_RUN_QUERIES } from './ops-run.ts';
import {
  addEvent,
  advance,
  createdByConnection,
  installWriter,
  outboundConnection,
  resetOps,
  type Upstream,
} from './ops-test-fixtures.ts';
import { getConnection } from './repo.ts';
import { storeCredential } from './secrets.ts';
import { type Kit, makeKit } from './test-kit.ts';

let kit: Kit;
let upstream: Upstream;
beforeEach(async () => {
  kit = await makeKit();
  await resetOps(kit);
  upstream = installWriter();
});
afterEach(() => vi.restoreAllMocks());

const opRows = () =>
  all<{ state: string; attempts: number; last_error_code: string | null }>(
    kit.env.DB,
    'SELECT state, attempts, last_error_code FROM connection_ops ORDER BY event_seq',
  );
const logging = (sink: string[]) =>
  ({
    ...kit.sctx,
    log: {
      ...kit.sctx.log,
      error: (_e: string, d?: Record<string, unknown>) => sink.push(String(d?.code)),
      warn: (_e: string, d?: Record<string, unknown>) => sink.push(String(d?.code)),
    },
  }) as typeof kit.sctx;
async function lane(n: number) {
  const conn = await outboundConnection(kit, 1);
  for (let i = 0; i < n; i++) await addEvent(kit, conn.passIds[0] as string, 'pass.updated', i + 1);
  await runFeeds(kit.sctx);
  return conn;
}
function shortDeadline() {
  const real = AbortSignal.timeout.bind(AbortSignal);
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) =>
    real(ms === WRITE_TIMEOUT_MS ? 20 : ms),
  );
}

describe('write deadline', () => {
  it('cuts off a write that ignores its signal and does not count it as sent', async () => {
    await lane(1);
    shortDeadline();
    upstream.gate = () => new Promise((resolve) => setTimeout(resolve, 300));
    await runOps(kit.sctx);
    expect(await opRows()).toMatchObject([
      { state: 'pending', attempts: 1, last_error_code: 'TIMEOUT' },
    ]);
  });

  it('classifies an abort at the deadline as TIMEOUT even when the connector reports UPSTREAM', async () => {
    const { id } = await lane(1);
    shortDeadline();
    upstream.gate = (signal) =>
      new Promise((_, reject) =>
        signal.addEventListener('abort', () => reject(new ConnectorError('UPSTREAM'))),
      );
    await runOps(kit.sctx);
    expect((await opRows())[0]?.last_error_code).toBe('TIMEOUT');
    expect(await getConnection(kit.env.DB, id)).toMatchObject({ enabled: true });
  });
});

describe('repeat permanent failure', () => {
  it('dead-letters the record-level op that stopped the connection and goes on with the next op', async () => {
    const { id, passIds } = await outboundConnection(kit, 2);
    for (const p of passIds) await addEvent(kit, p, 'pass.updated', 1);
    await runFeeds(kit.sctx);
    upstream.failure = new ConnectorError('UPSTREAM', { permanent: true });
    await runOps(kit.sctx);
    expect(await getConnection(kit.env.DB, id)).toMatchObject({ enabled: false });
    await run(kit.env.DB, 'UPDATE connections SET enabled = 1 WHERE id = ?', [id]);
    advance(kit, 1000);
    let calls = 0;
    upstream.gate = async () => {
      if (++calls === 2) upstream.failure = null;
    };
    const codes: string[] = [];
    await runOps(logging(codes));
    expect((await opRows()).map((o) => o.state)).toEqual(['dead', 'done']);
    expect((await opRows())[0]).toMatchObject({ attempts: 1, last_error_code: 'UPSTREAM' });
    expect(await getConnection(kit.env.DB, id)).toMatchObject({ enabled: true });
    expect(codes).toContain('CONNECTION_OP_PERMANENT_REPEAT');
  });
});

describe('budget failure', () => {
  it('gives the claim back unspent when the budget cannot be read', async () => {
    await lane(1);
    await run(
      kit.env.DB,
      "CREATE TRIGGER no_budget BEFORE INSERT ON counters BEGIN SELECT RAISE(ABORT, 'boom'); END",
    );
    const codes: string[] = [];
    await runOps(logging(codes));
    await run(kit.env.DB, 'DROP TRIGGER no_budget');
    expect(upstream.writes).toHaveLength(0);
    expect(await opRows()).toMatchObject([{ state: 'pending', attempts: 0 }]);
    expect(codes).toContain('CONNECTION_OP_BUDGET_FAILED');
  });
});

describe('lane follow-up', () => {
  it('does not follow a lane onto a connection turned off during the write', async () => {
    const { id } = await lane(2);
    upstream.gate = async () => {
      await run(kit.env.DB, 'UPDATE connections SET enabled = 0 WHERE id = ?', [id]);
    };
    await runOps(kit.sctx);
    expect(upstream.writes).toHaveLength(1);
  });

  it('does not follow a lane onto a connection whose breaker opened during the write', async () => {
    const { id } = await lane(2);
    upstream.gate = async () => {
      await run(kit.env.DB, 'UPDATE connections SET breaker_open_until = ? WHERE id = ?', [
        kit.clock.now() + 600_000,
        id,
      ]);
    };
    await runOps(kit.sctx);
    expect(upstream.writes).toHaveLength(1);
  });
});

describe('settle mark', () => {
  it('logs CONNECTION_OP_SETTLE_MARK_LOST when the mark changes no row', async () => {
    await lane(1);
    await run(
      kit.env.DB,
      "CREATE TRIGGER no_done BEFORE UPDATE ON connection_ops WHEN NEW.state = 'done' BEGIN SELECT RAISE(ABORT, 'boom'); END",
    );
    const codes: string[] = [];
    // The mark's own write finds no row to change.
    const DB = new Proxy(kit.env.DB, {
      get(target, key) {
        if (key !== 'prepare') {
          const value = Reflect.get(target, key);
          return typeof value === 'function' ? value.bind(target) : value;
        }
        return (sql: string) => {
          const stmt = target.prepare(sql);
          return {
            bind: (...params: unknown[]) =>
              params.includes('SETTLE_FAILED')
                ? { run: async () => ({ meta: { changes: 0 } }) }
                : stmt.bind(...params),
          };
        };
      },
    });
    const env = { ...kit.env, DB };
    await runOps({ ...logging(codes), env } as typeof kit.sctx);
    expect(codes).toContain('CONNECTION_OP_SETTLE_MARK_LOST');
  });
});

describe('query reserve with credentials', () => {
  it('holds for a first dispatch that reads a connector and two webhook credentials', async () => {
    const { id, passIds } = await outboundConnection(kit, 1);
    await createdByConnection(kit, id);
    await addEvent(kit, passIds[0] as string, 'pass.voided', 1);
    await runFeeds(kit.sctx);
    const store = (kind: 'connector' | 'webhook', value: string) =>
      storeCredential(kit.sctx, { orgId: kit.org.id, kind, value, createdBy: null }, 'system');
    await run(
      kit.env.DB,
      `UPDATE connections SET credential_id = ?, webhook_credential_id = ?,
         webhook_prev_credential_id = ?, webhook_prev_until = ? WHERE id = ?`,
      [
        await store('connector', '{"k":"v"}'),
        await store('webhook', 'whsec_a'),
        await store('webhook', 'whsec_b'),
        kit.clock.now() + 600_000,
        id,
      ],
    );
    // The test writer is rebuilt per test, so giving it a secret schema leaks nowhere.
    Object.assign(connectors.get('demo') as AnyConnector, {
      secretSchema: z.object({ k: z.string() }),
    });
    // A settle that fails twice and then its mark is the longest tail.
    await run(
      kit.env.DB,
      "CREATE TRIGGER no_done BEFORE UPDATE ON connection_ops WHEN NEW.state = 'done' BEGIN SELECT RAISE(ABORT, 'boom'); END",
    );
    const counter = countQueries(kit.env);
    const codes: string[] = [];
    await runOps({ ...logging(codes), env: counter.env } as typeof kit.sctx);
    expect(upstream.writes).toHaveLength(1);
    expect(counter.count() - 1 - OP_RUN_QUERIES).toBeLessThanOrEqual(OP_QUERY_RESERVE);
  });
});
