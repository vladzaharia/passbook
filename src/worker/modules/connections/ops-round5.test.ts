import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { connectors } from '../../connectors/registry.ts';
import {
  type AnyConnector,
  type ConnectorContext,
  ConnectorError,
  declareCapabilities,
  type QueuedWriteOp,
} from '../../connectors/types.ts';
import { all, run } from '../../platform/db.ts';
import { runFeeds } from './feed.ts';
import { runOps, WRITE_TIMEOUT_MS } from './ops.ts';
import {
  addEvent,
  advance,
  installWriter,
  outboundConnection,
  resetOps,
  type Upstream,
} from './ops-test-fixtures.ts';
import { getConnection } from './repo.ts';
import * as repoFiles from './repo-files.ts';
import { type Kit, makeKit } from './test-kit.ts';

vi.mock('./repo-files.ts', async (original) => ({
  ...(await original<typeof import('./repo-files.ts')>()),
  fileInState: vi.fn(),
}));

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
/** Re-wraps the installed writer: `change` edits the definition each lookup returns. */
function amend(change: (def: AnyConnector) => Partial<AnyConnector>) {
  const get = vi.mocked(connectors.get).getMockImplementation() as typeof connectors.get;
  vi.spyOn(connectors, 'get').mockImplementation((type) => {
    const def = get(type);
    return def && type === 'demo' ? ({ ...def, ...change(def) } as AnyConnector) : def;
  });
}

describe('setup failures stop the connection without losing a lane', () => {
  it('keeps the op pending through every turn-on after a CONFIG error from prepare', async () => {
    const { id } = await lane(2);
    amend(() => ({ secretSchema: z.object({ key: z.string() }) as never }));
    for (let round = 0; round < 3; round++) {
      await runOps(kit.sctx);
      expect(await getConnection(kit.env.DB, id)).toMatchObject({ enabled: false });
      expect((await opRows()).map((o) => [o.state, o.attempts])).toEqual([
        ['pending', 0],
        ['pending', 0],
      ]);
      await run(kit.env.DB, 'UPDATE connections SET enabled = 1 WHERE id = ?', [id]);
      advance(kit, 1000);
    }
    expect(upstream.writes).toHaveLength(0);
  });

  it('dead-letters a repeated record-level permanent error', async () => {
    const { id } = await lane(1);
    upstream.failure = new ConnectorError('INVALID_PAYLOAD', { permanent: true });
    const codes: string[] = [];
    await runOps(logging(codes));
    expect(await opRows()).toMatchObject([{ state: 'dead', last_error_code: 'INVALID_PAYLOAD' }]);
    expect(await getConnection(kit.env.DB, id)).toMatchObject({ enabled: true });
    upstream.failure = null;
    const second = await lane(1);
    upstream.failure = new ConnectorError('UPSTREAM', { permanent: true });
    await runOps(kit.sctx);
    await run(kit.env.DB, 'UPDATE connections SET enabled = 1 WHERE id = ?', [second.id]);
    advance(kit, 1000);
    await runOps(logging(codes));
    expect(codes).toContain('CONNECTION_OP_PERMANENT_REPEAT');
  });
});

describe('release failure', () => {
  it('logs it and lets the op be reclaimed once the hold ends', async () => {
    await lane(1);
    for (const sql of [
      "CREATE TRIGGER no_budget BEFORE INSERT ON counters BEGIN SELECT RAISE(ABORT, 'boom'); END",
      "CREATE TRIGGER no_release BEFORE UPDATE ON connection_ops WHEN NEW.attempts < OLD.attempts BEGIN SELECT RAISE(ABORT, 'boom'); END",
    ])
      await run(kit.env.DB, sql);
    const codes: string[] = [];
    await runOps(logging(codes));
    expect(codes).toContain('CONNECTION_OP_RELEASE_FAILED');
    expect(upstream.writes).toHaveLength(0);
    await run(kit.env.DB, 'DROP TRIGGER no_budget');
    await run(kit.env.DB, 'DROP TRIGGER no_release');
    advance(kit, WRITE_TIMEOUT_MS + 60_000);
    await runOps(kit.sctx);
    expect(upstream.writes).toHaveLength(1);
    expect(await opRows()).toMatchObject([{ state: 'done' }]);
  });
});

describe('files port deadline', () => {
  it('rejects an upload read still pending at the abort, with no overlapping retry', async () => {
    await lane(1);
    const real = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) =>
      real(ms === WRITE_TIMEOUT_MS ? 20 : ms),
    );
    let release: () => void = () => undefined;
    vi.mocked(repoFiles.fileInState).mockImplementation(
      () => new Promise((resolve) => (release = () => resolve(null))),
    );
    const seen: string[] = [];
    amend((def) => ({
      capabilities: declareCapabilities({
        read: { fetch: true, upload: true },
        write: { objects: { member: ['create', 'update', 'delete'] } },
        outbound: { events: ['pass.updated', 'pass.voided'] },
        auth: 'none',
      }),
      write: async (cc: ConnectorContext<unknown, unknown>, op: QueuedWriteOp) => {
        const read = await cc.files?.current().then(
          () => 'resolved',
          (e: ConnectorError) => e.code,
        );
        seen.push(String(read));
        return (def.write as NonNullable<AnyConnector['write']>)(cc, op);
      },
    }));
    await runOps(kit.sctx);
    await vi.waitFor(() => expect(seen).toEqual(['TIMEOUT']));
    release();
    expect(await opRows()).toMatchObject([
      { state: 'pending', attempts: 1, last_error_code: 'TIMEOUT' },
    ]);
    expect(seen).toHaveLength(1);
  });
});
