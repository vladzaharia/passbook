import { vi } from 'vitest';
import demo from '../../connectors/demo/index.ts';
import { connectors } from '../../connectors/registry.ts';
import {
  type AnyConnector,
  type ConnectorError,
  declareCapabilities,
  type QueuedWriteOp,
} from '../../connectors/types.ts';
import { run } from '../../platform/db.ts';
import { setOutbound } from './repo-ops.ts';
import { createDemo, type Kit, linkedPass } from './test-kit.ts';

/** The test database outlives a test: clear what the outbound side left, including the budget counters. */
export async function resetOps(kit: Kit): Promise<void> {
  for (const sql of [
    'DELETE FROM connection_ops',
    'DELETE FROM connection_outbound',
    'DELETE FROM event_feed',
    "DELETE FROM counters WHERE key LIKE 'cx:%'",
  ])
    await run(kit.env.DB, sql);
}

export interface Upstream {
  writes: QueuedWriteOp[];
  /** Thrown by the next writes while set. */
  failure: ConnectorError | null;
  /** What a write returns when it does not throw. */
  result: 'ok' | 'not_found';
}

/** A demo connector that also writes `member` objects, installed in the registry for the test. */
export function installWriter(requestsPerMinute = 600): Upstream {
  const upstream: Upstream = { writes: [], failure: null, result: 'ok' };
  const writer = {
    ...demo,
    capabilities: declareCapabilities({
      read: { fetch: true, list: true, delta: true },
      write: { objects: { member: ['create', 'update', 'delete'] } },
      outbound: { events: ['pass.updated', 'pass.voided'] },
      auth: 'none',
    }),
    objects: {
      member: { label: 'Member', fields: { version: { type: 'number', direction: 'out' } } },
    },
    rateClass: 'probe',
    defaults: { ...demo.defaults, requestsPerMinute },
    mapEvent: (_cc, event, link) => [
      {
        object: 'member',
        kind: event.type === 'pass.voided' ? 'delete' : 'update',
        ...(link ? { externalId: link.externalId } : {}),
        fields: { version: Number(event.data.version ?? 0) },
      },
    ],
    write: async (_cc, op) => {
      upstream.writes.push(op);
      if (upstream.failure) throw upstream.failure;
      if (upstream.result === 'not_found') return { status: 'not_found' };
      return { status: 'ok', externalId: op.externalId ?? 'created-1' };
    },
  } as AnyConnector;
  const get = connectors.get.bind(connectors);
  vi.spyOn(connectors, 'get').mockImplementation((type) => (type === 'demo' ? writer : get(type)));
  return upstream;
}

export async function outboundConnection(kit: Kit, passes = 1, overrides = {}) {
  const conn = await createDemo(kit, overrides);
  const ids: string[] = [];
  for (let i = 0; i < passes; i++) ids.push((await linkedPass(kit, conn.id, `ref-${i}`)).id);
  await setOutbound(kit.env.DB, kit.org.id, conn.id, true, kit.clock.now());
  return { id: conn.id, passIds: ids };
}

/** Appends a feed row the way the journal does: `version` is the only data a test mapper reads. */
export async function addEvent(
  kit: Kit,
  passId: string,
  type: 'pass.updated' | 'pass.voided',
  version: number,
): Promise<number> {
  const eventId = kit.ids.id();
  await run(
    kit.env.DB,
    `INSERT INTO event_feed (event_id, org_id, mode, pass_id, template_id, type, kind, data, at)
     VALUES (?, ?, 'live', ?, ?, ?, 'pass', ?, ?)`,
    [
      eventId,
      kit.org.id,
      passId,
      kit.templateId,
      type,
      JSON.stringify(type === 'pass.updated' ? { version } : {}),
      kit.clock.now(),
    ],
  );
  const row = await kit.env.DB.prepare('SELECT seq FROM event_feed WHERE event_id = ?')
    .bind(eventId)
    .first<{ seq: number }>();
  return row?.seq ?? 0;
}

export const advance = (kit: Kit, ms: number) => kit.clock.set(kit.clock.now() + ms);
