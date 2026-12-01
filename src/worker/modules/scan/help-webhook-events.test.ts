import { beforeAll, describe, expect, it, vi } from 'vitest';
import { WebhookEventSchema } from '../../../shared/contracts/webhooks.ts';
import { all } from '../../platform/db.ts';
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
