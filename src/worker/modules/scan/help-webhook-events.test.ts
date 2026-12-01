import { beforeAll, describe, expect, it, vi } from 'vitest';
import { makeScanner } from '../../../../test/helpers/index.ts';
import { WebhookEventSchema } from '../../../shared/contracts/webhooks.ts';
import { all, run, type SqlValue } from '../../platform/db.ts';
import { buildEnvelope } from '../webhooks/payload.ts';
import { feedRowOf } from '../webhooks/repo-feed.ts';
import { deliveriesOf, type FeedRowOut, seedEndpoint } from '../webhooks/webhooks-test-fixtures.ts';
import { sweepHelp } from './help-expire.ts';
import {
  call,
  kit,
  makeHelpSession,
  raised,
  resolve,
  setupActionFixture,
} from './help-raise-test-fixtures.ts';

vi.mock('./live.ts', async (orig) => ({
  ...(await orig<typeof import('./live.ts')>()),
  scanHub: () => ({ toDevice: async () => 1, connected: async () => [] }),
}));

let ep: string;
let other: string;
beforeAll(async () => {
  await setupActionFixture();
  ep = await seedEndpoint(kit.env.DB, {
    orgId: kit.org.id,
    eventTypes: [
      'help_request.opened',
      'help_request.escalated',
      'help_request.resolved',
      'help_request.expired',
      'scanner.status_changed',
    ],
  });
  other = await seedEndpoint(kit.env.DB, { orgId: kit.org.id, eventTypes: ['pass.issued'] });
});

const feed = (type: string, ref: string) =>
  all<FeedRowOut>(
    kit.env.DB,
    `SELECT * FROM event_feed WHERE type = ? AND (help_request_id = ? OR scanner_id = ?) ORDER BY seq`,
    [type, ref, ref],
  );
const dataOf = (r: FeedRowOut) => JSON.parse(r.data) as Record<string, unknown>;
const envelope = (r: FeedRowOut) =>
  buildEnvelope(
    feedRowOf({ ...r, connector_type: null } as Parameters<typeof feedRowOf>[0]),
  ) as Record<string, unknown>;

/** A session with a desk answerer and a kiosk. */
async function world() {
  const s = await makeHelpSession();
  const answerer = await s.device('scan');
  await s.bind(answerer, 'desk');
  const kiosk = await s.device('kiosk');
  return { s, answerer, kiosk };
}

describe('help_request.opened', () => {
  it('is emitted on raise with ids only, pass null and requesterClass scan', async () => {
    const { s } = await world();
    const r = await raised(s.first.headers);
    const [row] = await feed('help_request.opened', r.id);
    expect(row).toMatchObject({ pass_id: null, template_id: null, mode: 'live' });
    expect(dataOf(row as FeedRowOut)).toEqual({
      requestId: r.id,
      sessionId: s.sessionId,
      scannerId: s.first.id,
      requesterClass: 'scan',
      kind: 'help',
      topic: 'scanner_help',
      level: 'normal',
      raisedAt: kit.clock.now(),
    });
    expect(
      (await deliveriesOf(kit.env.DB, ep)).map((d) => d.event_seq).includes(row?.seq as number),
    ).toBe(true);
    expect((await deliveriesOf(kit.env.DB, other)).map((d) => d.event_seq)).not.toContain(row?.seq);
  });

  it('carries requesterClass kiosk for a kiosk request, and the envelope parses with pass null', async () => {
    const { kiosk } = await world();
    const r = await raised(kiosk.headers, { topic: 'kiosk_help' });
    const [row] = await feed('help_request.opened', r.id);
    const env = envelope(row as FeedRowOut);
    expect(env.pass).toBeNull();
    expect(env.helpRequest).toEqual({ id: r.id });
    expect((env.data as { requesterClass: string }).requesterClass).toBe('kiosk');
    expect(WebhookEventSchema.safeParse(env).success).toBe(true);
  });

  it('holds no personal data', async () => {
    const { s } = await world();
    const r = await raised(s.first.headers);
    const [row] = await feed('help_request.opened', r.id);
    const text = JSON.stringify(envelope(row as FeedRowOut));
    for (const word of ['@', 'email', 'name', 'photo', 'staff'])
      expect(text.toLowerCase()).not.toContain(word);
    expect(Object.keys(dataOf(row as FeedRowOut)).sort()).toEqual([
      'kind',
      'level',
      'raisedAt',
      'requestId',
      'requesterClass',
      'scannerId',
      'sessionId',
      'topic',
    ]);
  });
});

describe('help_request.resolved, escalated and expired', () => {
  it('resolved is emitted when the answerer handles it, with outcome and resolvedBy', async () => {
    const { s, answerer } = await world();
    const r = await raised(s.first.headers);
    const res = await resolve(answerer.headers, r.id, 'handled', r.version);
    expect(res.status, await res.clone().text()).toBe(200);
    const rows = await feed('help_request.resolved', r.id);
    expect(rows).toHaveLength(1);
    expect(dataOf(rows[0] as FeedRowOut)).toMatchObject({
      requestId: r.id,
      outcome: 'handled',
      resolvedBy: 'responder',
      requesterClass: 'scan',
    });
    expect(WebhookEventSchema.safeParse(envelope(rows[0] as FeedRowOut)).success).toBe(true);
  });

  it('a kiosk request that the requester cancels is resolved as cancelled by requester', async () => {
    const { kiosk } = await world();
    const r = await raised(kiosk.headers, { topic: 'kiosk_help' });
    const res = await call(kiosk.headers, r.id, 'cancel');
    expect(res.status, await res.clone().text()).toBe(200);
    const [row] = await feed('help_request.resolved', r.id);
    expect(dataOf(row as FeedRowOut)).toMatchObject({
      outcome: 'cancelled',
      resolvedBy: 'requester',
      requesterClass: 'kiosk',
    });
  });

  it('the sweep emits escalated, then expired with stage request', async () => {
    const { s } = await world();
    const r = await raised(s.first.headers);
    kit.clock.set(kit.clock.now() + 50_000);
    await sweepHelp(kit.ctx);
    const [esc] = await feed('help_request.escalated', r.id);
    expect(dataOf(esc as FeedRowOut)).toMatchObject({ requestId: r.id, level: 'escalated' });
    kit.clock.set(kit.clock.now() + 6 * 60_000);
    await sweepHelp(kit.ctx);
    const [exp] = await feed('help_request.expired', r.id);
    expect(dataOf(exp as FeedRowOut)).toMatchObject({ requestId: r.id, stage: 'request' });
    expect(await feed('help_request.resolved', r.id)).toHaveLength(0);
  });
});

describe('scanner.status_changed', () => {
  it('is emitted for a kiosk pause and resume, with ids only', async () => {
    const w = await world();
    const post = (verb: 'pause' | 'resume') =>
      kit.post(w.s.first.headers, `/devices/${w.kiosk.id}/${verb}`, {});
    const manager = await w.s.bind(w.s.first, 'manager');
    expect(manager.id).toBeTruthy();
    expect((await post('pause')).status).toBe(200);
    kit.clock.advance(1000);
    expect((await post('resume')).status).toBe(200);
    const rows = await feed('scanner.status_changed', w.kiosk.id);
    expect(rows.map((r) => dataOf(r).status)).toEqual(['paused', 'resumed']);
    expect(dataOf(rows[0] as FeedRowOut)).toEqual({
      scannerId: w.kiosk.id,
      sessionId: w.s.sessionId,
      deviceRole: 'kiosk',
      status: 'paused',
    });
    const env = envelope(rows[0] as FeedRowOut);
    expect(env.pass).toBeNull();
    expect(WebhookEventSchema.safeParse(env).success).toBe(true);
  });
});

const sql = (q: string, ...a: SqlValue[]) => run(kit.env.DB, q, a);
const devOrg = async () => {
  if ((await all(kit.env.DB, `SELECT id FROM orgs WHERE id = 'org-dev-help'`, [])).length) return;
  await sql(
    `INSERT INTO orgs (id, slug, name, status, kind, created_at, updated_at) VALUES ('org-dev-help', 'org-dev-help', 'D', 'active', 'developer', 1, 1)`,
  );
};
const types = async (id: string) =>
  (await feed('help_request.opened', id)).length +
  (await feed('help_request.escalated', id)).length +
  (await feed('help_request.resolved', id)).length +
  (await feed('help_request.expired', id)).length;

describe('negative and isolation cases', () => {
  it('a lost race emits one resolved event, not two', async () => {
    const { s, answerer } = await world();
    const r = await raised(s.first.headers);
    expect((await resolve(answerer.headers, r.id, 'handled', r.version)).status).toBe(200);
    await resolve(answerer.headers, r.id, 'handled', r.version);
    expect(await feed('help_request.resolved', r.id)).toHaveLength(1);
  });

  it('approved then used emits resolved once and nothing for used', async () => {
    const { s } = await world();
    const r = await raised(s.first.headers);
    await sql(
      `UPDATE scan_help_requests SET state = 'approved', decided_at = ? WHERE id = ?`,
      kit.clock.now(),
      r.id,
    );
    await sql(`UPDATE scan_help_requests SET state = 'used' WHERE id = ?`, r.id);
    expect(await feed('help_request.resolved', r.id)).toHaveLength(1);
    expect(await feed('help_request.expired', r.id)).toHaveLength(0);
  });

  it('a grant that lapses emits one expired event with stage grant', async () => {
    const { s } = await world();
    const r = await raised(s.first.headers);
    await sql(
      `UPDATE scan_help_requests SET state = 'approved', decided_at = ?, grant_expires_at = ? WHERE id = ?`,
      kit.clock.now(),
      kit.clock.now() + 1000,
      r.id,
    );
    kit.clock.set(kit.clock.now() + 5000);
    await sweepHelp(kit.ctx);
    await sweepHelp(kit.ctx);
    const rows = await feed('help_request.expired', r.id);
    expect(rows).toHaveLength(1);
    expect(dataOf(rows[0] as FeedRowOut)).toMatchObject({ stage: 'grant' });
  });

  it('a same-value update emits nothing', async () => {
    const { s } = await world();
    const r = await raised(s.first.headers);
    await sql(`UPDATE scan_help_requests SET state = state, level = level WHERE id = ?`, r.id);
    expect(await types(r.id)).toBe(1);
  });

  it('escalated carries the time of escalation', async () => {
    const { s } = await world();
    const r = await raised(s.first.headers);
    kit.clock.set(kit.clock.now() + 50_000);
    await sweepHelp(kit.ctx);
    const [esc] = await feed('help_request.escalated', r.id);
    const [row] = await all<{ escalated_at: number }>(
      kit.env.DB,
      'SELECT escalated_at FROM scan_help_requests WHERE id = ?',
      [r.id],
    );
    expect(esc?.at).toBe(row?.escalated_at);
    expect(esc?.at).toBeGreaterThan(r.raisedAt as number);
  });

  it('events.feed off emits nothing', async () => {
    const { s } = await world();
    await sql(
      `INSERT OR REPLACE INTO settings (scope, key, value, updated_at) VALUES ('platform', 'events.feed', '"off"', 1)`,
    );
    try {
      const r = await raised(s.first.headers);
      expect(await types(r.id)).toBe(0);
    } finally {
      await sql(`DELETE FROM settings WHERE scope = 'platform' AND key = 'events.feed'`);
    }
  });

  it('an inactive org emits nothing', async () => {
    const { s } = await world();
    const r = await raised(s.first.headers);
    await sql(`UPDATE orgs SET status = 'suspended' WHERE id = ?`, kit.org.id);
    try {
      await sql(`UPDATE scan_help_requests SET level = 'escalated' WHERE id = ?`, r.id);
      expect(await feed('help_request.escalated', r.id)).toHaveLength(0);
    } finally {
      await sql(`UPDATE orgs SET status = 'active' WHERE id = ?`, kit.org.id);
    }
  });

  it('a developer org emits in Test mode', async () => {
    await devOrg();
    const insert = (id: string, mode: string) =>
      sql(
        `INSERT INTO scan_help_requests (id, org_id, mode, session_id, requester_scanner_id, kind, topic, needs, raised_at, expires_at, idempotency_key)
         VALUES (?, 'org-dev-help', ?, 'ses', 'sc', 'help', 'scanner_help', 'desk', 1, 2, ?)`,
        id,
        mode,
        id,
      );
    await insert('dev-test', 'test');
    const rows = await feed('help_request.opened', 'dev-test');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ mode: 'test', org_id: 'org-dev-help' });
  });

  it('a developer org cannot hold Live help requests, so Live emits nothing', async () => {
    await devOrg();
    await expect(
      sql(
        `INSERT INTO scan_help_requests (id, org_id, mode, session_id, requester_scanner_id, kind, topic, needs, raised_at, expires_at, idempotency_key)
         VALUES ('dev-live', 'org-dev-help', 'live', 'ses', 'sc', 'help', 'scanner_help', 'desk', 1, 2, 'dev-live')`,
      ),
    ).rejects.toThrow(/developer org holds no Live data/);
    expect(await feed('help_request.opened', 'dev-live')).toHaveLength(0);
  });

  it('a developer org emits scanner.status_changed in Test mode', async () => {
    await devOrg();
    const w = await world();
    const { id } = await makeScanner(kit.fx, {
      orgId: 'org-dev-help',
      mode: 'test',
      deviceRole: 'kiosk',
    });
    await sql(
      `INSERT INTO scanning_sessions (id, org_id, mode, name, settings, time_zone, created_at, updated_at) VALUES ('dev-ses', 'org-dev-help', 'test', 'S', '{}', 'UTC', 1, 1)`,
    );
    await sql(
      `INSERT INTO scanning_devices (scanner_id, session_id, org_id, mode) VALUES (?, 'dev-ses', 'org-dev-help', 'test')`,
      id,
    );
    expect(w.kiosk.id).not.toBe(id);
    await sql(
      `UPDATE scanners SET paused_at = updated_at + 1, updated_at = updated_at + 1 WHERE id = ?`,
      id,
    );
    const rows = await feed('scanner.status_changed', id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ mode: 'test', org_id: 'org-dev-help' });
  });

  it('an endpoint filtered to templates still gets help events', async () => {
    const filtered = await seedEndpoint(kit.env.DB, {
      orgId: kit.org.id,
      eventTypes: ['help_request.opened'],
      templateIds: ['some-template'],
    });
    const { s } = await world();
    const r = await raised(s.first.headers);
    const [row] = await feed('help_request.opened', r.id);
    expect((await deliveriesOf(kit.env.DB, filtered)).map((d) => d.event_seq)).toContain(row?.seq);
  });

  it('another org sees nothing, and the feed holds only this org', async () => {
    const { s } = await world();
    const r = await raised(s.first.headers);
    const [row] = await feed('help_request.opened', r.id);
    expect(row?.org_id).toBe(kit.org.id);
    expect(
      await all(kit.env.DB, 'SELECT 1 FROM event_feed WHERE help_request_id = ? AND org_id <> ?', [
        r.id,
        kit.org.id,
      ]),
    ).toEqual([]);
  });

  it('a kiosk un-pause emits once and a non-kiosk pause emits none', async () => {
    const w = await world();
    await w.s.bind(w.s.first, 'manager');
    await kit.post(w.s.first.headers, `/devices/${w.kiosk.id}/pause`, {});
    kit.clock.advance(1000);
    await kit.post(w.s.first.headers, `/devices/${w.kiosk.id}/resume`, {});
    expect(await feed('scanner.status_changed', w.kiosk.id)).toHaveLength(2);
    await sql(`UPDATE scanners SET paused_at = ? WHERE id = ?`, kit.clock.now(), w.answerer.id);
    expect(await feed('scanner.status_changed', w.answerer.id)).toHaveLength(0);
  });
});
